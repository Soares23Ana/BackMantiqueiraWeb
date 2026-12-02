const fs = require('node:fs/promises');
const path = require('node:path');
const { Op } = require('sequelize');
const sequelize = require('../db/conn');
const {
    ImportacaoLote, ImportacaoItem, Produto, ItemPedido, MovimentacaoEstoque, MapaCategoriaErp, MapaFabricante,
    SincronizacaoLog, Usuario
} = require('../models');
const { ErroApi } = require('../lib/erros');
const logger = require('../lib/logger');
const { PASTA_UPLOADS, caminhoDoUpload, removerArquivo, nomeDeUpload } = require('../lib/uploads');
const { executarComTrava } = require('../lib/travaMysql');
const { formatoDoNome } = require('../lib/planilha');
const { importarCatalogo, CAMPOS_CATALOGO } = require('./importadorCatalogo');
const { TRAVA_IMPORTACAO } = require('./sincronizacao');
const { analisarFotos, aplicarFotos, limparFotosSubstituidas } = require('./fotosImportacao');
const { registrarAuditoria } = require('./auditoria');

/**
 * Importação completa em etapas: enviar (planilha + ZIP de fotos) -> PRÉVIA (nada do catálogo é gravado) -> resolver
 * pendências (mapas, nomes) e reanalisar -> confirmar (em segundo plano, com progresso) -> desfazer (só a última).
 * Reaproveita o importador de catálogo (servicos/importadorCatalogo.js): a prévia é a mesma importação em modo simulação,
 * então as regras são as mesmas da confirmação e do fluxo antigo (POST /produtos/importar e jobs de pasta).
 * Os arquivos ficam em UPLOADS_DIR/.importacoes_tmp/<id>/ (pasta oculta: nunca é servida nem entra no backup das fotos)
 * até o lote ser concluído, cancelado ou expirar (24 h, job limpeza-importacoes).
 */
const PASTA_IMPORTACOES = path.join(PASTA_UPLOADS, '.importacoes_tmp');
const LIMITE_PLANILHA_BYTES = 10 * 1024 * 1024;
const LIMITE_ZIP_BYTES = 200 * 1024 * 1024;
const VALIDADE_PREVIA_MS = 24 * 60 * 60 * 1000;
const LIMITE_PROCESSANDO_MS = 6 * 60 * 60 * 1000;
const FILTROS_LINHAS = ['todas', 'novos', 'atualizados', 'erros', 'nome_pendente', 'sem_foto'];
const ACAO_DO_FILTRO = { novos: 'criar', atualizados: 'atualizar', erros: 'erro' };

const pastaDoLote = (id) => path.join(PASTA_IMPORTACOES, String(id));
const caminhoPlanilha = (lote) => path.join(pastaDoLote(lote.id_importacao), `planilha.${lote.opcoes.formato}`);
const caminhoZip = (lote) => (lote.arquivo_zip ? path.join(pastaDoLote(lote.id_importacao), 'fotos.zip') : null);

// Processamentos em segundo plano ainda rodando (os testes aguardam por aqui).
const emAndamento = new Set();

async function removerPastaDoLote(id) {
    await fs.rm(pastaDoLote(id), { recursive: true, force: true });
}

async function comTrava(funcao, esperaSegundos = 15) {
    const { executado, resultado } = await executarComTrava(TRAVA_IMPORTACAO, funcao, { esperaSegundos });
    if (!executado) {
        throw new ErroApi(409, 'IMPORTACAO_EM_ANDAMENTO', 'Outra importação está em andamento. Tente novamente em instantes.');
    }
    return resultado;
}

const nomesDefinidos = (lote) => new Map(Object.entries((lote.opcoes && lote.opcoes.nomes) || {}).map(([linha, nome]) => [Number(linha), nome]));

// Linha da prévia no formato do contrato (o importador traz alguns campos internos a mais).
function apresentarLinha(detalhe) {
    return {
        linha: detalhe.linha,
        sku: detalhe.sku,
        codigo_barras: detalhe.codigo_barras,
        nome_erp: detalhe.nome_erp,
        nome_gerado: detalhe.nome_gerado,
        nome_definido: Boolean(detalhe.nome_definido),
        abreviacoes_pendentes: detalhe.abreviacoes_pendentes || [],
        categoria_erp: detalhe.categoria_erp,
        fabricante_erp: detalhe.fabricante_erp,
        categoria_final: detalhe.categoria_final,
        subcategoria_final: detalhe.subcategoria_final,
        marca_final: detalhe.marca_final,
        origem_marca: detalhe.origem_marca,
        origem_categoria: detalhe.origem_categoria,
        foto: detalhe.foto,
        acao: detalhe.acao,
        erros: detalhe.erros || []
    };
}

function pendenciasDeAbreviacoes(linhas) {
    const mapa = new Map();
    for (const linha of linhas) {
        if (linha.acao === 'erro') continue;
        for (const palavra of linha.abreviacoes_pendentes) {
            const atual = mapa.get(palavra) || { palavra, quantidade: 0, exemplos: [] };
            atual.quantidade += 1;
            if (atual.exemplos.length < 3 && linha.nome_erp && !atual.exemplos.includes(linha.nome_erp)) atual.exemplos.push(linha.nome_erp);
            mapa.set(palavra, atual);
        }
    }
    return [...mapa.values()].sort((a, b) => b.quantidade - a.quantidade || a.palavra.localeCompare(b.palavra));
}

/**
 * Analisa (ou reanalisa) a prévia com os mapas e abreviações ATUAIS. Nada do catálogo é gravado (a importação roda em
 * modo simulação e é desfeita); só as entradas pendentes dos mapas ficam registradas.
 */
async function analisar(lote) {
    const opcoes = { ...lote.opcoes };
    const buffer = await fs.readFile(caminhoPlanilha(lote));
    const relatorio = await comTrava(() => importarCatalogo(buffer, {
        formato: opcoes.formato,
        simular: true,
        coletarLinhas: true,
        categoriaComo: opcoes.categoria_como || undefined,
        nomesPorLinha: nomesDefinidos(lote),
        limiteBytes: LIMITE_PLANILHA_BYTES,
        geradoEmPadrao: new Date(),
        origem: `importação completa #${lote.id_importacao} (prévia)`
    }));
    const linhas = relatorio.linhas_detalhe;
    const fotos = await analisarFotos({ caminhoZip: caminhoZip(lote), linhas, substituir: Boolean(opcoes.substituir_fotos) });
    const apresentadas = linhas.map(apresentarLinha);
    const { exemplos, aplicadas, falhas, ...resumoFotos } = fotos;
    const resumo = {
        linhas: relatorio.linhas,
        novos: relatorio.criados,
        atualizados: relatorio.atualizados,
        inalterados: relatorio.inalterados,
        com_erro: relatorio.com_erro,
        renomeados_por_sku_antigo: relatorio.skus_trocados,
        produtos_sem_estoque_inicial: relatorio.produtos_sem_estoque_inicial,
        categorias_criadas: relatorio.categorias_criadas,
        marcas_criadas: relatorio.marcas_criadas,
        marcas_criadas_nomes: relatorio.marcas_criadas_nomes,
        origem_marca: relatorio.origem_marca,
        fotos: resumoFotos
    };
    const avisos = [...relatorio.avisos];
    if (exemplos.sem_produto.length > 0) avisos.push(`Fotos sem produto: ${exemplos.sem_produto.slice(0, 20).join(', ')}.`);
    if (exemplos.formato_invalido.length > 0) avisos.push(`Fotos com formato inválido (use JPG, PNG ou WEBP até 5 MB): ${exemplos.formato_invalido.slice(0, 20).join(', ')}.`);
    if (exemplos.duplicadas.length > 0) avisos.push(`Fotos repetidas para o mesmo produto (vale a primeira): ${exemplos.duplicadas.slice(0, 20).join(', ')}.`);
    await lote.update({
        interpretacao_categoria: relatorio.interpretacao_categoria,
        colunas: {
            reconhecidas: relatorio.colunas_reconhecidas,
            ignoradas: relatorio.colunas_ignoradas,
            mapeadas: relatorio.colunas_mapeadas,
            estatistica_categoria: relatorio.estatistica_categoria
        },
        resumo,
        pendencias: {
            categorias_erp: relatorio.pendencias_mapa.categorias,
            fabricantes: relatorio.pendencias_mapa.fabricantes,
            abreviacoes: pendenciasDeAbreviacoes(apresentadas)
        },
        erros: relatorio.erros,
        avisos,
        analise: apresentadas,
        progresso: { etapa: null, feito: 0, total: 0 }
    });
    return lote;
}

/**
 * Cria a prévia a partir dos arquivos recebidos (em disco). planilha/zip: { caminho, nome }.
 * Arquivo ilegível ou sem coluna de SKU: 422 e nada fica gravado.
 */
async function criarPrevia({ planilha, zip, substituirFotos = false, categoriaComo, usuario }) {
    const formato = formatoDoNome(planilha.nome);
    const lote = await ImportacaoLote.create({
        id_usuario: usuario.id,
        status: 'previa',
        arquivo_planilha: path.basename(planilha.nome).slice(0, 255),
        arquivo_zip: zip ? path.basename(zip.nome).slice(0, 255) : null,
        opcoes: { formato, substituir_fotos: substituirFotos, categoria_como: categoriaComo || null, nomes: {}, carga_completa: false }
    });
    try {
        await fs.mkdir(pastaDoLote(lote.id_importacao), { recursive: true });
        await fs.rename(planilha.caminho, caminhoPlanilha(lote));
        if (zip) await fs.rename(zip.caminho, caminhoZip(lote));
        await analisar(lote);
    } catch (erro) {
        await removerPastaDoLote(lote.id_importacao);
        await lote.destroy();
        throw erro;
    }
    await registrarAuditoria({
        usuario,
        acao: 'importacao.previa',
        entidade: 'importacao',
        idEntidade: lote.id_importacao,
        detalhe: { planilha: lote.arquivo_planilha, zip: lote.arquivo_zip, linhas: lote.resumo.linhas }
    });
    return lote;
}

async function buscarLote(id) {
    const lote = await ImportacaoLote.findByPk(Number(id) || 0);
    if (!lote) throw new ErroApi(404, 'NAO_ENCONTRADO', 'Importação não encontrada.');
    return lote;
}

function exigirPrevia(lote) {
    if (lote.status !== 'previa') {
        throw new ErroApi(409, 'STATUS_INVALIDO', `Só é possível fazer isso numa prévia; esta importação está "${lote.status}".`,
            { status_atual: lote.status });
    }
}

/**
 * Por que o lote não pode ser desfeito (ou null se pode): só o ÚLTIMO lote concluído, ainda não desfeito, sem outra
 * importação de catálogo concluída depois dele.
 */
async function motivoNaoPodeDesfazer(lote) {
    if (lote.status === 'desfeita') return 'Esta importação já foi desfeita.';
    if (lote.status !== 'concluida') return 'Só uma importação concluída pode ser desfeita.';
    const posterior = await ImportacaoLote.findOne({
        where: { status: { [Op.in]: ['concluida', 'desfeita', 'processando'] }, id_importacao: { [Op.ne]: lote.id_importacao },
            // concluido_em tem precisão de segundos: no mesmo segundo, desempata pelo id.
            [Op.or]: [
                { concluido_em: { [Op.gt]: lote.concluido_em } },
                { concluido_em: lote.concluido_em, id_importacao: { [Op.gt]: lote.id_importacao } },
                { status: 'processando' }
            ] }
    });
    // Intencional: o desfazer volta UM passo. Depois de desfazer a última, a anterior não vira "desfazível"
    // (cada lote guarda o catálogo de antes dele; voltar dois passos encadearia restaurações sobre edições feitas
    // entre as importações). Para voltar mais, importe de novo a planilha anterior.
    if (posterior && posterior.status === 'desfeita') {
        return `Só a última importação concluída pode ser desfeita, uma vez: a importação #${posterior.id_importacao}, ` +
            'feita depois desta, já foi desfeita. Para voltar mais, importe de novo a planilha desejada.';
    }
    if (posterior) return 'Só a última importação concluída pode ser desfeita.';
    const outraImportacao = await SincronizacaoLog.findOne({
        where: { simulado: false, status: { [Op.in]: ['sucesso', 'parcial'] }, finalizado_em: { [Op.gte]: lote.concluido_em } }
    });
    if (outraImportacao) return 'Houve outra importação de planilha depois desta; desfazer agora misturaria as duas.';
    return null;
}

// Pendências ainda abertas (as resolvidas depois da análise somem sem precisar reanalisar).
async function pendenciasAtuais(lote) {
    const pendencias = lote.pendencias || { categorias_erp: [], fabricantes: [], abreviacoes: [] };
    if (lote.status !== 'previa') return pendencias;
    const idsCategorias = pendencias.categorias_erp.map((item) => item.id);
    const idsFabricantes = pendencias.fabricantes.map((item) => item.id);
    const abertasCategorias = new Set(idsCategorias.length === 0 ? [] : (await MapaCategoriaErp.findAll({
        where: { id: { [Op.in]: idsCategorias }, id_categoria: null }, attributes: ['id'], raw: true
    })).map((item) => item.id));
    const abertosFabricantes = new Set(idsFabricantes.length === 0 ? [] : (await MapaFabricante.findAll({
        where: { id: { [Op.in]: idsFabricantes }, id_marca: null }, attributes: ['id'], raw: true
    })).map((item) => item.id));
    return {
        categorias_erp: pendencias.categorias_erp.filter((item) => abertasCategorias.has(item.id)),
        fabricantes: pendencias.fabricantes.filter((item) => abertosFabricantes.has(item.id)),
        abreviacoes: pendencias.abreviacoes
    };
}

// Estado do lote no formato de GET /importacoes/:id.
async function apresentarEstado(lote) {
    const colunas = lote.colunas || {};
    return {
        id_importacao: lote.id_importacao,
        status: lote.status,
        arquivo_planilha: lote.arquivo_planilha,
        arquivo_zip: lote.arquivo_zip,
        opcoes: {
            substituir_fotos: Boolean(lote.opcoes && lote.opcoes.substituir_fotos),
            categoria_como: (lote.opcoes && lote.opcoes.categoria_como) || null,
            carga_completa: Boolean(lote.opcoes && lote.opcoes.carga_completa)
        },
        criado_em: lote.criado_em,
        confirmado_em: lote.confirmado_em,
        concluido_em: lote.concluido_em,
        desfeito_em: lote.desfeito_em,
        pode_desfazer: (await motivoNaoPodeDesfazer(lote)) === null,
        interpretacao_categoria: lote.interpretacao_categoria,
        estatistica_categoria: colunas.estatistica_categoria || null,
        colunas_reconhecidas: colunas.reconhecidas || [],
        colunas_ignoradas: colunas.ignoradas || [],
        resumo: lote.resumo,
        pendencias: await pendenciasAtuais(lote),
        erros: lote.erros || [],
        avisos: lote.avisos || [],
        progresso: lote.progresso || { etapa: null, feito: 0, total: 0 },
        mensagem: lote.mensagem
    };
}

// GET /importacoes/:id/linhas: filtro e paginação sobre a análise guardada.
function listarLinhas(lote, filtro, { offset, limite }) {
    if (!FILTROS_LINHAS.includes(filtro)) {
        throw new ErroApi(400, 'FILTRO_INVALIDO', `filtro deve ser: ${FILTROS_LINHAS.join(', ')}.`);
    }
    const todas = lote.analise || [];
    let linhas = todas;
    if (ACAO_DO_FILTRO[filtro]) linhas = todas.filter((linha) => linha.acao === ACAO_DO_FILTRO[filtro]);
    else if (filtro === 'nome_pendente') linhas = todas.filter((linha) => linha.acao !== 'erro' && linha.abreviacoes_pendentes.length > 0);
    else if (filtro === 'sem_foto') linhas = todas.filter((linha) => linha.acao !== 'erro' && linha.foto === 'sem');
    return { itens: linhas.slice(offset, offset + limite), total: linhas.length };
}

// PATCH /importacoes/:id/linhas/:linha { nome }: nome de exibição daquela linha (vale na confirmação).
async function definirNomeLinha(lote, numeroLinha, nome) {
    exigirPrevia(lote);
    const analise = [...(lote.analise || [])];
    const indice = analise.findIndex((linha) => linha.linha === Number(numeroLinha));
    if (indice < 0) throw new ErroApi(404, 'NAO_ENCONTRADO', 'Linha não encontrada nesta importação.');
    if (typeof nome !== 'string' || !nome.trim() || nome.trim().length > 150) {
        throw new ErroApi(422, 'VALIDACAO', 'O nome deve ter de 1 a 150 caracteres.', [{ campo: 'nome', mensagem: 'O nome deve ter de 1 a 150 caracteres.' }]);
    }
    if (analise[indice].acao === 'erro') {
        throw new ErroApi(409, 'LINHA_COM_ERRO', 'Esta linha tem erro e não será importada; corrija a planilha.');
    }
    const limpo = nome.trim();
    const opcoes = { ...lote.opcoes, nomes: { ...(lote.opcoes.nomes || {}), [analise[indice].linha]: limpo } };
    analise[indice] = { ...analise[indice], nome_gerado: limpo, nome_definido: true, abreviacoes_pendentes: [] };
    const pendencias = { ...lote.pendencias, abreviacoes: pendenciasDeAbreviacoes(analise) };
    await lote.update({ opcoes, analise, pendencias });
    return analise[indice];
}

async function reanalisar(lote, categoriaComo) {
    exigirPrevia(lote);
    if (categoriaComo !== undefined && categoriaComo !== null && !['erp', 'site'].includes(categoriaComo)) {
        throw new ErroApi(422, 'VALIDACAO', 'categoria_como deve ser "erp" ou "site".', [{ campo: 'categoria_como', mensagem: 'Use "erp" ou "site".' }]);
    }
    if (categoriaComo) await lote.update({ opcoes: { ...lote.opcoes, categoria_como: categoriaComo } });
    return analisar(lote);
}

async function cancelar(lote, usuario) {
    exigirPrevia(lote);
    await lote.update({ status: 'cancelada', progresso: { etapa: null, feito: 0, total: 0 } });
    await removerPastaDoLote(lote.id_importacao);
    await registrarAuditoria({ usuario, acao: 'importacao.cancelar', entidade: 'importacao', idEntidade: lote.id_importacao });
    return lote;
}

// Atualiza o progresso no banco sem pesar: no máximo a cada 25 itens ou 500 ms.
function criarProgresso(idImportacao) {
    let ultimo = 0;
    let ultimoFeito = 0;
    return (etapa, feito, total, forcar = false) => {
        const agora = Date.now();
        if (!forcar && feito - ultimoFeito < 25 && agora - ultimo < 500 && feito !== total) return;
        ultimo = agora;
        ultimoFeito = feito;
        ImportacaoLote.update({ progresso: { etapa, feito, total } }, { where: { id_importacao: idImportacao } })
            .catch((erro) => logger.warn('Não foi possível atualizar o progresso da importação.', { erro: erro.message }));
    };
}

async function processar(idImportacao, usuario) {
    const lote = await ImportacaoLote.findByPk(idImportacao);
    const progresso = criarProgresso(idImportacao);
    try {
        const buffer = await fs.readFile(caminhoPlanilha(lote));
        const relatorio = await importarCatalogo(buffer, {
            formato: lote.opcoes.formato,
            categoriaComo: ['erp', 'site'].includes(lote.interpretacao_categoria) ? lote.interpretacao_categoria : undefined,
            nomesPorLinha: nomesDefinidos(lote),
            desativarAusentes: Boolean(lote.opcoes.carga_completa),
            registrarItens: true,
            limiteBytes: LIMITE_PLANILHA_BYTES,
            geradoEmPadrao: new Date(),
            idUsuario: usuario.id,
            origem: `importação completa #${idImportacao}`,
            aoProgredir: (feito, total) => progresso('produtos', feito, total),
            antesDoCommit: async (transacao, parcial) => {
                if (parcial.itens.length > 0) {
                    await ImportacaoItem.bulkCreate(parcial.itens.map((item) => ({ ...item, id_importacao: idImportacao })), { transaction: transacao });
                }
            }
        });
        let fotos = null;
        if (caminhoZip(lote)) {
            const totalFotos = (lote.resumo && lote.resumo.fotos && lote.resumo.fotos.casadas) || 0;
            progresso('fotos', 0, totalFotos, true);
            const { exemplos, ...resumoFotos } = await aplicarFotos({
                caminhoZip: caminhoZip(lote),
                substituir: Boolean(lote.opcoes.substituir_fotos),
                idImportacao,
                aoProgredir: (feito) => progresso('fotos', feito, Math.max(totalFotos, feito))
            });
            fotos = resumoFotos;
        } else {
            fotos = { ...((lote.resumo && lote.resumo.fotos) || {}), aplicadas: 0 };
            fotos.produtos_sem_foto_apos = await Produto.count({ where: { ativo: true, [Op.or]: [{ imagem_url: null }, { imagem_url: '' }] } });
        }
        const resumo = {
            linhas: relatorio.linhas,
            novos: relatorio.criados,
            atualizados: relatorio.atualizados,
            inalterados: relatorio.inalterados,
            com_erro: relatorio.com_erro,
            desativados: relatorio.desativados,
            renomeados_por_sku_antigo: relatorio.skus_trocados,
            produtos_sem_estoque_inicial: relatorio.produtos_sem_estoque_inicial,
            categorias_criadas: relatorio.categorias_criadas,
            marcas_criadas: relatorio.marcas_criadas,
            marcas_criadas_nomes: relatorio.marcas_criadas_nomes,
            origem_marca: relatorio.origem_marca,
            movimentacoes_estoque: relatorio.movimentacoes_estoque,
            fotos
        };
        const total = relatorio.linhas;
        await lote.update({
            status: 'concluida',
            concluido_em: new Date(),
            resumo,
            erros: relatorio.erros,
            avisos: relatorio.avisos,
            progresso: { etapa: null, feito: total, total }
        });
        // Os lotes anteriores deixam de poder ser desfeitos: as fotos que eles substituíram podem ser apagadas.
        const anteriores = (await ImportacaoLote.findAll({
            where: { status: 'concluida', id_importacao: { [Op.ne]: idImportacao } }, attributes: ['id_importacao'], raw: true
        })).map((item) => item.id_importacao);
        await limparFotosSubstituidas(anteriores);
        await registrarAuditoria({
            usuario,
            acao: 'importacao.concluir',
            entidade: 'importacao',
            idEntidade: idImportacao,
            detalhe: { novos: resumo.novos, atualizados: resumo.atualizados, com_erro: resumo.com_erro, fotos: fotos.aplicadas || 0 }
        });
    } catch (erro) {
        logger.error('Falha na importação completa.', { erro, id_importacao: idImportacao });
        await lote.update({
            status: 'falha',
            mensagem: (erro instanceof ErroApi ? erro.message : 'Erro interno na importação. Veja o log do servidor.').slice(0, 500),
            progresso: { ...(lote.progresso || {}), etapa: null }
        }).catch(() => {});
    } finally {
        await removerPastaDoLote(idImportacao);
    }
}

/**
 * POST /importacoes/:id/confirmar: segura a trava das importações e devolve assim que o processamento começou
 * (o resto roda em segundo plano, com progresso). Outra importação rodando: 409 IMPORTACAO_EM_ANDAMENTO.
 */
async function confirmar(lote, { cargaCompleta = false }, usuario) {
    exigirPrevia(lote);
    if (lote.interpretacao_categoria === 'ambigua') {
        throw new ErroApi(422, 'CATEGORIA_AMBIGUA',
            'Escolha como ler a coluna CATEGORIA (do ERP ou do site) e reanalise antes de confirmar.');
    }
    const idImportacao = lote.id_importacao;
    const inicio = await new Promise((resolve) => {
        let sinalizado = false;
        const sinalizar = (valor) => {
            if (!sinalizado) {
                sinalizado = true;
                resolve(valor);
            }
        };
        const tarefa = executarComTrava(TRAVA_IMPORTACAO, async () => {
            const [alterados] = await ImportacaoLote.update({
                status: 'processando',
                confirmado_em: new Date(),
                opcoes: { ...lote.opcoes, carga_completa: Boolean(cargaCompleta) },
                progresso: { etapa: 'produtos', feito: 0, total: (lote.resumo && lote.resumo.linhas) || 0 }
            }, { where: { id_importacao: idImportacao, status: 'previa' } });
            if (!alterados) {
                sinalizar('status');
                return;
            }
            await registrarAuditoria({
                usuario, acao: 'importacao.confirmar', entidade: 'importacao', idEntidade: idImportacao,
                detalhe: { carga_completa: Boolean(cargaCompleta) }
            });
            sinalizar('ok');
            await processar(idImportacao, usuario);
        }).then(({ executado }) => {
            if (!executado) sinalizar('ocupado');
        }).catch((erro) => {
            logger.error('Falha ao iniciar a importação completa.', { erro, id_importacao: idImportacao });
            sinalizar('erro');
        }).finally(() => emAndamento.delete(tarefa));
        emAndamento.add(tarefa);
    });
    if (inicio === 'ocupado') {
        throw new ErroApi(409, 'IMPORTACAO_EM_ANDAMENTO', 'Outra importação está em andamento. Tente novamente em instantes.');
    }
    if (inicio === 'status') {
        throw new ErroApi(409, 'STATUS_INVALIDO', 'Esta importação não está mais em prévia.');
    }
    if (inicio === 'erro') throw new ErroApi(500, 'ERRO_INTERNO', 'Não foi possível iniciar a importação.');
    return ImportacaoLote.findByPk(idImportacao);
}

/**
 * POST /importacoes/:id/desfazer: volta o CATÁLOGO ao estado anterior ao lote. Restaura só os campos de catálogo dos
 * produtos alterados, remove os produtos criados (o que já tem pedido é só desativado) e apaga as fotos do lote.
 * NUNCA altera a quantidade em estoque nem pedidos.
 */
async function desfazer(lote, usuario) {
    return comTrava(async () => {
        await lote.reload();
        const motivo = await motivoNaoPodeDesfazer(lote);
        if (motivo) throw new ErroApi(409, 'NAO_PODE_DESFAZER', motivo, { motivo });
        const itens = await ImportacaoItem.findAll({ where: { id_importacao: lote.id_importacao }, order: [['id', 'DESC']] });
        const resultado = { restaurados: 0, removidos: 0, desativados_com_pedido: [], avisos: [] };
        const arquivosParaApagar = [];
        await sequelize.transaction(async (transacao) => {
            for (const item of itens.filter((i) => i.acao === 'atualizado')) {
                const produto = item.id_produto && await Produto.findByPk(item.id_produto, { transaction: transacao, lock: transacao.LOCK.UPDATE });
                if (!produto || !item.antes) continue;
                const valores = Object.fromEntries(CAMPOS_CATALOGO.filter((campo) => campo in item.antes).map((campo) => [campo, item.antes[campo]]));
                if (valores.codigo_barras) {
                    const outro = await Produto.findOne({ where: { codigo_barras: valores.codigo_barras, id_produto: { [Op.ne]: produto.id_produto } }, transaction: transacao });
                    if (outro) {
                        delete valores.codigo_barras;
                        resultado.avisos.push(`O código de barras antigo do produto ${produto.sku} hoje está no produto ${outro.sku}; não foi restaurado.`);
                    }
                }
                if (valores.sku && valores.sku !== produto.sku) {
                    const outro = await Produto.findOne({ where: { sku: valores.sku, id_produto: { [Op.ne]: produto.id_produto } }, transaction: transacao });
                    if (outro) {
                        delete valores.sku;
                        resultado.avisos.push(`O SKU antigo ${item.antes.sku} hoje é de outro produto; o produto ${produto.sku} manteve o SKU.`);
                    }
                }
                await produto.update(valores, { transaction: transacao });
                resultado.restaurados += 1;
            }
            for (const item of itens.filter((i) => i.acao === 'criado')) {
                const produto = item.id_produto && await Produto.findByPk(item.id_produto, { transaction: transacao, lock: transacao.LOCK.UPDATE });
                if (!produto) continue;
                if (await ItemPedido.count({ where: { id_produto: produto.id_produto }, transaction: transacao }) > 0) {
                    await produto.update({ ativo: false }, { transaction: transacao });
                    resultado.desativados_com_pedido.push(produto.sku);
                    continue;
                }
                if (nomeDeUpload(produto.imagem_url)) arquivosParaApagar.push(produto.imagem_url);
                await MovimentacaoEstoque.destroy({ where: { id_produto: produto.id_produto }, transaction: transacao });
                await produto.destroy({ transaction: transacao });
                resultado.removidos += 1;
            }
            await lote.update({ status: 'desfeita', desfeito_em: new Date() }, { transaction: transacao });
        });
        // Fotos gravadas pelo lote que nenhum produto usa mais.
        for (const url of [...new Set([...itens.filter((i) => i.foto_adicionada && i.imagem_nova).map((i) => i.imagem_nova), ...arquivosParaApagar])]) {
            if (await Produto.count({ where: { imagem_url: url } }) === 0) await removerArquivo(caminhoDoUpload(nomeDeUpload(url)));
        }
        if (resultado.desativados_com_pedido.length > 0) {
            resultado.avisos.push(`Produtos criados pelo lote que já têm pedido foram só desativados: ${resultado.desativados_com_pedido.join(', ')}.`);
        }
        await registrarAuditoria({
            usuario,
            acao: 'importacao.desfazer',
            entidade: 'importacao',
            idEntidade: lote.id_importacao,
            detalhe: { restaurados: resultado.restaurados, removidos: resultado.removidos, desativados: resultado.desativados_com_pedido.length }
        });
        return resultado;
    });
}

// GET /importacoes: histórico dos lotes.
async function listarLotes({ offset, limite }) {
    const { rows, count } = await ImportacaoLote.findAndCountAll({
        attributes: { exclude: ['analise', 'erros', 'avisos', 'pendencias', 'colunas'] },
        include: [{ model: Usuario, as: 'usuario', attributes: ['id_usuario', 'nome'] }],
        order: [['criado_em', 'DESC'], ['id_importacao', 'DESC']],
        limit: limite,
        offset
    });
    const importacoes = [];
    for (const lote of rows) {
        importacoes.push({
            id_importacao: lote.id_importacao,
            status: lote.status,
            arquivo_planilha: lote.arquivo_planilha,
            arquivo_zip: lote.arquivo_zip,
            usuario: lote.usuario ? { id_usuario: lote.usuario.id_usuario, nome: lote.usuario.nome } : null,
            criado_em: lote.criado_em,
            confirmado_em: lote.confirmado_em,
            concluido_em: lote.concluido_em,
            desfeito_em: lote.desfeito_em,
            pode_desfazer: lote.status === 'concluida' ? (await motivoNaoPodeDesfazer(lote)) === null : false,
            resumo: lote.resumo,
            progresso: lote.progresso,
            mensagem: lote.mensagem
        });
    }
    return { importacoes, total: count };
}

// CSV (BOM + ";") com os erros e avisos do lote.
function montarRelatorioCsv(lote) {
    const campo = (valor) => {
        const texto = valor === null || valor === undefined ? '' : String(valor);
        return /[";\n\r]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
    };
    const linhas = [['tipo', 'linha', 'sku', 'campo', 'mensagem']];
    for (const erro of lote.erros || []) linhas.push(['erro', erro.linha, erro.sku, erro.campo, erro.mensagem]);
    for (const aviso of lote.avisos || []) linhas.push(['aviso', '', '', '', aviso]);
    return `﻿${linhas.map((linha) => linha.map(campo).join(';')).join('\r\n')}\r\n`;
}

/**
 * Job limpeza-importacoes: prévias com mais de 24 h viram "cancelada" (e os arquivos são apagados); lotes
 * "processando" há mais de 6 h (a API caiu no meio) viram "falha"; pastas temporárias sem lote ativo são apagadas.
 */
async function limparImportacoes({ agora = Date.now() } = {}) {
    const expiradas = await ImportacaoLote.findAll({
        where: { status: 'previa', criado_em: { [Op.lt]: new Date(agora - VALIDADE_PREVIA_MS) } }, attributes: ['id_importacao']
    });
    for (const lote of expiradas) {
        await ImportacaoLote.update({ status: 'cancelada', mensagem: 'Prévia expirada (mais de 24 horas sem confirmação).' },
            { where: { id_importacao: lote.id_importacao, status: 'previa' } });
        await removerPastaDoLote(lote.id_importacao);
    }
    const [interrompidas] = await ImportacaoLote.update(
        { status: 'falha', mensagem: 'A importação foi interrompida (a API reiniciou durante o processamento).' },
        { where: { status: 'processando', confirmado_em: { [Op.lt]: new Date(agora - LIMITE_PROCESSANDO_MS) } } }
    );
    let pastasRemovidas = 0;
    let pastas = [];
    try {
        pastas = await fs.readdir(PASTA_IMPORTACOES, { withFileTypes: true });
    } catch {
        pastas = [];
    }
    const ativos = new Set((await ImportacaoLote.findAll({
        where: { status: { [Op.in]: ['previa', 'processando'] } }, attributes: ['id_importacao'], raw: true
    })).map((lote) => String(lote.id_importacao)));
    for (const pasta of pastas) {
        if (!pasta.isDirectory()) continue;
        const caminho = path.join(PASTA_IMPORTACOES, pasta.name);
        if (pasta.name === '.recebendo') {
            // Uploads interrompidos: arquivos com mais de 24 h.
            for (const arquivo of await fs.readdir(caminho).catch(() => [])) {
                const { mtimeMs } = await fs.stat(path.join(caminho, arquivo)).catch(() => ({ mtimeMs: agora }));
                if (agora - mtimeMs > VALIDADE_PREVIA_MS) await fs.rm(path.join(caminho, arquivo), { force: true });
            }
            continue;
        }
        if (!ativos.has(pasta.name)) {
            await fs.rm(caminho, { recursive: true, force: true });
            pastasRemovidas += 1;
        }
    }
    return { previas_expiradas: expiradas.length, interrompidas, pastas_removidas: pastasRemovidas };
}

// Para os testes: espera os processamentos em segundo plano terminarem.
async function aguardarProcessamentos() {
    while (emAndamento.size > 0) await Promise.allSettled([...emAndamento]);
}

module.exports = {
    PASTA_IMPORTACOES, LIMITE_PLANILHA_BYTES, LIMITE_ZIP_BYTES, FILTROS_LINHAS,
    criarPrevia, buscarLote, apresentarEstado, listarLinhas, definirNomeLinha, reanalisar, cancelar, confirmar,
    desfazer, listarLotes, montarRelatorioCsv, limparImportacoes, motivoNaoPodeDesfazer, aguardarProcessamentos
};
