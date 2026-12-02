const fs = require('node:fs/promises');
const { Op } = require('sequelize');
const { Produto, ImportacaoItem } = require('../models');
const { ErroApi } = require('../lib/erros');
const logger = require('../lib/logger');
const { abrirZip, ErroZip } = require('../lib/zip');
const { assinaturaConfere, TIPO_POR_EXTENSAO, LIMITE_IMAGEM_BYTES } = require('../lib/imagem');
const { caminhoDoUpload, novoNomeDeUpload, removerArquivo, urlDoUpload, nomeDeUpload } = require('../lib/uploads');
const { ehDoSistema } = require('./imagensEmLote');
const { CAMPOS_CATALOGO } = require('./importadorCatalogo');

/**
 * Fotos do ZIP da importação completa. O arquivo do ZIP casa com o produto pelo nome (sem pasta e sem extensão, sem
 * diferenciar maiúsculas): primeiro pelo SKU, depois pelo código de barras. Aceita JPG, PNG e WEBP (assinatura conferida),
 * até 5 MB por imagem. Com substituir=false, produto que já tem foto não muda. Uma foto por produto: a primeira válida.
 * O ZIP fica em disco e é lido uma entrada por vez (mesmas proteções do envio em lote: ZIP bomba e caminhos).
 */
const MAXIMO_ARQUIVOS = 5000;
const MAXIMO_ENTRADAS = 6000;
const MAXIMO_DESCOMPACTADO = 1024 * 1024 * 1024;
const TIPOS_ACEITOS = { jpg: TIPO_POR_EXTENSAO.jpg, jpeg: TIPO_POR_EXTENSAO.jpeg, png: TIPO_POR_EXTENSAO.png, webp: TIPO_POR_EXTENSAO.webp };

const erroDividir = (detalhe) => new ErroApi(422, 'ZIP_MUITO_GRANDE', `${detalhe} Divida as fotos em mais de um ZIP.`);

async function abrirZipDeFotos(caminhoZip) {
    try {
        const cabecalho = Buffer.alloc(4);
        const arquivo = await fs.open(caminhoZip, 'r');
        try { await arquivo.read(cabecalho, 0, 4, 0); } finally { await arquivo.close(); }
        if (cabecalho.readUInt32LE(0) !== 0x04034b50 && cabecalho.readUInt32LE(0) !== 0x06054b50) throw new ErroZip('Não é um ZIP.');
        return await abrirZip(caminhoZip, { maximoEntradas: MAXIMO_ENTRADAS });
    } catch (erro) {
        if (erro instanceof ErroZip && erro.tipo === 'limite') throw erroDividir('O ZIP tem entradas demais.');
        throw new ErroApi(422, 'ZIP_INVALIDO', 'O arquivo de fotos não é um ZIP válido ou está corrompido.');
    }
}

// Arquivos candidatos do ZIP (sem pastas e arquivos do sistema), já conferidos contra os limites.
function candidatasDoZip(zip) {
    const candidatas = [];
    for (const entrada of zip.entradas) {
        if (entrada.diretorio) continue;
        const segmentos = entrada.nome.replace(/\\/g, '/').split('/').filter(Boolean);
        if (segmentos.length === 0 || ehDoSistema(segmentos)) continue;
        candidatas.push({ entrada, nome: segmentos[segmentos.length - 1] });
    }
    if (candidatas.length > MAXIMO_ARQUIVOS) {
        throw erroDividir(`O ZIP tem ${candidatas.length} arquivos; o limite é ${MAXIMO_ARQUIVOS}.`);
    }
    if (candidatas.reduce((soma, { entrada }) => soma + entrada.tamanhoOriginal, 0) > MAXIMO_DESCOMPACTADO) {
        throw erroDividir('O conteúdo do ZIP descompactado passa de 1 GB.');
    }
    return candidatas;
}

/**
 * "Alvos" das fotos: produtos como ficarão depois da importação. Parte do banco e aplica as linhas válidas da planilha
 * (produtos novos e códigos de barras novos). Devolve { porSku, porCodigo, todos }.
 */
async function montarAlvos(linhas = []) {
    const produtos = await Produto.findAll({ attributes: ['id_produto', 'sku', 'codigo_barras', 'imagem_url', 'ativo'], raw: true });
    const porSku = new Map();
    const porCodigo = new Map();
    for (const produto of produtos) {
        const alvo = { sku: produto.sku, id_produto: produto.id_produto, temFoto: Boolean(produto.imagem_url), ativo: Boolean(produto.ativo), codigo: produto.codigo_barras, linhas: [] };
        porSku.set(produto.sku.trim().toLowerCase(), alvo);
        if (produto.codigo_barras) porCodigo.set(produto.codigo_barras, alvo);
    }
    for (const linha of linhas) {
        if (!linha.sku || linha.acao === 'erro') continue;
        const chave = String(linha.sku).trim().toLowerCase();
        let alvo = porSku.get(chave);
        if (!alvo) {
            alvo = { sku: linha.sku, id_produto: null, temFoto: false, ativo: true, codigo: null, linhas: [] };
            porSku.set(chave, alvo);
        }
        alvo.linhas.push(linha);
        if (linha.codigo_barras && /^\d+$/.test(linha.codigo_barras)) {
            if (alvo.codigo && porCodigo.get(alvo.codigo) === alvo) porCodigo.delete(alvo.codigo);
            alvo.codigo = linha.codigo_barras;
            porCodigo.set(linha.codigo_barras, alvo);
        }
    }
    return { porSku, porCodigo, todos: [...new Set(porSku.values())] };
}

function resumoVazio() {
    return {
        total_arquivos: 0, casadas: 0, ja_tem_foto: 0, sem_produto: 0, formato_invalido: 0, duplicadas: 0,
        grande_demais: 0, produtos_sem_foto_apos: 0, aplicadas: 0, falhas: 0,
        exemplos: { sem_produto: [], formato_invalido: [], duplicadas: [] }
    };
}

/**
 * Percorre o ZIP e decide o destino de cada arquivo. aoCasar(alvo, entrada, conteudo, tipo) é chamado para cada foto
 * que será aplicada (na prévia não grava nada). Devolve o resumo das fotos.
 */
async function percorrerZip({ caminhoZip, alvos, substituir, aoCasar }) {
    const resumo = resumoVazio();
    const zip = await abrirZipDeFotos(caminhoZip);
    try {
        const candidatas = candidatasDoZip(zip);
        resumo.total_arquivos = candidatas.length;
        const tratados = new Set();
        const exemplo = (lista, nome) => {
            if (resumo.exemplos[lista].length < 50) resumo.exemplos[lista].push(nome.slice(0, 120));
        };
        for (const { entrada, nome } of candidatas) {
            const ponto = nome.lastIndexOf('.');
            const extensao = ponto > 0 ? nome.slice(ponto + 1).toLowerCase() : '';
            const tipo = TIPOS_ACEITOS[extensao];
            const chave = (ponto > 0 ? nome.slice(0, ponto) : nome).trim().toLowerCase();
            if (!tipo || !chave) {
                resumo.formato_invalido += 1;
                exemplo('formato_invalido', nome);
                continue;
            }
            const alvo = alvos.porSku.get(chave) || alvos.porCodigo.get(chave);
            if (!alvo) {
                resumo.sem_produto += 1;
                exemplo('sem_produto', nome);
                continue;
            }
            if (tratados.has(alvo)) {
                resumo.duplicadas += 1;
                exemplo('duplicadas', nome);
                continue;
            }
            if (alvo.temFoto && !substituir) {
                resumo.ja_tem_foto += 1;
                tratados.add(alvo);
                continue;
            }
            if (entrada.tamanhoOriginal > LIMITE_IMAGEM_BYTES) {
                resumo.grande_demais += 1;
                resumo.formato_invalido += 1;
                exemplo('formato_invalido', nome);
                continue;
            }
            let conteudo;
            try {
                conteudo = await zip.ler(entrada);
            } catch (erro) {
                if (!(erro instanceof ErroZip)) throw erro;
                conteudo = null;
            }
            if (!conteudo || !assinaturaConfere(tipo, conteudo.subarray(0, 12))) {
                resumo.formato_invalido += 1;
                exemplo('formato_invalido', nome);
                continue;
            }
            tratados.add(alvo);
            alvo.recebeFoto = true;
            resumo.casadas += 1;
            if (aoCasar) {
                try {
                    if (await aoCasar(alvo, conteudo, tipo)) resumo.aplicadas += 1;
                } catch (erro) {
                    logger.error('Falha ao aplicar foto da importação.', { erro, sku: alvo.sku });
                    resumo.falhas += 1;
                }
            }
        }
    } finally {
        await zip.fechar();
    }
    resumo.produtos_sem_foto_apos = alvos.todos.filter((alvo) => alvo.ativo && !alvo.temFoto && !alvo.recebeFoto).length;
    return resumo;
}

/**
 * Prévia das fotos: nada é gravado. Marca em cada linha a situação da foto ('casada', 'ja_tem' ou 'sem') e devolve o
 * resumo. Sem ZIP, só conta os produtos que ficarão sem foto.
 */
async function analisarFotos({ caminhoZip, linhas, substituir }) {
    const alvos = await montarAlvos(linhas);
    const resumo = caminhoZip ? await percorrerZip({ caminhoZip, alvos, substituir }) : {
        ...resumoVazio(),
        produtos_sem_foto_apos: alvos.todos.filter((alvo) => alvo.ativo && !alvo.temFoto).length
    };
    for (const alvo of alvos.todos) {
        for (const linha of alvo.linhas) {
            if (alvo.recebeFoto) linha.foto = 'casada';
            else linha.foto = alvo.temFoto ? 'ja_tem' : 'sem';
        }
    }
    return resumo;
}

/**
 * Aplica as fotos do ZIP depois que os produtos do lote foram gravados. Cada foto vira um arquivo com nome UUID na pasta
 * de uploads; a foto anterior (se era um upload) NÃO é apagada agora: fica para o "desfazer" e é removida quando o lote
 * deixa de poder ser desfeito. Registra em importacoes_itens (foto_adicionada, imagem_nova, imagem_substituida).
 */
async function aplicarFotos({ caminhoZip, substituir, idImportacao, aoProgredir }) {
    const alvos = await montarAlvos([]);
    let feito = 0;
    const resumo = await percorrerZip({
        caminhoZip,
        alvos,
        substituir,
        aoCasar: async (alvo, conteudo, tipo) => {
            feito += 1;
            if (aoProgredir) aoProgredir(feito);
            const produto = await Produto.findByPk(alvo.id_produto);
            if (!produto) return false;
            const nomeArquivo = novoNomeDeUpload(tipo);
            await fs.writeFile(caminhoDoUpload(nomeArquivo), conteudo, { flag: 'wx' });
            const anterior = produto.imagem_url;
            try {
                const item = await ImportacaoItem.findOne({ where: { id_importacao: idImportacao, id_produto: produto.id_produto } });
                const antes = Object.fromEntries(CAMPOS_CATALOGO.map((campo) => [campo, produto[campo] ?? null]));
                await produto.update({ imagem_url: urlDoUpload(nomeArquivo) });
                const dadosFoto = {
                    foto_adicionada: true,
                    imagem_nova: urlDoUpload(nomeArquivo),
                    imagem_substituida: nomeDeUpload(anterior) ? anterior : null
                };
                if (item) await item.update(dadosFoto);
                else await ImportacaoItem.create({ id_importacao: idImportacao, id_produto: produto.id_produto, acao: 'atualizado', antes, ...dadosFoto });
            } catch (erro) {
                await removerArquivo(caminhoDoUpload(nomeArquivo));
                throw erro;
            }
            return true;
        }
    });
    return resumo;
}

// Quantas fotos o ZIP casaria (para o total do progresso da etapa de fotos).
async function contarFotosCasadas({ caminhoZip, substituir }) {
    const alvos = await montarAlvos([]);
    const resumo = await percorrerZip({ caminhoZip, alvos, substituir });
    return resumo.casadas;
}

/**
 * Apaga os arquivos de foto que lotes antigos substituíram, quando esses lotes já não podem ser desfeitos e o arquivo
 * não é mais usado por nenhum produto.
 */
async function limparFotosSubstituidas(idsLotes) {
    if (idsLotes.length === 0) return 0;
    const itens = await ImportacaoItem.findAll({
        where: { id_importacao: { [Op.in]: idsLotes }, imagem_substituida: { [Op.ne]: null } }
    });
    let removidas = 0;
    for (const item of itens) {
        const emUso = await Produto.count({ where: { imagem_url: item.imagem_substituida } });
        if (!emUso) {
            const nome = nomeDeUpload(item.imagem_substituida);
            if (nome) {
                await removerArquivo(caminhoDoUpload(nome));
                removidas += 1;
            }
        }
        await item.update({ imagem_substituida: null });
    }
    return removidas;
}

module.exports = {
    analisarFotos, aplicarFotos, contarFotosCasadas, limparFotosSubstituidas, MAXIMO_ARQUIVOS
};
