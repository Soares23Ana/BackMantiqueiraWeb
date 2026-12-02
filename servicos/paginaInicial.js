// Página inicial editável pela equipe: blocos do CMS de chave "home.*", com conteúdo em JSON validado.
// Só texto puro (sem HTML), com limites por campo; imagens só do próprio upload (POST /cms/imagens).
const fs = require('node:fs/promises');
const { Op } = require('sequelize');
const { BlocoCms, Marca, Produto } = require('../models');
const { ErroApi } = require('../lib/erros');
const { caminhoDoUpload, nomeDeUpload } = require('../lib/uploads');
const { validarDestino, resolverDestinos } = require('./destinos');

const PREFIXO_HOME = 'home.';
const MAXIMO_IMAGENS = 3;
const MAXIMO_BENEFICIOS = 3;
// Imagens da página inicial: só JPG, PNG e WEBP enviados por POST /cms/imagens.
const EXTENSOES_IMAGEM = /\.(?:jpg|png|webp)$/;
// HTML não é aceito: qualquer "<" ou ">" recusa o texto (o front exibe como texto puro, nunca como HTML).
const TEM_HTML = /[<>]/;
// Caracteres de controle (exceto quebra de linha e tabulação nos textos longos).
const CONTROLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

// Campos de texto de cada chave: [nome, limite, obrigatório, aceita quebra de linha].
const DEFINICOES = {
    'home.abertura': {
        textos: [['titulo', 90, true, false], ['subtitulo', 220, false, true], ['botao_texto', 30, false, false]],
        imagens: true,
        botao: true
    },
    'home.faixa': {
        textos: [['titulo', 90, true, false]],
        imagens: true
    },
    'home.beneficios': {
        itens: { maximo: MAXIMO_BENEFICIOS, textos: [['titulo', 40, true, false], ['texto', 120, false, true]] }
    },
    // Vitrine de marcas: validada por validarMarcas (marca existente, cor da lista ou #RRGGBB, imagem própria ou da marca).
    'home.marcas': { marcas: true }
};
const MAXIMO_MARCAS = 12;
const CORES_MARCA = ['azul-escuro', 'azul', 'vermelho', 'verde', 'roxo', 'grafite'];
// Além dos nomes, a cor do painel de marca aceita um código hexadecimal #RRGGBB (guardado em minúsculas).
const COR_HEX = /^#[0-9a-fA-F]{6}$/;
const MENSAGEM_COR = 'cor deve ser um dos nomes da lista ou um código #RRGGBB';

// Devolve a cor normalizada (nome da lista como veio; #RRGGBB em minúsculas) ou null se não vale.
function lerCorMarca(valor) {
    if (CORES_MARCA.includes(valor)) return valor;
    if (typeof valor === 'string' && COR_HEX.test(valor)) return valor.toLowerCase();
    return null;
}
const TEXTO_MARCA = ['texto', 140, false, true];
const CHAVES_HOME = Object.keys(DEFINICOES);

const ehChaveHome = (chave) => typeof chave === 'string' && chave.startsWith(PREFIXO_HOME);

function erro(erros, campo, mensagem) {
    erros.push({ campo, mensagem });
}

// Valida um texto puro: string, sem HTML, sem caracteres de controle, dentro do limite. Devolve o texto aparado ou null.
function lerTexto(valor, campo, [, limite, obrigatorio, multilinha], erros) {
    if (valor === undefined || valor === null || (typeof valor === 'string' && !valor.trim())) {
        if (obrigatorio) erro(erros, campo, `${campo} é obrigatório (até ${limite} caracteres).`);
        return null;
    }
    if (typeof valor !== 'string') {
        erro(erros, campo, `${campo} deve ser um texto.`);
        return null;
    }
    const texto = valor.trim();
    if (TEM_HTML.test(texto)) {
        erro(erros, campo, `${campo}: use só texto, sem HTML (os caracteres < e > não são aceitos).`);
        return null;
    }
    if (CONTROLE.test(texto) || (!multilinha && /[\r\n\t]/.test(texto))) {
        erro(erros, campo, `${campo}: ${multilinha ? 'caracteres inválidos no texto' : 'o texto deve ter uma linha só'}.`);
        return null;
    }
    if (texto.length > limite) {
        erro(erros, campo, `${campo} deve ter no máximo ${limite} caracteres.`);
        return null;
    }
    return texto;
}

function verificarCampos(objeto, permitidos, prefixo, erros) {
    for (const campo of Object.keys(objeto)) {
        if (!permitidos.includes(campo)) erro(erros, `${prefixo}${campo}`, `Campo não permitido: ${prefixo}${campo}.`);
    }
}

const ehObjeto = (valor) => valor !== null && typeof valor === 'object' && !Array.isArray(valor);

// Imagens: lista de até 3 URLs do próprio upload (/arquivos/uploads/<uuid>.jpg|png|webp), sem repetir, que existam.
async function lerImagens(valor, campo, erros) {
    if (valor === undefined || valor === null) return [];
    if (!Array.isArray(valor)) {
        erro(erros, campo, `${campo} deve ser uma lista de URLs.`);
        return [];
    }
    if (valor.length > MAXIMO_IMAGENS) {
        erro(erros, campo, `No máximo ${MAXIMO_IMAGENS} imagens.`);
        return [];
    }
    const imagens = [];
    for (const [indice, url] of valor.entries()) {
        if (typeof url === 'string' && imagens.includes(url.trim())) {
            erro(erros, `${campo}[${indice}]`, 'Imagem repetida.');
            continue;
        }
        const problema = await problemaDoUpload(url);
        if (problema) {
            erro(erros, `${campo}[${indice}]`, problema);
            continue;
        }
        imagens.push(url.trim());
    }
    return imagens;
}

// Confere se a URL é de uma imagem do próprio upload que existe. Devolve a mensagem de erro, ou null se estiver certa.
async function problemaDoUpload(url) {
    const nome = typeof url === 'string' ? nomeDeUpload(url.trim()) : null;
    if (!nome || !EXTENSOES_IMAGEM.test(nome)) {
        return 'Use uma imagem enviada por POST /cms/imagens (JPG, PNG ou WEBP); links de outros sites não são aceitos.';
    }
    try {
        await fs.access(caminhoDoUpload(nome));
    } catch {
        return 'Imagem não encontrada: envie de novo por POST /cms/imagens.';
    }
    return null;
}

/**
 * home.marcas: itens (1 a 12, na ordem enviada) de { marca_slug, texto?, cor, imagem?, ativo? }.
 * marca_slug de uma marca ativa (as de GET /marcas), sem repetir; cor da lista ou #RRGGBB; imagem do próprio upload ou a foto
 * de um produto da própria marca. Devolve os itens normalizados (com id_marca, para resolver a marca na leitura).
 */
async function validarMarcas(itens, prefixo, erros) {
    if (!Array.isArray(itens) || itens.length === 0 || itens.length > MAXIMO_MARCAS) {
        erro(erros, `${prefixo}itens`, `itens deve ser uma lista de 1 a ${MAXIMO_MARCAS} marcas.`);
        return [];
    }
    const slugs = [...new Set(itens.filter((item) => ehObjeto(item) && typeof item.marca_slug === 'string').map((item) => item.marca_slug.trim()))];
    const marcas = new Map((slugs.length ? await Marca.findAll({ where: { slug: { [Op.in]: slugs }, ativo: true }, attributes: ['id_marca', 'slug'] }) : [])
        .map((marca) => [marca.slug, marca]));
    const vistos = new Set();
    const resultado = [];
    for (const [indice, item] of itens.entries()) {
        const caminho = `${prefixo}itens[${indice}].`;
        if (!ehObjeto(item)) {
            erro(erros, `${prefixo}itens[${indice}]`, 'Cada marca deve ser um objeto { marca_slug, texto, cor, imagem, ativo }.');
            continue;
        }
        verificarCampos(item, ['marca_slug', 'texto', 'cor', 'imagem', 'ativo'], caminho, erros);
        const slug = typeof item.marca_slug === 'string' ? item.marca_slug.trim() : '';
        const marca = marcas.get(slug);
        if (!slug) {
            erro(erros, `${caminho}marca_slug`, 'marca_slug é obrigatório (o slug de uma marca de GET /marcas).');
        } else if (!marca) {
            erro(erros, `${caminho}marca_slug`, `Marca não encontrada (ou inativa): ${slug}.`);
        } else if (vistos.has(slug)) {
            erro(erros, `${caminho}marca_slug`, `Marca repetida: ${slug}.`);
        }
        vistos.add(slug);
        const texto = lerTexto(item.texto, `${caminho}texto`, TEXTO_MARCA, erros);
        const cor = lerCorMarca(item.cor);
        if (cor === null) erro(erros, `${caminho}cor`, MENSAGEM_COR);
        if (item.ativo !== undefined && typeof item.ativo !== 'boolean') {
            erro(erros, `${caminho}ativo`, 'O campo ativo deve ser true ou false.');
        }
        let imagem = null;
        if (item.imagem !== undefined && item.imagem !== null && item.imagem !== '') {
            imagem = typeof item.imagem === 'string' ? item.imagem.trim() : null;
            // Foto de um produto da própria marca (o mesmo endereço gravado no produto) ou imagem do próprio upload.
            const daMarca = imagem && marca && await Produto.count({ where: { id_marca: marca.id_marca, imagem_url: imagem } }) > 0;
            if (!daMarca) {
                const problema = await problemaDoUpload(imagem);
                if (problema) erro(erros, `${caminho}imagem`, `${problema} Também vale a foto de um produto da própria marca.`);
            }
        }
        resultado.push({ marca_slug: slug, id_marca: marca ? marca.id_marca : null, texto, cor: cor ?? item.cor, imagem, ativo: item.ativo ?? true });
    }
    return resultado;
}

/**
 * Valida o conteúdo de uma chave home.* e devolve o objeto normalizado (o que é gravado em dados).
 * Erros: 422 VALIDACAO com detalhes por campo (campos com o caminho, ex.: conteudo.itens[1].titulo).
 */
async function validarConteudoHome(chave, conteudo) {
    const definicao = DEFINICOES[chave];
    const erros = [];
    if (!ehObjeto(conteudo)) {
        throw new ErroApi(422, 'VALIDACAO', 'conteudo deve ser um objeto JSON.', [{ campo: 'conteudo', mensagem: 'conteudo deve ser um objeto JSON.' }]);
    }
    const prefixo = 'conteudo.';
    const permitidos = [
        ...(definicao.textos || []).map(([nome]) => nome),
        ...(definicao.imagens ? ['imagens'] : []),
        ...(definicao.botao ? ['botao_destino'] : []),
        ...(definicao.itens || definicao.marcas ? ['itens'] : [])
    ];
    verificarCampos(conteudo, permitidos, prefixo, erros);
    const resultado = {};
    for (const regra of definicao.textos || []) {
        resultado[regra[0]] = lerTexto(conteudo[regra[0]], `${prefixo}${regra[0]}`, regra, erros);
    }
    if (definicao.imagens) resultado.imagens = await lerImagens(conteudo.imagens, `${prefixo}imagens`, erros);
    if (definicao.botao) {
        const bruto = conteudo.botao_destino;
        let destino = { tipo_destino: 'nenhum', id_destino: null, link: null };
        if (bruto !== undefined && bruto !== null) {
            if (!ehObjeto(bruto)) {
                erro(erros, `${prefixo}botao_destino`, 'botao_destino deve ser um objeto { tipo_destino, id_destino?, link? }.');
            } else {
                const errosDestino = [];
                verificarCampos(bruto, ['tipo_destino', 'id_destino', 'link'], `${prefixo}botao_destino.`, erros);
                const lido = await validarDestino({ tipo_destino: bruto.tipo_destino ?? 'nenhum', id_destino: bruto.id_destino, link: bruto.link }, errosDestino);
                for (const item of errosDestino) erro(erros, `${prefixo}botao_destino.${item.campo}`, item.mensagem);
                if (lido) destino = lido;
            }
        }
        // O botão só aparece completo: texto e destino juntos.
        const temTexto = Boolean(resultado.botao_texto);
        const temDestino = destino.tipo_destino !== 'nenhum';
        if (temTexto !== temDestino && !erros.some((item) => item.campo.startsWith(`${prefixo}botao`))) {
            erro(erros, temTexto ? `${prefixo}botao_destino` : `${prefixo}botao_texto`, 'O botão precisa de texto e destino juntos (ou nenhum dos dois).');
        }
        resultado.botao_destino = destino;
    }
    if (definicao.itens) {
        const { maximo, textos } = definicao.itens;
        const itens = conteudo.itens;
        resultado.itens = [];
        if (!Array.isArray(itens) || itens.length === 0 || itens.length > maximo) {
            erro(erros, `${prefixo}itens`, `itens deve ser uma lista de 1 a ${maximo} benefícios.`);
        } else {
            for (const [indice, item] of itens.entries()) {
                const caminho = `${prefixo}itens[${indice}].`;
                if (!ehObjeto(item)) {
                    erro(erros, `${prefixo}itens[${indice}]`, 'Cada benefício deve ser um objeto { titulo, texto }.');
                    continue;
                }
                verificarCampos(item, textos.map(([nome]) => nome), caminho, erros);
                const lido = {};
                for (const regra of textos) lido[regra[0]] = lerTexto(item[regra[0]], `${caminho}${regra[0]}`, regra, erros);
                resultado.itens.push(lido);
            }
        }
    }
    if (definicao.marcas) resultado.itens = await validarMarcas(conteudo.itens, prefixo, erros);
    // Cor inválida no painel de marca: 400 com a mensagem da cor (os demais erros seguem em 422).
    if (erros.some((item) => item.mensagem === MENSAGEM_COR)) throw new ErroApi(400, 'VALIDACAO', MENSAGEM_COR, erros);
    if (erros.length > 0) throw new ErroApi(422, 'VALIDACAO', erros[0].mensagem, erros);
    return resultado;
}

/**
 * Conteúdo para a resposta: o destino do botão vem resolvido como nos banners ({ tipo, id, link }).
 * home.marcas: cada item traz a marca atual ({ id_marca, nome, slug }, pelo id gravado: renomear a marca não quebra).
 * Para o público (publico: true), saem os itens desligados e os de marca excluída ou inativa.
 */
async function apresentarConteudoHome(chave, dados, { publico = false } = {}) {
    const conteudo = { ...(dados || {}) };
    if (DEFINICOES[chave] && DEFINICOES[chave].botao) {
        const [destino] = await resolverDestinos([conteudo.botao_destino || {}]);
        conteudo.botao_destino = destino;
    }
    if (DEFINICOES[chave] && DEFINICOES[chave].marcas) {
        const itens = Array.isArray(conteudo.itens) ? conteudo.itens : [];
        const ids = [...new Set(itens.map((item) => item.id_marca).filter(Boolean))];
        const marcas = new Map((ids.length ? await Marca.findAll({ where: { id_marca: { [Op.in]: ids } }, attributes: ['id_marca', 'nome', 'slug', 'ativo'] }) : [])
            .map((marca) => [marca.id_marca, marca]));
        conteudo.itens = itens
            .map(({ id_marca: idMarca, ...item }) => {
                const marca = marcas.get(idMarca);
                return {
                    ...item,
                    marca_slug: marca ? marca.slug : item.marca_slug,
                    marca: marca ? { id_marca: marca.id_marca, nome: marca.nome, slug: marca.slug, ativo: marca.ativo } : null
                };
            })
            .filter((item) => !publico || (item.ativo && item.marca && item.marca.ativo))
            .map((item) => (publico ? { ...item, marca: { id_marca: item.marca.id_marca, nome: item.marca.nome, slug: item.marca.slug } } : item));
    }
    return conteudo;
}

// Imagens do próprio upload usadas por um bloco (as listas "imagens" e as imagens dos itens de marca).
const imagensDe = (dados) => [
    ...(dados && Array.isArray(dados.imagens) ? dados.imagens : []),
    ...(dados && Array.isArray(dados.itens) ? dados.itens.map((item) => item && item.imagem).filter((url) => typeof url === 'string' && nomeDeUpload(url)) : [])
];

// URLs de imagem ainda usadas por algum bloco da página inicial (para não apagar uma imagem compartilhada).
// Também conta como "em uso" a foto de um produto (home.marcas pode usar a foto de um produto: ela nunca é apagada aqui).
async function imagensEmUso(candidatas = []) {
    const blocos = await BlocoCms.findAll({ where: { chave: { [Op.like]: `${PREFIXO_HOME}%` } }, attributes: ['dados'] });
    const emUso = new Set(blocos.flatMap((bloco) => imagensDe(bloco.dados)));
    if (candidatas.length > 0) {
        const produtos = await Produto.findAll({ where: { imagem_url: { [Op.in]: candidatas } }, attributes: ['imagem_url'] });
        for (const produto of produtos) emUso.add(produto.imagem_url);
    }
    return emUso;
}

// Cache curto da lista pública (GET /cms/blocos para visitante e cliente). Toda gravação de bloco invalida.
const TTL_CACHE_MS = 30 * 1000;
let cache = null;

function lerCache(agora = Date.now()) {
    return cache && cache.expiraEm > agora ? cache.valor : null;
}

function gravarCache(valor, agora = Date.now()) {
    cache = { valor, expiraEm: agora + TTL_CACHE_MS };
}

function invalidarCache() {
    cache = null;
}

module.exports = {
    PREFIXO_HOME, CHAVES_HOME, MAXIMO_IMAGENS, MAXIMO_MARCAS, CORES_MARCA, TTL_CACHE_MS, ehChaveHome, validarConteudoHome, apresentarConteudoHome,
    imagensDe, imagensEmUso, lerCache, gravarCache, invalidarCache
};
