// GET /pedidos/contagens (equipe): números da faixa de status da tela de Pedidos.
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepararApp, criarUsuario } = require('./ajuda');

let app;
let sequelize;
let equipe;
let cliente;
let idCanceladoAlfa;

const MARCO = new Date('2026-03-10T12:00:00-03:00');
const ABRIL = new Date('2026-04-20T12:00:00-03:00');
const hojeBrasilia = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

const contar = (consulta = '', auth = equipe.auth) => {
    const chamada = request(app).get(`/api/v1/pedidos/contagens${consulta}`);
    return auth ? chamada.set('Authorization', auth) : chamada;
};
const porStatus = (aguardando, separacao, saiu, entregue, cancelado) => ({
    'Aguardando Separação': aguardando, 'Em Separação': separacao, 'Saiu para Entrega': saiu, Entregue: entregue, Cancelado: cancelado
});

before(async () => {
    ({ app, sequelize } = await prepararApp());
    const { Pedido } = require('../models');
    equipe = await criarUsuario('equipe');
    cliente = await criarUsuario('cliente');
    const alfa = (await criarUsuario('cliente', { razao_social: 'Farmácia Contagem Alfa' })).usuario.id_usuario;
    const beta = (await criarUsuario('cliente', { razao_social: 'Drogaria Contagem Beta' })).usuario.id_usuario;
    const visto = new Date();
    const criar = (id_cliente, status, data_pedido, visto_em = null) => Pedido.create({ id_cliente, status, data_pedido, visto_em });

    // Março: 6 pedidos. Os de "Aguardando"/"Em Separação" são antigos e sem histórico: parados.
    await criar(alfa, 'Aguardando Separação', MARCO);
    await criar(alfa, 'Em Separação', MARCO, visto);
    await criar(alfa, 'Entregue', MARCO, visto);
    idCanceladoAlfa = (await criar(alfa, 'Cancelado', MARCO)).id_pedido;
    await criar(beta, 'Aguardando Separação', MARCO);
    await criar(beta, 'Saiu para Entrega', MARCO);
    // Abril: 1 entregue. Hoje: 1 aguardando, novo e ainda não parado.
    await criar(alfa, 'Entregue', ABRIL, visto);
    await criar(beta, 'Aguardando Separação', new Date());
});

after(async () => {
    await sequelize.close();
});

describe('GET /pedidos/contagens', () => {
    test('sem filtros: todos os status (com zeros), total, novos e parados', async () => {
        const { body } = await contar().expect(200);
        assert.deepEqual(body, { por_status: porStatus(3, 1, 1, 2, 1), total: 8, novos: 5, parados: 3 });
    });

    test('período (de, ate) respeitado', async () => {
        const marco = (await contar('?de=2026-03-01&ate=2026-03-31').expect(200)).body;
        assert.deepEqual(marco, { por_status: porStatus(2, 1, 1, 1, 1), total: 6, novos: 4, parados: 3 });
        const marcoAbril = (await contar('?de=2026-03-01&ate=2026-04-30').expect(200)).body;
        assert.equal(marcoAbril.total, 7);
        assert.equal(marcoAbril.por_status.Entregue, 2);
        const hoje = hojeBrasilia();
        const deHoje = (await contar(`?de=${hoje}&ate=${hoje}`).expect(200)).body;
        assert.deepEqual(deHoje, { por_status: porStatus(1, 0, 0, 0, 0), total: 1, novos: 1, parados: 0 });
        const vazio = (await contar('?de=2025-01-01&ate=2025-01-31').expect(200)).body;
        assert.deepEqual(vazio, { por_status: porStatus(0, 0, 0, 0, 0), total: 0, novos: 0, parados: 0 });
    });

    test('busca respeitada (cliente e número do pedido), junto com o período', async () => {
        const alfaMarco = (await contar('?de=2026-03-01&ate=2026-03-31&busca=alfa').expect(200)).body;
        assert.deepEqual(alfaMarco, { por_status: porStatus(1, 1, 0, 1, 1), total: 4, novos: 2, parados: 2 });
        const beta = (await contar(`?busca=${encodeURIComponent('Contagem Beta')}`).expect(200)).body;
        assert.deepEqual(beta, { por_status: porStatus(2, 0, 1, 0, 0), total: 3, novos: 3, parados: 1 });
        const numero = (await contar(`?busca=${encodeURIComponent(`#${idCanceladoAlfa}`)}`).expect(200)).body;
        assert.deepEqual(numero, { por_status: porStatus(0, 0, 0, 0, 1), total: 1, novos: 1, parados: 0 });
    });

    test('ignora status, visto e parado: a faixa mostra sempre todos os números do período', async () => {
        const base = (await contar('?de=2026-03-01&ate=2026-03-31').expect(200)).body;
        const comFiltros = (await contar('?de=2026-03-01&ate=2026-03-31&status=Entregue&visto=true&parado=false').expect(200)).body;
        assert.deepEqual(comFiltros, base);
    });

    test('as contagens batem com GET /pedidos nos mesmos filtros', async () => {
        const consulta = '?de=2026-03-01&ate=2026-04-30&busca=alfa';
        const { body } = await contar(consulta).expect(200);
        const lista = (await request(app).get(`/api/v1/pedidos${consulta}&limite=100`).set('Authorization', equipe.auth).expect(200)).body;
        assert.equal(body.total, lista.paginacao.total);
        assert.equal(body.parados, lista.pedidos.filter((pedido) => pedido.parado).length);
        assert.equal(body.novos, lista.pedidos.filter((pedido) => !pedido.visto).length);
        for (const [status, quantidade] of Object.entries(body.por_status)) {
            assert.equal(quantidade, lista.pedidos.filter((pedido) => pedido.status === status).length, status);
        }
    });

    test('data inválida: 400 FILTRO_INVALIDO', async () => {
        const resposta = await contar('?de=10/03/2026').expect(400);
        assert.equal(resposta.body.codigo, 'FILTRO_INVALIDO');
    });

    test('só equipe: visitante 401, cliente 403', async () => {
        await contar('', null).expect(401);
        await contar('', cliente.auth).expect(403);
    });
});
