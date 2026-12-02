const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepararApp, criarUsuario } = require('./ajuda');

let app;
let sequelize;
let clienteA;
let clienteB;
let equipe;
const ids = {};
const pedidos = {};

async function clienteComEndereco(dados) {
    const { Endereco } = require('../models');
    const novo = await criarUsuario('cliente', dados);
    await Endereco.create({
        id_usuario: novo.usuario.id_usuario, cep: '13870-000', logradouro: 'Rua das Flores', numero: '100',
        bairro: 'Centro', cidade: 'São João da Boa Vista', estado: 'SP', principal: true
    });
    return novo;
}

const pedir = async (quem, itens, extra = {}) => (await request(app).post('/api/v1/pedidos').set('Authorization', quem.auth)
    .send({ itens: itens.map(([sku, quantidade]) => ({ id_produto: ids[sku], quantidade })), ...extra }).expect(201)).body.pedido.id_pedido;
const dataEntrega = () => require('../lib/feriados').datasDeEntrega({ prazoMinimoDiasUteis: 2 }).primeira;
const equipeGet = (url) => request(app).get(url).set('Authorization', equipe.auth);

before(async () => {
    ({ app, sequelize } = await prepararApp());
    const { Produto, Marca, Categoria } = require('../models');
    const higiene = await Categoria.create({ nome: 'Higiene', slug: 'higiene' });
    const bucal = await Categoria.create({ nome: 'Bucal', slug: 'bucal', id_pai: higiene.id_categoria });
    const limpeza = await Categoria.create({ nome: 'Limpeza', slug: 'limpeza' });
    const marca = await Marca.create({ nome: 'Marca LS', slug: 'marca-ls' });
    const definicoes = [
        // sku, nome, categoria, multiplo, estoque, ativo
        ['LS-ESCOVA', 'Escova', bucal.id_categoria, 1, 100, true],
        ['LS-CREME', 'Creme dental', bucal.id_categoria, 12, 120, true],
        ['LS-SABAO', 'Sabão', limpeza.id_categoria, 1, 100, true],
        ['LS-AVULSO', 'Avulso sem categoria', null, 1, 100, true],
        ['LS-PARADO', 'Nunca pedido', limpeza.id_categoria, 1, 40, true],
        ['LS-ZERADO', 'Sem estoque', limpeza.id_categoria, 1, 0, true],
        ['LS-INATIVO', 'Inativo', limpeza.id_categoria, 1, 50, false],
        ['LS-ANTIGO', 'Pedido há muito tempo', limpeza.id_categoria, 1, 30, true]
    ];
    for (const [sku, nome, idCategoria, multiplo, estoque, ativo] of definicoes) {
        ids[sku] = (await Produto.create({
            sku, nome, id_categoria: idCategoria, id_marca: marca.id_marca, multiplo_venda: multiplo, quantidade_estoque: estoque, ativo
        })).id_produto;
    }
    clienteA = await clienteComEndereco({ nome: 'Ana', razao_social: 'Mercado Ana LTDA', cnpj: '11222333000181', telefone: '19999990000' });
    clienteB = await clienteComEndereco({ nome: 'Bruno Responsável', telefone: '11988887777' });
    equipe = await criarUsuario('equipe');

    pedidos.a1 = await pedir(clienteA, [['LS-SABAO', 2], ['LS-ESCOVA', 3]], { observacao: 'Entregar cedo' });
    pedidos.b1 = await pedir(clienteB, [['LS-ESCOVA', 5], ['LS-CREME', 24], ['LS-AVULSO', 1]], { data_entrega_desejada: dataEntrega() });
    pedidos.b2 = await pedir(clienteB, [['LS-SABAO', 1]]);
    await request(app).patch(`/api/v1/pedidos/${pedidos.b2}/status`).set('Authorization', equipe.auth).send({ status: 'Em Separação' }).expect(200);
    pedidos.cancelado = await pedir(clienteA, [['LS-ESCOVA', 7]]);
    await request(app).post(`/api/v1/pedidos/${pedidos.cancelado}/cancelar`).set('Authorization', clienteA.auth).send({ motivo: 'Desisti' }).expect(200);
    pedidos.antigo = await pedir(clienteA, [['LS-ANTIGO', 1]]);
    await sequelize.query('UPDATE pedidos SET data_pedido = ? WHERE id_pedido = ?',
        { replacements: [new Date(Date.now() - 60 * 86400000), pedidos.antigo] });
});

after(async () => {
    await sequelize.close();
});

describe('GET /pedidos/lista-separacao (equipe)', () => {
    test('padrão "Aguardando Separação": soma por produto, ordena por categoria e nome, lista os pedidos', async () => {
        const { body } = await equipeGet('/api/v1/pedidos/lista-separacao').expect(200);
        assert.deepEqual(Object.keys(body).sort(), ['gerado_em', 'itens', 'pedidos', 'total_pedidos']);
        assert.ok(!Number.isNaN(Date.parse(body.gerado_em)));
        assert.equal(body.total_pedidos, 3);
        // Higiene > Bucal (Creme dental, Escova), Limpeza (Sabão, Pedido há muito tempo), sem categoria por último.
        assert.deepEqual(body.itens.map((i) => [i.sku, i.quantidade_total]), [
            ['LS-CREME', 24], ['LS-ESCOVA', 8], ['LS-ANTIGO', 1], ['LS-SABAO', 2], ['LS-AVULSO', 1]
        ]);
        const escova = body.itens.find((i) => i.sku === 'LS-ESCOVA');
        assert.deepEqual(escova, {
            id_produto: ids['LS-ESCOVA'], sku: 'LS-ESCOVA', nome: 'Escova', marca: 'Marca LS', categoria: 'Higiene',
            quantidade_total: 8, multiplo_venda: 1,
            pedidos: [{ id_pedido: pedidos.a1, quantidade: 3 }, { id_pedido: pedidos.b1, quantidade: 5 }]
        });
        assert.equal(body.itens.find((i) => i.sku === 'LS-CREME').multiplo_venda, 12);
        // Pedidos do mais antigo para o mais novo (o "antigo" tem data_pedido de 60 dias atrás).
        assert.deepEqual(body.pedidos.map((p) => p.id_pedido), [pedidos.antigo, pedidos.a1, pedidos.b1]);
        const a1 = body.pedidos.find((p) => p.id_pedido === pedidos.a1);
        assert.deepEqual(a1, { id_pedido: pedidos.a1, cliente: 'Mercado Ana LTDA', data_entrega_desejada: null, observacao: 'Entregar cedo' });
        const b1 = body.pedidos.find((p) => p.id_pedido === pedidos.b1);
        assert.deepEqual([b1.cliente, b1.data_entrega_desejada], ['Bruno Responsável', dataEntrega()]);
        // Sem valores financeiros nem estoque.
        assert.doesNotMatch(JSON.stringify(body), /preco|valor|"total"|estoque/);
    });

    test('aceita vários status separados por vírgula; status inválido 400; só equipe', async () => {
        const status = encodeURIComponent('Aguardando Separação,Em Separação');
        const { body } = await equipeGet(`/api/v1/pedidos/lista-separacao?status=${status}`).expect(200);
        assert.equal(body.total_pedidos, 4);
        assert.equal(body.itens.find((i) => i.sku === 'LS-SABAO').quantidade_total, 3);
        const soSeparando = await equipeGet(`/api/v1/pedidos/lista-separacao?status=${encodeURIComponent('Em Separação')}`).expect(200);
        assert.deepEqual(soSeparando.body.itens.map((i) => i.sku), ['LS-SABAO']);
        const vazio = await equipeGet('/api/v1/pedidos/lista-separacao?status=Entregue').expect(200);
        assert.deepEqual([vazio.body.total_pedidos, vazio.body.itens, vazio.body.pedidos], [0, [], []]);
        await equipeGet('/api/v1/pedidos/lista-separacao?status=Perdido').expect(400);
        await request(app).get('/api/v1/pedidos/lista-separacao').set('Authorization', clienteA.auth).expect(403);
    });
});

describe('GET /pedidos/:id (equipe) tem tudo da folha individual', () => {
    test('cliente (nome_exibicao, CNPJ, telefone), endereço, observação, data desejada e itens com sku, nome e quantidade', async () => {
        const { pedido } = (await equipeGet(`/api/v1/pedidos/${pedidos.a1}`).expect(200)).body;
        assert.equal(pedido.cliente.nome_exibicao, 'Mercado Ana LTDA');
        assert.equal(pedido.cliente.cnpj, '11.222.333/0001-81');
        assert.equal(pedido.cliente.telefone, '19999990000');
        assert.equal(pedido.endereco_entrega.logradouro, 'Rua das Flores');
        assert.equal(pedido.endereco_entrega.cidade, 'São João da Boa Vista');
        assert.equal(pedido.observacao, 'Entregar cedo');
        assert.ok('data_entrega_desejada' in pedido);
        assert.deepEqual(pedido.itens.map((i) => [i.sku, i.nome, i.quantidade]).sort(), [['LS-ESCOVA', 'Escova', 3], ['LS-SABAO', 'Sabão', 2]]);
    });
});

describe('GET /metricas/produtos-parados', () => {
    test('ativos com estoque > 0 sem unidade pedida nos últimos N dias, nunca pedidos primeiro', async () => {
        const { body } = await equipeGet('/api/v1/metricas/produtos-parados?dias=30').expect(200);
        assert.equal(body.dias, 30);
        // Parado (nunca pedido, 40 un.) antes de Antigo (último pedido há 60 dias). Zerado e Inativo ficam de fora.
        // Os pedidos cancelados não contam: a escova tem pedidos válidos, então não aparece.
        assert.deepEqual(body.produtos.map((p) => p.sku), ['LS-PARADO', 'LS-ANTIGO']);
        const [nunca, antigo] = body.produtos;
        assert.deepEqual(Object.keys(nunca).sort(), ['estoque', 'id_produto', 'marca', 'nome', 'sku', 'ultimo_pedido_em']);
        assert.deepEqual([nunca.estoque, nunca.marca, nunca.ultimo_pedido_em], [40, 'Marca LS', null]);
        assert.equal(antigo.estoque, 29);
        const dias = (Date.now() - Date.parse(antigo.ultimo_pedido_em)) / 86400000;
        assert.ok(dias > 59 && dias < 61, `ultimo_pedido_em ${antigo.ultimo_pedido_em}`);
        assert.deepEqual(body.paginacao, { total: 2, pagina: 1, limite: 20, total_paginas: 1 });

        // Com 90 dias, o pedido de 60 dias atrás conta: só o nunca pedido fica parado.
        const noventa = await equipeGet('/api/v1/metricas/produtos-parados?dias=90').expect(200);
        assert.deepEqual(noventa.body.produtos.map((p) => p.sku), ['LS-PARADO']);
        const pagina2 = await equipeGet('/api/v1/metricas/produtos-parados?limite=1&pagina=2').expect(200);
        assert.deepEqual(pagina2.body.produtos.map((p) => p.sku), ['LS-ANTIGO']);
    });

    test('dias de 7 a 365; só equipe', async () => {
        for (const ruim of ['6', '366', 'x', '7.5']) await equipeGet(`/api/v1/metricas/produtos-parados?dias=${ruim}`).expect(400);
        await equipeGet('/api/v1/metricas/produtos-parados?dias=7').expect(200);
        await equipeGet('/api/v1/metricas/produtos-parados?dias=365').expect(200);
        await request(app).get('/api/v1/metricas/produtos-parados').set('Authorization', clienteA.auth).expect(403);
    });

    test('clientes-inativos traz telefone e ultimo_pedido_em', async () => {
        await sequelize.query("UPDATE pedidos SET data_pedido = ? WHERE id_cliente = ? AND status <> 'Cancelado'",
            { replacements: [new Date(Date.now() - 100 * 86400000), clienteB.usuario.id_usuario] });
        const { body } = await equipeGet('/api/v1/metricas/clientes-inativos?dias=60').expect(200);
        const bruno = body.clientes.find((c) => c.id_usuario === clienteB.usuario.id_usuario);
        assert.equal(bruno.telefone, '11988887777');
        assert.ok(bruno.ultimo_pedido_em);
        assert.equal(bruno.nome_exibicao, 'Bruno Responsável');
    });
});
