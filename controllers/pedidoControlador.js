const { Op, QueryTypes } = require('sequelize');
const sequelize = require('../db/conn');
const { Usuario, Produto, Pedido, ItemPedido, PedidoHistorico } = require('../models');
const { STATUS_PEDIDO } = require('../models/Pedido');
const { ErroApi } = require('../lib/erros');
const { ehEquipe } = require('../lib/perfis');
const { somenteDigitos, normalizarCnpj } = require('../lib/cnpj');
const { apresentarCliente } = require('../lib/apresentacao');
const { lerPaginacao, montarPaginacao } = require('../lib/paginacao');
const servicoPedidos = require('../servicos/pedidos');
const { disponibilidade, faixaEstoque, lerLimiteFaixa } = require('../servicos/estoque');
const { registrarEvento } = require('../servicos/eventos');

const INCLUDE_ITENS = {
    model: ItemPedido,
    as: 'itens',
    attributes: ['id_produto', 'quantidade'],
    // Consulta separada: mantém a paginação correta (um pedido não vira várias linhas).
    separate: true,
    include: [{ model: Produto, as: 'produto', attributes: ['id_produto', 'sku', 'nome', 'imagem_url'] }]
};
const INCLUDE_CLIENTE = {
    model: Usuario,
    as: 'cliente',
    attributes: ['id_usuario', 'nome', 'razao_social', 'cnpj', 'email', 'telefone']
};
const INCLUDE_FUNCIONARIO = {
    model: Usuario,
    as: 'funcionario',
    attributes: ['id_usuario', 'nome', 'cargo'],
    required: false
};

// Atributo calculado "parado" (0/1) para as consultas da equipe; ver sqlPedidoParado em servicos/pedidos.js.
const atributoParado = (horas) => [sequelize.literal(servicoPedidos.sqlPedidoParado('`Pedido`', horas)), 'parado'];

// Formato único de pedido nas respostas. Não há valores financeiros.
function apresentarPedido(pedido, usuario, { comHistorico = false } = {}) {
    const dados = {
        id_pedido: pedido.id_pedido,
        status: pedido.status,
        data_pedido: pedido.data_pedido,
        data_entrega_desejada: pedido.data_entrega_desejada,
        data_entrega: pedido.data_entrega,
        observacao: pedido.observacao,
        motivo_cancelamento: pedido.motivo_cancelamento,
        endereco_entrega: pedido.endereco_entrega,
        itens: (pedido.itens || []).map((item) => ({
            id_produto: item.id_produto,
            sku: item.produto ? item.produto.sku : null,
            nome: item.produto ? item.produto.nome : null,
            imagem_url: (item.produto && item.produto.imagem_url) || null,
            sem_foto: !(item.produto && item.produto.imagem_url),
            quantidade: item.quantidade
        })),
        total_itens: (pedido.itens || []).reduce((soma, item) => soma + item.quantidade, 0),
        pode_cancelar: servicoPedidos.podeCancelar(pedido, usuario)
    };
    if (ehEquipe(usuario)) {
        dados.cliente = pedido.cliente ? apresentarCliente(pedido.cliente) : null;
        dados.funcionario = pedido.funcionario || null;
        dados.proximo_status = servicoPedidos.PROXIMO_STATUS[pedido.status] || null;
        // Visto compartilhado da equipe; o cliente nunca recebe estes campos.
        dados.visto = pedido.visto_em !== null && pedido.visto_em !== undefined;
        dados.visto_em = pedido.visto_em || null;
        // Aviso pelo WhatsApp: true só se o último aviso foi feito no status em que o pedido está agora.
        dados.cliente_avisado = Boolean(pedido.ultimo_status_avisado) && pedido.ultimo_status_avisado === pedido.status;
        dados.cliente_avisado_em = pedido.cliente_avisado_em || null;
        // Parado: "Aguardando Separação" ou "Em Separação" há mais que horas_pedido_parado desde a última mudança.
        const parado = typeof pedido.get === 'function' ? pedido.get('parado') : pedido.parado;
        if (parado !== undefined) dados.parado = Boolean(Number(parado));
    }
    if (comHistorico) {
        dados.historico = (pedido.historico || []).map((registro) => ({
            status_anterior: registro.status_anterior,
            status_novo: registro.status_novo,
            observacao: registro.observacao,
            data: registro.criado_em,
            usuario: registro.usuario
                ? { id_usuario: registro.usuario.id_usuario, nome: registro.usuario.nome, tipo: registro.usuario.tipo }
                : null
        }));
    }
    return dados;
}

function lerIdPedido(valor) {
    const id = Number(valor);
    if (!Number.isSafeInteger(id) || id <= 0) {
        throw new ErroApi(400, 'REQUISICAO_INVALIDA', 'Identificador de pedido inválido.');
    }
    return id;
}

function lerStatus(valor) {
    if (valor === undefined || valor === '') return null;
    const lista = String(valor).split(',').map((status) => status.trim());
    const invalido = lista.find((status) => !STATUS_PEDIDO.includes(status));
    if (invalido) {
        throw new ErroApi(400, 'FILTRO_INVALIDO', `Status inválido: ${invalido}. Use: ${STATUS_PEDIDO.join(', ')}.`);
    }
    return lista;
}

// ?visto=true|false (equipe): só os já vistos ou só os não vistos. Mesmo formato para ?parado=.
function lerBooleano(valor, nome) {
    if (valor === undefined) return null;
    if (valor === 'true') return true;
    if (valor === 'false') return false;
    throw new ErroApi(400, 'FILTRO_INVALIDO', `Use ${nome}=true ou ${nome}=false.`);
}
const lerVisto = (valor) => lerBooleano(valor, 'visto');

// Período em datas locais (AAAA-MM-DD), inclusivo nas duas pontas.
function lerPeriodo(de, ate) {
    const condicao = {};
    const valida = (data) => /^\d{4}-\d{2}-\d{2}$/.test(data) && !Number.isNaN(Date.parse(`${data}T00:00:00-03:00`));
    if (de !== undefined) {
        if (!valida(de)) throw new ErroApi(400, 'FILTRO_INVALIDO', 'Use o formato AAAA-MM-DD em "de".');
        condicao[Op.gte] = new Date(`${de}T00:00:00-03:00`);
    }
    if (ate !== undefined) {
        if (!valida(ate)) throw new ErroApi(400, 'FILTRO_INVALIDO', 'Use o formato AAAA-MM-DD em "ate".');
        const fim = new Date(`${ate}T00:00:00-03:00`);
        fim.setUTCDate(fim.getUTCDate() + 1);
        condicao[Op.lt] = fim;
    }
    return Object.getOwnPropertySymbols(condicao).length > 0 ? condicao : null;
}

// POST /pedidos (cliente). Com Idempotency-Key repetida, devolve o pedido já criado (200).
async function criarPedido(req, res) {
    const chaveIdempotencia = servicoPedidos.lerChaveIdempotencia(req.get('Idempotency-Key'));
    const { pedido, repetido } = await servicoPedidos.criarPedido(req.usuario.id, req.body, { chaveIdempotencia });
    if (!repetido) {
        await registrarEvento({ tipo: 'pedido_concluido', id_pedido: pedido.id_pedido, id_usuario: req.usuario.id });
    }
    const completo = await Pedido.findByPk(pedido.id_pedido, { include: [INCLUDE_ITENS] });
    return res.status(repetido ? 200 : 201).json({
        mensagem: repetido ? 'Este pedido já foi criado.' : 'Pedido criado com sucesso.',
        pedido: apresentarPedido(completo, req.usuario)
    });
}

/**
 * Filtros de período (de, ate) e busca (cliente: nome, razão social, e-mail, CNPJ; ou número do pedido), comuns a
 * GET /pedidos e GET /pedidos/contagens. A busca usa a associação "cliente": a consulta precisa incluí-la.
 * Devolve true se a busca foi aplicada.
 */
function aplicarPeriodoEBusca(where, query) {
    const periodo = lerPeriodo(query.de, query.ate);
    if (periodo) where.data_pedido = periodo;

    const busca = typeof query.busca === 'string' ? query.busca.trim().slice(0, 100) : '';
    if (!busca) return false;
    const opcoes = [
        { '$cliente.nome$': { [Op.like]: `%${busca}%` } },
        { '$cliente.razao_social$': { [Op.like]: `%${busca}%` } },
        { '$cliente.email$': { [Op.like]: `%${busca}%` } }
    ];
    const digitos = somenteDigitos(busca);
    if (/^#?\d+$/.test(busca)) opcoes.push({ id_pedido: Number(digitos) });
    const cnpjBusca = normalizarCnpj(busca);
    if (cnpjBusca.length >= 4) opcoes.push({ '$cliente.cnpj$': { [Op.like]: `%${cnpjBusca}%` } });
    where[Op.or] = opcoes;
    return true;
}

/**
 * GET /pedidos/contagens (equipe): números da faixa de status da tela de Pedidos. Respeita o período (de, ate) e a
 * busca de GET /pedidos, mas ignora status, visto e parado (a faixa mostra sempre todos os números do período).
 * Uma única consulta agregada (GROUP BY status); "novos" = não vistos pela equipe; "parados" como em ?parado=true.
 */
async function contagensPedidos(req, res) {
    const where = {};
    const comBusca = aplicarPeriodoEBusca(where, req.query);
    const horasParado = await servicoPedidos.lerHorasPedidoParado();
    const linhas = await Pedido.findAll({
        where,
        attributes: [
            'status',
            [sequelize.fn('COUNT', sequelize.col('Pedido.id_pedido')), 'total'],
            [sequelize.literal('SUM(CASE WHEN `Pedido`.visto_em IS NULL THEN 1 ELSE 0 END)'), 'novos'],
            [sequelize.literal(`SUM(CASE WHEN ${servicoPedidos.sqlPedidoParado('`Pedido`', horasParado)} THEN 1 ELSE 0 END)`), 'parados']
        ],
        // A associação só entra quando há busca (o filtro usa os campos do cliente); sem colunas extras.
        include: comBusca ? [{ model: Usuario, as: 'cliente', attributes: [] }] : [],
        group: ['Pedido.status'],
        raw: true
    });
    const porStatus = Object.fromEntries(STATUS_PEDIDO.map((status) => [status, 0]));
    let total = 0;
    let novos = 0;
    let parados = 0;
    for (const linha of linhas) {
        porStatus[linha.status] = Number(linha.total);
        total += Number(linha.total);
        novos += Number(linha.novos || 0);
        parados += Number(linha.parados || 0);
    }
    return res.status(200).json({ por_status: porStatus, total, novos, parados });
}

/**
 * GET /pedidos (equipe). Filtros: status (vários separados por vírgula), id_cliente,
 * de/ate (data do pedido) e busca (número do pedido, nome, razão social, e-mail ou CNPJ do cliente).
 */
async function listarPedidos(req, res) {
    const paginacao = lerPaginacao(req.query, { limitePadrao: 20, limiteMaximo: 100 });
    const where = {};
    const status = lerStatus(req.query.status);
    if (status) where.status = { [Op.in]: status };
    if (req.query.id_cliente !== undefined) {
        const idCliente = Number(req.query.id_cliente);
        if (!Number.isSafeInteger(idCliente) || idCliente <= 0) {
            throw new ErroApi(400, 'FILTRO_INVALIDO', 'id_cliente inválido.');
        }
        where.id_cliente = idCliente;
    }
    const visto = lerVisto(req.query.visto);
    if (visto !== null) where.visto_em = visto ? { [Op.ne]: null } : null;
    // ?parado=true: só os parados; ?parado=false: os demais.
    const horasParado = await servicoPedidos.lerHorasPedidoParado();
    const parado = lerBooleano(req.query.parado, 'parado');
    if (parado !== null) {
        const expressao = servicoPedidos.sqlPedidoParado('`Pedido`', horasParado);
        where[Op.and] = [sequelize.literal(parado ? expressao : `NOT ${expressao}`)];
    }
    aplicarPeriodoEBusca(where, req.query);

    const { rows, count } = await Pedido.findAndCountAll({
        where,
        attributes: { include: [atributoParado(horasParado)] },
        include: [INCLUDE_CLIENTE, INCLUDE_FUNCIONARIO, INCLUDE_ITENS],
        order: [['data_pedido', 'DESC'], ['id_pedido', 'DESC']],
        limit: paginacao.limite,
        offset: paginacao.offset
    });
    return res.status(200).json({
        pedidos: rows.map((pedido) => apresentarPedido(pedido, req.usuario)),
        paginacao: montarPaginacao(count, paginacao)
    });
}

// GET /pedidos/meus (cliente): os pedidos do próprio cliente, mais recentes primeiro.
async function listarMeusPedidos(req, res) {
    const paginacao = lerPaginacao(req.query, { limitePadrao: 20, limiteMaximo: 100 });
    const where = { id_cliente: req.usuario.id };
    const status = lerStatus(req.query.status);
    if (status) where.status = { [Op.in]: status };

    const { rows, count } = await Pedido.findAndCountAll({
        where,
        include: [INCLUDE_ITENS],
        order: [['data_pedido', 'DESC'], ['id_pedido', 'DESC']],
        limit: paginacao.limite,
        offset: paginacao.offset
    });
    return res.status(200).json({
        pedidos: rows.map((pedido) => apresentarPedido(pedido, req.usuario)),
        paginacao: montarPaginacao(count, paginacao)
    });
}

// GET /pedidos/:id_pedido: equipe vê qualquer pedido; cliente só o próprio (o de outro aparece como inexistente).
async function obterPedido(req, res) {
    const idPedido = lerIdPedido(req.params.id_pedido);
    const equipe = ehEquipe(req.usuario);
    const pedido = await Pedido.findByPk(idPedido, {
        ...(equipe && { attributes: { include: [atributoParado(await servicoPedidos.lerHorasPedidoParado())] } }),
        include: [
            INCLUDE_CLIENTE,
            INCLUDE_FUNCIONARIO,
            INCLUDE_ITENS,
            {
                model: PedidoHistorico,
                as: 'historico',
                separate: true,
                order: [['criado_em', 'ASC'], ['id_historico', 'ASC']],
                include: [{ model: Usuario, as: 'usuario', attributes: ['id_usuario', 'nome', 'tipo'] }]
            }
        ]
    });
    const ehDono = pedido && Number(pedido.id_cliente) === Number(req.usuario.id);
    if (!pedido || (!ehEquipe(req.usuario) && !ehDono)) {
        throw new ErroApi(404, 'PEDIDO_NAO_ENCONTRADO', 'Pedido não encontrado.');
    }
    // Abrir o detalhe conta como visto para toda a equipe (só equipe; só se ainda não foi visto).
    if (ehEquipe(req.usuario) && !pedido.visto_em) {
        await servicoPedidos.marcarVisto(pedido.id_pedido, req.usuario);
        // Se outro acesso simultâneo marcou primeiro, mostra o visto dele, não o nosso.
        const atual = await Pedido.findByPk(pedido.id_pedido, { attributes: ['visto_em'] });
        pedido.visto_em = atual ? atual.visto_em : null;
    }
    return res.status(200).json({ pedido: apresentarPedido(pedido, req.usuario, { comHistorico: true }) });
}

// PUT/PATCH /pedidos/:id_pedido/status { status, observacao? } (equipe)
async function atualizarStatus(req, res) {
    const idPedido = lerIdPedido(req.params.id_pedido);
    const { status, observacao } = req.body || {};
    if (status === 'Cancelado') {
        throw new ErroApi(422, 'VALIDACAO', 'Para cancelar, use POST /pedidos/:id_pedido/cancelar com o motivo.');
    }
    if (!STATUS_PEDIDO.includes(status)) {
        throw new ErroApi(422, 'VALIDACAO', 'Status do pedido inválido.', [{ campo: 'status', mensagem: `Use: ${STATUS_PEDIDO.join(', ')}.` }]);
    }
    if (observacao !== undefined && observacao !== null && (typeof observacao !== 'string' || observacao.length > 500)) {
        throw new ErroApi(422, 'VALIDACAO', 'A observação deve ser um texto de até 500 caracteres.');
    }
    const pedido = await servicoPedidos.avancarStatus(idPedido, status, req.usuario, observacao ? observacao.trim() : null);
    return res.status(200).json({
        mensagem: 'Status do pedido atualizado.',
        pedido: {
            id_pedido: pedido.id_pedido,
            status: pedido.status,
            data_entrega: pedido.data_entrega,
            id_funcionario: pedido.id_funcionario
        }
    });
}

// POST /pedidos/:id_pedido/cancelar { motivo } (cliente dono ou equipe)
async function cancelarPedido(req, res) {
    const idPedido = lerIdPedido(req.params.id_pedido);
    const motivo = req.body && typeof req.body.motivo === 'string' ? req.body.motivo.trim() : '';
    if (motivo.length < 3 || motivo.length > 500) {
        throw new ErroApi(422, 'VALIDACAO', 'Informe o motivo do cancelamento (3 a 500 caracteres).',
            [{ campo: 'motivo', mensagem: 'Informe o motivo do cancelamento (3 a 500 caracteres).' }]);
    }
    const pedido = await servicoPedidos.cancelarPedido(idPedido, req.usuario, motivo);
    return res.status(200).json({
        mensagem: 'Pedido cancelado. O estoque dos itens foi devolvido.',
        pedido: { id_pedido: pedido.id_pedido, status: pedido.status, motivo_cancelamento: pedido.motivo_cancelamento }
    });
}

/**
 * GET /pedidos/:id_pedido/repetir (cliente dono): sugere os itens de um pedido anterior ajustados ao
 * catálogo de agora. Não reserva estoque; o checkout valida tudo de novo.
 * A quantidade do pedido anterior é mantida para o cliente ajustar; sem o estoque exato, o item vem marcado.
 * ajuste por item: null (cabe no estoque), ajustado_ao_multiplo, estoque_parcial (o estoque não cobre a
 * quantidade), indisponivel ou produto_inativo.
 */
async function repetirPedido(req, res) {
    const idPedido = lerIdPedido(req.params.id_pedido);
    const pedido = await Pedido.findByPk(idPedido, {
        attributes: ['id_pedido', 'id_cliente'],
        include: [{
            model: ItemPedido,
            as: 'itens',
            attributes: ['id_produto', 'quantidade'],
            include: [{
                model: Produto,
                as: 'produto',
                attributes: ['id_produto', 'sku', 'nome', 'imagem_url', 'ativo', 'quantidade_estoque', 'estoque_minimo', 'multiplo_venda']
            }]
        }]
    });
    if (!pedido || Number(pedido.id_cliente) !== Number(req.usuario.id)) {
        throw new ErroApi(404, 'PEDIDO_NAO_ENCONTRADO', 'Pedido não encontrado.');
    }

    const limiteFaixa = await lerLimiteFaixa();
    const itens = pedido.itens.map(({ quantidade: anterior, produto }) => {
        const multiplo = Math.max(produto.multiplo_venda, 1);
        // Múltiplo de venda pode ter mudado: arredonda para baixo, com no mínimo um múltiplo.
        const ajustada = Math.max(Math.floor(anterior / multiplo), 1) * multiplo;
        const maximoAgora = Math.floor(produto.quantidade_estoque / multiplo) * multiplo;
        let ajuste = null;
        if (!produto.ativo) {
            ajuste = 'produto_inativo';
        } else if (maximoAgora === 0) {
            ajuste = 'indisponivel';
        } else if (maximoAgora < ajustada) {
            ajuste = 'estoque_parcial';
        } else if (ajustada !== anterior) {
            ajuste = 'ajustado_ao_multiplo';
        }
        return {
            id_produto: produto.id_produto,
            sku: produto.sku,
            nome: produto.nome,
            imagem_url: produto.imagem_url || null,
            sem_foto: !produto.imagem_url,
            multiplo_venda: multiplo,
            disponibilidade: produto.ativo ? disponibilidade(produto) : 'indisponivel',
            faixa_estoque: produto.ativo
                ? faixaEstoque(produto, limiteFaixa)
                : { codigo: 'indisponivel', rotulo: 'Indisponível' },
            quantidade_anterior: anterior,
            quantidade_sugerida: ajustada,
            ajuste
        };
    });

    return res.status(200).json({
        id_pedido_origem: pedido.id_pedido,
        itens,
        // Pronto para enviar em POST /pedidos: só os itens que o estoque cobre por inteiro.
        itens_para_checkout: itens
            .filter((item) => item.ajuste === null || item.ajuste === 'ajustado_ao_multiplo')
            .map((item) => ({ id_produto: item.id_produto, quantidade: item.quantidade_sugerida })),
        itens_ajustados: itens.filter((item) => item.ajuste !== null).length
    });
}

// GET /pedidos/datas-entrega (cliente): dias úteis aceitos em data_entrega_desejada, de agora até 90 dias.
async function datasEntrega(req, res) {
    return res.status(200).json(await servicoPedidos.obterDatasEntrega());
}

// POST /pedidos/:id_pedido/avisar-cliente (equipe): { telefone_whatsapp, mensagem, link } para abrir o WhatsApp.
async function avisarCliente(req, res) {
    const idPedido = lerIdPedido(req.params.id_pedido);
    return res.status(200).json(await servicoPedidos.avisarCliente(idPedido, req.usuario));
}

/**
 * GET /pedidos/lista-separacao?status=Aguardando Separação (equipe): folha de separação de vários pedidos.
 * Soma as quantidades por produto (itens ordenados por categoria e nome) e lista os pedidos incluídos.
 * Aceita um ou mais status separados por vírgula; padrão "Aguardando Separação". Sem valores financeiros.
 */
async function listaSeparacao(req, res) {
    const status = lerStatus(req.query.status) || ['Aguardando Separação'];
    const consultar = (sql) => sequelize.query(sql, { replacements: { status }, type: QueryTypes.SELECT });
    const [linhas, pedidos] = await Promise.all([
        consultar(`
            SELECT i.id_pedido, i.quantidade, pr.id_produto, pr.sku, pr.nome, pr.multiplo_venda, m.nome AS marca,
                   COALESCE(cp.nome, c.nome) AS categoria, CASE WHEN cp.id_categoria IS NULL THEN NULL ELSE c.nome END AS subcategoria
            FROM itens_pedido i
            JOIN pedidos p ON p.id_pedido = i.id_pedido
            JOIN produtos pr ON pr.id_produto = i.id_produto
            LEFT JOIN marcas m ON m.id_marca = pr.id_marca
            LEFT JOIN categorias c ON c.id_categoria = pr.id_categoria
            LEFT JOIN categorias cp ON cp.id_categoria = c.id_pai
            WHERE p.status IN (:status)
            ORDER BY COALESCE(cp.nome, c.nome) IS NULL, COALESCE(cp.nome, c.nome), subcategoria, pr.nome, pr.id_produto, i.id_pedido`),
        consultar(`
            SELECT p.id_pedido, p.data_entrega_desejada, p.observacao, u.nome, u.razao_social
            FROM pedidos p JOIN usuarios u ON u.id_usuario = p.id_cliente
            WHERE p.status IN (:status)
            ORDER BY p.data_pedido ASC, p.id_pedido ASC`)
    ]);
    const itens = new Map();
    for (const linha of linhas) {
        if (!itens.has(linha.id_produto)) {
            itens.set(linha.id_produto, {
                id_produto: linha.id_produto,
                sku: linha.sku,
                nome: linha.nome,
                marca: linha.marca,
                categoria: linha.categoria,
                quantidade_total: 0,
                multiplo_venda: Math.max(linha.multiplo_venda, 1),
                pedidos: []
            });
        }
        const item = itens.get(linha.id_produto);
        item.quantidade_total += linha.quantidade;
        item.pedidos.push({ id_pedido: linha.id_pedido, quantidade: linha.quantidade });
    }
    return res.status(200).json({
        gerado_em: new Date(),
        total_pedidos: pedidos.length,
        itens: [...itens.values()],
        pedidos: pedidos.map((pedido) => ({
            id_pedido: pedido.id_pedido,
            cliente: pedido.razao_social || pedido.nome,
            data_entrega_desejada: pedido.data_entrega_desejada,
            observacao: pedido.observacao
        }))
    });
}

module.exports = {
    contagensPedidos,
    datasEntrega,
    avisarCliente,
    listaSeparacao,
    criarPedido,
    listarPedidos,
    listarMeusPedidos,
    obterPedido,
    atualizarStatus,
    cancelarPedido,
    repetirPedido
};
