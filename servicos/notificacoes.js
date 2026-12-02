/**
 * Aviso de status do pedido ao cliente, em duas camadas:
 *
 * 1) Notificação no site (automática): a cada mudança de status e cancelamento, notificarStatusPedido() grava uma
 *    linha em notificacoes_cliente DENTRO da transação que mudou o pedido. Se a mudança for desfeita, a notificação
 *    também é. O cliente lê em GET /minha-conta/notificacoes.
 *
 * 2) WhatsApp (semiautomático): a equipe chama POST /pedidos/:id/avisar-cliente; a API devolve o telefone no formato
 *    do wa.me (DDI 55), a mensagem pronta conforme o status ATUAL e o link wa.me. A pessoa da equipe só aperta enviar.
 *
 * PONTO DE EXTENSÃO (envio automático pela API oficial do WhatsApp Business):
 *    - A variável WHATSAPP_PROVIDER escolhe o provedor (config.whatsappProvider). Hoje só existe "nenhum" (padrão) e
 *      a API não sobe com outro valor.
 *    - Para ligar um provedor: acrescente o nome em PROVEDORES_WHATSAPP (config/ambiente.js) e um adaptador em
 *      PROVEDORES abaixo, com a assinatura async enviar({ telefone, mensagem, pedido }) -> { enviado, id_externo? }.
 *      O adaptador é chamado por enviarWhatsappAutomatico() DEPOIS que a transação do pedido confirma (nunca dentro
 *      dela: uma chamada externa lenta não pode segurar o bloqueio do pedido nem desfazer a mudança de status).
 *    - A API oficial exige conta verificada, modelos de mensagem aprovados pela Meta e custo por conversa: por isso
 *      fica como evolução futura. Falha do provedor só vai para o log; a notificação no site já foi gravada.
 */
const config = require('../config/ambiente');
const logger = require('../lib/logger');
const { ErroApi } = require('../lib/erros');
const { NotificacaoCliente } = require('../models');
const { telefoneWhatsapp } = require('./pedidosRedefinicaoSenha');

// Adaptadores de envio automático. "nenhum" = sem envio automático (só a notificação no site e o aviso semiautomático).
const PROVEDORES = {
    nenhum: null
};

// Texto curto da notificação no site, por status.
function textoNotificacao(pedido) {
    const numero = `#${pedido.id_pedido}`;
    if (pedido.status === 'Cancelado') {
        const motivo = pedido.motivo_cancelamento ? ` Motivo: ${pedido.motivo_cancelamento}` : '';
        return {
            titulo: `Pedido ${numero} cancelado`,
            mensagem: `Seu pedido ${numero} foi cancelado.${motivo}`.slice(0, 500)
        };
    }
    const frases = {
        'Saiu para Entrega': `Seu pedido ${numero} Saiu para Entrega.`,
        Entregue: `Seu pedido ${numero} foi Entregue.`
    };
    return {
        titulo: `Pedido ${numero}: ${pedido.status}`,
        mensagem: frases[pedido.status] || `Seu pedido ${numero} está ${pedido.status}.`
    };
}

/**
 * Cria a notificação no site do cliente dono do pedido. Precisa da transação que mudou o status: a notificação nasce
 * e morre junto com a mudança. Depois da confirmação, tenta o envio automático (se houver provedor configurado).
 */
async function notificarStatusPedido(pedido, transacao) {
    if (!transacao) throw new Error('notificarStatusPedido exige a transação da mudança de status.');
    const { titulo, mensagem } = textoNotificacao(pedido);
    const notificacao = await NotificacaoCliente.create({
        id_usuario: pedido.id_cliente,
        id_pedido: pedido.id_pedido,
        tipo: 'status_pedido',
        titulo,
        mensagem
    }, { transaction: transacao });
    if (PROVEDORES[config.whatsappProvider]) {
        transacao.afterCommit(() => enviarWhatsappAutomatico(pedido).catch(() => {}));
    }
    return notificacao;
}

// Mensagem do WhatsApp conforme o status atual do pedido.
function mensagemWhatsapp(pedido, nomeCliente) {
    const primeiroNome = String(nomeCliente ?? '').trim().split(/\s+/)[0];
    const saudacao = primeiroNome ? `Olá, ${primeiroNome}!` : 'Olá!';
    const numero = `#${pedido.id_pedido}`;
    const frases = {
        'Aguardando Separação': `Recebemos o seu pedido ${numero} e ele está aguardando separação.`,
        'Em Separação': `O seu pedido ${numero} está em separação.`,
        'Saiu para Entrega': `O seu pedido ${numero} saiu para entrega.`,
        Entregue: `O seu pedido ${numero} foi entregue. Obrigado pela compra!`,
        Cancelado: `O seu pedido ${numero} foi cancelado.${pedido.motivo_cancelamento ? ` Motivo: ${pedido.motivo_cancelamento}` : ''}`
    };
    const frase = frases[pedido.status] || `O status do seu pedido ${numero} é ${pedido.status}.`;
    return `${saudacao} Aqui é a equipe da Mantiqueira Distribuidora. ${frase}\n`
        + 'Você também acompanha o pedido em "Minha conta", no site. Qualquer dúvida, é só responder esta mensagem.';
}

/**
 * Monta o aviso semiautomático: { telefone_whatsapp, mensagem, link }. Cliente sem telefone válido: 422.
 * "cliente" precisa de telefone, nome e razao_social.
 */
function montarAvisoWhatsapp(pedido, cliente) {
    const telefone = cliente ? telefoneWhatsapp(cliente.telefone) : null;
    if (!telefone) {
        throw new ErroApi(422, 'TELEFONE_INVALIDO',
            'O cliente não tem um telefone válido para WhatsApp no cadastro. Corrija o telefone em Clientes ou avise o cliente de outro jeito.',
            [{ campo: 'telefone', mensagem: 'Telefone ausente ou inválido para WhatsApp (DDD + número).' }]);
    }
    const mensagem = mensagemWhatsapp(pedido, cliente.razao_social || cliente.nome);
    return {
        telefone_whatsapp: telefone,
        mensagem,
        link: `https://wa.me/${telefone}?text=${encodeURIComponent(mensagem)}`
    };
}

/**
 * Envio automático pelo provedor configurado (WHATSAPP_PROVIDER). Com "nenhum", não faz nada.
 * Nunca lança: falha do provedor só vai para o log.
 */
async function enviarWhatsappAutomatico(pedido) {
    const provedor = PROVEDORES[config.whatsappProvider];
    if (!provedor) return { enviado: false, motivo: 'sem_provedor' };
    try {
        const { Usuario } = require('../models');
        const cliente = await Usuario.findByPk(pedido.id_cliente, { attributes: ['nome', 'razao_social', 'telefone'] });
        const aviso = montarAvisoWhatsapp(pedido, cliente);
        return await provedor.enviar({ telefone: aviso.telefone_whatsapp, mensagem: aviso.mensagem, pedido });
    } catch (erro) {
        logger.warn('Falha no envio automático do aviso de status pelo WhatsApp.', {
            id_pedido: pedido.id_pedido, provedor: config.whatsappProvider, erro: erro.message
        });
        return { enviado: false, motivo: 'falha' };
    }
}

module.exports = {
    PROVEDORES, textoNotificacao, notificarStatusPedido, mensagemWhatsapp, montarAvisoWhatsapp, enviarWhatsappAutomatico
};
