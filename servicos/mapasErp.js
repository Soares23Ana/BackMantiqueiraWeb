const { QueryTypes } = require('sequelize');
const sequelize = require('../db/conn');
const { MapaCategoriaErp, MapaFabricante, MapaMarcaNome, Abreviacao, Categoria, Marca } = require('../models');
const { lerCsvMatriz } = require('../lib/csv');
const { semAcento } = require('../lib/texto');
const { normalizarDicionario } = require('../lib/nomeProduto');

/**
 * Mapas do ERP guardados no banco (migration 031), editáveis pela equipe em /mapas:
 * - categorias do ERP -> categoria/subcategoria do site;
 * - fabricantes do ERP -> marca do site;
 * - abreviações do nome de exibição.
 * O importador, os jobs e a geração do nome leem daqui, com cache curto (30 s) invalidado a cada edição.
 * Os arquivos seeds/mapa_categorias.csv e config/abreviacoes.json são só a CARGA INICIAL (migration 031 e
 * `npm run mapas:carregar`).
 */
const VALIDADE_CACHE_MS = 30 * 1000;
let cache = {};

// Chave do mapa: sem acento, minúsculas e espaços simples. "SABONETE LIQ." e "SABONETE LIQUIDO" continuam diferentes.
function normalizarNomeErp(texto) {
    return semAcento(String(texto ?? '')).toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 255);
}

// Palavra do dicionário: maiúsculas, espaços simples.
function normalizarPalavra(texto) {
    return String(texto ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
}

function invalidarMapas() {
    cache = {};
}

async function comCache(chave, carregar) {
    const atual = cache[chave];
    if (atual && atual.expira > Date.now()) return atual.valor;
    const valor = await carregar();
    cache[chave] = { valor, expira: Date.now() + VALIDADE_CACHE_MS };
    return valor;
}

// Map(nome normalizado => { id, nome_erp, id_categoria, id_subcategoria }).
function carregarMapaCategorias() {
    return comCache('categorias', async () => {
        const linhas = await MapaCategoriaErp.findAll({ raw: true });
        return new Map(linhas.map((linha) => [linha.nome_normalizado, linha]));
    });
}

// Map(nome normalizado => { id, nome_erp, id_marca }).
function carregarMapaFabricantes() {
    return comCache('fabricantes', async () => {
        const linhas = await MapaFabricante.findAll({ raw: true });
        return new Map(linhas.map((linha) => [linha.nome_normalizado, linha]));
    });
}

// Dicionário no formato de lib/nomeProduto (abreviacoes, ambiguas, minusculas).
function carregarDicionarioDoBanco() {
    return comCache('dicionario', async () => {
        const linhas = await Abreviacao.findAll({ raw: true });
        return normalizarDicionario({
            abreviacoes: Object.fromEntries(linhas.filter((l) => l.tipo === 'expandir' && l.expansao).map((l) => [l.palavra, l.expansao])),
            ambiguas: linhas.filter((l) => l.tipo === 'ambigua').map((l) => l.palavra),
            minusculas: linhas.filter((l) => l.tipo === 'minuscula').map((l) => l.palavra)
        });
    });
}

/**
 * Cria as entradas PENDENTES (sem categoria/marca) para os nomes que ainda não estão nos mapas. Fora de qualquer
 * transação da importação: a prévia (que desfaz tudo do catálogo) também deixa as pendências registradas.
 */
async function registrarPendentes({ categorias = [], fabricantes = [] }) {
    const inserir = async (tabela, nomes) => {
        const unicos = new Map();
        for (const nome of nomes) {
            const normalizado = normalizarNomeErp(nome);
            if (normalizado && !unicos.has(normalizado)) unicos.set(normalizado, String(nome).trim().slice(0, 255));
        }
        if (unicos.size === 0) return 0;
        const [resultado] = await sequelize.query(
            `INSERT IGNORE INTO ${tabela} (nome_erp, nome_normalizado) VALUES ${[...unicos].map(() => '(?, ?)').join(', ')}`,
            { replacements: [...unicos].flatMap(([normalizado, nome]) => [nome, normalizado]) }
        );
        return resultado.affectedRows || 0;
    };
    const criadas = (await inserir('mapa_categorias_erp', categorias)) + (await inserir('mapa_fabricantes', fabricantes));
    if (criadas > 0) invalidarMapas();
    return criadas;
}

// Quantas entradas estão pendentes (aviso "mapa_pendente" do painel).
async function contarPendentes() {
    const [linha] = await sequelize.query(
        `SELECT (SELECT COUNT(*) FROM mapa_categorias_erp WHERE id_categoria IS NULL) AS categorias,
                (SELECT COUNT(*) FROM mapa_fabricantes WHERE id_marca IS NULL) AS fabricantes`,
        { type: QueryTypes.SELECT }
    );
    return { categorias: Number(linha.categorias), fabricantes: Number(linha.fabricantes) };
}

/**
 * Carga inicial do mapa de categorias a partir do CSV (categoria_erp;categoria;subcategoria), usada por
 * `npm run mapas:carregar` e pelos testes. Cria as categorias do site que faltarem; insere as entradas novas e completa
 * as pendentes. NUNCA altera uma entrada que já tem categoria (o que a equipe mapeou vale).
 */
async function carregarMapaCategoriasCsv(texto) {
    const { criarResolvedorCategorias } = require('./importadorCatalogo');
    const [cabecalho, ...linhas] = lerCsvMatriz(texto);
    const relatorio = { inseridos: 0, completados: 0, mantidos: 0, categorias_criadas: 0 };
    if (!cabecalho) return relatorio;
    const indice = (nome) => cabecalho.celulas.findIndex((celula) => normalizarNomeErp(celula) === nome);
    const [iErp, iCategoria, iSub] = [indice('categoria_erp'), indice('categoria'), indice('subcategoria')];
    if (iErp < 0 || iCategoria < 0) return relatorio;
    await sequelize.transaction(async (transacao) => {
        const contador = { total: 0 };
        const resolver = criarResolvedorCategorias(await Categoria.findAll({ transaction: transacao }), transacao, contador);
        for (const { celulas } of linhas) {
            const nomeErp = celulas[iErp];
            const nomeCategoria = celulas[iCategoria];
            if (!nomeErp || !nomeCategoria) continue;
            const normalizado = normalizarNomeErp(nomeErp);
            const existente = await MapaCategoriaErp.findOne({ where: { nome_normalizado: normalizado }, transaction: transacao });
            if (existente && existente.id_categoria) {
                relatorio.mantidos += 1;
                continue;
            }
            const idCategoria = await resolver(nomeCategoria, null);
            const nomeSub = iSub >= 0 ? celulas[iSub] : '';
            const idSub = nomeSub ? await resolver(nomeSub, idCategoria) : null;
            if (existente) {
                await existente.update({ id_categoria: idCategoria, id_subcategoria: idSub }, { transaction: transacao });
                relatorio.completados += 1;
            } else {
                await MapaCategoriaErp.create({
                    nome_erp: nomeErp.slice(0, 255), nome_normalizado: normalizado, id_categoria: idCategoria, id_subcategoria: idSub
                }, { transaction: transacao });
                relatorio.inseridos += 1;
            }
        }
        relatorio.categorias_criadas = contador.total;
    });
    invalidarMapas();
    return relatorio;
}

/**
 * Carga inicial do dicionário (formato do config/abreviacoes.json). Insere as palavras que faltam e não altera as que
 * já existem, com UMA exceção: palavra que ainda é "ambigua" da carga antiga, NUNCA editada pela equipe
 * (atualizado_em = criado_em), e que a carga atual sabe expandir (ex.: ED., RP., PRES., CHUP., AP.) passa a "expandir".
 * Devolve o total de palavras conferidas.
 */
async function carregarAbreviacoesIniciais(bruto) {
    const linhas = [
        ...Object.entries(bruto.abreviacoes || {}).map(([palavra, expansao]) => ({ palavra: normalizarPalavra(palavra), expansao, tipo: 'expandir' })),
        ...(bruto.ambiguas || []).map((palavra) => ({ palavra: normalizarPalavra(palavra), expansao: null, tipo: 'ambigua' })),
        ...(bruto.minusculas || []).map((palavra) => ({ palavra: normalizarPalavra(palavra), expansao: null, tipo: 'minuscula' }))
    ].filter((linha) => linha.palavra);
    if (linhas.length > 0) await Abreviacao.bulkCreate(linhas, { ignoreDuplicates: true });
    const expandir = linhas.filter((linha) => linha.tipo === 'expandir');
    if (expandir.length > 0) {
        const antigas = await Abreviacao.findAll({ where: { tipo: 'ambigua', palavra: expandir.map((linha) => linha.palavra) } });
        for (const antiga of antigas) {
            if (antiga.atualizado_em.getTime() !== antiga.criado_em.getTime()) continue;
            const nova = expandir.find((linha) => linha.palavra === antiga.palavra);
            await Abreviacao.update({ tipo: 'expandir', expansao: nova.expansao }, { where: { id: antiga.id } });
        }
    }
    invalidarMapas();
    return linhas.length;
}

// Regras de marca por palavra no nome (migration 033) -------------------------------------------------------------

// Palavras de um nome: sem acento, minúsculas, separadas por qualquer coisa que não seja letra ou número
// ("SAB.PHEBO" => ["sab", "phebo"]; "KIMBERLY-CLARK" => ["kimberly", "clark"]).
function palavrasDoNome(texto) {
    return semAcento(String(texto ?? '')).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

// Forma gravada em nome_normalizado: as palavras unidas por um espaço ("Colgate-Palmolive" => "colgate palmolive").
const normalizarPalavraMarca = (texto) => palavrasDoNome(texto).join(' ').slice(0, 60);

// Regras ATIVAS na ordem de decisão: maior prioridade primeiro; empate, a mais antiga (menor id).
function carregarRegrasMarca() {
    return comCache('regras_marca', async () => {
        const linhas = await MapaMarcaNome.findAll({ where: { ativo: true }, order: [['prioridade', 'DESC'], ['id', 'ASC']], raw: true });
        return linhas.map((linha) => ({ ...linha, chave: ` ${linha.nome_normalizado} ` }));
    });
}

// Primeira regra (na ordem de decisão) cuja palavra aparece INTEIRA no nome; null se nenhuma.
function regraDoNome(nome, regras) {
    if (!nome || regras.length === 0) return null;
    const texto = ` ${palavrasDoNome(nome).join(' ')} `;
    return regras.find((regra) => texto.includes(regra.chave)) || null;
}

/**
 * Carga inicial das marcas, das regras por nome e do mapa de fabricantes (seeds/marcas_por_nome.json).
 * Idempotente e sem sobrescrever a equipe: marca existente (pelo slug) não é renomeada; regra com a mesma palavra não
 * muda; fabricante já mapeado não muda (pendente é completado). Devolve as contagens.
 */
async function carregarRegrasMarcaIniciais(bruto) {
    const relatorio = { marcas_criadas: 0, regras_inseridas: 0, fabricantes_inseridos: 0, fabricantes_completados: 0, mantidos: 0 };
    await sequelize.transaction(async (transacao) => {
        const porSlug = new Map();
        for (const { nome, slug } of bruto.marcas || []) {
            const [marca, criada] = await Marca.findOrCreate({ where: { slug }, defaults: { nome, slug }, transaction: transacao });
            if (criada) relatorio.marcas_criadas += 1;
            porSlug.set(slug, marca);
        }
        const marcaDe = (slug) => {
            const marca = porSlug.get(slug);
            if (!marca) throw new Error(`Marca da carga inicial não listada em "marcas": ${slug}.`);
            return marca.id_marca;
        };
        for (const { palavra, marca, prioridade = 0 } of bruto.regras || []) {
            const nomeNormalizado = normalizarPalavraMarca(palavra);
            const [, criada] = await MapaMarcaNome.findOrCreate({
                where: { nome_normalizado: nomeNormalizado },
                defaults: { palavra: normalizarPalavra(palavra), nome_normalizado: nomeNormalizado, id_marca: marcaDe(marca), prioridade },
                transaction: transacao
            });
            if (criada) relatorio.regras_inseridas += 1;
            else relatorio.mantidos += 1;
        }
        for (const { nome_erp: nomeErp, marca } of bruto.fabricantes || []) {
            const normalizado = normalizarNomeErp(nomeErp);
            const existente = await MapaFabricante.findOne({ where: { nome_normalizado: normalizado }, transaction: transacao });
            if (existente && existente.id_marca) {
                relatorio.mantidos += 1;
            } else if (existente) {
                await existente.update({ id_marca: marcaDe(marca) }, { transaction: transacao });
                relatorio.fabricantes_completados += 1;
            } else {
                await MapaFabricante.create({ nome_erp: nomeErp, nome_normalizado: normalizado, id_marca: marcaDe(marca) }, { transaction: transacao });
                relatorio.fabricantes_inseridos += 1;
            }
        }
    });
    invalidarMapas();
    return relatorio;
}

module.exports = {
    palavrasDoNome,
    normalizarPalavraMarca,
    carregarRegrasMarca,
    regraDoNome,
    carregarRegrasMarcaIniciais,
    normalizarNomeErp,
    normalizarPalavra,
    invalidarMapas,
    carregarMapaCategorias,
    carregarMapaFabricantes,
    carregarDicionarioDoBanco,
    registrarPendentes,
    contarPendentes,
    carregarMapaCategoriasCsv,
    carregarAbreviacoesIniciais
};
