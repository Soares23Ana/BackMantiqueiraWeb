// Avisos de dados de exemplo em GET /painel/avisos: contas de exemplo do seed ativas e contatos de exemplo em Configurações.
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcrypt');
const { prepararApp, criarUsuario } = require('./ajuda');
const { EMAILS_EQUIPE_EXEMPLO, TELEFONES_EXEMPLO, contatoDeExemplo } = require('../lib/dadosExemplo');

let app;
let sequelize;
let equipe;
let Usuario;

before(async () => {
    ({ app, sequelize } = await prepararApp());
    ({ Usuario } = require('../models'));
    equipe = await criarUsuario('equipe');
});

after(async () => {
    await sequelize.close();
});

const avisos = async (usuario = equipe) => (await request(app).get('/api/v1/painel/avisos').set('Authorization', usuario.auth).expect(200)).body;
const aviso = async (tipo) => (await avisos()).avisos.find((item) => item.tipo === tipo);
const configurar = (chave, valor) => request(app).put(`/api/v1/configuracoes/${chave}`).set('Authorization', equipe.auth).send({ valor }).expect(200);

describe('aviso contas_exemplo', () => {
    test('conta as contas ATIVAS da equipe com e-mail de exemplo do seed e some quando não há mais nenhuma', async () => {
        assert.equal(await aviso('contas_exemplo'), undefined, 'sem contas de exemplo, sem aviso');
        const senha = await bcrypt.hash('SenhaDoSeed123', 4);
        const admin = await Usuario.create({ nome: 'Admin', email: 'admin@mantiqueira.com', senha, tipo: 'equipe', pode_gerenciar_equipe: true });
        const gerente = await Usuario.create({ nome: 'Gerente', email: 'gerente@mantiqueira.com', senha, tipo: 'equipe' });
        await Usuario.create({ nome: 'Func', email: 'funcionario@mantiqueira.com', senha, tipo: 'equipe', ativo: false });
        // Outro e-mail do mesmo domínio não conta.
        await Usuario.create({ nome: 'Real', email: 'maria@mantiqueira.com', senha, tipo: 'equipe' });

        assert.deepEqual(await aviso('contas_exemplo'), {
            tipo: 'contas_exemplo',
            quantidade: 2,
            titulo: 'Contas de exemplo',
            detalhe: 'Contas de exemplo ainda ativas. Troque a senha ou desative.',
            rota: '/gestor/equipe'
        });
        // O aviso não bloqueia o login da conta de exemplo.
        await request(app).post('/api/v1/auth/login').send({ identificador: 'admin@mantiqueira.com', senha: 'SenhaDoSeed123' }).expect(200);

        await gerente.update({ ativo: false });
        assert.equal((await aviso('contas_exemplo')).quantidade, 1);
        await admin.update({ email: 'admin.real@mantiqueira.com.br' });
        assert.equal(await aviso('contas_exemplo'), undefined, 'some sozinho quando a condição deixa de existir');
    });
});

describe('aviso contatos_exemplo', () => {
    test('e-mail com "exemplo" e telefones de teste em Configurações; some quando viram contatos reais', async () => {
        assert.equal(await aviso('contatos_exemplo'), undefined);
        await configurar('email_contato', 'atendimento@mantiqueira-exemplo.com.br');
        assert.deepEqual(await aviso('contatos_exemplo'), {
            tipo: 'contatos_exemplo',
            quantidade: 1,
            titulo: 'Contatos de exemplo',
            detalhe: 'Contato de exemplo em Configurações (e-mail de contato). Troque pelo contato real.',
            rota: '/gestor/configuracoes'
        });
        await configurar('telefone_contato', '(19) 3633-0000');
        await configurar('whatsapp', '5519999990000');
        const tres = await aviso('contatos_exemplo');
        assert.equal(tres.quantidade, 3);
        assert.match(tres.detalhe, /\(e-mail de contato, telefone de contato, WhatsApp\)/);

        await configurar('email_contato', 'contato@mantiqueira.com.br');
        await configurar('telefone_contato', '1936331234');
        assert.equal((await aviso('contatos_exemplo')).quantidade, 1);
        await configurar('whatsapp', null);
        assert.equal(await aviso('contatos_exemplo'), undefined, 'some sozinho quando a condição deixa de existir');
    });

    test('o total e o selo do sino contam os avisos novos; cliente não vê', async () => {
        await configurar('email_contato', 'EXEMPLO@empresa.com.br');
        const corpo = await avisos();
        assert.equal(corpo.total, corpo.avisos.length);
        assert.ok(corpo.avisos.some((item) => item.tipo === 'contatos_exemplo'));
        const contadores = (await request(app).get('/api/v1/painel/contadores').set('Authorization', equipe.auth).expect(200)).body;
        assert.equal(contadores.avisos_total, corpo.total);
        const cliente = await criarUsuario('cliente');
        await request(app).get('/api/v1/painel/avisos').set('Authorization', cliente.auth).expect(403);
        await configurar('email_contato', 'contato@mantiqueira.com.br');
    });
});

describe('listas de dados de exemplo', () => {
    test('batem com os seeds (seed:dev e seed:demo)', () => {
        const { USUARIOS } = require('../scripts/seed-dev');
        const { CONFIGURACOES } = require('../scripts/seed-demo');
        assert.deepEqual(USUARIOS.filter((u) => u.tipo === 'equipe').map((u) => u.email).sort(), [...EMAILS_EQUIPE_EXEMPLO].sort());
        assert.ok(contatoDeExemplo(CONFIGURACOES.email_contato));
        assert.deepEqual([CONFIGURACOES.telefone_contato, CONFIGURACOES.whatsapp].sort(), [...TELEFONES_EXEMPLO].sort());
        assert.equal(contatoDeExemplo('1936331234'), false);
        assert.equal(contatoDeExemplo(null), false);
    });
});
