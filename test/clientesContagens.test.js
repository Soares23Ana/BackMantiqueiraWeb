// GET /clientes/contagens (equipe): números dos chips da tela de Clientes.
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepararApp, criarUsuario } = require('./ajuda');

let app;
let sequelize;
let equipe;
let clienteLogado;

const DIA = 24 * 60 * 60 * 1000;
const contar = (consulta = '', auth = equipe.auth) => {
    const chamada = request(app).get(`/api/v1/clientes/contagens${consulta}`);
    return auth ? chamada.set('Authorization', auth) : chamada;
};
const listar = (consulta) => request(app).get(`/api/v1/clientes${consulta}`).set('Authorization', equipe.auth).expect(200);

before(async () => {
    ({ app, sequelize } = await prepararApp());
    const { Usuario, Endereco, PedidoRedefinicaoSenha } = require('../models');
    equipe = await criarUsuario('equipe');
    // E: o cliente do teste de permissão também entra nas contagens (novo, sem CNPJ, ativo).
    clienteLogado = await criarUsuario('cliente');
    const cliente = async (dados, diasAtras) => {
        const { usuario } = await criarUsuario('cliente', dados);
        await Usuario.update({ criado_em: new Date(Date.now() - diasAtras * DIA) }, { where: { id_usuario: usuario.id_usuario } });
        return usuario.id_usuario;
    };
    // A: novo, com CNPJ, ativo, com pedido de nova senha pendente.
    const a = await cliente({ razao_social: 'Contagem Farmácia Norte', cnpj: '11222333000181' }, 1);
    // B: antigo, sem CNPJ, inativo, com pedido de senha já atendido (não conta).
    const b = await cliente({ razao_social: 'Contagem Drogaria Sul', ativo: false }, 30);
    // C: novo, sem CNPJ, ativo.
    await cliente({ razao_social: 'Outra Loja Qualquer' }, 2);
    // D: antigo, com CNPJ, ativo, cidade Poços de Caldas no endereço principal.
    const d = await cliente({ razao_social: 'Mercado Leste', cnpj: '11444777000161' }, 10);
    await Endereco.create({
        id_usuario: d, cep: '37701-000', logradouro: 'Rua B', numero: '2', bairro: 'Centro',
        cidade: 'Poços de Caldas', estado: 'MG', principal: true
    });
    await PedidoRedefinicaoSenha.create({ id_usuario: a, status: 'pendente' });
    await PedidoRedefinicaoSenha.create({ id_usuario: b, status: 'atendido', atendido_em: new Date() });
});

after(async () => {
    await sequelize.close();
});

describe('GET /clientes/contagens', () => {
    test('sem busca: total, novos dos últimos 7 dias, sem CNPJ, com pedido de senha e inativos', async () => {
        const { body } = await contar().expect(200);
        assert.deepEqual(body, { total: 5, novos_7_dias: 3, sem_cnpj: 3, com_pedido_senha: 1, inativos: 1 });
    });

    test('busca respeitada: razão social, CNPJ formatado e cidade', async () => {
        const contagem = (await contar('?busca=contagem').expect(200)).body;
        assert.deepEqual(contagem, { total: 2, novos_7_dias: 1, sem_cnpj: 1, com_pedido_senha: 1, inativos: 1 });
        const cnpj = (await contar(`?busca=${encodeURIComponent('11.222.333')}`).expect(200)).body;
        assert.deepEqual(cnpj, { total: 1, novos_7_dias: 1, sem_cnpj: 0, com_pedido_senha: 1, inativos: 0 });
        const cidade = (await contar(`?busca=${encodeURIComponent('Poços')}`).expect(200)).body;
        assert.deepEqual(cidade, { total: 1, novos_7_dias: 0, sem_cnpj: 0, com_pedido_senha: 0, inativos: 0 });
        const nada = (await contar('?busca=nenhum-cliente-assim').expect(200)).body;
        assert.deepEqual(nada, { total: 0, novos_7_dias: 0, sem_cnpj: 0, com_pedido_senha: 0, inativos: 0 });
    });

    test('ignora os chips (novos_dias, sem_cnpj, ordenar): só a busca muda os números', async () => {
        const base = (await contar('?busca=contagem').expect(200)).body;
        const comChips = (await contar('?busca=contagem&sem_cnpj=true&novos_dias=7&ordenar=recentes').expect(200)).body;
        assert.deepEqual(comChips, base);
    });

    test('os números batem com GET /clientes nos chips equivalentes', async () => {
        for (const busca of ['', '&busca=contagem']) {
            const { body } = await contar(`?x=1${busca}`).expect(200);
            assert.equal(body.total, (await listar(`?limite=100${busca}`)).body.paginacao.total);
            assert.equal(body.sem_cnpj, (await listar(`?sem_cnpj=true&limite=100${busca}`)).body.paginacao.total);
            assert.equal(body.novos_7_dias, (await listar(`?novos_dias=7&limite=100${busca}`)).body.paginacao.total);
            const todos = (await listar(`?limite=100${busca}`)).body.clientes;
            assert.equal(body.inativos, todos.filter((item) => item.ativo === false).length);
        }
    });

    test('GET /clientes?ativo=true|false combina com busca, novos_dias e sem_cnpj (cartão "Clientes ativos")', async () => {
        const total = async (consulta) => (await listar(`?limite=100${consulta}`)).body.paginacao.total;
        const contagem = (await contar().expect(200)).body;
        assert.equal(await total('&ativo=true'), contagem.total - contagem.inativos);
        assert.equal(await total('&ativo=false'), contagem.inativos);
        assert.ok((await listar('?ativo=true&limite=100')).body.clientes.every((item) => item.ativo === true));
        // B (Contagem Drogaria Sul) é o único inativo da busca "contagem"; é antigo e sem CNPJ.
        assert.equal(await total('&ativo=false&busca=contagem'), 1);
        assert.equal(await total('&ativo=true&busca=contagem'), 1);
        assert.equal(await total('&ativo=false&sem_cnpj=true'), 1);
        assert.equal(await total('&ativo=false&novos_dias=7'), 0);
        // O painel conta o mesmo que a lista com ativo=true.
        const painel = await request(app).get('/api/v1/painel').set('Authorization', equipe.auth).expect(200);
        assert.equal(painel.body.clientes_ativos, await total('&ativo=true'));
        const invalido = await request(app).get('/api/v1/clientes?ativo=sim').set('Authorization', equipe.auth).expect(400);
        assert.equal(invalido.body.codigo, 'FILTRO_INVALIDO');
    });

    test('busca longa demais: 400 FILTRO_INVALIDO', async () => {
        const resposta = await contar(`?busca=${'a'.repeat(101)}`).expect(400);
        assert.equal(resposta.body.codigo, 'FILTRO_INVALIDO');
    });

    test('só equipe: visitante 401, cliente 403', async () => {
        await contar('', null).expect(401);
        await contar('', clienteLogado.auth).expect(403);
    });
});
