const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepararApp, criarUsuario } = require('./ajuda');

let app;
let sequelize;
let Produto;
let Endereco;
let cliente;
let equipe;
let idProduto;
let idCategoria;
const pedidos = {};

const pedir = async () => (await request(app).post('/api/v1/pedidos').set('Authorization', cliente.auth)
    .send({ itens: [{ id_produto: idProduto, quantidade: 1 }] }).expect(201)).body.pedido.id_pedido;
const avancar = (id, status) => request(app).patch(`/api/v1/pedidos/${id}/status`).set('Authorization', equipe.auth).send({ status }).expect(200);
// Joga a última mudança de status (e a data do pedido) para "horas" atrás.
async function envelhecer(id, horas) {
    const quando = new Date(Date.now() - horas * 60 * 60 * 1000);
    await sequelize.query('UPDATE pedido_historico SET criado_em = ? WHERE id_pedido = ?', { replacements: [quando, id] });
    await sequelize.query('UPDATE pedidos SET data_pedido = ? WHERE id_pedido = ?', { replacements: [quando, id] });
}
const configurar = (chave, valor) => request(app).put(`/api/v1/configuracoes/${chave}`).set('Authorization', equipe.auth).send({ valor });
const listaPedidos = async (query) => (await request(app).get(`/api/v1/pedidos${query}`).set('Authorization', equipe.auth).expect(200)).body;

before(async () => {
    ({ app, sequelize } = await prepararApp());
    ({ Produto, Endereco } = require('../models'));
    // Com foto e categoria: os avisos de produto sem foto/sem categoria têm testes próprios.
    idCategoria = (await require('../models').Categoria.create({ nome: 'Avisos', slug: 'avisos' })).id_categoria;
    idProduto = (await Produto.create({ sku: 'AV-1', nome: 'Produto dos avisos', quantidade_estoque: 500, estoque_minimo: 5, imagem_url: '/img/av.webp', id_categoria: idCategoria })).id_produto;
    cliente = await criarUsuario('cliente', { telefone: '11988887777' });
    await Endereco.create({
        id_usuario: cliente.usuario.id_usuario, cep: '13870-000', logradouro: 'Rua A', numero: '1',
        bairro: 'Centro', cidade: 'São João da Boa Vista', estado: 'SP', principal: true
    });
    equipe = await criarUsuario('equipe');

    // aguardandoVelho: 30 h parado; separandoVelho: mudou para "Em Separação" há 30 h; saiuVelho: fora dos status;
    // aguardandoNovo: 2 h; separandoRecente: pedido antigo, mas a última mudança (para Em Separação) foi há 30 min.
    pedidos.aguardandoVelho = await pedir();
    pedidos.separandoVelho = await pedir();
    await avancar(pedidos.separandoVelho, 'Em Separação');
    pedidos.saiuVelho = await pedir();
    await avancar(pedidos.saiuVelho, 'Em Separação');
    await avancar(pedidos.saiuVelho, 'Saiu para Entrega');
    pedidos.aguardandoNovo = await pedir();
    pedidos.separandoRecente = await pedir();
    for (const chave of ['aguardandoVelho', 'separandoVelho', 'saiuVelho']) await envelhecer(pedidos[chave], 30);
    await envelhecer(pedidos.aguardandoNovo, 2);
    await envelhecer(pedidos.separandoRecente, 50);
    await avancar(pedidos.separandoRecente, 'Em Separação');
    await sequelize.query('UPDATE pedido_historico SET criado_em = ? WHERE id_pedido = ? AND status_novo = ?',
        { replacements: [new Date(Date.now() - 30 * 60 * 1000), pedidos.separandoRecente, 'Em Separação'] });
});

after(async () => {
    await sequelize.close();
});

describe('configuração horas_pedido_parado', () => {
    test('padrão 24, aceita 1 a 720, recusa o resto e audita a mudança', async () => {
        const lista = (await request(app).get('/api/v1/configuracoes').set('Authorization', equipe.auth).expect(200)).body.configuracoes;
        const item = lista.find((c) => c.chave === 'horas_pedido_parado');
        assert.equal(item.valor, '24');
        assert.equal(item.publica, false);

        for (const ruim of [0, 721, 1.5, 'abc', true]) {
            const resposta = await configurar('horas_pedido_parado', ruim).expect(422);
            assert.equal(resposta.body.detalhes[0].campo, 'valor');
        }
        await configurar('horas_pedido_parado', 720).expect(200);
        const [[auditoria]] = await sequelize.query(
            "SELECT resumo FROM auditoria WHERE acao = 'configuracao.editar' AND id_entidade = 'horas_pedido_parado' ORDER BY id_auditoria DESC LIMIT 1");
        assert.deepEqual(auditoria.resumo.alteracoes.valor, { antes: null, depois: '720' });
        await configurar('horas_pedido_parado', null).expect(200);
        assert.equal((await request(app).get('/api/v1/configuracoes').set('Authorization', equipe.auth)).body.configuracoes
            .find((c) => c.chave === 'horas_pedido_parado').valor, '24');
        // Não aparece nas configurações públicas.
        const publicas = await request(app).get('/api/v1/configuracoes/publicas').expect(200);
        assert.equal('horas_pedido_parado' in publicas.body, false);
    });
});

describe('pedido parado em GET /pedidos', () => {
    test('cada pedido traz parado; conta a última mudança de status, não a data do pedido', async () => {
        const { pedidos: lista } = await listaPedidos('?limite=100');
        const parado = Object.fromEntries(lista.map((p) => [p.id_pedido, p.parado]));
        assert.equal(parado[pedidos.aguardandoVelho], true);
        assert.equal(parado[pedidos.separandoVelho], true);
        assert.equal(parado[pedidos.saiuVelho], false, 'Saiu para Entrega nunca é parado');
        assert.equal(parado[pedidos.aguardandoNovo], false);
        assert.equal(parado[pedidos.separandoRecente], false, 'mudou de status há 30 min');
    });

    test('?parado=true filtra (com paginação certa) e combina com status; ?parado=false traz os demais', async () => {
        const parados = await listaPedidos('?parado=true');
        assert.deepEqual(parados.pedidos.map((p) => p.id_pedido).sort((a, b) => a - b),
            [pedidos.aguardandoVelho, pedidos.separandoVelho].sort((a, b) => a - b));
        assert.equal(parados.paginacao.total, 2);
        assert.ok(parados.pedidos.every((p) => p.parado === true));

        const soSeparando = await listaPedidos(`?parado=true&status=${encodeURIComponent('Em Separação')}`);
        assert.deepEqual(soSeparando.pedidos.map((p) => p.id_pedido), [pedidos.separandoVelho]);

        const naoParados = await listaPedidos('?parado=false&limite=100');
        assert.equal(naoParados.paginacao.total, 3);
        assert.ok(naoParados.pedidos.every((p) => p.parado === false));

        await request(app).get('/api/v1/pedidos?parado=sim').set('Authorization', equipe.auth).expect(400);
    });

    test('o limite vem da configuração horas_pedido_parado', async () => {
        try {
            await configurar('horas_pedido_parado', 1).expect(200);
            // Com 1 h, o de 2 h também fica parado; o que mudou de status há 30 min, não.
            assert.equal((await listaPedidos('?parado=true')).paginacao.total, 3);
            await configurar('horas_pedido_parado', 48).expect(200);
            assert.equal((await listaPedidos('?parado=true')).paginacao.total, 0);
        } finally {
            await configurar('horas_pedido_parado', null).expect(200);
        }
    });

    test('GET /pedidos/:id da equipe também traz parado', async () => {
        const { pedido } = (await request(app).get(`/api/v1/pedidos/${pedidos.aguardandoVelho}`).set('Authorization', equipe.auth).expect(200)).body;
        assert.equal(pedido.parado, true);
    });
});

describe('central de avisos: GET /painel/avisos e /painel/contadores', () => {
    test('só avisos com quantidade > 0, com tipo, título, detalhe e rota do front', async () => {
        const { body } = await request(app).get('/api/v1/painel/avisos').set('Authorization', equipe.auth).expect(200);
        assert.deepEqual(Object.keys(body).sort(), ['avisos', 'total']);
        const porTipo = Object.fromEntries(body.avisos.map((a) => [a.tipo, a]));
        // Sem produto com estoque baixo nem pedido de nova senha ainda.
        assert.deepEqual(Object.keys(porTipo).sort(), ['novos_cadastros', 'pedido_parado']);
        assert.equal(body.total, body.avisos.length);
        assert.deepEqual(porTipo.pedido_parado, {
            tipo: 'pedido_parado', quantidade: 2, titulo: 'Pedidos parados',
            detalhe: '2 pedidos estão aguardando ou em separação há mais de 24 horas.', rota: '/gestor/pedidos?parado=true'
        });
        assert.equal(porTipo.novos_cadastros.quantidade, 1);
        assert.equal(porTipo.novos_cadastros.rota, '/gestor/clientes?novos=7');
        assert.equal(porTipo.novos_cadastros.detalhe, '1 cliente se cadastrou nos últimos 7 dias.');
    });

    test('estoque baixo e pedido de nova senha entram quando existem', async () => {
        const { PedidoRedefinicaoSenha } = require('../models');
        const produto = await Produto.create({ sku: 'AV-BAIXO', nome: 'Acabando', quantidade_estoque: 2, estoque_minimo: 10, imagem_url: '/img/b.webp', id_categoria: idCategoria });
        const pedidoSenha = await PedidoRedefinicaoSenha.create({ id_usuario: cliente.usuario.id_usuario, status: 'pendente' });
        try {
            const { body } = await request(app).get('/api/v1/painel/avisos').set('Authorization', equipe.auth).expect(200);
            const porTipo = Object.fromEntries(body.avisos.map((a) => [a.tipo, a]));
            assert.deepEqual(body.avisos.map((a) => a.tipo), ['estoque_baixo', 'pedido_parado', 'novos_cadastros', 'redefinicao_senha']);
            assert.equal(body.total, 4);
            assert.equal(porTipo.estoque_baixo.quantidade, 1);
            assert.equal(porTipo.estoque_baixo.rota, '/gestor/produtos?atencao=repor');
            assert.equal(porTipo.redefinicao_senha.quantidade, 1);
            assert.equal(porTipo.redefinicao_senha.rota, '/gestor/clientes');

            const contadores = (await request(app).get('/api/v1/painel/contadores').set('Authorization', equipe.auth).expect(200)).body;
            assert.equal(contadores.pedidos_parados, 2);
            assert.equal(contadores.avisos_total, 4);
            assert.equal(contadores.estoque_baixo, 1);
        } finally {
            await produto.destroy();
            await pedidoSenha.destroy();
        }
    });

    test('sem nada pendente, a lista vem vazia e total 0; só para a equipe', async () => {
        await configurar('horas_pedido_parado', 720).expect(200);
        await sequelize.query('UPDATE usuarios SET criado_em = ? WHERE tipo = ?', { replacements: [new Date(Date.now() - 30 * 86400000), 'cliente'] });
        const { body } = await request(app).get('/api/v1/painel/avisos').set('Authorization', equipe.auth).expect(200);
        assert.deepEqual(body, { total: 0, avisos: [] });
        assert.equal((await request(app).get('/api/v1/painel/contadores').set('Authorization', equipe.auth)).body.avisos_total, 0);
        await configurar('horas_pedido_parado', null).expect(200);
        await request(app).get('/api/v1/painel/avisos').set('Authorization', cliente.auth).expect(403);
        await request(app).get('/api/v1/painel/avisos').expect(401);
    });
});
