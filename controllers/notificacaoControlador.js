const { NotificacaoCliente } = require('../models');
const { ErroApi } = require('../lib/erros');
const { lerPaginacao, montarPaginacao } = require('../lib/paginacao');

// Notificações no site do cliente logado (só as próprias). Criadas por servicos/notificacoes.js.

function apresentar(notificacao) {
    return {
        id_notificacao: notificacao.id_notificacao,
        id_pedido: notificacao.id_pedido,
        tipo: notificacao.tipo,
        titulo: notificacao.titulo,
        mensagem: notificacao.mensagem,
        lida: notificacao.lida_em !== null,
        lida_em: notificacao.lida_em,
        criado_em: notificacao.criado_em
    };
}

const contarNaoLidas = (idUsuario) => NotificacaoCliente.count({ where: { id_usuario: idUsuario, lida_em: null } });

// GET /minha-conta/notificacoes?pagina=&limite= : mais recentes primeiro, com o total de não lidas.
async function listar(req, res) {
    const paginacao = lerPaginacao(req.query, { limitePadrao: 20, limiteMaximo: 100 });
    const [{ rows, count }, naoLidas] = await Promise.all([
        NotificacaoCliente.findAndCountAll({
            where: { id_usuario: req.usuario.id },
            order: [['criado_em', 'DESC'], ['id_notificacao', 'DESC']],
            limit: paginacao.limite,
            offset: paginacao.offset
        }),
        contarNaoLidas(req.usuario.id)
    ]);
    return res.status(200).json({
        notificacoes: rows.map(apresentar),
        nao_lidas: naoLidas,
        paginacao: montarPaginacao(count, paginacao)
    });
}

// GET /minha-conta/notificacoes/contador : só o número, para o selo do sino.
async function contador(req, res) {
    return res.status(200).json({ nao_lidas: await contarNaoLidas(req.usuario.id) });
}

// PATCH /minha-conta/notificacoes/:id/lida : marca uma como lida (repetir não muda a data). De outro cliente: 404.
async function marcarLida(req, res) {
    const id = Number(req.params.id);
    const notificacao = Number.isSafeInteger(id) && id > 0
        ? await NotificacaoCliente.findOne({ where: { id_notificacao: id, id_usuario: req.usuario.id } })
        : null;
    if (!notificacao) {
        throw new ErroApi(404, 'NAO_ENCONTRADO', 'Notificação não encontrada.');
    }
    if (notificacao.lida_em === null) {
        await notificacao.update({ lida_em: new Date() });
        // Relê para devolver a data como ficou gravada (o banco guarda segundos, sem milissegundos).
        await notificacao.reload();
    }
    return res.status(200).json({
        mensagem: 'Notificação marcada como lida.',
        notificacao: apresentar(notificacao),
        nao_lidas: await contarNaoLidas(req.usuario.id)
    });
}

// POST /minha-conta/notificacoes/marcar-todas-lidas
async function marcarTodasLidas(req, res) {
    const [marcadas] = await NotificacaoCliente.update(
        { lida_em: new Date() },
        { where: { id_usuario: req.usuario.id, lida_em: null } }
    );
    return res.status(200).json({ mensagem: 'Notificações marcadas como lidas.', marcadas, nao_lidas: 0 });
}

module.exports = { listar, contador, marcarLida, marcarTodasLidas };
