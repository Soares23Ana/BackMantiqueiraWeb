const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepararApp, criarUsuario } = require('./ajuda');

let app;
let sequelize;
let Produto;
let Endereco;
let cliente;
let outroCliente;
let semTelefone;
let equipe;
let idProduto;

async function clienteComEndereco(dados = {}) {
    const novo = await criarUsuario('cliente', dados);
    await Endereco.create({
        id_usuario: novo.usuario.id_usuario, cep: '13870-000', logradouro: 'Rua A', numero: '1',
        bairro: 'Centro', cidade: 'São João da Boa Vista', estado: 'SP', principal: true
    });
    return novo;
}

const pedir = async (quem, quantidade = 1) => (await request(app).post('/api/v1/pedidos').set('Authorization', quem.auth)
    .send({ itens: [{ id_produto: idProduto, quantidade }] }).expect(201)).body.pedido;
const avancar = (id, status) => request(app).patch(`/api/v1/pedidos/${id}/status`).set('Authorization', equipe.auth).send({ status });
const listar = (quem, query = '') => request(app).get(`/api/v1/minha-conta/notificacoes${query}`).set('Authorization', quem.auth);
const notificacoesDoPedido = async (idPedido) => (await sequelize.query(
    'SELECT id_usuario, tipo, titulo, mensagem, lida_em FROM notificacoes_cliente WHERE id_pedido = ? ORDER BY id_notificacao',
    { replacements: [idPedido] }))[0];

before(async () => {
    ({ app, sequelize } = await prepararApp());
    ({ Produto, Endereco } = require('../models'));
    idProduto = (await Produto.create({ sku: 'N-1', nome: 'Produto das notificações', quantidade_estoque: 1000 })).id_produto;
    cliente = await clienteComEndereco({ nome: 'Joana Compras', razao_social: 'Mercado Joana LTDA', telefone: '(19) 99876-5432' });
    outroCliente = await clienteComEndereco({ telefone: '11988887777' });
    semTelefone = await clienteComEndereco({ telefone: '123' });
    equipe = await criarUsuario('equipe');
});

after(async () => {
    await sequelize.close();
});

describe('notificação automática a cada mudança de status', () => {
    test('criar o pedido não notifica; avançar e cancelar criam uma notificação cada, com texto simples', async () => {
        const pedido = await pedir(cliente);
        assert.deepEqual(await notificacoesDoPedido(pedido.id_pedido), []);

        await avancar(pedido.id_pedido, 'Em Separação').expect(200);
        await request(app).post(`/api/v1/pedidos/${pedido.id_pedido}/cancelar`).set('Authorization', equipe.auth)
            .send({ motivo: 'Produto avariado' }).expect(200);

        const notificacoes = await notificacoesDoPedido(pedido.id_pedido);
        assert.deepEqual(notificacoes.map((n) => [n.id_usuario, n.tipo, n.titulo, n.mensagem, n.lida_em]), [
            [cliente.usuario.id_usuario, 'status_pedido', `Pedido #${pedido.id_pedido}: Em Separação`,
                `Seu pedido #${pedido.id_pedido} está Em Separação.`, null],
            [cliente.usuario.id_usuario, 'status_pedido', `Pedido #${pedido.id_pedido} cancelado`,
                `Seu pedido #${pedido.id_pedido} foi cancelado. Motivo: Produto avariado`, null]
        ]);
    });

    test('cada status do fluxo gera a sua mensagem', async () => {
        const pedido = await pedir(cliente);
        for (const status of ['Em Separação', 'Saiu para Entrega', 'Entregue']) await avancar(pedido.id_pedido, status).expect(200);
        const id = pedido.id_pedido;
        assert.deepEqual((await notificacoesDoPedido(id)).map((n) => n.mensagem), [
            `Seu pedido #${id} está Em Separação.`, `Seu pedido #${id} Saiu para Entrega.`, `Seu pedido #${id} foi Entregue.`
        ]);
    });

    test('mudança recusada não deixa notificação (mesma transação)', async () => {
        const pedido = await pedir(cliente);
        await avancar(pedido.id_pedido, 'Entregue').expect(409);
        assert.deepEqual(await notificacoesDoPedido(pedido.id_pedido), []);
    });

    test('se a gravação da notificação falhar, o status volta atrás junto', async (t) => {
        const { NotificacaoCliente, Pedido } = require('../models');
        const pedido = await pedir(cliente);
        t.mock.method(NotificacaoCliente, 'create', async () => { throw new Error('falha simulada'); });
        await avancar(pedido.id_pedido, 'Em Separação').expect(500);
        t.mock.restoreAll();
        assert.equal((await Pedido.findByPk(pedido.id_pedido)).status, 'Aguardando Separação');
        const [historico] = await sequelize.query('SELECT COUNT(*) AS n FROM pedido_historico WHERE id_pedido = ?',
            { replacements: [pedido.id_pedido] });
        assert.equal(Number(historico[0].n), 1);
    });

    test('o cliente que cancela o próprio pedido também recebe o registro', async () => {
        const pedido = await pedir(outroCliente);
        await request(app).post(`/api/v1/pedidos/${pedido.id_pedido}/cancelar`).set('Authorization', outroCliente.auth)
            .send({ motivo: 'Pedi errado' }).expect(200);
        const [notificacao] = await notificacoesDoPedido(pedido.id_pedido);
        assert.equal(notificacao.id_usuario, outroCliente.usuario.id_usuario);
    });
});

describe('rotas do cliente: /minha-conta/notificacoes', () => {
    test('lista só as próprias, mais recentes primeiro, com nao_lidas e paginação', async () => {
        const resposta = await listar(cliente, '?limite=2').expect(200);
        assert.equal(resposta.body.notificacoes.length, 2);
        assert.ok(resposta.body.nao_lidas >= 5);
        assert.equal(resposta.body.paginacao.limite, 2);
        assert.equal(resposta.body.paginacao.total, resposta.body.nao_lidas);
        const [primeira, segunda] = resposta.body.notificacoes;
        assert.ok(primeira.id_notificacao > segunda.id_notificacao);
        assert.deepEqual(Object.keys(primeira).sort(),
            ['criado_em', 'id_notificacao', 'id_pedido', 'lida', 'lida_em', 'mensagem', 'tipo', 'titulo']);
        assert.equal(primeira.lida, false);

        const doOutro = await listar(outroCliente).expect(200);
        assert.equal(doOutro.body.notificacoes.length, 1);
        assert.equal(doOutro.body.nao_lidas, 1);
    });

    test('contador, marcar uma como lida (idempotente) e marcar todas', async () => {
        const contador = async () => (await request(app).get('/api/v1/minha-conta/notificacoes/contador')
            .set('Authorization', cliente.auth).expect(200)).body;
        const inicial = await contador();
        assert.deepEqual(Object.keys(inicial), ['nao_lidas']);

        const [alvo] = (await listar(cliente).expect(200)).body.notificacoes;
        const marcada = await request(app).patch(`/api/v1/minha-conta/notificacoes/${alvo.id_notificacao}/lida`)
            .set('Authorization', cliente.auth).expect(200);
        assert.equal(marcada.body.notificacao.lida, true);
        assert.equal(marcada.body.nao_lidas, inicial.nao_lidas - 1);
        const lidaEm = marcada.body.notificacao.lida_em;
        const deNovo = await request(app).patch(`/api/v1/minha-conta/notificacoes/${alvo.id_notificacao}/lida`)
            .set('Authorization', cliente.auth).expect(200);
        assert.equal(deNovo.body.notificacao.lida_em, lidaEm);
        assert.equal((await contador()).nao_lidas, inicial.nao_lidas - 1);

        const todas = await request(app).post('/api/v1/minha-conta/notificacoes/marcar-todas-lidas')
            .set('Authorization', cliente.auth).expect(200);
        assert.equal(todas.body.marcadas, inicial.nao_lidas - 1);
        assert.equal(todas.body.nao_lidas, 0);
        assert.equal((await contador()).nao_lidas, 0);
        // As do outro cliente continuam não lidas.
        assert.equal((await listar(outroCliente).expect(200)).body.nao_lidas, 1);
    });

    test('notificação de outro cliente é 404; id inválido é 404', async () => {
        const [doOutro] = (await listar(outroCliente).expect(200)).body.notificacoes;
        const resposta = await request(app).patch(`/api/v1/minha-conta/notificacoes/${doOutro.id_notificacao}/lida`)
            .set('Authorization', cliente.auth).expect(404);
        assert.equal(resposta.body.codigo, 'NAO_ENCONTRADO');
        await request(app).patch('/api/v1/minha-conta/notificacoes/abc/lida').set('Authorization', cliente.auth).expect(404);
        assert.equal((await listar(outroCliente).expect(200)).body.nao_lidas, 1);
    });

    test('sem token 401; equipe 403', async () => {
        await request(app).get('/api/v1/minha-conta/notificacoes').expect(401);
        await request(app).get('/api/v1/minha-conta/notificacoes/contador').set('Authorization', equipe.auth).expect(403);
        await request(app).post('/api/v1/minha-conta/notificacoes/marcar-todas-lidas').set('Authorization', equipe.auth).expect(403);
    });
});

describe('aviso semiautomático pelo WhatsApp: POST /pedidos/:id/avisar-cliente', () => {
    test('devolve telefone com DDI 55, mensagem do status atual e link wa.me; grava e audita', async () => {
        const pedido = await pedir(cliente);
        const resposta = await request(app).post(`/api/v1/pedidos/${pedido.id_pedido}/avisar-cliente`)
            .set('Authorization', equipe.auth).expect(200);
        assert.deepEqual(Object.keys(resposta.body).sort(), ['link', 'mensagem', 'telefone_whatsapp']);
        assert.equal(resposta.body.telefone_whatsapp, '5519998765432');
        assert.match(resposta.body.mensagem, /^Olá, Mercado! Aqui é a equipe da Mantiqueira Distribuidora\./);
        assert.match(resposta.body.mensagem, new RegExp(`pedido #${pedido.id_pedido} e ele está aguardando separação`));
        assert.equal(resposta.body.link, `https://wa.me/5519998765432?text=${encodeURIComponent(resposta.body.mensagem)}`);

        const [[linha]] = await sequelize.query('SELECT cliente_avisado_em, ultimo_status_avisado, visto_em FROM pedidos WHERE id_pedido = ?',
            { replacements: [pedido.id_pedido] });
        assert.ok(linha.cliente_avisado_em);
        assert.equal(linha.ultimo_status_avisado, 'Aguardando Separação');
        assert.ok(linha.visto_em, 'avisar o cliente conta como agir sobre o pedido');

        const [[auditoria]] = await sequelize.query(
            "SELECT id_usuario, resumo FROM auditoria WHERE acao = 'pedido.cliente_avisado' AND id_entidade = ?",
            { replacements: [String(pedido.id_pedido)] });
        assert.equal(auditoria.id_usuario, equipe.usuario.id_usuario);
        assert.deepEqual(auditoria.resumo.detalhe, { status: 'Aguardando Separação', canal: 'whatsapp' });
    });

    test('cliente_avisado em GET /pedidos e GET /pedidos/:id acompanha o status atual', async () => {
        const pedido = await pedir(cliente);
        const naLista = async () => (await request(app).get(`/api/v1/pedidos?busca=${pedido.id_pedido}`)
            .set('Authorization', equipe.auth).expect(200)).body.pedidos.find((p) => p.id_pedido === pedido.id_pedido);
        const noDetalhe = async () => (await request(app).get(`/api/v1/pedidos/${pedido.id_pedido}`)
            .set('Authorization', equipe.auth).expect(200)).body.pedido;

        assert.equal((await naLista()).cliente_avisado, false);
        assert.equal((await noDetalhe()).cliente_avisado_em, null);
        await request(app).post(`/api/v1/pedidos/${pedido.id_pedido}/avisar-cliente`).set('Authorization', equipe.auth).expect(200);
        assert.equal((await naLista()).cliente_avisado, true);
        assert.equal((await noDetalhe()).cliente_avisado, true);

        // Mudou o status: o aviso anterior não vale mais para o status novo.
        await avancar(pedido.id_pedido, 'Em Separação').expect(200);
        assert.equal((await naLista()).cliente_avisado, false);
        const aviso = await request(app).post(`/api/v1/pedidos/${pedido.id_pedido}/avisar-cliente`).set('Authorization', equipe.auth).expect(200);
        assert.match(aviso.body.mensagem, /está em separação/);
        assert.equal((await noDetalhe()).cliente_avisado, true);

        // O cliente nunca recebe os campos do aviso.
        const doCliente = (await request(app).get(`/api/v1/pedidos/${pedido.id_pedido}`).set('Authorization', cliente.auth).expect(200)).body.pedido;
        assert.equal('cliente_avisado' in doCliente, false);
        assert.equal('cliente_avisado_em' in doCliente, false);
    });

    test('mensagem do cancelado traz o motivo', async () => {
        const pedido = await pedir(cliente);
        await request(app).post(`/api/v1/pedidos/${pedido.id_pedido}/cancelar`).set('Authorization', equipe.auth)
            .send({ motivo: 'Sem entrega na região' }).expect(200);
        const aviso = await request(app).post(`/api/v1/pedidos/${pedido.id_pedido}/avisar-cliente`).set('Authorization', equipe.auth).expect(200);
        assert.match(aviso.body.mensagem, /foi cancelado\. Motivo: Sem entrega na região/);
    });

    test('cliente sem telefone válido: 422 TELEFONE_INVALIDO e nada é gravado', async () => {
        const pedido = await pedir(semTelefone);
        const resposta = await request(app).post(`/api/v1/pedidos/${pedido.id_pedido}/avisar-cliente`)
            .set('Authorization', equipe.auth).expect(422);
        assert.equal(resposta.body.codigo, 'TELEFONE_INVALIDO');
        assert.match(resposta.body.mensagem, /telefone válido para WhatsApp/);
        assert.equal(resposta.body.detalhes[0].campo, 'telefone');
        const [[linha]] = await sequelize.query('SELECT cliente_avisado_em FROM pedidos WHERE id_pedido = ?', { replacements: [pedido.id_pedido] });
        assert.equal(linha.cliente_avisado_em, null);
    });

    test('pedido inexistente 404; cliente 403; sem token 401', async () => {
        await request(app).post('/api/v1/pedidos/999999/avisar-cliente').set('Authorization', equipe.auth).expect(404);
        await request(app).post('/api/v1/pedidos/1/avisar-cliente').set('Authorization', cliente.auth).expect(403);
        await request(app).post('/api/v1/pedidos/1/avisar-cliente').expect(401);
    });
});

describe('servicos/notificacoes.js', () => {
    const notificacoes = require('../servicos/notificacoes');

    test('sem provedor (WHATSAPP_PROVIDER=nenhum, o padrão) o envio automático não faz nada', async () => {
        assert.equal(require('../config/ambiente').whatsappProvider, 'nenhum');
        assert.deepEqual(Object.keys(notificacoes.PROVEDORES), ['nenhum']);
        assert.deepEqual(await notificacoes.enviarWhatsappAutomatico({ id_pedido: 1, id_cliente: 1, status: 'Entregue' }),
            { enviado: false, motivo: 'sem_provedor' });
    });

    test('WHATSAPP_PROVIDER com provedor não implementado impede a API de subir', () => {
        const { validarAmbiente } = require('../config/ambiente');
        const base = { JWT_SECRET: 'x'.repeat(40) };
        assert.equal(validarAmbiente(base).config.whatsappProvider, 'nenhum');
        assert.equal(validarAmbiente({ ...base, WHATSAPP_PROVIDER: 'Nenhum' }).erros.length, 0);
        assert.match(validarAmbiente({ ...base, WHATSAPP_PROVIDER: 'meta' }).erros.join(), /WHATSAPP_PROVIDER/);
    });

    test('notificarStatusPedido exige a transação da mudança', async () => {
        await assert.rejects(notificacoes.notificarStatusPedido({ id_pedido: 1, id_cliente: 1, status: 'Entregue' }), /transação/);
    });
});
