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

async function clienteComEndereco() {
    const { Endereco } = require('../models');
    const novo = await criarUsuario('cliente');
    await Endereco.create({
        id_usuario: novo.usuario.id_usuario, cep: '13870-000', logradouro: 'Rua A', numero: '1',
        bairro: 'Centro', cidade: 'São João da Boa Vista', estado: 'SP', principal: true
    });
    return novo;
}

const pedir = async (quem, itens) => (await request(app).post('/api/v1/pedidos').set('Authorization', quem.auth)
    .send({ itens: itens.map(([sku, quantidade]) => ({ id_produto: ids[sku], quantidade })) }).expect(201)).body.pedido.id_pedido;
const listar = (query, auth) => {
    const chamada = request(app).get(`/api/v1/produtos${query}`);
    return auth ? chamada.set('Authorization', auth) : chamada;
};
const skus = (resposta) => resposta.body.produtos.map((p) => p.sku);

before(async () => {
    ({ app, sequelize } = await prepararApp());
    const { Produto, Marca } = require('../models');
    const marca = await Marca.create({ nome: 'Marca Teste', slug: 'marca-teste' });
    const definicoes = [
        ['CC-ALFA', 'Alfa', marca.id_marca], ['CC-BETA', 'Beta', null], ['CC-GAMA', 'Gama', marca.id_marca],
        ['CC-DELTA', 'Delta', null], ['CC-EPSILON', 'Epsilon', null]
    ];
    for (const [sku, nome, idMarca] of definicoes) {
        ids[sku] = (await Produto.create({ sku, nome, id_marca: idMarca, quantidade_estoque: 1000 })).id_produto;
    }
    clienteA = await clienteComEndereco();
    clienteB = await clienteComEndereco();
    equipe = await criarUsuario('equipe');

    // Cliente A: Gama 2 + Beta 5. Cliente B: Gama 10 + Alfa 3. Cancelado de B: Delta 50 (não conta).
    await pedir(clienteA, [['CC-GAMA', 2], ['CC-BETA', 5]]);
    await pedir(clienteB, [['CC-GAMA', 10], ['CC-ALFA', 3]]);
    const cancelado = await pedir(clienteB, [['CC-DELTA', 50]]);
    await request(app).post(`/api/v1/pedidos/${cancelado}/cancelar`).set('Authorization', clienteB.auth).send({ motivo: 'Desisti' }).expect(200);
    // Outro pedido de A com Gama (soma no mesmo produto).
    await pedir(clienteA, [['CC-GAMA', 1]]);
});

after(async () => {
    await sequelize.close();
});

describe('GET /produtos?ja_comprei=true', () => {
    test('cliente: só os produtos de pedidos não cancelados dele', async () => {
        assert.deepEqual(skus(await listar('?ja_comprei=true', clienteA.auth).expect(200)), ['CC-BETA', 'CC-GAMA']);
        // O Delta só está num pedido cancelado do B.
        assert.deepEqual(skus(await listar('?ja_comprei=true', clienteB.auth).expect(200)), ['CC-ALFA', 'CC-GAMA']);
    });

    test('combina com os outros filtros e com a paginação', async () => {
        const comMarca = await listar('?ja_comprei=true&marca=marca-teste', clienteA.auth).expect(200);
        assert.deepEqual(skus(comMarca), ['CC-GAMA']);
        const comBusca = await listar('?ja_comprei=true&busca=beta', clienteA.auth).expect(200);
        assert.deepEqual(skus(comBusca), ['CC-BETA']);
        const pagina2 = await listar('?ja_comprei=true&limite=1&pagina=2', clienteA.auth).expect(200);
        assert.deepEqual(skus(pagina2), ['CC-GAMA']);
        assert.deepEqual(pagina2.body.paginacao, { total: 2, pagina: 2, limite: 1, total_paginas: 2 });
        // /produtos/filtros também respeita o filtro.
        const filtros = await request(app).get('/api/v1/produtos/filtros?ja_comprei=true').set('Authorization', clienteA.auth).expect(200);
        assert.equal(filtros.body.disponibilidade.em_estoque, 2);
    });

    test('ja_comprei=false não filtra; sem token 401; token inválido 401; equipe 403; valor estranho 400', async () => {
        const todos = await listar('?ja_comprei=false&busca=cc', clienteA.auth).expect(200);
        assert.equal(todos.body.paginacao.total, 5);
        const semToken = await listar('?ja_comprei=true').expect(401);
        assert.equal(semToken.body.codigo, 'NAO_AUTENTICADO');
        await listar('?ja_comprei=true', 'Bearer token-invalido').expect(401);
        const daEquipe = await listar('?ja_comprei=true', equipe.auth).expect(403);
        assert.equal(daEquipe.body.codigo, 'ACESSO_NEGADO');
        await listar('?ja_comprei=sim', clienteA.auth).expect(400);
    });
});

describe('GET /produtos?ordenar=mais_pedidos e meus_mais_pedidos', () => {
    test('mais_pedidos (público): soma de unidades em pedidos não cancelados, desempate por nome', async () => {
        // Gama 13, Beta 5, Alfa 3; Delta (só cancelado) e Epsilon (nunca) ficam com 0, por nome.
        const resposta = await listar('?ordenar=mais_pedidos&busca=cc').expect(200);
        assert.deepEqual(skus(resposta), ['CC-GAMA', 'CC-BETA', 'CC-ALFA', 'CC-DELTA', 'CC-EPSILON']);
        // A busca normal registra métrica; o campo de ordenação não muda o formato do produto.
        assert.equal('estoque' in resposta.body.produtos[0], false);
    });

    test('mais_pedidos combina com filtro e paginação, e vale para cliente e equipe', async () => {
        const pagina = await listar('?ordenar=mais_pedidos&busca=cc&limite=2&pagina=2', clienteA.auth).expect(200);
        assert.deepEqual(skus(pagina), ['CC-ALFA', 'CC-DELTA']);
        const marca = await listar('?ordenar=mais_pedidos&marca=marca-teste', equipe.auth).expect(200);
        assert.deepEqual(skus(marca), ['CC-GAMA', 'CC-ALFA']);
    });

    test('meus_mais_pedidos: só os pedidos do cliente logado', async () => {
        const deA = await listar('?ordenar=meus_mais_pedidos&busca=cc', clienteA.auth).expect(200);
        assert.deepEqual(skus(deA), ['CC-BETA', 'CC-GAMA', 'CC-ALFA', 'CC-DELTA', 'CC-EPSILON']);
        const deB = await listar('?ordenar=meus_mais_pedidos&ja_comprei=true', clienteB.auth).expect(200);
        assert.deepEqual(skus(deB), ['CC-GAMA', 'CC-ALFA']);
    });

    test('meus_mais_pedidos: sem token 401, equipe 403', async () => {
        await listar('?ordenar=meus_mais_pedidos').expect(401);
        await listar('?ordenar=meus_mais_pedidos', equipe.auth).expect(403);
    });

    test('ordenação desconhecida continua 400', async () => {
        await listar('?ordenar=preco').expect(400);
        // estoque continua só da equipe
        await listar('?ordenar=estoque', clienteA.auth).expect(400);
    });

    test('o índice da migration 029 existe (soma por produto lida do índice)', async () => {
        const [indices] = await sequelize.query(
            "SELECT COLUMN_NAME AS coluna FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'itens_pedido' AND INDEX_NAME = 'idx_itens_pedido_produto' ORDER BY SEQ_IN_INDEX");
        assert.deepEqual(indices.map((i) => i.coluna), ['id_produto', 'id_pedido', 'quantidade']);
    });
});
