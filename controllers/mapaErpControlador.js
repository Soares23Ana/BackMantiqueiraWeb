const { Op, QueryTypes, UniqueConstraintError } = require('sequelize');
const sequelize = require('../db/conn');
const { MapaCategoriaErp, MapaFabricante, MapaMarcaNome, Abreviacao, Categoria, Marca, Produto } = require('../models');
const { ErroApi } = require('../lib/erros');
const { lerPaginacao, montarPaginacao } = require('../lib/paginacao');
const { escaparLike, gerarSlug } = require('../lib/texto');
const { registrarAuditoria } = require('../servicos/auditoria');
const mapasErp = require('../servicos/mapasErp');
const { gerarNomeExibicao } = require('../lib/nomeProduto');

/**
 * Mapas do ERP editáveis pela equipe (/mapas). Toda alteração invalida o cache dos mapas (o importador passa a usar o
 * novo valor na hora) e é auditada com entidade "mapa_erp".
 */
const naoEncontrado = () => new ErroApi(404, 'NAO_ENCONTRADO', 'Entrada do mapa não encontrada.');

function exigirObjeto(corpo) {
    if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) {
        throw new ErroApi(400, 'REQUISICAO_INVALIDA', 'O corpo da requisição deve ser um objeto.');
    }
    return corpo;
}

function falhar(erros) {
    if (erros.length > 0) throw new ErroApi(422, 'VALIDACAO', erros[0].mensagem, erros);
}

const idValido = (valor) => Number.isSafeInteger(valor) && valor > 0;

function lerPendentes(valor) {
    if (valor === undefined || valor === '') return undefined;
    if (valor === 'true') return true;
    if (valor === 'false') return false;
    throw new ErroApi(400, 'FILTRO_INVALIDO', 'pendentes deve ser true ou false.');
}

function lerBusca(valor) {
    if (valor === undefined) return '';
    if (typeof valor !== 'string' || valor.length > 100) throw new ErroApi(400, 'FILTRO_INVALIDO', 'A busca deve ter até 100 caracteres.');
    return valor.trim();
}

async function auditar(req, acao, id, antes, depois, detalhe) {
    await registrarAuditoria({ usuario: req.usuario, acao, entidade: 'mapa_erp', idEntidade: id, antes, depois, detalhe });
}

// ---------- Categorias do ERP ----------

// Valida { id_categoria, id_subcategoria }: categoria principal; subcategoria filha dela. id_categoria null = pendente.
async function validarDestinoCategoria(corpo, { exigir }) {
    const erros = [];
    const dados = {};
    if (exigir || corpo.id_categoria !== undefined) {
        if (corpo.id_categoria === null && !exigir) dados.id_categoria = null;
        else if (!idValido(corpo.id_categoria)) erros.push({ campo: 'id_categoria', mensagem: 'Informe o id_categoria (categoria principal do site).' });
        else dados.id_categoria = corpo.id_categoria;
    }
    if (corpo.id_subcategoria !== undefined && corpo.id_subcategoria !== null && !idValido(corpo.id_subcategoria)) {
        erros.push({ campo: 'id_subcategoria', mensagem: 'O id_subcategoria deve ser o id de uma subcategoria ou null.' });
    }
    falhar(erros);
    if (corpo.id_subcategoria !== undefined || dados.id_categoria !== undefined) dados.id_subcategoria = corpo.id_subcategoria ?? null;
    if (dados.id_categoria) {
        const categoria = await Categoria.findByPk(dados.id_categoria);
        if (!categoria) erros.push({ campo: 'id_categoria', mensagem: 'Categoria não encontrada.' });
        else if (categoria.id_pai) erros.push({ campo: 'id_categoria', mensagem: 'Use uma categoria principal em id_categoria e a subcategoria em id_subcategoria.' });
    }
    if (dados.id_subcategoria) {
        if (!dados.id_categoria) erros.push({ campo: 'id_subcategoria', mensagem: 'A subcategoria exige a categoria.' });
        const sub = await Categoria.findByPk(dados.id_subcategoria);
        if (!sub) erros.push({ campo: 'id_subcategoria', mensagem: 'Subcategoria não encontrada.' });
        else if (sub.id_pai !== dados.id_categoria) erros.push({ campo: 'id_subcategoria', mensagem: 'A subcategoria não pertence à categoria informada.' });
    }
    falhar(erros);
    return dados;
}

async function apresentarCategorias(entradas) {
    const ids = [...new Set(entradas.flatMap((e) => [e.id_categoria, e.id_subcategoria]).filter(Boolean))];
    const nomes = new Map(ids.length === 0 ? [] : (await Categoria.findAll({ where: { id_categoria: ids }, attributes: ['id_categoria', 'nome'], raw: true }))
        .map((c) => [c.id_categoria, c.nome]));
    const nomesErp = entradas.map((e) => e.nome_erp);
    const contagem = new Map(nomesErp.length === 0 ? [] : (await sequelize.query(
        'SELECT categoria_erp AS nome, COUNT(*) AS total FROM produtos WHERE categoria_erp IN (:nomes) GROUP BY categoria_erp',
        { replacements: { nomes: nomesErp }, type: QueryTypes.SELECT }
    )).map((linha) => [mapasErp.normalizarNomeErp(linha.nome), Number(linha.total)]));
    return entradas.map((e) => ({
        id: e.id,
        nome_erp: e.nome_erp,
        id_categoria: e.id_categoria,
        id_subcategoria: e.id_subcategoria,
        categoria: e.id_categoria ? nomes.get(e.id_categoria) || null : null,
        subcategoria: e.id_subcategoria ? nomes.get(e.id_subcategoria) || null : null,
        pendente: !e.id_categoria,
        total_produtos: contagem.get(e.nome_normalizado) || 0,
        criado_em: e.criado_em,
        atualizado_em: e.atualizado_em
    }));
}

function filtroLista(req, campoId) {
    const pendentes = lerPendentes(req.query.pendentes);
    const busca = lerBusca(req.query.busca);
    const where = {};
    if (pendentes === true) where[campoId] = null;
    if (pendentes === false) where[campoId] = { [Op.ne]: null };
    if (busca) where.nome_erp = { [Op.like]: `%${escaparLike(busca)}%` };
    return where;
}

async function listarCategorias(req, res) {
    const paginacao = lerPaginacao(req.query, { limitePadrao: 50, limiteMaximo: 200 });
    const { rows, count } = await MapaCategoriaErp.findAndCountAll({
        where: filtroLista(req, 'id_categoria'),
        order: [['nome_erp', 'ASC'], ['id', 'ASC']],
        limit: paginacao.limite,
        offset: paginacao.offset,
        raw: true
    });
    return res.status(200).json({ itens: await apresentarCategorias(rows), paginacao: montarPaginacao(count, paginacao) });
}

// Produtos com essa categoria do ERP que ainda estão sem categoria passam para a categoria do mapa.
async function aplicarCategoriaAosProdutos(entrada) {
    const destino = entrada.id_subcategoria || entrada.id_categoria;
    if (!destino) return 0;
    const [resultado] = await sequelize.query(
        'UPDATE produtos SET id_categoria = :destino WHERE categoria_erp = :nome AND id_categoria IS NULL',
        { replacements: { destino, nome: entrada.nome_erp } }
    );
    return resultado.affectedRows || 0;
}

function lerNomeErp(corpo) {
    const nome = typeof corpo.nome_erp === 'string' ? corpo.nome_erp.trim() : '';
    if (!nome || nome.length > 255 || !mapasErp.normalizarNomeErp(nome)) {
        throw new ErroApi(422, 'VALIDACAO', 'Informe o nome_erp (até 255 caracteres).', [{ campo: 'nome_erp', mensagem: 'Obrigatório, até 255 caracteres.' }]);
    }
    return nome;
}

function exigirCampos(corpo, permitidos) {
    const extras = Object.keys(corpo).filter((campo) => !permitidos.includes(campo));
    falhar(extras.map((campo) => ({ campo, mensagem: `Campo não permitido: ${campo}.` })));
}

function lerAplicar(corpo) {
    if (corpo.aplicar_aos_produtos === undefined) return false;
    if (typeof corpo.aplicar_aos_produtos !== 'boolean') {
        throw new ErroApi(422, 'VALIDACAO', 'aplicar_aos_produtos deve ser true ou false.', [{ campo: 'aplicar_aos_produtos', mensagem: 'Use true ou false.' }]);
    }
    return corpo.aplicar_aos_produtos;
}

async function criarComUnico(Modelo, dados) {
    try {
        return await Modelo.create(dados);
    } catch (erro) {
        if (!(erro instanceof UniqueConstraintError)) throw erro;
        const existente = await Modelo.findOne({ where: { nome_normalizado: dados.nome_normalizado } });
        throw new ErroApi(409, 'MAPA_DUPLICADO', 'Este nome do ERP já está no mapa; edite a entrada existente.', { id: existente ? existente.id : null });
    }
}

async function criarCategoria(req, res) {
    const corpo = exigirObjeto(req.body);
    exigirCampos(corpo, ['nome_erp', 'id_categoria', 'id_subcategoria', 'aplicar_aos_produtos']);
    const nomeErp = lerNomeErp(corpo);
    const aplicar = lerAplicar(corpo);
    const destino = await validarDestinoCategoria(corpo, { exigir: true });
    const entrada = await criarComUnico(MapaCategoriaErp, { nome_erp: nomeErp, nome_normalizado: mapasErp.normalizarNomeErp(nomeErp), ...destino });
    mapasErp.invalidarMapas();
    const atualizados = aplicar ? await aplicarCategoriaAosProdutos(entrada) : 0;
    await auditar(req, 'mapa_erp.categoria.criar', entrada.id, undefined, entrada.toJSON(), aplicar ? { atualizados } : undefined);
    const [item] = await apresentarCategorias([entrada.toJSON()]);
    return res.status(201).json({ ...item, atualizados });
}

async function atualizarCategoria(req, res) {
    const corpo = exigirObjeto(req.body);
    exigirCampos(corpo, ['id_categoria', 'id_subcategoria', 'aplicar_aos_produtos', 'nome_erp']);
    if (corpo.nome_erp !== undefined) {
        throw new ErroApi(422, 'VALIDACAO', 'O nome do ERP não muda; apague a entrada e crie outra.', [{ campo: 'nome_erp', mensagem: 'Não pode ser alterado.' }]);
    }
    const entrada = await MapaCategoriaErp.findByPk(Number(req.params.id) || 0);
    if (!entrada) throw naoEncontrado();
    const aplicar = lerAplicar(corpo);
    const destino = await validarDestinoCategoria(corpo, { exigir: corpo.id_categoria === undefined ? false : corpo.id_categoria !== null });
    if (destino.id_categoria === undefined && destino.id_subcategoria !== undefined) {
        // Só a subcategoria: valida contra a categoria atual da entrada.
        Object.assign(destino, await validarDestinoCategoria({ id_categoria: entrada.id_categoria, id_subcategoria: destino.id_subcategoria }, { exigir: true }));
    }
    if (destino.id_categoria === null) destino.id_subcategoria = null;
    const antes = entrada.toJSON();
    await entrada.update(destino);
    mapasErp.invalidarMapas();
    const atualizados = aplicar ? await aplicarCategoriaAosProdutos(entrada) : 0;
    await auditar(req, 'mapa_erp.categoria.atualizar', entrada.id, antes, entrada.toJSON(), aplicar ? { atualizados } : undefined);
    const [item] = await apresentarCategorias([entrada.toJSON()]);
    return res.status(200).json({ ...item, atualizados });
}

async function excluir(Modelo, acao, req, res) {
    const entrada = await Modelo.findByPk(Number(req.params.id) || 0);
    if (!entrada) throw naoEncontrado();
    const antes = entrada.toJSON();
    await entrada.destroy();
    mapasErp.invalidarMapas();
    await auditar(req, acao, antes.id, antes);
    return res.status(204).send();
}

const excluirCategoria = (req, res) => excluir(MapaCategoriaErp, 'mapa_erp.categoria.excluir', req, res);

// ---------- Fabricantes ----------

async function apresentarFabricantes(entradas) {
    const ids = [...new Set(entradas.map((e) => e.id_marca).filter(Boolean))];
    const nomes = new Map(ids.length === 0 ? [] : (await Marca.findAll({ where: { id_marca: ids }, attributes: ['id_marca', 'nome'], raw: true }))
        .map((m) => [m.id_marca, m.nome]));
    const nomesErp = entradas.map((e) => e.nome_erp);
    const contagem = new Map(nomesErp.length === 0 ? [] : (await sequelize.query(
        'SELECT fabricante_erp AS nome, COUNT(*) AS total FROM produtos WHERE fabricante_erp IN (:nomes) GROUP BY fabricante_erp',
        { replacements: { nomes: nomesErp }, type: QueryTypes.SELECT }
    )).map((linha) => [mapasErp.normalizarNomeErp(linha.nome), Number(linha.total)]));
    return entradas.map((e) => ({
        id: e.id,
        nome_erp: e.nome_erp,
        id_marca: e.id_marca,
        marca: e.id_marca ? nomes.get(e.id_marca) || null : null,
        pendente: !e.id_marca,
        total_produtos: contagem.get(e.nome_normalizado) || 0,
        criado_em: e.criado_em,
        atualizado_em: e.atualizado_em
    }));
}

async function listarFabricantes(req, res) {
    const paginacao = lerPaginacao(req.query, { limitePadrao: 50, limiteMaximo: 200 });
    const { rows, count } = await MapaFabricante.findAndCountAll({
        where: filtroLista(req, 'id_marca'),
        order: [['nome_erp', 'ASC'], ['id', 'ASC']],
        limit: paginacao.limite,
        offset: paginacao.offset,
        raw: true
    });
    return res.status(200).json({ itens: await apresentarFabricantes(rows), paginacao: montarPaginacao(count, paginacao) });
}

// { id_marca } ou { nome_marca_nova } (cria a marca, ou usa a que já tem esse nome). id_marca null = pendente.
async function validarDestinoMarca(corpo, { exigir }) {
    if (corpo.nome_marca_nova !== undefined) {
        if (corpo.id_marca !== undefined && corpo.id_marca !== null) {
            throw new ErroApi(422, 'VALIDACAO', 'Informe id_marca OU nome_marca_nova.', [{ campo: 'nome_marca_nova', mensagem: 'Use um dos dois.' }]);
        }
        const nome = typeof corpo.nome_marca_nova === 'string' ? corpo.nome_marca_nova.trim() : '';
        const slug = gerarSlug(nome);
        if (!nome || nome.length > 100 || !slug) {
            throw new ErroApi(422, 'VALIDACAO', 'O nome da nova marca deve ter de 1 a 100 caracteres, com letras ou números.',
                [{ campo: 'nome_marca_nova', mensagem: 'De 1 a 100 caracteres.' }]);
        }
        const [marca, criada] = await Marca.findOrCreate({ where: { slug }, defaults: { nome, slug } });
        return { dados: { id_marca: marca.id_marca }, marcaCriada: criada ? marca : null };
    }
    if (corpo.id_marca === undefined && !exigir) return { dados: {} };
    if (corpo.id_marca === null && !exigir) return { dados: { id_marca: null } };
    if (!idValido(corpo.id_marca)) {
        throw new ErroApi(422, 'VALIDACAO', 'Informe o id_marca ou o nome_marca_nova.', [{ campo: 'id_marca', mensagem: 'Obrigatório.' }]);
    }
    if (!(await Marca.findByPk(corpo.id_marca))) {
        throw new ErroApi(422, 'VALIDACAO', 'Marca não encontrada.', [{ campo: 'id_marca', mensagem: 'Marca não encontrada.' }]);
    }
    return { dados: { id_marca: corpo.id_marca } };
}

// Produtos desse fabricante sem marca, ou com a marca criada automaticamente com o mesmo nome, passam para a marca do mapa.
async function aplicarMarcaAosProdutos(entrada) {
    if (!entrada.id_marca) return 0;
    const automatica = await Marca.findOne({ where: { slug: gerarSlug(entrada.nome_erp) }, attributes: ['id_marca'] });
    const [resultado] = await sequelize.query(
        `UPDATE produtos SET id_marca = :marca
         WHERE fabricante_erp = :nome AND (id_marca IS NULL ${automatica ? 'OR id_marca = :automatica' : ''}) AND (id_marca IS NULL OR id_marca <> :marca)`,
        { replacements: { marca: entrada.id_marca, nome: entrada.nome_erp, automatica: automatica ? automatica.id_marca : null } }
    );
    return resultado.affectedRows || 0;
}

async function criarFabricante(req, res) {
    const corpo = exigirObjeto(req.body);
    exigirCampos(corpo, ['nome_erp', 'id_marca', 'nome_marca_nova', 'aplicar_aos_produtos']);
    const nomeErp = lerNomeErp(corpo);
    const aplicar = lerAplicar(corpo);
    const { dados, marcaCriada } = await validarDestinoMarca(corpo, { exigir: true });
    const entrada = await criarComUnico(MapaFabricante, { nome_erp: nomeErp, nome_normalizado: mapasErp.normalizarNomeErp(nomeErp), ...dados });
    mapasErp.invalidarMapas();
    const atualizados = aplicar ? await aplicarMarcaAosProdutos(entrada) : 0;
    await auditar(req, 'mapa_erp.fabricante.criar', entrada.id, undefined, entrada.toJSON(),
        { atualizados, ...(marcaCriada && { marca_criada: marcaCriada.nome }) });
    const [item] = await apresentarFabricantes([entrada.toJSON()]);
    return res.status(201).json({ ...item, atualizados });
}

async function atualizarFabricante(req, res) {
    const corpo = exigirObjeto(req.body);
    exigirCampos(corpo, ['id_marca', 'nome_marca_nova', 'aplicar_aos_produtos']);
    const entrada = await MapaFabricante.findByPk(Number(req.params.id) || 0);
    if (!entrada) throw naoEncontrado();
    const aplicar = lerAplicar(corpo);
    const { dados, marcaCriada } = await validarDestinoMarca(corpo, { exigir: false });
    const antes = entrada.toJSON();
    await entrada.update(dados);
    mapasErp.invalidarMapas();
    const atualizados = aplicar ? await aplicarMarcaAosProdutos(entrada) : 0;
    await auditar(req, 'mapa_erp.fabricante.atualizar', entrada.id, antes, entrada.toJSON(),
        aplicar || marcaCriada ? { atualizados, ...(marcaCriada && { marca_criada: marcaCriada.nome }) } : undefined);
    const [item] = await apresentarFabricantes([entrada.toJSON()]);
    return res.status(200).json({ ...item, atualizados });
}

const excluirFabricante = (req, res) => excluir(MapaFabricante, 'mapa_erp.fabricante.excluir', req, res);

// ---------- Abreviações ----------

function validarAbreviacao(corpo, { parcial, atual }) {
    exigirCampos(corpo, ['palavra', 'expansao', 'tipo']);
    const erros = [];
    const dados = {};
    if (!parcial || corpo.palavra !== undefined) {
        const palavra = typeof corpo.palavra === 'string' ? mapasErp.normalizarPalavra(corpo.palavra) : '';
        // Pode ter espaço, para abreviações que dependem da palavra anterior (ex.: "GEL D." => "Gel Dental").
        if (!palavra || palavra.length > 60) {
            erros.push({ campo: 'palavra', mensagem: 'A palavra deve ter de 1 a 60 caracteres (ex.: SAB.LIQ. ou GEL D.).' });
        }
        dados.palavra = palavra;
    }
    if (!parcial || corpo.tipo !== undefined) {
        if (!Abreviacao.TIPOS.includes(corpo.tipo)) erros.push({ campo: 'tipo', mensagem: `O tipo deve ser: ${Abreviacao.TIPOS.join(', ')}.` });
        dados.tipo = corpo.tipo;
    }
    if (corpo.expansao !== undefined) {
        if (corpo.expansao !== null && (typeof corpo.expansao !== 'string' || corpo.expansao.trim().length > 120)) {
            erros.push({ campo: 'expansao', mensagem: 'A expansão deve ter até 120 caracteres.' });
        }
        dados.expansao = corpo.expansao === null ? null : String(corpo.expansao).trim() || null;
    }
    const tipo = dados.tipo || (atual && atual.tipo);
    const expansao = dados.expansao !== undefined ? dados.expansao : atual && atual.expansao;
    if (tipo === 'expandir' && !expansao) erros.push({ campo: 'expansao', mensagem: 'O tipo "expandir" exige a expansão.' });
    if (tipo && tipo !== 'expandir') dados.expansao = null;
    if (parcial && Object.keys(corpo).length === 0) erros.push({ campo: null, mensagem: 'Informe ao menos um campo para atualizar.' });
    falhar(erros);
    return dados;
}

const apresentarAbreviacao = (a) => ({ id: a.id, palavra: a.palavra, expansao: a.expansao, tipo: a.tipo, criado_em: a.criado_em, atualizado_em: a.atualizado_em });

async function listarAbreviacoes(req, res) {
    const paginacao = lerPaginacao(req.query, { limitePadrao: 100, limiteMaximo: 500 });
    const where = {};
    if (req.query.tipo !== undefined && req.query.tipo !== '') {
        if (!Abreviacao.TIPOS.includes(req.query.tipo)) throw new ErroApi(400, 'FILTRO_INVALIDO', `tipo deve ser: ${Abreviacao.TIPOS.join(', ')}.`);
        where.tipo = req.query.tipo;
    }
    const busca = lerBusca(req.query.busca);
    if (busca) {
        const termo = `%${escaparLike(busca)}%`;
        where[Op.or] = [{ palavra: { [Op.like]: `%${escaparLike(busca.toUpperCase())}%` } }, { expansao: { [Op.like]: termo } }];
    }
    const { rows, count } = await Abreviacao.findAndCountAll({ where, order: [['palavra', 'ASC']], limit: paginacao.limite, offset: paginacao.offset });
    return res.status(200).json({ itens: rows.map(apresentarAbreviacao), paginacao: montarPaginacao(count, paginacao) });
}

async function gravarAbreviacao(acao) {
    try {
        return await acao();
    } catch (erro) {
        if (erro instanceof UniqueConstraintError) throw new ErroApi(409, 'ABREVIACAO_DUPLICADA', 'Esta palavra já está no dicionário.');
        throw erro;
    }
}

/**
 * aplicar_aos_produtos: gera de novo o nome dos produtos já importados cujo nome do ERP contém a palavra, com o
 * dicionário atual, MENOS os de nome editado à mão (nome_manual). Devolve quantos nomes mudaram.
 */
async function reaplicarNomes(palavra) {
    const nucleo = palavra.replace(/[./-]+$/, '');
    if (!nucleo) return 0;
    const dicionario = await mapasErp.carregarDicionarioDoBanco();
    const produtos = await Produto.findAll({
        where: { nome_manual: false, nome_erp: { [Op.like]: `%${escaparLike(nucleo)}%` } },
        attributes: ['id_produto', 'nome', 'nome_erp']
    });
    let atualizados = 0;
    for (const produto of produtos) {
        const nome = gerarNomeExibicao(produto.nome_erp, dicionario).nome.slice(0, 150);
        if (nome && nome !== produto.nome) {
            await produto.update({ nome });
            atualizados += 1;
        }
    }
    return atualizados;
}

// Separa aplicar_aos_produtos do resto do corpo da abreviação.
function corpoAbreviacao(req) {
    const { aplicar_aos_produtos: _, ...corpo } = exigirObjeto(req.body);
    return { corpo, aplicar: lerAplicar(req.body) };
}

async function criarAbreviacao(req, res) {
    const { corpo, aplicar } = corpoAbreviacao(req);
    const dados = validarAbreviacao(corpo, { parcial: false });
    const registro = await gravarAbreviacao(() => Abreviacao.create(dados));
    mapasErp.invalidarMapas();
    const atualizados = aplicar ? await reaplicarNomes(registro.palavra) : 0;
    await auditar(req, 'mapa_erp.abreviacao.criar', registro.id, undefined, apresentarAbreviacao(registro), aplicar ? { atualizados } : undefined);
    return res.status(201).json({ ...apresentarAbreviacao(registro), ...(aplicar && { atualizados }) });
}

async function atualizarAbreviacao(req, res) {
    const registro = await Abreviacao.findByPk(Number(req.params.id) || 0);
    if (!registro) throw new ErroApi(404, 'NAO_ENCONTRADO', 'Abreviação não encontrada.');
    const { corpo, aplicar } = corpoAbreviacao(req);
    // Só { aplicar_aos_produtos: true }: reaplica sem mudar a palavra.
    const dados = aplicar && Object.keys(corpo).length === 0 ? {} : validarAbreviacao(corpo, { parcial: true, atual: registro });
    const antes = apresentarAbreviacao(registro);
    await gravarAbreviacao(() => registro.update(dados));
    mapasErp.invalidarMapas();
    const atualizados = aplicar ? await reaplicarNomes(registro.palavra) : 0;
    await auditar(req, 'mapa_erp.abreviacao.atualizar', registro.id, antes, apresentarAbreviacao(registro), aplicar ? { atualizados } : undefined);
    return res.status(200).json({ ...apresentarAbreviacao(registro), ...(aplicar && { atualizados }) });
}

async function excluirAbreviacao(req, res) {
    const registro = await Abreviacao.findByPk(Number(req.params.id) || 0);
    if (!registro) throw new ErroApi(404, 'NAO_ENCONTRADO', 'Abreviação não encontrada.');
    const antes = apresentarAbreviacao(registro);
    await registro.destroy();
    mapasErp.invalidarMapas();
    await auditar(req, 'mapa_erp.abreviacao.excluir', antes.id, antes);
    return res.status(204).send();
}

// ---------- Regras de marca por palavra no nome ----------

const CAMPOS_REGRA = ['palavra', 'id_marca', 'prioridade', 'ativo', 'aplicar_aos_produtos'];

async function apresentarRegras(regras) {
    const ids = [...new Set(regras.map((r) => r.id_marca))];
    const marcas = new Map(ids.length === 0 ? [] : (await Marca.findAll({ where: { id_marca: ids }, attributes: ['id_marca', 'nome', 'slug'], raw: true }))
        .map((m) => [m.id_marca, m]));
    return regras.map((r) => {
        const marca = marcas.get(r.id_marca);
        return {
            id: r.id,
            palavra: r.palavra,
            id_marca: r.id_marca,
            marca: marca ? marca.nome : null,
            marca_slug: marca ? marca.slug : null,
            prioridade: r.prioridade,
            ativo: Boolean(r.ativo),
            criado_em: r.criado_em,
            atualizado_em: r.atualizado_em
        };
    });
}

// GET /mapas/marcas-nome?ativo=&busca=&pagina=&limite=: na ordem de decisão (prioridade maior primeiro, depois a mais antiga).
async function listarRegrasMarca(req, res) {
    const paginacao = lerPaginacao(req.query, { limitePadrao: 100, limiteMaximo: 500 });
    const where = {};
    if (req.query.ativo !== undefined && req.query.ativo !== '') {
        if (!['true', 'false'].includes(req.query.ativo)) throw new ErroApi(400, 'FILTRO_INVALIDO', 'ativo deve ser true ou false.');
        where.ativo = req.query.ativo === 'true';
    }
    const busca = lerBusca(req.query.busca);
    if (busca) where.nome_normalizado = { [Op.like]: `%${escaparLike(mapasErp.normalizarPalavraMarca(busca))}%` };
    const { rows, count } = await MapaMarcaNome.findAndCountAll({
        where, order: [['prioridade', 'DESC'], ['id', 'ASC']], limit: paginacao.limite, offset: paginacao.offset, raw: true
    });
    return res.status(200).json({ itens: await apresentarRegras(rows), paginacao: montarPaginacao(count, paginacao) });
}

// Valida { palavra, id_marca, prioridade?, ativo? }. palavra: 1 a 60 caracteres, com letras ou números.
async function validarRegra(corpo, { parcial }) {
    const erros = [];
    const dados = {};
    if (!parcial || corpo.palavra !== undefined) {
        const palavra = typeof corpo.palavra === 'string' ? mapasErp.normalizarPalavra(corpo.palavra) : '';
        const normalizada = mapasErp.normalizarPalavraMarca(palavra);
        if (!palavra || palavra.length > 60 || !normalizada) {
            erros.push({ campo: 'palavra', mensagem: 'Informe a palavra (até 60 caracteres, com letras ou números).' });
        } else {
            Object.assign(dados, { palavra, nome_normalizado: normalizada });
        }
    }
    if (!parcial || corpo.id_marca !== undefined) {
        if (!idValido(corpo.id_marca)) erros.push({ campo: 'id_marca', mensagem: 'Informe o id_marca (marca do site).' });
        else if (!(await Marca.findByPk(corpo.id_marca))) erros.push({ campo: 'id_marca', mensagem: 'Marca não encontrada.' });
        else dados.id_marca = corpo.id_marca;
    }
    if (corpo.prioridade !== undefined) {
        if (!Number.isSafeInteger(corpo.prioridade) || corpo.prioridade < -1000 || corpo.prioridade > 1000) {
            erros.push({ campo: 'prioridade', mensagem: 'prioridade deve ser um inteiro de -1000 a 1000.' });
        } else dados.prioridade = corpo.prioridade;
    }
    if (corpo.ativo !== undefined) {
        if (typeof corpo.ativo !== 'boolean') erros.push({ campo: 'ativo', mensagem: 'ativo deve ser true ou false.' });
        else dados.ativo = corpo.ativo;
    }
    falhar(erros);
    return dados;
}

async function gravarRegra(acao) {
    try {
        return await acao();
    } catch (erro) {
        if (!(erro instanceof UniqueConstraintError)) throw erro;
        throw new ErroApi(409, 'MAPA_DUPLICADO', 'Já existe uma regra com esta palavra; edite a regra existente.');
    }
}

const AVISO_APLICAR = 'Produtos com a marca trocada à mão (registrada na auditoria) não foram alterados; só os que têm ' +
    'a palavra no nome do ERP e esta regra como a vencedora.';

/**
 * aplicar_aos_produtos: reclassifica os produtos existentes cujo nome do ERP contém a palavra e para os quais esta regra
 * é a vencedora (considerando as outras regras ativas e as prioridades), menos os que tiveram a marca trocada à mão
 * (edição de produto com mudança de id_marca na auditoria). Devolve { atualizados, ignorados_editados_a_mao }.
 */
async function aplicarRegraAosProdutos(regra) {
    if (!regra.ativo) return { atualizados: 0, ignorados_editados_a_mao: 0 };
    const regras = await mapasErp.carregarRegrasMarca();
    const palavras = regra.nome_normalizado.split(' ');
    // Pré-filtro no banco (LIKE de cada palavra); a confirmação de palavra inteira e da regra vencedora é feita aqui.
    const candidatos = await Produto.findAll({
        where: { [Op.and]: [{ nome_erp: { [Op.ne]: null } }, ...palavras.map((p) => ({ nome_erp: { [Op.like]: `%${escaparLike(p)}%` } }))] },
        attributes: ['id_produto', 'nome_erp', 'id_marca'],
        raw: true
    });
    const alvo = candidatos.filter((p) => {
        const vencedora = mapasErp.regraDoNome(p.nome_erp, regras);
        return vencedora && vencedora.id === regra.id && p.id_marca !== regra.id_marca;
    });
    if (alvo.length === 0) return { atualizados: 0, ignorados_editados_a_mao: 0 };
    const editados = new Set((await sequelize.query(
        `SELECT DISTINCT CAST(id_entidade AS UNSIGNED) AS id FROM auditoria
         WHERE entidade = 'produto' AND acao = 'produto.editar' AND id_entidade IN (:ids)
           AND JSON_EXTRACT(resumo, '$.alteracoes.id_marca') IS NOT NULL`,
        { replacements: { ids: alvo.map((p) => String(p.id_produto)) }, type: QueryTypes.SELECT }
    )).map((linha) => Number(linha.id)));
    const ids = alvo.map((p) => p.id_produto).filter((id) => !editados.has(id));
    if (ids.length > 0) await Produto.update({ id_marca: regra.id_marca }, { where: { id_produto: ids } });
    return { atualizados: ids.length, ignorados_editados_a_mao: alvo.length - ids.length };
}

async function responderRegra(req, res, status, regra, acao, antes) {
    const aplicar = lerAplicar(req.body);
    const resultado = aplicar ? await aplicarRegraAosProdutos(regra) : null;
    await auditar(req, acao, regra.id, antes, regra.toJSON(), resultado || undefined);
    const [item] = await apresentarRegras([regra.toJSON()]);
    return res.status(status).json({ ...item, ...(resultado ? { ...resultado, aviso: AVISO_APLICAR } : { atualizados: 0 }) });
}

async function criarRegraMarca(req, res) {
    const corpo = exigirObjeto(req.body);
    exigirCampos(corpo, CAMPOS_REGRA);
    lerAplicar(corpo);
    const dados = await validarRegra(corpo, { parcial: false });
    const regra = await gravarRegra(() => MapaMarcaNome.create(dados));
    mapasErp.invalidarMapas();
    return responderRegra(req, res, 201, regra, 'mapa_erp.marca_nome.criar', undefined);
}

async function atualizarRegraMarca(req, res) {
    const corpo = exigirObjeto(req.body);
    exigirCampos(corpo, CAMPOS_REGRA);
    lerAplicar(corpo);
    const regra = await MapaMarcaNome.findByPk(Number(req.params.id) || 0);
    if (!regra) throw new ErroApi(404, 'NAO_ENCONTRADO', 'Regra de marca não encontrada.');
    const dados = await validarRegra(corpo, { parcial: true });
    const antes = regra.toJSON();
    await gravarRegra(() => regra.update(dados));
    mapasErp.invalidarMapas();
    return responderRegra(req, res, 200, regra, 'mapa_erp.marca_nome.atualizar', antes);
}

async function excluirRegraMarca(req, res) {
    const regra = await MapaMarcaNome.findByPk(Number(req.params.id) || 0);
    if (!regra) throw new ErroApi(404, 'NAO_ENCONTRADO', 'Regra de marca não encontrada.');
    const antes = regra.toJSON();
    await regra.destroy();
    mapasErp.invalidarMapas();
    await auditar(req, 'mapa_erp.marca_nome.excluir', antes.id, antes);
    return res.status(204).send();
}

module.exports = {
    listarRegrasMarca, criarRegraMarca, atualizarRegraMarca, excluirRegraMarca,
    listarCategorias, criarCategoria, atualizarCategoria, excluirCategoria,
    listarFabricantes, criarFabricante, atualizarFabricante, excluirFabricante,
    listarAbreviacoes, criarAbreviacao, atualizarAbreviacao, excluirAbreviacao
};
