// Produto inativo nunca vaza para quem não é equipe (visitante sem token e cliente).
// Cada rota pública do catálogo é chamada com os dois perfis; a equipe serve de controle (ela vê o inativo).
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepararApp, criarUsuario } = require('./ajuda');

const DIA = 24 * 60 * 60 * 1000;
const em = (dias) => new Date(Date.now() + dias * DIA).toISOString();

let app;
let sequelize;
let cliente;
let equipe;
const ids = {};
let idCategoria;
let idMarca;
let idPedido;

// Perfis que nunca podem ver o inativo. auth null = visitante.
const perfis = () => [['visitante', null], ['cliente', cliente.auth]];
const chamar = (metodo, rota, auth) => {
    const chamada = request(app)[metodo](`/api/v1${rota}`);
    return auth ? chamada.set('Authorization', auth) : chamada;
};
const skus = (lista) => lista.map((produto) => produto.sku);

before(async () => {
    ({ app, sequelize } = await prepararApp());
    const { Produto, Marca, Categoria, Endereco } = require('../models');
    // Marca e categoria exclusivas deste arquivo: as contagens comparam só os produtos daqui.
    idMarca = (await Marca.create({ nome: 'Marca Inativo Teste', slug: 'marca-inativo-teste' })).id_marca;
    idCategoria = (await Categoria.create({ nome: 'Categoria Inativo Teste', slug: 'categoria-inativo-teste' })).id_categoria;
    // Ativo (com foto e categoria) e inativo (sem foto e sem categoria) com nomes parecidos e o mesmo termo de busca.
    ids.ativo = (await Produto.create({
        sku: 'INAT-ATIVO', nome: 'Zirconita Ativa', id_marca: idMarca, id_categoria: idCategoria,
        imagem_url: '/uploads/produtos/inat-ativo.jpg', quantidade_estoque: 500
    })).id_produto;
    ids.inativo = (await Produto.create({
        sku: 'INAT-OCULTO', nome: 'Zirconita Oculta', id_marca: idMarca, id_categoria: idCategoria,
        codigo_barras: '7891234567895', quantidade_estoque: 500
    })).id_produto;
    ids.inativoSemCategoria = (await Produto.create({
        sku: 'INAT-SEMCAT', nome: 'Zirconita Sem Categoria', id_marca: idMarca, quantidade_estoque: 500
    })).id_produto;

    cliente = await criarUsuario('cliente');
    equipe = await criarUsuario('equipe');
    await Endereco.create({
        id_usuario: cliente.usuario.id_usuario, cep: '13870-000', logradouro: 'Rua A', numero: '1',
        bairro: 'Centro', cidade: 'São João da Boa Vista', estado: 'SP', principal: true
    });

    // Antes de desativar: o cliente faz um pedido, põe no carrinho e a equipe cria uma campanha com os produtos.
    idPedido = (await chamar('post', '/pedidos', cliente.auth)
        .send({ itens: [{ id_produto: ids.ativo, quantidade: 1 }, { id_produto: ids.inativo, quantidade: 2 }] })
        .expect(201)).body.pedido.id_pedido;
    await chamar('put', '/carrinho', cliente.auth)
        .send({ itens: [{ id_produto: ids.ativo, quantidade: 1 }, { id_produto: ids.inativo, quantidade: 1 }] }).expect(200);
    await chamar('post', '/campanhas', equipe.auth).send({
        titulo: 'Campanha Inativo Teste', inicio_em: em(-1), fim_em: em(5), produtos: [ids.ativo, ids.inativo]
    }).expect(201);

    await Produto.update({ ativo: false }, { where: { id_produto: [ids.inativo, ids.inativoSemCategoria] } });
});

after(async () => {
    await sequelize.close();
});

describe('GET /produtos (lista)', () => {
    const consultas = [
        '?busca=zirconita',
        '?busca=zirconita&incluir_inativos=true',
        '?busca=zirconita&sem_foto=true',
        '?busca=zirconita&sem_categoria=true',
        '?busca=zirconita&incluir_inativos=true&sem_foto=true&sem_categoria=true',
        '?busca=INAT-OCULTO',
        '?busca=INAT-OCULTO&incluir_inativos=true',
        '?busca=7891234567895',
        '?busca=7891234567895&incluir_inativos=true',
        `?marca=${'marca-inativo-teste'}&incluir_inativos=true&limite=100`
    ];

    for (const consulta of consultas) {
        test(`visitante e cliente nunca recebem inativo: ${consulta}`, async () => {
            for (const [perfil, auth] of perfis()) {
                const resposta = await chamar('get', `/produtos${consulta}`, auth).expect(200);
                const lista = skus(resposta.body.produtos);
                assert.ok(!lista.includes('INAT-OCULTO') && !lista.includes('INAT-SEMCAT'), `${perfil} recebeu inativo em ${consulta}: ${lista}`);
                assert.ok(resposta.body.produtos.every((produto) => produto.ativo === undefined || produto.ativo === true), perfil);
            }
        });
    }

    test('sem_foto e sem_categoria são ignorados para quem não é equipe (não viram filtro)', async () => {
        for (const [, auth] of perfis()) {
            const resposta = await chamar('get', '/produtos?busca=zirconita&sem_foto=true', auth).expect(200);
            assert.deepEqual(skus(resposta.body.produtos), ['INAT-ATIVO']);
            assert.equal(resposta.body.paginacao.total, 1);
        }
    });

    test('controle: a equipe vê os inativos com incluir_inativos=true e os filtros de atenção', async () => {
        const todos = await chamar('get', '/produtos?busca=zirconita&incluir_inativos=true', equipe.auth).expect(200);
        assert.deepEqual(skus(todos.body.produtos).sort(), ['INAT-ATIVO', 'INAT-OCULTO', 'INAT-SEMCAT']);
        const semFoto = await chamar('get', '/produtos?busca=zirconita&incluir_inativos=true&sem_foto=true', equipe.auth).expect(200);
        assert.deepEqual(skus(semFoto.body.produtos).sort(), ['INAT-OCULTO', 'INAT-SEMCAT']);
        const semCategoria = await chamar('get', '/produtos?busca=zirconita&incluir_inativos=true&sem_categoria=true', equipe.auth).expect(200);
        assert.deepEqual(skus(semCategoria.body.produtos), ['INAT-SEMCAT']);
        const semIncluir = await chamar('get', '/produtos?busca=zirconita', equipe.auth).expect(200);
        assert.deepEqual(skus(semIncluir.body.produtos), ['INAT-ATIVO']);
    });
});

describe('GET /produtos/:id', () => {
    test('inativo dá 404 para visitante e cliente, por id, SKU ou código de barras', async () => {
        for (const [perfil, auth] of perfis()) {
            for (const chave of [ids.inativo, 'INAT-OCULTO', ids.inativoSemCategoria]) {
                const resposta = await chamar('get', `/produtos/${chave}`, auth).expect(404);
                assert.equal(resposta.body.codigo, 'PRODUTO_NAO_ENCONTRADO', `${perfil} ${chave}`);
                assert.ok(!JSON.stringify(resposta.body).includes('Zirconita'), perfil);
            }
            await chamar('get', '/produtos/7891234567895', auth).expect(404);
            await chamar('get', `/produtos/${ids.ativo}`, auth).expect(200);
        }
        await chamar('get', `/produtos/${ids.inativo}`, equipe.auth).expect(200);
    });
});

describe('GET /produtos/sugestoes', () => {
    test('autocomplete não sugere inativo (nome, SKU ou código de barras)', async () => {
        for (const [perfil, auth] of perfis()) {
            for (const busca of ['zirconita', 'INAT-OCULTO', '7891234567895', 'Zirconita Oculta']) {
                const resposta = await chamar('get', `/produtos/sugestoes?busca=${encodeURIComponent(busca)}`, auth).expect(200);
                const lista = skus(resposta.body.produtos);
                assert.ok(!lista.includes('INAT-OCULTO') && !lista.includes('INAT-SEMCAT'), `${perfil} ${busca}: ${lista}`);
            }
        }
    });
});

describe('GET /produtos/filtros', () => {
    test('as contagens de categoria, marca e disponibilidade não incluem inativos', async () => {
        for (const [perfil, auth] of perfis()) {
            const { body } = await chamar('get', '/produtos/filtros?busca=zirconita&incluir_inativos=true', auth).expect(200);
            const marca = body.marcas.find((item) => item.id_marca === idMarca);
            assert.equal(marca.total, 1, perfil);
            const categoria = body.categorias.find((item) => item.id_categoria === idCategoria);
            assert.equal(categoria.total, 1, perfil);
            const { disponivel, ultimas_unidades: ultimas, indisponivel } = body.disponibilidade;
            assert.equal(disponivel + ultimas + indisponivel, 1, perfil);
        }
    });
});

describe('GET /produtos/sem-foto', () => {
    test('só equipe: visitante 401, cliente 403', async () => {
        await chamar('get', '/produtos/sem-foto', null).expect(401);
        await chamar('get', '/produtos/sem-foto', cliente.auth).expect(403);
        const { body } = await chamar('get', '/produtos/sem-foto?busca=zirconita', equipe.auth).expect(200);
        assert.deepEqual(skus(body.produtos).sort(), ['INAT-OCULTO', 'INAT-SEMCAT']);
    });
});

describe('GET /campanhas/ativas', () => {
    test('a campanha mostra só o produto ativo', async () => {
        for (const [perfil, auth] of perfis()) {
            const { body } = await chamar('get', '/campanhas/ativas', auth).expect(200);
            const campanha = body.campanhas.find((item) => item.titulo === 'Campanha Inativo Teste');
            assert.deepEqual(skus(campanha.produtos), ['INAT-ATIVO'], perfil);
        }
    });
});

describe('GET /marcas e /categorias', () => {
    test('total_produtos conta só os ativos, mesmo pedindo incluir_inativos', async () => {
        for (const [perfil, auth] of perfis()) {
            const marcas = (await chamar('get', '/marcas?incluir_inativos=true', auth).expect(200)).body;
            const listaMarcas = Array.isArray(marcas) ? marcas : (marcas.marcas || marcas.itens);
            assert.equal(listaMarcas.find((item) => item.id_marca === idMarca).total_produtos, 1, perfil);
            const categorias = (await chamar('get', '/categorias?incluir_inativos=true', auth).expect(200)).body;
            const listaCategorias = Array.isArray(categorias) ? categorias : (categorias.categorias || categorias.itens);
            assert.equal(listaCategorias.find((item) => item.id_categoria === idCategoria).total_produtos, 1, perfil);
        }
    });
});

describe('Carrinho e pedidos', () => {
    test('carrinho: o item que ficou inativo vem marcado (ativo false, indisponível) e sem estoque', async () => {
        const { body } = await chamar('get', '/carrinho', cliente.auth).expect(200);
        const item = body.itens.find((linha) => linha.id_produto === ids.inativo);
        assert.deepEqual([item.ativo, item.disponibilidade, item.faixa_estoque.codigo], [false, 'indisponivel', 'indisponivel']);
        assert.equal(item.quantidade_estoque, undefined);
    });

    test('carrinho: não aceita guardar produto inativo', async () => {
        const resposta = await chamar('put', '/carrinho', cliente.auth).send({ itens: [{ id_produto: ids.inativo, quantidade: 1 }] }).expect(422);
        assert.equal(resposta.body.codigo, 'VALIDACAO');
    });

    test('pedido com item inativo: 409 ITENS_INDISPONIVEIS com motivo produto_inativo', async () => {
        const resposta = await chamar('post', '/pedidos', cliente.auth)
            .send({ itens: [{ id_produto: ids.ativo, quantidade: 1 }, { id_produto: ids.inativo, quantidade: 1 }] }).expect(409);
        assert.equal(resposta.body.codigo, 'ITENS_INDISPONIVEIS');
        assert.deepEqual(resposta.body.detalhes.map((item) => [item.id_produto, item.motivo]), [[ids.inativo, 'produto_inativo']]);
        assert.ok(!JSON.stringify(resposta.body).match(/quantidade_estoque/));
    });

    test('repetir pedido: o item inativo vem com ajuste produto_inativo', async () => {
        const { body } = await chamar('get', `/pedidos/${idPedido}/repetir`, cliente.auth).expect(200);
        const item = body.itens.find((linha) => linha.id_produto === ids.inativo);
        assert.equal(item.ajuste, 'produto_inativo');
        assert.equal(item.disponibilidade, 'indisponivel');
    });
});
