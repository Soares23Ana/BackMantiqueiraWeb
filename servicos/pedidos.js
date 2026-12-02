const { Op, UniqueConstraintError } = require('sequelize');
const sequelize = require('../db/conn');
const { Produto, Pedido, ItemPedido, Endereco, PedidoHistorico, Carrinho, Usuario } = require('../models');
const { ErroApi } = require('../lib/erros');
const { ehEquipe } = require('../lib/perfis');
const { datasDeEntrega, hojeEmSaoPaulo, diaMes } = require('../lib/feriados');
const { alterarEstoque, disponibilidade } = require('./estoque');
const { registrarAuditoria } = require('./auditoria');
const { notificarStatusPedido, montarAvisoWhatsapp } = require('./notificacoes');

// Fluxo operacional: cada status só avança para o próximo.
const PROXIMO_STATUS = {
    'Aguardando Separação': 'Em Separação',
    'Em Separação': 'Saiu para Entrega',
    'Saiu para Entrega': 'Entregue'
};
// Até onde o pedido pode ser cancelado (cliente: só antes da separação começar).
const CANCELAVEL_PELA_EQUIPE = ['Aguardando Separação', 'Em Separação'];
const CANCELAVEL_PELO_CLIENTE = ['Aguardando Separação'];

function podeCancelar(pedido, usuario) {
    if (usuario.tipo === 'cliente') {
        return Number(pedido.id_cliente) === Number(usuario.id) && CANCELAVEL_PELO_CLIENTE.includes(pedido.status);
    }
    return usuario.tipo === 'equipe' && CANCELAVEL_PELA_EQUIPE.includes(pedido.status);
}

async function registrarHistorico(pedido, statusAnterior, { idUsuario, observacao = null, transacao }) {
    await PedidoHistorico.create({
        id_pedido: pedido.id_pedido,
        status_anterior: statusAnterior,
        status_novo: pedido.status,
        id_usuario: idUsuario,
        observacao
    }, { transaction: transacao });
}

/**
 * Avisa o cliente da mudança de status: grava a notificação no site na MESMA transação da mudança
 * (servicos/notificacoes.js). O envio automático por WhatsApp, se um dia houver provedor, acontece depois do commit.
 */
function notificar(pedido, transacao) {
    return notificarStatusPedido(pedido, transacao);
}

// Pedido "parado": nestes status há mais horas que a configuração horas_pedido_parado, contando da última mudança.
const STATUS_PARAVEIS = ['Aguardando Separação', 'Em Separação'];

/**
 * Expressão SQL (booleana) de "pedido parado" para a tabela de pedidos com o apelido informado. A última mudança de
 * status é o registro mais novo de pedido_historico (índice idx_historico_pedido); sem histórico, a data do pedido.
 */
function sqlPedidoParado(apelido, horas) {
    const corte = sequelize.escape(new Date(Date.now() - horas * 60 * 60 * 1000));
    const status = STATUS_PARAVEIS.map((valor) => sequelize.escape(valor)).join(', ');
    return `(${apelido}.status IN (${status}) AND COALESCE(
        (SELECT MAX(h.criado_em) FROM pedido_historico h WHERE h.id_pedido = ${apelido}.id_pedido),
        ${apelido}.data_pedido) < ${corte})`;
}

async function lerHorasPedidoParado() {
    return require('./configuracoes').obterNumero('horas_pedido_parado');
}

/**
 * Datas de entrega que o cliente pode escolher: dias úteis (sem fim de semana nem feriado nacional) a partir do
 * prazo mínimo (configuração prazo_minimo_dias_uteis) até 90 dias depois de hoje (horário de São Paulo).
 */
async function obterDatasEntrega() {
    const prazo = await require('./configuracoes').obterNumero('prazo_minimo_dias_uteis');
    const { primeira, ultima, datas } = datasDeEntrega({ hoje: hojeEmSaoPaulo(), prazoMinimoDiasUteis: prazo, janelaDias: 90 });
    return { prazo_minimo_dias_uteis: prazo, primeira_data: primeira, ultima_data: ultima, datas };
}

/**
 * Valida o corpo do checkout. Itens repetidos são somados. "datasEntrega" é o resultado de obterDatasEntrega(),
 * necessário só quando o corpo traz data_entrega_desejada.
 * Retorna { itens, idEndereco, observacao, dataEntregaDesejada }.
 */
function validarCheckout(corpo, datasEntrega = null) {
    if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) {
        throw new ErroApi(400, 'REQUISICAO_INVALIDA', 'O corpo da requisição deve ser um objeto.');
    }
    const erros = [];
    for (const campo of Object.keys(corpo)) {
        if (!['itens', 'id_endereco', 'observacao', 'data_entrega_desejada'].includes(campo)) {
            erros.push({ campo, mensagem: `Campo não permitido: ${campo}.` });
        }
    }

    const quantidades = new Map();
    if (!Array.isArray(corpo.itens) || corpo.itens.length === 0 || corpo.itens.length > 100) {
        erros.push({ campo: 'itens', mensagem: 'Informe de 1 a 100 itens no pedido.' });
    } else {
        corpo.itens.forEach((item, indice) => {
            const idProduto = item && Number(item.id_produto);
            const quantidade = item && Number(item.quantidade);
            if (!item || typeof item !== 'object' || !Number.isSafeInteger(idProduto) || idProduto <= 0 ||
                !Number.isSafeInteger(quantidade) || quantidade <= 0 || quantidade > 100000) {
                erros.push({ campo: `itens[${indice}]`, mensagem: 'Cada item precisa de id_produto e quantidade inteiros positivos.' });
                return;
            }
            quantidades.set(idProduto, (quantidades.get(idProduto) || 0) + quantidade);
        });
    }

    let idEndereco = null;
    if (corpo.id_endereco !== undefined && corpo.id_endereco !== null) {
        idEndereco = Number(corpo.id_endereco);
        if (!Number.isSafeInteger(idEndereco) || idEndereco <= 0) {
            erros.push({ campo: 'id_endereco', mensagem: 'Endereço inválido.' });
        }
    }

    let observacao = null;
    if (corpo.observacao !== undefined && corpo.observacao !== null) {
        if (typeof corpo.observacao !== 'string' || corpo.observacao.trim().length > 500) {
            erros.push({ campo: 'observacao', mensagem: 'A observação deve ser um texto de até 500 caracteres.' });
        } else {
            observacao = corpo.observacao.trim() || null;
        }
    }

    let dataEntregaDesejada = null;
    if (corpo.data_entrega_desejada !== undefined && corpo.data_entrega_desejada !== null) {
        const valor = corpo.data_entrega_desejada;
        const valida = typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor) &&
            !Number.isNaN(Date.parse(`${valor}T00:00:00Z`)) &&
            new Date(`${valor}T00:00:00Z`).toISOString().slice(0, 10) === valor;
        if (!valida) {
            erros.push({ campo: 'data_entrega_desejada', mensagem: 'Use o formato AAAA-MM-DD.' });
        } else if (!datasEntrega || !datasEntrega.datas.includes(valor)) {
            // Só os dias úteis de GET /pedidos/datas-entrega: a partir do prazo mínimo, sem fim de semana nem feriado.
            const primeira = datasEntrega && datasEntrega.primeira_data ? datasEntrega.primeira_data : hojeEmSaoPaulo();
            const mensagem = datasEntrega && datasEntrega.ultima_data && valor > datasEntrega.ultima_data
                ? `Escolha uma data de entrega até ${diaMes(datasEntrega.ultima_data)}.`
                : `Escolha um dia útil a partir de ${diaMes(primeira)}.`;
            erros.push({ campo: 'data_entrega_desejada', mensagem });
        } else {
            dataEntregaDesejada = valor;
        }
    }

    if (erros.length > 0) {
        throw new ErroApi(422, 'VALIDACAO', erros[0].mensagem, erros);
    }
    const itens = [...quantidades.entries()]
        .map(([id_produto, quantidade]) => ({ id_produto, quantidade }))
        .sort((a, b) => a.id_produto - b.id_produto);
    return { itens, idEndereco, observacao, dataEntregaDesejada };
}

// Endereço de entrega: o informado (precisa ser do cliente) ou o principal.
async function resolverEndereco(idCliente, idEndereco, transacao) {
    const endereco = await Endereco.findOne({
        where: idEndereco ? { id_endereco: idEndereco, id_usuario: idCliente } : { id_usuario: idCliente },
        order: [['principal', 'DESC'], ['id_endereco', 'ASC']],
        transaction: transacao
    });
    if (!endereco) {
        throw idEndereco
            ? new ErroApi(422, 'VALIDACAO', 'Endereço não encontrado.', [{ campo: 'id_endereco', mensagem: 'Endereço não encontrado.' }])
            : new ErroApi(422, 'ENDERECO_OBRIGATORIO', 'Cadastre um endereço de entrega antes de fazer o pedido.');
    }
    const { id_usuario: _dono, ...copia } = endereco.toJSON();
    return copia;
}

// Texto de cada motivo do 409 ITENS_INDISPONIVEIS. Nenhum cita a quantidade em estoque.
const MENSAGEM_ITEM = {
    produto_inexistente: () => 'Este produto não está mais no catálogo. Remova-o do pedido.',
    produto_inativo: () => 'Este produto não está mais à venda. Remova-o do pedido.',
    multiplo_de_venda: (multiplo) => `Este produto é vendido em múltiplos de ${multiplo} unidades. Ajuste a quantidade.`,
    estoque_insuficiente: () => 'Não temos essa quantidade disponível agora. Reduza a quantidade ou fale com a equipe.'
};

/**
 * Verifica todos os itens de uma vez e devolve a lista de problemas
 * (produto inexistente, inativo, fora do múltiplo de venda ou sem estoque suficiente).
 * Nunca revela a quantidade em estoque: só o motivo, a disponibilidade e a mensagem do motivo.
 */
function verificarItens(itens, produtosPorId) {
    const problemas = [];
    for (const item of itens) {
        const produto = produtosPorId.get(item.id_produto);
        const base = { id_produto: item.id_produto, solicitado: item.quantidade };
        if (!produto) {
            problemas.push({ ...base, disponibilidade: 'indisponivel', motivo: 'produto_inexistente', mensagem: MENSAGEM_ITEM.produto_inexistente() });
            continue;
        }
        const multiplo = Math.max(produto.multiplo_venda, 1);
        const detalhe = {
            ...base,
            sku: produto.sku,
            nome: produto.nome,
            multiplo_venda: multiplo,
            disponibilidade: produto.ativo ? disponibilidade(produto) : 'indisponivel'
        };
        let motivo = null;
        if (!produto.ativo) motivo = 'produto_inativo';
        else if (item.quantidade % multiplo !== 0) motivo = 'multiplo_de_venda';
        else if (item.quantidade > produto.quantidade_estoque) motivo = 'estoque_insuficiente';
        if (motivo) problemas.push({ ...detalhe, motivo, mensagem: MENSAGEM_ITEM[motivo](multiplo) });
    }
    return problemas;
}

// Cabeçalho Idempotency-Key: opcional, de 8 a 64 caracteres visíveis (sem espaços), como um UUID.
function lerChaveIdempotencia(valor) {
    if (valor === undefined) return null;
    if (!/^[!-~]{8,64}$/.test(valor)) {
        throw new ErroApi(400, 'REQUISICAO_INVALIDA',
            'O cabeçalho Idempotency-Key deve ter de 8 a 64 caracteres, sem espaços nem acentos.');
    }
    return valor;
}

function buscarPorChave(idCliente, chave) {
    return Pedido.findOne({ where: { id_cliente: idCliente, chave_idempotencia: chave } });
}

/**
 * Cria o pedido do cliente. Produtos, pedido, itens, baixa de estoque, movimentações e histórico
 * são gravados na mesma transação; o bloqueio das linhas de produto (em ordem de id, para evitar
 * deadlock) impede que dois pedidos simultâneos usem o mesmo estoque.
 *
 * Com chave de idempotência, a mesma chave devolve o pedido já criado ({ repetido: true }) sem baixar
 * estoque de novo. O pedido é inserido antes de bloquear os produtos: uma segunda requisição simultânea
 * com a mesma chave espera no índice único até a primeira terminar e então cai no pedido já gravado.
 */
async function criarPedido(idCliente, corpo, { chaveIdempotencia = null } = {}) {
    if (chaveIdempotencia) {
        const existente = await buscarPorChave(idCliente, chaveIdempotencia);
        if (existente) return { pedido: existente, repetido: true };
    }
    const temData = Boolean(corpo) && typeof corpo === 'object' &&
        corpo.data_entrega_desejada !== undefined && corpo.data_entrega_desejada !== null;
    const { itens, idEndereco, observacao, dataEntregaDesejada } = validarCheckout(corpo, temData ? await obterDatasEntrega() : null);

    try {
        const pedido = await gravarPedido(idCliente, { itens, idEndereco, observacao, dataEntregaDesejada, chaveIdempotencia });
        return { pedido, repetido: false };
    } catch (erro) {
        if (chaveIdempotencia && erro instanceof UniqueConstraintError) {
            const existente = await buscarPorChave(idCliente, chaveIdempotencia);
            if (existente) return { pedido: existente, repetido: true };
        }
        throw erro;
    }
}

function gravarPedido(idCliente, { itens, idEndereco, observacao, dataEntregaDesejada, chaveIdempotencia }) {
    return sequelize.transaction(async (transacao) => {
        const endereco = await resolverEndereco(idCliente, idEndereco, transacao);
        const pedido = await Pedido.create({
            id_cliente: idCliente,
            chave_idempotencia: chaveIdempotencia,
            id_endereco: endereco.id_endereco,
            endereco_entrega: endereco,
            observacao,
            data_entrega_desejada: dataEntregaDesejada,
            status: 'Aguardando Separação'
        }, { transaction: transacao });

        const produtos = await Produto.findAll({
            where: { id_produto: { [Op.in]: itens.map((item) => item.id_produto) } },
            order: [['id_produto', 'ASC']],
            transaction: transacao,
            lock: transacao.LOCK.UPDATE
        });
        const produtosPorId = new Map(produtos.map((produto) => [produto.id_produto, produto]));
        const problemas = verificarItens(itens, produtosPorId);
        if (problemas.length > 0) {
            throw new ErroApi(409, 'ITENS_INDISPONIVEIS',
                `${problemas.length} item(ns) do pedido precisa(m) de ajuste.`, problemas);
        }

        await ItemPedido.bulkCreate(
            itens.map((item) => ({ id_pedido: pedido.id_pedido, id_produto: item.id_produto, quantidade: item.quantidade })),
            { transaction: transacao }
        );
        for (const item of itens) {
            const produto = produtosPorId.get(item.id_produto);
            await alterarEstoque(produto, produto.quantidade_estoque - item.quantidade, {
                tipo: 'pedido',
                observacao: `Pedido #${pedido.id_pedido}.`,
                idUsuario: idCliente,
                idPedido: pedido.id_pedido,
                transacao
            });
        }
        await registrarHistorico(pedido, null, { idUsuario: idCliente, transacao });
        // O pedido feito esvazia o carrinho guardado na conta, na mesma transação.
        await Carrinho.destroy({ where: { id_usuario: idCliente }, transaction: transacao });
        return pedido;
    });
}

async function bloquearPedido(idPedido, transacao) {
    const pedido = await Pedido.findByPk(idPedido, { transaction: transacao, lock: transacao.LOCK.UPDATE });
    if (!pedido) {
        throw new ErroApi(404, 'PEDIDO_NAO_ENCONTRADO', 'Pedido não encontrado.');
    }
    return pedido;
}

/**
 * Marca o pedido como visto pela equipe (visto compartilhado). Atômico: o UPDATE só pega quem ainda está sem
 * visto_em, então em acessos simultâneos o primeiro vence e os outros não mudam nada. silent: não mexe em atualizado_em.
 * Só vale para a equipe; cliente nunca marca. Devolve true se esta chamada foi quem marcou.
 */
async function marcarVisto(idPedido, usuario, transacao = null) {
    if (!ehEquipe(usuario)) return false;
    const [afetados] = await Pedido.update(
        { visto_em: new Date(), visto_por: usuario.id },
        { where: { id_pedido: idPedido, visto_em: null }, silent: true, transaction: transacao }
    );
    return afetados > 0;
}

/**
 * Avança o status (equipe). Só aceita o próximo passo do fluxo; para cancelar, use cancelarPedido.
 * Registra quem mudou (id_funcionario e histórico) e a data de entrega ao entregar.
 */
async function avancarStatus(idPedido, novoStatus, usuario, observacao = null) {
    let statusAnterior = null;
    const pedido = await sequelize.transaction(async (transacao) => {
        const atual = await bloquearPedido(idPedido, transacao);
        const anterior = atual.status;
        if (PROXIMO_STATUS[anterior] !== novoStatus) {
            throw new ErroApi(409, 'TRANSICAO_INVALIDA',
                `Não é possível mudar de "${anterior}" para "${novoStatus}".`,
                { status_atual: anterior, proximo_permitido: PROXIMO_STATUS[anterior] || null });
        }
        await marcarVisto(atual.id_pedido, usuario, transacao);
        await atual.update({
            status: novoStatus,
            id_funcionario: usuario.id,
            data_entrega: novoStatus === 'Entregue' ? new Date() : atual.data_entrega
        }, { transaction: transacao });
        await registrarHistorico(atual, anterior, { idUsuario: usuario.id, observacao, transacao });
        await notificar(atual, transacao);
        statusAnterior = anterior;
        return atual;
    });
    await registrarAuditoria({
        usuario,
        acao: 'pedido.status',
        entidade: 'pedido',
        idEntidade: pedido.id_pedido,
        antes: { status: statusAnterior },
        depois: { status: pedido.status },
        ...(observacao && { detalhe: { observacao } })
    });
    return pedido;
}

/**
 * Cancela o pedido e devolve o estoque de todos os itens na mesma transação.
 * Cliente: só o próprio pedido e só em "Aguardando Separação". Equipe: até "Em Separação".
 */
async function cancelarPedido(idPedido, usuario, motivo) {
    let statusAnterior = null;
    const pedido = await sequelize.transaction(async (transacao) => {
        const atual = await bloquearPedido(idPedido, transacao);
        if (usuario.tipo === 'cliente' && Number(atual.id_cliente) !== Number(usuario.id)) {
            // Para o cliente, pedido de outro é tratado como inexistente.
            throw new ErroApi(404, 'PEDIDO_NAO_ENCONTRADO', 'Pedido não encontrado.');
        }
        if (!podeCancelar(atual, usuario)) {
            const limite = usuario.tipo === 'cliente' ? '"Aguardando Separação"' : '"Aguardando Separação" ou "Em Separação"';
            throw new ErroApi(409, 'CANCELAMENTO_NAO_PERMITIDO',
                `Este pedido está "${atual.status}" e só pode ser cancelado em ${limite}.`,
                { status_atual: atual.status });
        }

        const itens = await ItemPedido.findAll({ where: { id_pedido: atual.id_pedido }, transaction: transacao });
        const produtos = await Produto.findAll({
            where: { id_produto: { [Op.in]: itens.map((item) => item.id_produto) } },
            order: [['id_produto', 'ASC']],
            transaction: transacao,
            lock: transacao.LOCK.UPDATE
        });
        const produtosPorId = new Map(produtos.map((produto) => [produto.id_produto, produto]));
        for (const item of itens) {
            const produto = produtosPorId.get(item.id_produto);
            await alterarEstoque(produto, produto.quantidade_estoque + item.quantidade, {
                tipo: 'cancelamento',
                observacao: `Cancelamento do pedido #${atual.id_pedido}: ${motivo}`.slice(0, 500),
                idUsuario: usuario.id,
                idPedido: atual.id_pedido,
                transacao
            });
        }

        const anterior = atual.status;
        await marcarVisto(atual.id_pedido, usuario, transacao);
        await atual.update({
            status: 'Cancelado',
            motivo_cancelamento: motivo,
            ...(usuario.tipo !== 'cliente' && { id_funcionario: usuario.id })
        }, { transaction: transacao });
        await registrarHistorico(atual, anterior, { idUsuario: usuario.id, observacao: motivo, transacao });
        await notificar(atual, transacao);
        statusAnterior = anterior;
        return atual;
    });
    await registrarAuditoria({
        usuario,
        acao: 'pedido.cancelar',
        entidade: 'pedido',
        idEntidade: pedido.id_pedido,
        antes: { status: statusAnterior },
        depois: { status: 'Cancelado' },
        detalhe: { motivo }
    });
    return pedido;
}

/**
 * Aviso semiautomático pelo WhatsApp (equipe): monta telefone, mensagem do status ATUAL e link wa.me, grava
 * cliente_avisado_em e ultimo_status_avisado (sem mexer em atualizado_em) e registra a auditoria pedido.cliente_avisado.
 * Cliente sem telefone válido: 422 TELEFONE_INVALIDO e nada é gravado. Conta como "agir sobre o pedido": marca visto.
 */
async function avisarCliente(idPedido, usuario) {
    const pedido = await Pedido.findByPk(idPedido, {
        include: [{ model: Usuario, as: 'cliente', attributes: ['id_usuario', 'nome', 'razao_social', 'telefone'] }]
    });
    if (!pedido) {
        throw new ErroApi(404, 'PEDIDO_NAO_ENCONTRADO', 'Pedido não encontrado.');
    }
    const aviso = montarAvisoWhatsapp(pedido, pedido.cliente);
    await Pedido.update(
        { cliente_avisado_em: new Date(), ultimo_status_avisado: pedido.status },
        { where: { id_pedido: pedido.id_pedido }, silent: true }
    );
    await marcarVisto(pedido.id_pedido, usuario);
    await registrarAuditoria({
        usuario,
        acao: 'pedido.cliente_avisado',
        entidade: 'pedido',
        idEntidade: pedido.id_pedido,
        detalhe: { status: pedido.status, canal: 'whatsapp' }
    });
    return aviso;
}

module.exports = {
    criarPedido,
    obterDatasEntrega,
    avisarCliente,
    sqlPedidoParado,
    lerHorasPedidoParado,
    STATUS_PARAVEIS,
    lerChaveIdempotencia,
    avancarStatus,
    cancelarPedido,
    marcarVisto,
    podeCancelar,
    PROXIMO_STATUS
};
