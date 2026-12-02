const { ErroApi } = require('../lib/erros');
const { lerPaginacao, montarPaginacao } = require('../lib/paginacao');
const servico = require('../servicos/importacaoCompleta');
const { gerarModelo } = require('../servicos/modelosPlanilha');

function lerBooleano(valor, campo) {
    if (valor === undefined || valor === '' || valor === null) return false;
    if (valor === 'true' || valor === true) return true;
    if (valor === 'false' || valor === false) return false;
    throw new ErroApi(422, 'VALIDACAO', `${campo} deve ser true ou false.`, [{ campo, mensagem: 'Use true ou false.' }]);
}

function lerCategoriaComo(valor) {
    if (valor === undefined || valor === null || valor === '') return undefined;
    if (!['erp', 'site'].includes(valor)) {
        throw new ErroApi(422, 'VALIDACAO', 'categoria_como deve ser "erp" ou "site".', [{ campo: 'categoria_como', mensagem: 'Use "erp" ou "site".' }]);
    }
    return valor;
}

// POST /importacoes/previa (multipart: planilha, zip?, substituir_fotos?, categoria_como?).
async function criarPrevia(req, res) {
    const [planilha] = (req.files && req.files.planilha) || [];
    const [zip] = (req.files && req.files.zip) || [];
    if (!planilha) throw new ErroApi(422, 'VALIDACAO', 'Envie a planilha (.xlsx ou .csv) no campo "planilha".', [{ campo: 'planilha', mensagem: 'Obrigatória.' }]);
    const corpo = req.body || {};
    const lote = await servico.criarPrevia({
        planilha: { caminho: planilha.path, nome: planilha.originalname },
        zip: zip ? { caminho: zip.path, nome: zip.originalname } : null,
        substituirFotos: lerBooleano(corpo.substituir_fotos, 'substituir_fotos'),
        categoriaComo: lerCategoriaComo(corpo.categoria_como),
        usuario: req.usuario
    });
    return res.status(201).json(await servico.apresentarEstado(lote));
}

async function obter(req, res) {
    return res.status(200).json(await servico.apresentarEstado(await servico.buscarLote(req.params.id)));
}

async function listar(req, res) {
    const paginacao = lerPaginacao(req.query);
    const { importacoes, total } = await servico.listarLotes(paginacao);
    return res.status(200).json({ importacoes, paginacao: montarPaginacao(total, paginacao) });
}

async function linhas(req, res) {
    const paginacao = lerPaginacao(req.query, { limitePadrao: 50, limiteMaximo: 200 });
    const lote = await servico.buscarLote(req.params.id);
    const { itens, total } = servico.listarLinhas(lote, req.query.filtro || 'todas', paginacao);
    return res.status(200).json({ itens, paginacao: montarPaginacao(total, paginacao) });
}

async function definirNome(req, res) {
    const lote = await servico.buscarLote(req.params.id);
    const linha = await servico.definirNomeLinha(lote, req.params.linha, (req.body || {}).nome);
    return res.status(200).json(linha);
}

async function reanalisar(req, res) {
    const lote = await servico.buscarLote(req.params.id);
    await servico.reanalisar(lote, lerCategoriaComo((req.body || {}).categoria_como));
    return res.status(200).json(await servico.apresentarEstado(lote));
}

async function confirmar(req, res) {
    const lote = await servico.buscarLote(req.params.id);
    const atualizado = await servico.confirmar(lote, { cargaCompleta: lerBooleano((req.body || {}).carga_completa, 'carga_completa') }, req.usuario);
    return res.status(202).json({ id_importacao: atualizado.id_importacao, status: 'processando' });
}

async function cancelar(req, res) {
    const lote = await servico.cancelar(await servico.buscarLote(req.params.id), req.usuario);
    return res.status(200).json(await servico.apresentarEstado(lote));
}

async function desfazer(req, res) {
    const lote = await servico.buscarLote(req.params.id);
    const resultado = await servico.desfazer(lote, req.usuario);
    return res.status(200).json({ ...(await servico.apresentarEstado(lote)), resultado });
}

async function relatorioCsv(req, res) {
    const lote = await servico.buscarLote(req.params.id);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="importacao-${lote.id_importacao}-relatorio.csv"`);
    return res.status(200).send(servico.montarRelatorioCsv(lote));
}

async function modelo(req, res) {
    const buffer = await gerarModelo(req.params.nome);
    if (!buffer) throw new ErroApi(404, 'NAO_ENCONTRADO', 'Modelo não encontrado. Use completo.xlsx ou estoque.xlsx.');
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', `attachment; filename="modelo-${req.params.nome}.xlsx"`);
    return res.status(200).send(buffer);
}

module.exports = { criarPrevia, obter, listar, linhas, definirNome, reanalisar, confirmar, cancelar, desfazer, relatorioCsv, modelo };
