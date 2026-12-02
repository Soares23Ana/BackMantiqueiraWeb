const { Op, UniqueConstraintError } = require('sequelize');
const { cnpjValido, normalizarCnpj } = require('../lib/cnpj');
const { lerPaginacao, montarPaginacao } = require('../lib/paginacao');
const { apresentarCliente } = require('../lib/apresentacao');
const sequelize = require('../db/conn');
const { Endereco, ItemPedido, Pedido, Produto, Usuario } = require('../models');
const logger = require('../lib/logger');
const bcrypt = require('bcrypt');
const { ErroApi } = require('../lib/erros');
const { CUSTO_BCRYPT } = require('./usuarioControlador');
const { agoraParaTrocaDeSenha } = require('../models/Usuario');
const { registrarAuditoria, instantaneo } = require('../servicos/auditoria');
const { listarHistorico, obterCarrinhoAtual, ultimoEventoEm, TIPOS_FILTRO } = require('../servicos/historicoCliente');

const CAMPOS_AUDITORIA_CLIENTE = ['razao_social', 'cnpj', 'telefone', 'ativo'];

const CAMPOS_ENDERECO = [
    'cep',
    'logradouro',
    'numero',
    'complemento',
    'bairro',
    'cidade',
    'estado',
    'referencia',
    'principal'
];
const LIMITES_ENDERECO = {
    cep: 9,
    logradouro: 150,
    numero: 20,
    complemento: 100,
    bairro: 100,
    cidade: 100,
    estado: 2,
    referencia: 200
};

function obterIdCliente(valor) {
    const id = Number(valor);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function normalizarEnderecos(enderecos) {
    if (!Array.isArray(enderecos) || enderecos.length === 0 || enderecos.length > 50) {
        return { erro: 'Informe de 1 a 50 endereços.' };
    }

    const normalizados = [];
    for (const endereco of enderecos) {
        if (!endereco || typeof endereco !== 'object' || Array.isArray(endereco)) {
            return { erro: 'Cada endereço deve ser um objeto válido.' };
        }
        const camposNaoPermitidos = Object.keys(endereco).filter(
            (campo) => campo !== 'id_endereco' && !CAMPOS_ENDERECO.includes(campo)
        );
        if (camposNaoPermitidos.length > 0) {
            return { erro: `Campo de endereço não permitido: ${camposNaoPermitidos[0]}.` };
        }
        const ehNovoEndereco = endereco.id_endereco === undefined;
        for (const campo of ['cep', 'logradouro', 'numero', 'bairro', 'cidade', 'estado']) {
            if (ehNovoEndereco && (typeof endereco[campo] !== 'string' || !endereco[campo].trim())) {
                return { erro: `O campo ${campo} é obrigatório em cada endereço novo.` };
            }
        }
        for (const campo of Object.keys(LIMITES_ENDERECO)) {
            const valor = endereco[campo];
            if (valor === undefined || valor === null) continue;
            if (typeof valor !== 'string' || valor.length > LIMITES_ENDERECO[campo]) {
                return { erro: `O campo ${campo} deve ser texto com até ${LIMITES_ENDERECO[campo]} caracteres.` };
            }
            if (['cep', 'logradouro', 'numero', 'bairro', 'cidade', 'estado'].includes(campo) && !valor.trim()) {
                return { erro: `O campo ${campo} não pode ficar vazio.` };
            }
        }
        if (Object.keys(endereco).length === (ehNovoEndereco ? 0 : 1)) {
            return { erro: 'Informe ao menos um campo para atualizar o endereço.' };
        }
        if (endereco.principal !== undefined && typeof endereco.principal !== 'boolean') {
            return { erro: 'O campo principal do endereço deve ser booleano.' };
        }
        if (endereco.id_endereco !== undefined &&
            (!Number.isSafeInteger(Number(endereco.id_endereco)) || Number(endereco.id_endereco) <= 0)) {
            return { erro: 'Identificador de endereço inválido.' };
        }
        normalizados.push(Object.fromEntries(
            CAMPOS_ENDERECO
                .filter((campo) => endereco[campo] !== undefined)
                .map((campo) => [campo, typeof endereco[campo] === 'string'
                    ? endereco[campo].trim()
                    : endereco[campo]])
        ));
        normalizados[normalizados.length - 1].id_endereco = endereco.id_endereco === undefined
            ? null
            : Number(endereco.id_endereco);
    }
    return { enderecos: normalizados };
}

// Cidade do endereço principal (o mesmo critério do checkout) e pedidos não cancelados do cliente.
const CIDADE_PRINCIPAL_SQL = `SELECT e.cidade FROM enderecos e WHERE e.id_usuario = Usuario.id_usuario
    ORDER BY e.principal DESC, e.id_endereco ASC LIMIT 1`;
const TOTAL_PEDIDOS_SQL = `SELECT COUNT(*) FROM pedidos p WHERE p.id_cliente = Usuario.id_usuario AND p.status <> 'Cancelado'`;
const ORDENACOES_CLIENTES = {
    nome: [['nome', 'ASC'], ['id_usuario', 'ASC']],
    recentes: [['criado_em', 'DESC'], ['id_usuario', 'DESC']],
    mais_pedidos: [[sequelize.literal('total_pedidos'), 'DESC'], ['nome', 'ASC'], ['id_usuario', 'ASC']]
};

/**
 * GET /clientes (equipe): busca em nome, razão social, e-mail, CNPJ e cidade do endereço principal.
 * ordenar=nome (padrão), mais_pedidos (quem tem mais pedidos não cancelados primeiro) ou recentes
 * (padrão com novos_dias, que filtra quem se cadastrou nos últimos N dias).
 */
// Busca de GET /clientes e GET /clientes/contagens: nome, razão social, e-mail, cidade do endereço principal ou CNPJ.
function condicaoBusca(busca) {
    // O CNPJ é gravado normalizado (maiúsculas, sem pontuação); "11.222.333" também encontra "11222333...".
    const cnpjBusca = normalizarCnpj(busca);
    return [
        { nome: { [Op.like]: `%${busca}%` } },
        { razao_social: { [Op.like]: `%${busca}%` } },
        { email: { [Op.like]: `%${busca}%` } },
        sequelize.where(sequelize.literal(`(${CIDADE_PRINCIPAL_SQL})`), { [Op.like]: `%${busca}%` }),
        ...(cnpjBusca.length >= 2 ? [{ cnpj: { [Op.like]: `%${cnpjBusca}%` } }] : [])
    ];
}

const DIAS_NOVOS = 7;

/**
 * GET /clientes/contagens (equipe): números dos chips da tela de Clientes. Respeita a busca de GET /clientes e
 * ignora os chips (novos_dias, sem_cnpj, ordenar): os números são sempre do resultado da busca inteiro.
 * Uma única consulta agregada sobre usuarios (tipo cliente).
 */
async function contagensClientes(req, res) {
    const busca = typeof req.query.busca === 'string' ? req.query.busca.trim() : '';
    if (busca.length > 100) {
        throw new ErroApi(400, 'FILTRO_INVALIDO', 'A busca deve ter no máximo 100 caracteres.');
    }
    const where = { tipo: 'cliente' };
    if (busca) where[Op.or] = condicaoBusca(busca);
    // Mesmo corte do contador clientes_novos_7_dias do painel (últimos 7 x 24 h).
    const corteNovos = sequelize.escape(new Date(Date.now() - DIAS_NOVOS * 24 * 60 * 60 * 1000));
    const soma = (condicao) => sequelize.literal(`COALESCE(SUM(CASE WHEN ${condicao} THEN 1 ELSE 0 END), 0)`);
    const [linha] = await Usuario.findAll({
        where,
        attributes: [
            [sequelize.fn('COUNT', sequelize.col('Usuario.id_usuario')), 'total'],
            [soma(`Usuario.criado_em >= ${corteNovos}`), 'novos_7_dias'],
            [soma('Usuario.cnpj IS NULL'), 'sem_cnpj'],
            // Pedido de nova senha pendente (o mesmo que o painel conta em redefinicoes_pendentes).
            [soma(`EXISTS (SELECT 1 FROM pedidos_redefinicao_senha r WHERE r.id_usuario = Usuario.id_usuario AND r.status = 'pendente')`), 'com_pedido_senha'],
            [soma('Usuario.ativo = FALSE'), 'inativos']
        ],
        raw: true
    });
    const numero = (campo) => Number((linha && linha[campo]) || 0);
    return res.status(200).json({
        total: numero('total'),
        novos_7_dias: numero('novos_7_dias'),
        sem_cnpj: numero('sem_cnpj'),
        com_pedido_senha: numero('com_pedido_senha'),
        inativos: numero('inativos')
    });
}

async function listarClientes(req, res) {
    const paginacao = lerPaginacao(req.query, { limitePadrao: 20, limiteMaximo: 100 });

    const busca = typeof req.query.busca === 'string' ? req.query.busca.trim() : '';
    if (busca.length > 100) {
        return res.status(400).json({ mensagem: 'A busca deve ter no máximo 100 caracteres.' });
    }
    // novos_dias=7: clientes cadastrados nos últimos N dias, do mais recente para o mais antigo.
    let novosDias = null;
    if (req.query.novos_dias !== undefined) {
        novosDias = Number(req.query.novos_dias);
        if (!Number.isSafeInteger(novosDias) || novosDias < 1 || novosDias > 365) {
            throw new ErroApi(400, 'FILTRO_INVALIDO', 'novos_dias deve ser um inteiro de 1 a 365.');
        }
    }
    const ordenar = req.query.ordenar || (novosDias ? 'recentes' : 'nome');
    if (!ORDENACOES_CLIENTES[ordenar]) {
        throw new ErroApi(400, 'FILTRO_INVALIDO', `ordenar deve ser: ${Object.keys(ORDENACOES_CLIENTES).join(', ')}.`);
    }
    const where = { tipo: 'cliente' };
    if (novosDias) {
        where.criado_em = { [Op.gte]: new Date(Date.now() - novosDias * 24 * 60 * 60 * 1000) };
    }
    if (busca) where[Op.or] = condicaoBusca(busca);
    // Clientes que não conseguem entrar pelo CNPJ (sem CNPJ ou com CNPJ pendente da migração 004).
    if (req.query.sem_cnpj === 'true') {
        where.cnpj = null;
    }
    // ativo=true|false: só os ativos ou só os desativados (combina com busca, novos_dias e sem_cnpj).
    if (req.query.ativo !== undefined) {
        if (!['true', 'false'].includes(req.query.ativo)) {
            throw new ErroApi(400, 'FILTRO_INVALIDO', 'ativo deve ser true ou false.');
        }
        where.ativo = req.query.ativo === 'true';
    }

    try {
        const resultado = await Usuario.findAndCountAll({
            where,
            attributes: [
                'id_usuario', 'nome', 'razao_social', 'cnpj', 'cnpj_original', 'email', 'telefone', 'ativo', 'criado_em',
                [sequelize.literal(`(${CIDADE_PRINCIPAL_SQL})`), 'cidade'],
                [sequelize.literal(`(${TOTAL_PEDIDOS_SQL})`), 'total_pedidos']
            ],
            limit: paginacao.limite,
            offset: paginacao.offset,
            order: ORDENACOES_CLIENTES[ordenar]
        });
        return res.status(200).json({
            clientes: resultado.rows.map((cliente) => {
                const dados = apresentarCliente(cliente);
                return { ...dados, total_pedidos: Number(dados.total_pedidos) };
            }),
            paginacao: montarPaginacao(resultado.count, paginacao)
        });
    } catch (erro) {
        logger.error('Erro ao listar clientes.', { erro });
        return res.status(500).json({ mensagem: 'Erro ao listar clientes.' });
    }
}

async function obterDetalhesCliente(req, res) {
    const idCliente = obterIdCliente(req.params.id);
    if (!idCliente) {
        return res.status(400).json({ mensagem: 'Identificador de cliente inválido.' });
    }

    try {
        const cliente = await Usuario.findOne({
            where: { id_usuario: idCliente, tipo: 'cliente' },
            attributes: ['id_usuario', 'nome', 'razao_social', 'cnpj', 'email', 'telefone', 'ativo', 'criado_em'],
            include: [
                { model: Endereco, as: 'enderecos', attributes: { exclude: ['id_usuario'] } },
                {
                    model: Pedido,
                    as: 'pedidosComoCliente',
                    attributes: { exclude: ['chave_idempotencia'] },
                    separate: true,
                    order: [['data_pedido', 'DESC']],
                    include: [{
                        model: ItemPedido,
                        as: 'itens',
                        attributes: ['id_pedido', 'id_produto', 'quantidade'],
                        include: [{
                            model: Produto,
                            as: 'produto',
                            attributes: ['id_produto', 'nome']
                        }]
                    }]
                }
            ]
        });
        if (!cliente) {
            return res.status(404).json({ mensagem: 'Cliente não encontrado.' });
        }

        const clienteJson = cliente.toJSON();
        const quantidadePorProduto = new Map();
        for (const pedido of clienteJson.pedidosComoCliente) {
            if (pedido.status === 'Cancelado') continue;
            for (const item of pedido.itens) {
                const idProduto = item.id_produto;
                const atual = quantidadePorProduto.get(idProduto) || {
                    id_produto: idProduto,
                    nome: item.produto ? item.produto.nome : null,
                    quantidade_solicitada: 0
                };
                atual.quantidade_solicitada += item.quantidade;
                quantidadePorProduto.set(idProduto, atual);
            }
        }
        const produtosMaisSolicitados = [...quantidadePorProduto.values()]
            .sort((a, b) => b.quantidade_solicitada - a.quantidade_solicitada ||
                (a.nome || '').localeCompare(b.nome || ''));

        const [carrinhoAtual, ultimoEvento] = await Promise.all([obterCarrinhoAtual(idCliente), ultimoEventoEm(idCliente)]);
        return res.status(200).json({
            cliente: apresentarCliente({
                id_usuario: clienteJson.id_usuario,
                nome: clienteJson.nome,
                razao_social: clienteJson.razao_social,
                cnpj: clienteJson.cnpj,
                email: clienteJson.email,
                telefone: clienteJson.telefone,
                ativo: clienteJson.ativo,
                criado_em: clienteJson.criado_em,
                enderecos: clienteJson.enderecos
            }),
            historico_pedidos: clienteJson.pedidosComoCliente,
            produtos_mais_solicitados: produtosMaisSolicitados,
            carrinho_atual: carrinhoAtual,
            ultimo_evento_em: ultimoEvento
        });
    } catch (erro) {
        logger.error('Erro ao obter detalhes do cliente.', { erro });
        return res.status(500).json({ mensagem: 'Erro ao obter detalhes do cliente.' });
    }
}

// Data AAAA-MM-DD em horário de Brasília; "ate" é inclusivo (vira o início do dia seguinte).
function lerDataHistorico(valor, campo, fimDoDia) {
    if (valor === undefined) return null;
    if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor) || Number.isNaN(Date.parse(`${valor}T00:00:00-03:00`))) {
        throw new ErroApi(400, 'FILTRO_INVALIDO', `Use o formato AAAA-MM-DD em "${campo}".`);
    }
    const data = new Date(`${valor}T00:00:00-03:00`);
    if (fimDoDia) data.setUTCDate(data.getUTCDate() + 1);
    return data;
}

/**
 * GET /clientes/:id/historico (equipe): linha do tempo do cliente, do mais recente para o mais antigo, com
 * cadastro, pedidos, carrinho, acessos e notas. Filtros: tipo (pedido|carrinho|acesso|nota|cadastro), de e ate.
 */
async function obterHistoricoCliente(req, res) {
    const idCliente = obterIdCliente(req.params.id);
    if (!idCliente) {
        throw new ErroApi(400, 'REQUISICAO_INVALIDA', 'Identificador de cliente inválido.');
    }
    const paginacao = lerPaginacao(req.query, { limitePadrao: 50, limiteMaximo: 200 });
    const tipo = req.query.tipo;
    if (tipo !== undefined && !TIPOS_FILTRO.includes(tipo)) {
        throw new ErroApi(400, 'FILTRO_INVALIDO', `tipo deve ser: ${TIPOS_FILTRO.join(', ')}.`);
    }
    const de = lerDataHistorico(req.query.de, 'de', false);
    const ate = lerDataHistorico(req.query.ate, 'ate', true);
    if (de && ate && ate <= de) {
        throw new ErroApi(400, 'FILTRO_INVALIDO', '"ate" deve ser igual ou depois de "de".');
    }
    const cliente = await Usuario.findOne({ where: { id_usuario: idCliente, tipo: 'cliente' }, attributes: ['id_usuario'] });
    if (!cliente) {
        throw new ErroApi(404, 'NAO_ENCONTRADO', 'Cliente não encontrado.');
    }
    const { entradas, total } = await listarHistorico(idCliente, { tipo, de, ate, limite: paginacao.limite, offset: paginacao.offset });
    return res.status(200).json({ historico: entradas, paginacao: montarPaginacao(total, paginacao) });
}

async function atualizarCliente(req, res) {
    const idCliente = obterIdCliente(req.params.id);
    if (!idCliente) {
        return res.status(400).json({ mensagem: 'Identificador de cliente inválido.' });
    }

    const dados = req.body || {};
    if (typeof dados !== 'object' || Array.isArray(dados)) {
        return res.status(400).json({ mensagem: 'O corpo da requisição deve ser um objeto.' });
    }
    const camposPermitidos = ['razao_social', 'cnpj', 'telefone', 'enderecos', 'ativo'];
    const camposNaoPermitidos = Object.keys(dados).filter((campo) => !camposPermitidos.includes(campo));
    if (camposNaoPermitidos.length > 0) {
        return res.status(400).json({ mensagem: `Campo não permitido: ${camposNaoPermitidos[0]}.` });
    }
    if (Object.keys(dados).length === 0) {
        return res.status(400).json({ mensagem: 'Informe ao menos um dado operacional para atualizar.' });
    }

    const dadosCliente = {};
    const limitesCliente = { razao_social: 150, cnpj: 18, telefone: 20 };
    for (const campo of ['razao_social', 'cnpj', 'telefone']) {
        if (dados[campo] !== undefined) {
            if (dados[campo] !== null && typeof dados[campo] !== 'string') {
                return res.status(400).json({ mensagem: `O campo ${campo} deve ser texto ou nulo.` });
            }
            const valor = typeof dados[campo] === 'string' ? dados[campo].trim() : null;
            if (valor && valor.length > limitesCliente[campo]) {
                return res.status(400).json({
                    mensagem: `O campo ${campo} deve ter no máximo ${limitesCliente[campo]} caracteres.`
                });
            }
            dadosCliente[campo] = valor || null;
        }
    }
    // O CNPJ é a credencial de login do cliente: precisa ser válido e é gravado normalizado.
    if (dados.cnpj !== undefined) {
        const cnpj = normalizarCnpj(dados.cnpj);
        if (!cnpjValido(cnpj)) {
            return res.status(422).json({
                mensagem: 'CNPJ inválido.',
                codigo: 'VALIDACAO',
                detalhes: [{ campo: 'cnpj', mensagem: 'CNPJ inválido.' }]
            });
        }
        dadosCliente.cnpj = cnpj;
        // Corrigido o CNPJ, a pendência da migração deixa de existir.
        dadosCliente.cnpj_original = null;
    }
    if (dados.ativo !== undefined) {
        if (typeof dados.ativo !== 'boolean') {
            return res.status(400).json({ mensagem: 'O campo ativo deve ser true ou false.' });
        }
        dadosCliente.ativo = dados.ativo;
    }
    const resultadoEnderecos = dados.enderecos === undefined
        ? null
        : normalizarEnderecos(dados.enderecos);
    if (resultadoEnderecos && resultadoEnderecos.erro) {
        return res.status(400).json({ mensagem: resultadoEnderecos.erro });
    }

    let antes = null;
    try {
        const cliente = await sequelize.transaction(async (transacao) => {
            const registro = await Usuario.findOne({
                where: { id_usuario: idCliente, tipo: 'cliente' },
                transaction: transacao,
                lock: transacao.LOCK.UPDATE
            });
            if (!registro) return null;
            antes = instantaneo(registro, CAMPOS_AUDITORIA_CLIENTE);

            if (Object.keys(dadosCliente).length > 0) {
                await registro.update(dadosCliente, { transaction: transacao });
            }

            if (resultadoEnderecos) {
                for (const endereco of resultadoEnderecos.enderecos) {
                    const { id_endereco: idEndereco, ...atributos } = endereco;
                    if (idEndereco) {
                        const existente = await Endereco.findOne({
                            where: { id_endereco: idEndereco, id_usuario: idCliente },
                            transaction: transacao,
                            lock: transacao.LOCK.UPDATE
                        });
                        if (!existente) {
                            const erro = new Error('Endereço não encontrado para este cliente.');
                            erro.status = 404;
                            throw erro;
                        }
                        if (atributos.principal === true) {
                            await Endereco.update(
                                { principal: false },
                                {
                                    where: {
                                        id_usuario: idCliente,
                                        id_endereco: { [Op.ne]: idEndereco }
                                    },
                                    transaction: transacao
                                }
                            );
                        }
                        await existente.update(atributos, { transaction: transacao });
                    } else {
                        if (atributos.principal === true) {
                            await Endereco.update(
                                { principal: false },
                                { where: { id_usuario: idCliente }, transaction: transacao }
                            );
                        }
                        await Endereco.create(
                            { ...atributos, id_usuario: idCliente },
                            { transaction: transacao }
                        );
                    }
                }
            }
            return registro;
        });
        if (!cliente) {
            return res.status(404).json({ mensagem: 'Cliente não encontrado.' });
        }
        const clienteAtualizado = await Usuario.findOne({
            where: { id_usuario: idCliente, tipo: 'cliente' },
            attributes: ['id_usuario', 'nome', 'razao_social', 'cnpj', 'email', 'telefone', 'ativo'],
            include: [{ model: Endereco, as: 'enderecos', attributes: { exclude: ['id_usuario'] } }]
        });
        const depois = instantaneo(clienteAtualizado, CAMPOS_AUDITORIA_CLIENTE);
        const { ativo: ativoAntes, ...demaisAntes } = antes;
        const { ativo: ativoDepois, ...demaisDepois } = depois;
        // Bloquear/desbloquear é uma ação própria; o restante (dados e endereços) é edição.
        if (ativoAntes !== ativoDepois) {
            await registrarAuditoria({
                usuario: req.usuario,
                acao: ativoDepois ? 'cliente.desbloquear' : 'cliente.bloquear',
                entidade: 'cliente',
                idEntidade: idCliente,
                antes: { ativo: ativoAntes },
                depois: { ativo: ativoDepois }
            });
        }
        await registrarAuditoria({
            usuario: req.usuario,
            acao: 'cliente.editar',
            entidade: 'cliente',
            idEntidade: idCliente,
            antes: demaisAntes,
            depois: demaisDepois,
            ...(resultadoEnderecos && { detalhe: { enderecos_enviados: resultadoEnderecos.enderecos.length } })
        });
        return res.status(200).json({
            mensagem: 'Dados operacionais do cliente atualizados.',
            cliente: apresentarCliente(clienteAtualizado)
        });
    } catch (erro) {
        if (erro.status === 404) {
            return res.status(404).json({ mensagem: erro.message });
        }
        if (erro instanceof UniqueConstraintError) {
            return res.status(409).json({ mensagem: 'Este CNPJ já pertence a outro cliente.', codigo: 'CNPJ_JA_CADASTRADO' });
        }
        logger.error('Erro ao atualizar cliente.', { erro });
        return res.status(500).json({ mensagem: 'Erro ao atualizar cliente.' });
    }
}

/**
 * PUT /clientes/:id/senha { senha } (equipe): define uma senha temporária para o cliente que esqueceu a dele.
 * Só o hash é gravado; não há envio de e-mail. A equipe informa a senha ao cliente, que deve trocá-la
 * em PATCH /minha-conta/senha.
 */
async function definirSenhaTemporaria(req, res) {
    const idCliente = obterIdCliente(req.params.id);
    if (!idCliente) {
        throw new ErroApi(400, 'REQUISICAO_INVALIDA', 'Identificador de cliente inválido.');
    }
    const corpo = req.body || {};
    const extras = Object.keys(corpo).filter((campo) => campo !== 'senha');
    if (extras.length > 0 || typeof corpo.senha !== 'string' || corpo.senha.length < 8 || corpo.senha.length > 72) {
        const mensagem = extras.length > 0 ? `Campo não permitido: ${extras[0]}.` : 'A senha deve ter entre 8 e 72 caracteres.';
        throw new ErroApi(422, 'VALIDACAO', mensagem, [{ campo: extras[0] || 'senha', mensagem }]);
    }
    const cliente = await Usuario.findOne({ where: { id_usuario: idCliente, tipo: 'cliente' }, attributes: ['id_usuario'] });
    if (!cliente) {
        throw new ErroApi(404, 'NAO_ENCONTRADO', 'Cliente não encontrado.');
    }
    await cliente.update({ senha: await bcrypt.hash(corpo.senha, CUSTO_BCRYPT), senha_alterada_em: agoraParaTrocaDeSenha() });
    await require('../servicos/pedidosRedefinicaoSenha').marcarAtendidos(idCliente, req.usuario.id);
    logger.info('Senha temporária definida para cliente.', { id_cliente: idCliente, por: req.usuario.id });
    // A trilha registra só que a senha foi redefinida, nunca o valor nem o hash.
    await registrarAuditoria({
        usuario: req.usuario,
        acao: 'cliente.senha_temporaria',
        entidade: 'cliente',
        idEntidade: idCliente,
        detalhe: { credencial_redefinida: true }
    });
    return res.status(200).json({
        mensagem: 'Senha temporária definida. Informe-a ao cliente e oriente a troca em "Minha conta".'
    });
}

module.exports = { contagensClientes, listarClientes, obterDetalhesCliente, obterHistoricoCliente, atualizarCliente, definirSenhaTemporaria };
