const { Op, QueryTypes, UniqueConstraintError } = require('sequelize');
const sequelize = require('../db/conn');
const { Produto, Categoria, Marca } = require('../models');
const { ErroApi } = require('../lib/erros');
const { lerMatriz, normalizarNomeColuna } = require('../lib/planilha');
const { gerarNomeExibicao } = require('../lib/nomeProduto');
const { gerarSlug } = require('../lib/texto');
const { lerDataHoraSaoPaulo } = require('../lib/datas');
const { normalizarCodigoBarras } = require('../lib/codigoBarras');
const { validarDadosProduto, PADRAO_SKU } = require('../helpers/validacaoProduto');
const { alterarEstoque } = require('./estoque');
const mapasErp = require('./mapasErp');

// Mesmo formato do seeds/catalogo_inicial.csv. Só "sku" é obrigatória; colunas ausentes não são alteradas e
// CÉLULA VAZIA NUNCA APAGA o que já existe no produto (a planilha manda só no que está preenchido).
const COLUNAS = [
    'sku', 'nome', 'categoria', 'subcategoria', 'marca', 'descricao', 'destaques', 'imagem_url',
    'ativo', 'estoque_minimo', 'multiplo_venda', 'preco', 'estoque', 'gerado_em', 'sku_antigo', 'codigo_barras'
];
// Produtos do catálogo antigo de demonstração (SKU-101...), desativados quando o catálogo real não os aproveita.
const SKU_LEGADO = /^SKU-\d+$/i;
// Cabeçalhos do portfólio (CSV ou Excel), sem diferenciar maiúsculas, acentos nem espaços nas pontas. "PRODUTO" é o nome
// do portfólio (nome_erp): dele sai o nome de exibição, a menos que a planilha tenha a própria coluna "nome".
const COLUNAS_ACEITAS = [...COLUNAS, 'nome_erp', 'categoria_erp', 'fabricante_erp'];
const APELIDOS = {
    codigo: 'sku',
    cod: 'sku',
    produto: 'nome_erp',
    // FABRICANTE passa pelo mapa de fabricantes (marca do site); o texto original fica em fabricante_erp.
    fabricante: 'fabricante_erp',
    // A categoria do portfólio passa pelo mapa de categorias do ERP (categoria e subcategoria do site).
    'categoria - cad. erp': 'categoria_erp',
    'codigo de barras': 'codigo_barras',
    'cod barras': 'codigo_barras',
    'cod. barras': 'codigo_barras',
    'codigo barras': 'codigo_barras',
    ean: 'codigo_barras',
    gtin: 'codigo_barras',
    quantidade: 'estoque',
    saldo: 'estoque'
};
const VERDADEIRO = ['sim', 's', 'true', '1', 'ativo'];
const FALSO = ['nao', 'não', 'n', 'false', '0', 'inativo'];
const MAXIMO_ERROS = 500;
const CAMPOS_COMPARADOS = [
    'nome', 'nome_manual', 'nome_erp', 'descricao', 'destaques', 'imagem_url', 'id_categoria', 'id_marca',
    'preco', 'estoque_minimo', 'multiplo_venda', 'ativo', 'codigo_barras', 'categoria_erp', 'fabricante_erp'
];
// Campos de catálogo guardados em importacoes_itens.antes (o "desfazer" restaura só estes; nunca o estoque).
const CAMPOS_CATALOGO = [
    'sku', 'nome', 'nome_manual', 'nome_erp', 'descricao', 'destaques', 'imagem_url', 'id_categoria', 'id_marca',
    'estoque_minimo', 'multiplo_venda', 'ativo', 'codigo_barras', 'categoria_erp', 'fabricante_erp'
];
// Coluna "CATEGORIA" (ambígua): é do ERP ou do site se pelo menos 60% dos valores distintos existirem no respectivo lugar.
const LIMIAR_INTERPRETACAO = 0.6;

const preenchido = (valor) => valor !== undefined && valor !== null && String(valor).trim() !== '';

// Converte os textos de uma linha do CSV nos tipos esperados por validarDadosProduto. Célula vazia = campo não enviado.
function converterLinha(valores, cabecalho, dicionario, nomeDefinido) {
    const erros = [];
    const corpo = {};
    const tem = (coluna) => cabecalho.includes(coluna);

    corpo.sku = valores.sku;
    if (nomeDefinido) corpo.nome = nomeDefinido;
    else if (tem('nome') && preenchido(valores.nome)) corpo.nome = valores.nome;
    // Nome do portfólio: guarda o original e, sem nome informado, gera o nome de exibição dele.
    let nomeErp;
    let nomeGerado = false;
    let pendentes = [];
    if (tem('nome_erp') && preenchido(valores.nome_erp)) {
        nomeErp = valores.nome_erp;
        if (nomeErp.length > 255) {
            erros.push({ campo: 'nome_erp', mensagem: 'O nome do portfólio deve ter no máximo 255 caracteres.' });
        } else {
            const gerado = gerarNomeExibicao(nomeErp, dicionario);
            pendentes = gerado.pendentes;
            if (corpo.nome === undefined) {
                corpo.nome = gerado.nome;
                nomeGerado = true;
            }
        }
    }
    if (nomeDefinido) pendentes = [];
    if (tem('descricao') && preenchido(valores.descricao)) corpo.descricao = valores.descricao;
    if (tem('destaques') && preenchido(valores.destaques)) {
        corpo.destaques = valores.destaques.split('|').map((item) => item.trim()).filter(Boolean);
    }
    if (tem('imagem_url') && preenchido(valores.imagem_url)) corpo.imagem_url = valores.imagem_url;
    if (tem('ativo') && preenchido(valores.ativo)) {
        const ativo = valores.ativo.toLowerCase();
        if (VERDADEIRO.includes(ativo)) corpo.ativo = true;
        else if (FALSO.includes(ativo)) corpo.ativo = false;
        else erros.push({ campo: 'ativo', mensagem: 'Use "sim" ou "nao" na coluna ativo.' });
    }
    for (const coluna of ['estoque_minimo', 'multiplo_venda']) {
        if (tem(coluna) && preenchido(valores[coluna])) corpo[coluna] = valores[coluna];
    }
    if (tem('preco') && preenchido(valores.preco)) corpo.preco = valores.preco;

    let codigoBarras;
    if (tem('codigo_barras') && preenchido(valores.codigo_barras)) {
        const lido = normalizarCodigoBarras(valores.codigo_barras);
        if (lido.erro) erros.push({ campo: 'codigo_barras', mensagem: lido.erro });
        else codigoBarras = lido.valor;
    }

    let estoque;
    if (tem('estoque') && preenchido(valores.estoque)) {
        estoque = Number(valores.estoque);
        if (!Number.isSafeInteger(estoque) || estoque < 0) {
            erros.push({ campo: 'estoque', mensagem: 'O estoque deve ser um número inteiro maior ou igual a zero.' });
        }
    }

    // SKU antigo: o produto que hoje tem esse SKU passa a ter o novo (mesmo id, mesmos pedidos).
    let skuAntigo;
    if (tem('sku_antigo') && preenchido(valores.sku_antigo)) {
        if (!PADRAO_SKU.test(valores.sku_antigo)) {
            erros.push({ campo: 'sku_antigo', mensagem: 'O SKU antigo deve conter apenas letras, números, ponto, hífen ou sublinhado.' });
        } else if (valores.sku_antigo.toUpperCase() !== String(valores.sku).toUpperCase()) {
            skuAntigo = valores.sku_antigo;
        }
    }

    // Quando a planilha de estoque foi gerada (horário de São Paulo): pedidos feitos depois dela são descontados do estoque.
    let geradoEm;
    if (tem('gerado_em') && preenchido(valores.gerado_em)) {
        geradoEm = lerDataHoraSaoPaulo(valores.gerado_em);
        if (!geradoEm) {
            erros.push({ campo: 'gerado_em', mensagem: 'Use data e hora, ex.: 2026-11-10 08:30 ou 10/11/2026 08:30 (horário de São Paulo).' });
            geradoEm = undefined;
        } else if (geradoEm.getTime() > Date.now() + 5 * 60 * 1000) {
            erros.push({ campo: 'gerado_em', mensagem: 'A data e hora de geração está no futuro.' });
            geradoEm = undefined;
        }
    }

    const nomesTaxonomia = {};
    for (const coluna of ['categoria', 'subcategoria', 'marca']) {
        if (!tem(coluna) || !preenchido(valores[coluna])) continue;
        if (valores[coluna].length > 100) {
            erros.push({ campo: coluna, mensagem: `O campo ${coluna} deve ter no máximo 100 caracteres.` });
        } else if (!gerarSlug(valores[coluna])) {
            erros.push({ campo: coluna, mensagem: `O campo ${coluna} precisa ter letras ou números.` });
        }
        nomesTaxonomia[coluna] = valores[coluna];
    }
    for (const [coluna, rotulo] of [['categoria_erp', 'A categoria do portfólio'], ['fabricante_erp', 'O fabricante']]) {
        if (!tem(coluna) || !preenchido(valores[coluna])) continue;
        if (valores[coluna].length > 255) erros.push({ campo: coluna, mensagem: `${rotulo} deve ter no máximo 255 caracteres.` });
        else if (coluna === 'fabricante_erp' && !gerarSlug(valores[coluna])) {
            erros.push({ campo: coluna, mensagem: 'O fabricante precisa ter letras ou números.' });
        }
        nomesTaxonomia[coluna] = valores[coluna];
    }
    // Com a coluna de categoria do site na planilha, a subcategoria exige a categoria preenchida na mesma linha.
    if (nomesTaxonomia.subcategoria && tem('categoria') && !nomesTaxonomia.categoria) {
        erros.push({ campo: 'subcategoria', mensagem: 'A subcategoria exige a categoria.' });
    }

    let dados = {};
    try {
        dados = validarDadosProduto(corpo, { parcial: true });
    } catch (erro) {
        if (!(erro instanceof ErroApi)) throw erro;
        erros.push(...erro.detalhes);
    }
    if (codigoBarras) dados.codigo_barras = codigoBarras;
    return { dados, temNome: corpo.nome !== undefined, estoque, geradoEm, skuAntigo, nomesTaxonomia, nomeErp, nomeGerado, pendentes, erros };
}

/**
 * Transforma a matriz lida (CSV ou Excel) em tabela: o cabeçalho é a primeira linha não vazia; os nomes das colunas
 * passam pelos apelidos (CÓDIGO => sku, FABRICANTE => fabricante_erp...) e as colunas desconhecidas são ignoradas.
 * Devolve { cabecalho (nomes canônicos), registros, colunasIgnoradas, colunasReconhecidas (nomes como vieram) }.
 */
function montarTabela(linhas) {
    const [cabecalhoLinha, ...dados] = linhas;
    if (!cabecalhoLinha) return { cabecalho: [], registros: [], colunasIgnoradas: [], colunasReconhecidas: [], mapeamento: {} };
    const canonicas = [];
    const colunasIgnoradas = [];
    const colunasReconhecidas = [];
    const mapeamento = {};
    const usadas = new Set();
    cabecalhoLinha.celulas.forEach((original) => {
        const normalizado = normalizarNomeColuna(original);
        const canonica = COLUNAS_ACEITAS.includes(normalizado) ? normalizado : (APELIDOS[normalizado] || null);
        if (!canonica || usadas.has(canonica)) {
            canonicas.push(null);
            if (original.trim() && !colunasIgnoradas.includes(original.trim())) colunasIgnoradas.push(original.trim());
            return;
        }
        usadas.add(canonica);
        canonicas.push(canonica);
        colunasReconhecidas.push(original.trim());
        mapeamento[original.trim()] = canonica;
    });
    const cabecalho = canonicas.filter(Boolean);
    const registros = dados.map((linha) => ({
        linha: linha.linha,
        // Mais células preenchidas que colunas no cabeçalho.
        excedente: linha.celulas.slice(cabecalhoLinha.celulas.length).some((celula) => celula !== ''),
        valores: Object.fromEntries(cabecalho.map((coluna) => [coluna, linha.celulas[canonicas.indexOf(coluna)] ?? ''])),
        errosCelula: (linha.erros || []).map((item) => ({ campo: canonicas[item.coluna] || null, erro: item.erro }))
    }));
    return { cabecalho, registros, colunasIgnoradas, colunasReconhecidas, mapeamento };
}

/**
 * Coluna "CATEGORIA" sozinha (sem "CATEGORIA - Cad. ERP" nem "SUBCATEGORIA") é ambígua: pode trazer a categoria do ERP
 * ou a do site. Compara os valores distintos com o mapa do ERP (a) e com as categorias/subcategorias do site (b):
 * a >= 60% e a > b => ERP; b >= 60% e b >= a => site; senão "ambigua". "categoriaComo" ('erp' | 'site') decide na mão.
 * Devolve { interpretacao, decidida (o que foi usado: 'erp' | 'site'), estatistica }.
 */
async function interpretarCategoria(cabecalho, registros, categoriaComo) {
    if (cabecalho.includes('categoria_erp')) return { interpretacao: 'erp', decidida: null, estatistica: null };
    if (!cabecalho.includes('categoria')) return { interpretacao: null, decidida: null, estatistica: null };
    if (cabecalho.includes('subcategoria')) return { interpretacao: 'site', decidida: 'site', estatistica: null };
    const distintos = [...new Set(registros.map((r) => mapasErp.normalizarNomeErp(r.valores.categoria)).filter(Boolean))];
    const mapa = await mapasErp.carregarMapaCategorias();
    const nomesSite = new Set((await Categoria.findAll({ attributes: ['nome'], raw: true })).map((c) => mapasErp.normalizarNomeErp(c.nome)));
    const total = distintos.length || 1;
    const erp = distintos.filter((valor) => mapa.has(valor)).length / total;
    const site = distintos.filter((valor) => nomesSite.has(valor)).length / total;
    const estatistica = { valores_distintos: distintos.length, no_mapa_erp: Math.round(erp * 100), no_site: Math.round(site * 100) };
    if (categoriaComo === 'erp' || categoriaComo === 'site') {
        return { interpretacao: categoriaComo, decidida: categoriaComo, estatistica };
    }
    if (erp >= LIMIAR_INTERPRETACAO && erp > site) return { interpretacao: 'erp', decidida: 'erp', estatistica };
    if (site >= LIMIAR_INTERPRETACAO && site >= erp) return { interpretacao: 'site', decidida: 'site', estatistica };
    return { interpretacao: 'ambigua', decidida: null, estatistica };
}

function iguais(campo, atual, novo) {
    if (campo === 'destaques') return JSON.stringify(atual ?? null) === JSON.stringify(novo ?? null);
    if (campo === 'preco') return (atual === null ? null : Number(atual)) === (novo === null ? null : Number(novo));
    return (atual ?? null) === (novo ?? null);
}

/**
 * Categorias em dois níveis: acha a categoria pelo nome dentro do mesmo pai (principal: id_pai nulo) e cria se
 * não existir. O slug é único no geral: em colisão tenta "slug-do-pai-slug" e depois um número.
 * A função devolvida também tem: existente(nome, idPai), subcategoriaPorNome(nome, idPaiPreferido) e nomes(id).
 */
function criarResolvedorCategorias(existentes, transacao, contador) {
    const chaveDe = (nome, idPai) => `${idPai || 0}|${gerarSlug(nome)}`;
    const porChave = new Map(existentes.map((categoria) => [chaveDe(categoria.nome, categoria.id_pai), categoria]));
    const slugs = new Set(existentes.map((categoria) => categoria.slug));
    const porId = new Map(existentes.map((categoria) => [categoria.id_categoria, categoria]));
    async function resolver(nome, idPai = null) {
        const chave = chaveDe(nome, idPai);
        if (!porChave.has(chave)) {
            const base = gerarSlug(nome);
            const candidatos = [base];
            if (idPai) candidatos.push(`${porId.get(idPai).slug}-${base}`.slice(0, 120));
            let slug = candidatos.find((candidato) => !slugs.has(candidato));
            for (let n = 2; !slug; n += 1) {
                const tentativa = `${candidatos[candidatos.length - 1].slice(0, 115)}-${n}`;
                if (!slugs.has(tentativa)) slug = tentativa;
            }
            const registro = await Categoria.create({ nome, slug, id_pai: idPai }, { transaction: transacao });
            porChave.set(chave, registro);
            porId.set(registro.id_categoria, registro);
            slugs.add(slug);
            contador.total += 1;
        }
        return porChave.get(chave).id_categoria;
    }
    resolver.existente = (nome, idPai = null) => {
        const achada = porChave.get(chaveDe(nome, idPai));
        return achada ? achada.id_categoria : null;
    };
    // Subcategoria (segundo nível) pelo nome, de qualquer pai; prefere a do pai informado.
    resolver.subcategoriaPorNome = (nome, idPaiPreferido = null) => {
        const slug = gerarSlug(nome);
        const candidatas = [...porId.values()].filter((c) => c.id_pai && gerarSlug(c.nome) === slug)
            .sort((a, b) => a.id_categoria - b.id_categoria);
        const preferida = candidatas.find((c) => c.id_pai === idPaiPreferido);
        return (preferida || candidatas[0] || {}).id_categoria || null;
    };
    // Nomes para o relatório: { categoria, subcategoria }.
    resolver.nomes = (id) => {
        const categoria = id ? porId.get(id) : null;
        if (!categoria) return { categoria: null, subcategoria: null };
        if (categoria.id_pai) return { categoria: (porId.get(categoria.id_pai) || {}).nome || null, subcategoria: categoria.nome };
        return { categoria: categoria.nome, subcategoria: null };
    };
    return resolver;
}

// Busca a marca pelo slug do nome e cria se não existir.
async function resolverTaxonomia(Modelo, cache, nome, transacao, contador) {
    if (!nome) return null;
    const slug = gerarSlug(nome);
    if (!cache.has(slug)) {
        const registro = await Modelo.create({ nome: nome.slice(0, 100), slug }, { transaction: transacao });
        cache.set(slug, registro);
        contador.total += 1;
        if (contador.nomes) contador.nomes.push(registro.nome);
    }
    return cache.get(slug)[Modelo.primaryKeyAttribute];
}

const doisDigitos = (n) => String(n).padStart(2, '0');
function formatarSaoPaulo(data) {
    const local = new Date(data.getTime() - 3 * 60 * 60 * 1000);
    return `${doisDigitos(local.getUTCDate())}/${doisDigitos(local.getUTCMonth() + 1)}/${local.getUTCFullYear()} ` +
        `${doisDigitos(local.getUTCHours())}:${doisDigitos(local.getUTCMinutes())}`;
}

/**
 * Unidades de pedidos NÃO cancelados criados depois de "geradoEm", por produto: Map(id_produto => unidades).
 * Uma consulta por instante de geração (normalmente um só por arquivo) para todos os produtos já existentes da
 * planilha, com o resultado no cache da importação. Roda dentro da transação, com os produtos já bloqueados.
 */
async function descontosDePedidos(geradoEm, idsProdutos, cache, transacao) {
    const chave = geradoEm.getTime();
    if (!cache.has(chave)) {
        const somas = idsProdutos.length === 0 ? [] : await sequelize.query(
            `SELECT i.id_produto, SUM(i.quantidade) AS total
             FROM itens_pedido i JOIN pedidos p ON p.id_pedido = i.id_pedido
             WHERE i.id_produto IN (:ids) AND p.status <> 'Cancelado' AND p.data_pedido > :geradoEm
             GROUP BY i.id_produto`,
            { replacements: { ids: idsProdutos, geradoEm }, type: QueryTypes.SELECT, transaction: transacao }
        );
        cache.set(chave, new Map(somas.map((linha) => [linha.id_produto, Number(linha.total)])));
    }
    return cache.get(chave);
}

const instantaneoCatalogo = (produto) => Object.fromEntries(CAMPOS_CATALOGO.map((campo) => [campo, produto[campo] ?? null]));

/**
 * Importa produtos de um CSV ou .xlsx, fazendo upsert por SKU.
 * - Cada linha é validada separadamente; linhas com erro são puladas e listadas no relatório.
 * - Célula vazia nunca apaga o valor que o produto já tem; valor preenchido sobrescreve ("a planilha manda").
 * - Categoria: subcategoria/categoria da planilha valem; sem elas, a categoria do ERP passa pelo mapa do banco.
 *   Categoria do ERP ou fabricante sem mapa viram entradas PENDENTES do mapa (o produto novo entra sem categoria; o
 *   fabricante sem mapa vira marca com o mesmo nome).
 * - simular: executa tudo e desfaz no final (as pendências do mapa ficam registradas), devolvendo o mesmo relatório.
 * - desativarAusentes: produtos ativos cujo SKU não aparece no arquivo são desativados (carga completa).
 * - somenteEstoque: aplica só as colunas sku e estoque (job de estoque); as demais são ignoradas.
 * - Mudanças de estoque geram movimentações do tipo "importacao".
 * Opções da importação completa: categoriaComo, nomesPorLinha (Map linha => nome), coletarLinhas (relatório linha a
 * linha), registrarItens (estado anterior de cada produto alterado), antesDoCommit(transacao, relatorio),
 * aoProgredir(feito, total) e limiteBytes.
 */
async function importarCatalogo(entrada, {
    simular = false,
    desativarAusentes = false,
    somenteEstoque = false,
    idUsuario = null,
    origem = 'importação',
    formato,
    dicionario,
    geradoEmPadrao,
    desativarLegados = false,
    categoriaComo,
    categoriaAmbiguaComo = 'site',
    nomesPorLinha = new Map(),
    coletarLinhas = false,
    registrarItens = false,
    antesDoCommit,
    aoProgredir,
    limiteBytes
} = {}) {
    const { linhas, formato: formatoLido } = await lerMatriz(entrada, { formato, limiteBytes });
    const csv = montarTabela(linhas);
    const { registros } = csv;
    if (!csv.cabecalho.includes('sku')) {
        throw new ErroApi(422, 'CSV_INVALIDO', 'O arquivo precisa de uma coluna "sku" (ou "código").');
    }
    if (somenteEstoque && !csv.cabecalho.includes('estoque')) {
        throw new ErroApi(422, 'CSV_INVALIDO', 'O arquivo de estoque precisa de uma coluna "estoque".');
    }
    let cabecalhoBase = csv.cabecalho;
    const interpretacao = somenteEstoque ? { interpretacao: null, decidida: null, estatistica: null }
        : await interpretarCategoria(csv.cabecalho, registros, categoriaComo);
    const usarComoErp = interpretacao.decidida === 'erp' || (interpretacao.interpretacao === 'ambigua' && categoriaAmbiguaComo === 'erp');
    if (usarComoErp && csv.cabecalho.includes('categoria') && !csv.cabecalho.includes('categoria_erp')) {
        // "CATEGORIA" lida como categoria do ERP: passa pelo mapa.
        cabecalhoBase = csv.cabecalho.map((coluna) => (coluna === 'categoria' ? 'categoria_erp' : coluna));
        for (const registro of registros) {
            registro.valores.categoria_erp = registro.valores.categoria;
            delete registro.valores.categoria;
        }
    }
    const cabecalho = somenteEstoque
        ? cabecalhoBase.filter((coluna) => coluna === 'sku' || coluna === 'estoque')
        : cabecalhoBase;
    const dicionarioUsado = dicionario || await mapasErp.carregarDicionarioDoBanco();

    const relatorio = {
        simulado: simular,
        formato: formatoLido,
        linhas: registros.length,
        criados: 0,
        atualizados: 0,
        inalterados: 0,
        desativados: 0,
        com_erro: 0,
        categorias_criadas: 0,
        marcas_criadas: 0,
        // Nomes das marcas criadas (na prévia: as que SERÃO criadas), até 30.
        marcas_criadas_nomes: [],
        // De onde veio a marca de cada linha válida que definiu marca (ver resolução da marca abaixo).
        origem_marca: { planilha: 0, regra_nome: 0, mapa_fabricante: 0, fabricante: 0 },
        movimentacoes_estoque: 0,
        skus_trocados: 0,
        total_descontado: 0,
        produtos_com_desconto: 0,
        produtos_sem_estoque_inicial: 0,
        gerado_em_padrao: geradoEmPadrao ? geradoEmPadrao.toISOString() : null,
        interpretacao_categoria: interpretacao.interpretacao,
        estatistica_categoria: interpretacao.estatistica,
        abreviacoes_pendentes: [],
        categorias_sem_mapa: [],
        pendencias_mapa: { categorias: [], fabricantes: [] },
        colunas_reconhecidas: csv.colunasReconhecidas,
        colunas_mapeadas: csv.mapeamento,
        colunas_ignoradas: [],
        erros: [],
        avisos: []
    };
    // Colunas desconhecidas ou fora do uso atual (ex.: "nome" no job de estoque): ignoradas, sem erro.
    const colunasIgnoradas = [
        ...csv.colunasIgnoradas,
        ...Object.entries(csv.mapeamento).filter(([, coluna]) => !cabecalho.includes(coluna) &&
            !(coluna === 'categoria' && cabecalho.includes('categoria_erp'))).map(([original]) => original)
    ];
    relatorio.colunas_ignoradas = colunasIgnoradas;
    if (colunasIgnoradas.length > 0) {
        relatorio.avisos.push(`Colunas ignoradas: ${colunasIgnoradas.join(', ')}.`);
    }
    if (interpretacao.interpretacao === 'ambigua') {
        relatorio.avisos.push(`Não deu para saber se a coluna CATEGORIA é do ERP ou do site (${interpretacao.estatistica.no_mapa_erp}% no mapa do ERP, ` +
            `${interpretacao.estatistica.no_site}% nas categorias do site). Escolha como ler a coluna.`);
    }
    const semEstoqueNaPlanilha = !somenteEstoque && !cabecalho.includes('estoque');
    const detalhes = [];
    const pendentes = new Map();
    const semMapa = new Map();
    const contadorCategorias = { total: 0 };
    const registrarErros = (linha, sku, erros, detalhe) => {
        relatorio.com_erro += 1;
        for (const erro of erros) {
            if (relatorio.erros.length < MAXIMO_ERROS) relatorio.erros.push({ linha, sku: sku || null, ...erro });
        }
        if (detalhe) {
            detalhe.acao = 'erro';
            detalhe.erros = [...(detalhe.erros || []), ...erros.map((erro) => erro.mensagem)];
        }
    };

    // Códigos de barras do arquivo que já pertencem a algum produto.
    const codigosNoArquivo = [];
    if (cabecalho.includes('codigo_barras')) {
        for (const registro of registros) {
            const lido = normalizarCodigoBarras(registro.valores.codigo_barras);
            if (lido.valor) codigosNoArquivo.push(lido.valor);
        }
    }
    const donosDosCodigos = new Map(codigosNoArquivo.length === 0 ? [] : (await Produto.findAll({
        where: { codigo_barras: { [Op.in]: [...new Set(codigosNoArquivo)] } }, attributes: ['sku', 'codigo_barras'], raw: true
    })).map((produto) => [produto.codigo_barras, produto.sku]));

    // SKUs do arquivo que já existem (sem trava; a transação confere de novo): produto novo exige o nome.
    const skusDoArquivo = [...new Set(registros.flatMap((r) => [r.valores.sku, r.valores.sku_antigo]).filter(preenchido))];
    const skusExistentes = new Set(skusDoArquivo.length === 0 ? [] : (await Produto.findAll({
        where: { sku: { [Op.in]: skusDoArquivo } }, attributes: ['sku'], raw: true
    })).map((produto) => produto.sku.toUpperCase()));

    // Valida todas as linhas antes de abrir a transação.
    const skusNoArquivo = new Set();
    const antigosNoArquivo = new Set();
    const codigosVistos = new Set();
    const validas = [];
    for (const registro of registros) {
        const sku = registro.valores.sku;
        const convertido = converterLinha(registro.valores, cabecalho, dicionarioUsado, nomesPorLinha.get(registro.linha));
        const detalhe = coletarLinhas ? {
            linha: registro.linha,
            sku: sku || null,
            codigo_barras: convertido.dados.codigo_barras || (registro.valores.codigo_barras || null),
            nome_erp: convertido.nomeErp || null,
            nome_gerado: convertido.dados.nome || null,
            nome_definido: nomesPorLinha.has(registro.linha),
            abreviacoes_pendentes: convertido.pendentes,
            categoria_erp: convertido.nomesTaxonomia.categoria_erp || null,
            fabricante_erp: convertido.nomesTaxonomia.fabricante_erp || null,
            categoria_final: null,
            subcategoria_final: null,
            marca_final: null,
            // Provisória (a coluna "marca" vence tudo); completada no fim para as linhas com erro ou sem marca.
            origem_marca: convertido.nomesTaxonomia.marca ? 'planilha' : null,
            origem_categoria: 'sem_categoria',
            foto: 'sem',
            acao: null,
            erros: []
        } : null;
        if (detalhe) detalhes.push(detalhe);
        for (const { campo, erro } of registro.errosCelula) {
            convertido.erros.push({ campo, mensagem: `Célula com erro (${erro}).` });
        }
        if (registro.excedente) {
            convertido.erros.push({ campo: null, mensagem: 'A linha tem mais colunas que o cabeçalho.' });
        }
        const chave = sku && sku.toUpperCase();
        if (chave && skusNoArquivo.has(chave)) {
            convertido.erros.push({ campo: 'sku', mensagem: 'SKU repetido no arquivo.' });
        }
        if (chave) skusNoArquivo.add(chave);
        if (convertido.skuAntigo) {
            if (antigosNoArquivo.has(convertido.skuAntigo.toUpperCase())) {
                convertido.erros.push({ campo: 'sku_antigo', mensagem: 'SKU antigo repetido no arquivo.' });
            }
            antigosNoArquivo.add(convertido.skuAntigo.toUpperCase());
        }
        // (Se a célula do nome veio com erro do Excel, esse erro já explica a linha.)
        const nomeComErroDeCelula = registro.errosCelula.some((item) => item.campo === 'nome' || item.campo === 'nome_erp');
        if (!somenteEstoque && chave && !convertido.temNome && !nomeComErroDeCelula && !skusExistentes.has(chave) &&
            !(convertido.skuAntigo && skusExistentes.has(convertido.skuAntigo.toUpperCase()))) {
            convertido.erros.push({ campo: 'nome', mensagem: 'Produto novo exige o nome.' });
        }
        const codigo = convertido.dados.codigo_barras;
        if (codigo) {
            if (codigosVistos.has(codigo)) {
                convertido.erros.push({ campo: 'codigo_barras', mensagem: 'Código de barras repetido no arquivo.' });
            }
            codigosVistos.add(codigo);
            const dono = donosDosCodigos.get(codigo);
            const proprios = [chave, convertido.skuAntigo && convertido.skuAntigo.toUpperCase()].filter(Boolean);
            if (dono && !proprios.includes(dono.toUpperCase())) {
                convertido.erros.push({ campo: 'codigo_barras', mensagem: `Código de barras já usado pelo produto ${dono}.` });
            }
        }
        if (convertido.erros.length > 0) {
            registrarErros(registro.linha, sku, convertido.erros, detalhe);
        } else {
            validas.push({ linha: registro.linha, detalhe, ...convertido });
            for (const abreviacao of convertido.pendentes) {
                const atual = pendentes.get(abreviacao) || { abreviacao, ocorrencias: 0, exemplo: convertido.nomeErp };
                atual.ocorrencias += 1;
                pendentes.set(abreviacao, atual);
            }
        }
    }

    // Categorias do ERP e fabricantes novos viram entradas pendentes do mapa (fora da transação: valem também na prévia).
    const nomesErp = validas.map((item) => item.nomesTaxonomia.categoria_erp).filter(Boolean);
    // Regras de marca por palavra no nome do ERP: o fabricante só vira pendência quando a regra não resolve a marca.
    const regrasMarca = await mapasErp.carregarRegrasMarca();
    const nomesFabricantes = validas
        .filter((item) => !item.nomesTaxonomia.marca && !mapasErp.regraDoNome(item.nomeErp, regrasMarca))
        .map((item) => item.nomesTaxonomia.fabricante_erp).filter(Boolean);
    if (nomesErp.length > 0 || nomesFabricantes.length > 0) {
        await mapasErp.registrarPendentes({ categorias: nomesErp, fabricantes: nomesFabricantes });
    }
    const mapaCategorias = await mapasErp.carregarMapaCategorias();
    const mapaFabricantes = await mapasErp.carregarMapaFabricantes();
    if (nomesErp.length > 0 && ![...mapaCategorias.values()].some((entrada) => entrada.id_categoria)) {
        relatorio.avisos.push('O mapa de categorias do ERP está vazio: rode "npm run mapas:carregar" ou mapeie as categorias em Importação > Mapas.');
    }
    // Pendências do mapa que aparecem nesta planilha, com quantos produtos as usam.
    const contarPendencias = (nomes, mapa, campoId) => {
        const contagem = new Map();
        for (const nome of nomes) {
            const entrada = mapa.get(mapasErp.normalizarNomeErp(nome));
            if (!entrada || entrada[campoId]) continue;
            const atual = contagem.get(entrada.id) || { id: entrada.id, nome_erp: entrada.nome_erp, quantidade_produtos: 0 };
            atual.quantidade_produtos += 1;
            contagem.set(entrada.id, atual);
        }
        return [...contagem.values()].sort((a, b) => b.quantidade_produtos - a.quantidade_produtos || a.nome_erp.localeCompare(b.nome_erp));
    };
    relatorio.pendencias_mapa = {
        categorias: contarPendencias(nomesErp, mapaCategorias, 'id_categoria'),
        fabricantes: contarPendencias(nomesFabricantes, mapaFabricantes, 'id_marca')
    };

    const itens = [];
    const transacao = await sequelize.transaction();
    try {
        const existentes = validas.length === 0 ? [] : await Produto.findAll({
            where: { sku: { [Op.in]: [...validas.map((item) => item.dados.sku), ...validas.filter((item) => item.skuAntigo).map((item) => item.skuAntigo)] } },
            transaction: transacao,
            lock: transacao.LOCK.UPDATE
        });
        const porSku = new Map(existentes.map((produto) => [produto.sku.toUpperCase(), produto]));
        const idsExistentes = existentes.map((produto) => produto.id_produto);
        const cacheDescontos = new Map();
        const resolverCategoria = criarResolvedorCategorias(await Categoria.findAll({ transaction: transacao }), transacao, contadorCategorias);
        const marcas = new Map((await Marca.findAll({ transaction: transacao })).map((m) => [m.slug, m]));
        const nomeDaMarca = (id) => {
            if (!id) return null;
            const achada = [...marcas.values()].find((marca) => marca.id_marca === id);
            return achada ? achada.nome : null;
        };
        const contadorMarcas = { total: 0, nomes: [] };
        const registrosAlterados = new Set();

        let feito = 0;
        for (const item of validas) {
            feito += 1;
            if (aoProgredir) aoProgredir(feito, validas.length);
            const dados = { ...item.dados };
            const nomes = item.nomesTaxonomia;
            let origemCategoria = null;
            // O produto aponta para a subcategoria quando houver, senão para a categoria.
            const entradaErp = nomes.categoria_erp ? mapaCategorias.get(mapasErp.normalizarNomeErp(nomes.categoria_erp)) : null;
            const paiDoMapa = entradaErp && entradaErp.id_categoria ? entradaErp.id_categoria : null;
            if (nomes.categoria) {
                if (nomes.subcategoria) {
                    const idCategoria = await resolverCategoria(nomes.categoria, null);
                    dados.id_categoria = await resolverCategoria(nomes.subcategoria, idCategoria);
                } else {
                    // Sem subcategoria: categoria principal com esse nome, senão uma subcategoria existente, senão cria a principal.
                    dados.id_categoria = resolverCategoria.existente(nomes.categoria, null) ||
                        resolverCategoria.subcategoriaPorNome(nomes.categoria) ||
                        await resolverCategoria(nomes.categoria, null);
                }
                origemCategoria = 'planilha';
            } else if (nomes.subcategoria) {
                // Subcategoria sem a categoria do site: vale a subcategoria existente com esse nome (de preferência sob a
                // categoria do mapa do ERP); senão é criada sob a categoria do mapa.
                const existente = resolverCategoria.subcategoriaPorNome(nomes.subcategoria, paiDoMapa);
                if (existente) {
                    dados.id_categoria = existente;
                    origemCategoria = 'planilha';
                } else if (paiDoMapa) {
                    dados.id_categoria = await resolverCategoria(nomes.subcategoria, paiDoMapa);
                    origemCategoria = 'planilha';
                } else if (relatorio.avisos.length < MAXIMO_ERROS) {
                    relatorio.avisos.push(`Linha ${item.linha}: subcategoria "${nomes.subcategoria}" não existe e não há categoria para criá-la.`);
                }
            }
            if (!origemCategoria && nomes.categoria_erp) {
                if (paiDoMapa) {
                    dados.id_categoria = entradaErp.id_subcategoria || entradaErp.id_categoria;
                    origemCategoria = 'mapa_erp';
                } else {
                    // Sem mapa: o produto novo fica sem categoria (o existente mantém a atual) e nenhuma categoria é criada.
                    const atual = semMapa.get(nomes.categoria_erp) || { categoria_erp: nomes.categoria_erp, ocorrencias: 0 };
                    atual.ocorrencias += 1;
                    semMapa.set(nomes.categoria_erp, atual);
                }
            }
            if (nomes.categoria_erp) dados.categoria_erp = nomes.categoria_erp;
            // Marca, nesta ordem: coluna "marca" da planilha > regra por palavra no nome do ERP > mapa de fabricantes >
            // marca com o nome do fabricante (criada se não existir). Sem nada disso, o produto mantém a marca atual.
            let origemMarca = null;
            const regraMarca = nomes.marca ? null : mapasErp.regraDoNome(item.nomeErp, regrasMarca);
            if (nomes.marca) {
                dados.id_marca = await resolverTaxonomia(Marca, marcas, nomes.marca, transacao, contadorMarcas);
                origemMarca = 'planilha';
            } else if (regraMarca) {
                dados.id_marca = regraMarca.id_marca;
                origemMarca = 'regra_nome';
            } else if (nomes.fabricante_erp) {
                const entradaFabricante = mapaFabricantes.get(mapasErp.normalizarNomeErp(nomes.fabricante_erp));
                if (entradaFabricante && entradaFabricante.id_marca) {
                    dados.id_marca = entradaFabricante.id_marca;
                    origemMarca = 'mapa_fabricante';
                } else {
                    // Regra: fabricante sem mapa vira marca com o mesmo nome (como antes dos mapas).
                    dados.id_marca = await resolverTaxonomia(Marca, marcas, nomes.fabricante_erp, transacao, contadorMarcas);
                    origemMarca = 'fabricante';
                }
            }
            if (origemMarca) relatorio.origem_marca[origemMarca] += 1;
            if (nomes.fabricante_erp) dados.fabricante_erp = nomes.fabricante_erp;

            let produto = porSku.get(dados.sku.toUpperCase());
            let alterado = false;
            let antes = null;
            try {
                if (!produto && item.skuAntigo && porSku.has(item.skuAntigo.toUpperCase())) {
                    // Troca o SKU do produto EXISTENTE (mantém o id, o estoque e os pedidos) e segue como atualização.
                    produto = porSku.get(item.skuAntigo.toUpperCase());
                    antes = instantaneoCatalogo(produto);
                    porSku.delete(item.skuAntigo.toUpperCase());
                    await produto.update({ sku: dados.sku }, { transaction: transacao });
                    porSku.set(dados.sku.toUpperCase(), produto);
                    relatorio.skus_trocados += 1;
                    alterado = true;
                }
                if (!produto) {
                    if (somenteEstoque) {
                        registrarErros(item.linha, dados.sku, [{ campo: 'sku', mensagem: 'SKU não cadastrado. O arquivo de estoque não cria produtos.' }], item.detalhe);
                        continue;
                    }
                    if (!dados.nome) {
                        registrarErros(item.linha, dados.sku, [{ campo: 'nome', mensagem: 'Produto novo exige o nome.' }], item.detalhe);
                        continue;
                    }
                    produto = await Produto.create({
                        ...dados,
                        ...(item.nomeErp !== undefined && { nome_erp: item.nomeErp }),
                        // Nome da coluna "nome" ou definido na prévia: manual; gerado do nome do ERP: não.
                        nome_manual: dados.nome !== undefined && !item.nomeGerado,
                        quantidade_estoque: 0
                    }, { transaction: transacao });
                    porSku.set(dados.sku.toUpperCase(), produto);
                    relatorio.criados += 1;
                    if (semEstoqueNaPlanilha) relatorio.produtos_sem_estoque_inicial += 1;
                    if (registrarItens) itens.push({ id_produto: produto.id_produto, acao: 'criado', antes: null });
                    if (item.detalhe) item.detalhe.acao = 'criar';
                } else {
                    const { sku, ...campos } = dados;
                    if (item.nomeErp !== undefined) campos.nome_erp = item.nomeErp;
                    // O nome gerado do nome do ERP nunca substitui um nome editado à mão (nome_manual). Nome vindo da
                    // planilha (coluna "nome") ou definido na prévia passa a ser manual.
                    // Produto antigo sem nome_erp (cadastrado antes do portfólio) também mantém o nome que tem.
                    if (item.nomeGerado && (produto.nome_manual || !produto.nome_erp)) delete campos.nome;
                    else if (campos.nome !== undefined && !item.nomeGerado) campos.nome_manual = true;
                    const mudancas = Object.fromEntries(
                        Object.entries(campos).filter(([campo, valor]) =>
                            CAMPOS_COMPARADOS.includes(campo) && !iguais(campo, produto[campo], valor))
                    );
                    if (Object.keys(mudancas).length > 0) {
                        if (!antes) antes = instantaneoCatalogo(produto);
                        await produto.update(mudancas, { transaction: transacao });
                        alterado = true;
                    }
                }
            } catch (erro) {
                if (!(erro instanceof UniqueConstraintError)) throw erro;
                registrarErros(item.linha, dados.sku, [{ campo: 'codigo_barras', mensagem: 'Código de barras já usado por outro produto.' }], item.detalhe);
                continue;
            }

            if (item.estoque !== undefined) {
                // estoque_final = max(0, estoque da planilha - unidades de pedidos não cancelados feitos depois de gerado_em).
                // O produto está bloqueado nesta transação: um pedido simultâneo espera e depois baixa o estoque já importado.
                const geradoEm = item.geradoEm || geradoEmPadrao;
                const pedido = geradoEm ? (await descontosDePedidos(geradoEm, idsExistentes, cacheDescontos, transacao)).get(produto.id_produto) || 0 : 0;
                const estoqueFinal = Math.max(0, item.estoque - pedido);
                const descontado = item.estoque - estoqueFinal;
                if (descontado > 0) {
                    relatorio.total_descontado += descontado;
                    relatorio.produtos_com_desconto += 1;
                }
                const observacao = `Importação de catálogo (${origem}), linha ${item.linha}.` + (descontado > 0
                    ? ` Estoque da planilha: ${item.estoque}; descontadas ${descontado} un. de pedidos feitos depois de ${formatarSaoPaulo(geradoEm)}.`
                    : '');
                const movimentacao = await alterarEstoque(produto, estoqueFinal, {
                    tipo: 'importacao',
                    observacao: observacao.slice(0, 500),
                    idUsuario,
                    transacao
                });
                if (movimentacao) {
                    relatorio.movimentacoes_estoque += 1;
                    alterado = true;
                }
            }
            if (existentes.includes(produto)) {
                if (alterado) relatorio.atualizados += 1;
                else relatorio.inalterados += 1;
                if (item.detalhe) item.detalhe.acao = alterado ? 'atualizar' : 'inalterado';
                if (registrarItens && alterado && !registrosAlterados.has(produto.id_produto)) {
                    registrosAlterados.add(produto.id_produto);
                    itens.push({ id_produto: produto.id_produto, acao: 'atualizado', antes: antes || instantaneoCatalogo(produto) });
                }
            }
            if (item.detalhe) {
                const nomesCategoria = resolverCategoria.nomes(produto.id_categoria);
                Object.assign(item.detalhe, {
                    id_produto: produto.id_produto,
                    nome_gerado: produto.nome,
                    categoria_final: nomesCategoria.categoria,
                    subcategoria_final: nomesCategoria.subcategoria,
                    marca_final: nomeDaMarca(produto.id_marca),
                    // null: a planilha não trouxe marca nem fabricante (o produto existente manteve a marca).
                    origem_marca: origemMarca,
                    // Sem categoria vinda desta planilha (nem do mapa): o produto existente manteve a que já tinha.
                    origem_categoria: produto.id_categoria ? (origemCategoria || 'mantida') : 'sem_categoria',
                    tem_foto: Boolean(produto.imagem_url)
                });
            }
        }

        // Proteção: um arquivo vazio, truncado ou com erros desativaria produtos que só "sumiram" por falha
        // no arquivo. Nesses casos, ninguém é desativado e o relatório avisa.
        const arquivoIntegro = relatorio.linhas > 0 && relatorio.com_erro === 0;
        if ((desativarAusentes || desativarLegados) && !arquivoIntegro) {
            relatorio.avisos.push('Nenhum produto foi desativado: a carga completa só desativa ausentes quando o arquivo não tem erros.');
        }
        if ((desativarAusentes || desativarLegados) && arquivoIntegro) {
            const ativos = await Produto.findAll({ where: { ativo: true }, transaction: transacao });
            // Carga completa: todo produto ausente. Catálogo real (seed): só os antigos "SKU-123" sem correspondência.
            const ausentes = ativos.filter((produto) => !skusNoArquivo.has(produto.sku.toUpperCase()) &&
                (desativarAusentes || SKU_LEGADO.test(produto.sku)));
            if (ausentes.length > 0) {
                if (registrarItens) {
                    for (const produto of ausentes) {
                        if (!registrosAlterados.has(produto.id_produto)) {
                            itens.push({ id_produto: produto.id_produto, acao: 'atualizado', antes: instantaneoCatalogo(produto) });
                        }
                    }
                }
                await Produto.update(
                    { ativo: false },
                    { where: { id_produto: ausentes.map((p) => p.id_produto) }, transaction: transacao }
                );
            }
            relatorio.desativados = ausentes.length;
        }
        if (semEstoqueNaPlanilha && relatorio.produtos_sem_estoque_inicial > 0) {
            relatorio.avisos.push(`A planilha não tem a coluna de estoque: ${relatorio.produtos_sem_estoque_inicial} produto(s) novo(s) ` +
                'entram com estoque 0 (indisponíveis) até o estoque ser importado. O estoque dos produtos que já existem não muda.');
        }

        relatorio.abreviacoes_pendentes = [...pendentes.values()].sort((a, b) => b.ocorrencias - a.ocorrencias || a.abreviacao.localeCompare(b.abreviacao));
        relatorio.categorias_sem_mapa = [...semMapa.values()].sort((a, b) => b.ocorrencias - a.ocorrencias || a.categoria_erp.localeCompare(b.categoria_erp));
        relatorio.categorias_criadas = contadorCategorias.total;
        relatorio.marcas_criadas = contadorMarcas.total;
        relatorio.marcas_criadas_nomes = contadorMarcas.nomes.slice(0, 30);
        // Toda linha sai com origem_marca: as que não passaram pela gravação (erro) ou não trouxeram marca nem fabricante
        // recebem a origem que valeria pela mesma ordem; sem regra nem mapa, "fabricante".
        for (const detalhe of detalhes) {
            if (detalhe.origem_marca) continue;
            const entrada = detalhe.fabricante_erp ? mapaFabricantes.get(mapasErp.normalizarNomeErp(detalhe.fabricante_erp)) : null;
            if (mapasErp.regraDoNome(detalhe.nome_erp, regrasMarca)) detalhe.origem_marca = 'regra_nome';
            else if (entrada && entrada.id_marca) detalhe.origem_marca = 'mapa_fabricante';
            else detalhe.origem_marca = 'fabricante';
        }
        if (contadorMarcas.total > 0) {
            const lista = contadorMarcas.nomes.slice(0, 20).join(', ') + (contadorMarcas.total > 20 ? ', ...' : '');
            relatorio.avisos.push(simular
                ? `${contadorMarcas.total} marca(s) nova(s) será(ão) criada(s): ${lista}. Para usar uma marca que já existe, crie uma regra de marca por nome ou mapeie o fabricante antes de confirmar.`
                : `${contadorMarcas.total} marca(s) nova(s) criada(s): ${lista}.`);
        }
        if (coletarLinhas) relatorio.linhas_detalhe = detalhes;
        if (registrarItens) relatorio.itens = itens;
        if (antesDoCommit && !simular) await antesDoCommit(transacao, relatorio);
        if (simular) await transacao.rollback();
        else await transacao.commit();
        return relatorio;
    } catch (erro) {
        await transacao.rollback();
        throw erro;
    }
}

module.exports = { importarCatalogo, montarTabela, criarResolvedorCategorias, COLUNAS, CAMPOS_CATALOGO, APELIDOS };
