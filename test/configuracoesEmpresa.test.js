// Configurações públicas da empresa (nome, endereço, CNPJ, Instagram): validação, permissões e auditoria.
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepararApp, criarUsuario } = require('./ajuda');

let app;
let sequelize;
let equipe;
let cliente;

const PUBLICAS = ['aviso_topo', 'cnpj_empresa', 'email_contato', 'endereco_empresa', 'horario_atendimento', 'instagram_url', 'nome_empresa', 'telefone_contato', 'whatsapp'];
const definir = (chave, valor, auth = equipe.auth) => {
    const chamada = request(app).put(`/api/v1/configuracoes/${chave}`).send({ valor });
    return auth ? chamada.set('Authorization', auth) : chamada;
};
const publicas = async () => (await request(app).get('/api/v1/configuracoes/publicas').expect(200)).body;

before(async () => {
    ({ app, sequelize } = await prepararApp());
    equipe = await criarUsuario('equipe');
    cliente = await criarUsuario('cliente');
});

after(async () => {
    await sequelize.close();
});

describe('configurações da empresa', () => {
    test('sem valor: as chaves novas aparecem vazias na leitura pública', async () => {
        const corpo = await publicas();
        for (const chave of ['nome_empresa', 'endereco_empresa', 'cnpj_empresa', 'instagram_url']) assert.equal(corpo[chave], null, chave);
    });

    test('nome (até 120) e endereço (até 200): texto puro, aparado', async () => {
        assert.equal((await definir('nome_empresa', '  Mantiqueira Distribuidora  ').expect(200)).body.configuracao.valor, 'Mantiqueira Distribuidora');
        await definir('nome_empresa', 'a'.repeat(120)).expect(200);
        const longo = await definir('nome_empresa', 'a'.repeat(121)).expect(422);
        assert.equal(longo.body.codigo, 'VALIDACAO');
        await definir('endereco_empresa', 'b'.repeat(200)).expect(200);
        await definir('endereco_empresa', 'b'.repeat(201)).expect(422);
        for (const valor of ['<b>Mantiqueira</b>', 'Linha 1\nLinha 2', 123]) {
            await definir('nome_empresa', valor).expect(422);
        }
        await definir('endereco_empresa', 'Rua das Flores, 100 - Centro, São João da Boa Vista/SP').expect(200);
    });

    test('CNPJ: regra do cadastro (numérico ou alfanumérico, dígitos verificadores), gravado sem pontuação', async () => {
        assert.equal((await definir('cnpj_empresa', '11.222.333/0001-81').expect(200)).body.configuracao.valor, '11222333000181');
        assert.equal((await definir('cnpj_empresa', '12.abc.345/01de-35').expect(200)).body.configuracao.valor, '12ABC34501DE35');
        for (const valor of ['11.222.333/0001-82', '123', '00000000000000', 'ABCDEFGHIJKLMN', 11222333000181]) {
            const resposta = await definir('cnpj_empresa', valor).expect(422);
            assert.match(resposta.body.mensagem, /CNPJ válido/, String(valor));
        }
    });

    test('Instagram: só https://instagram.com/... ou https://www.instagram.com/...', async () => {
        await definir('instagram_url', 'https://instagram.com/mantiqueira').expect(200);
        assert.equal((await definir('instagram_url', 'https://www.instagram.com/mantiqueira/').expect(200)).body.configuracao.valor,
            'https://www.instagram.com/mantiqueira/');
        for (const valor of [
            'http://instagram.com/mantiqueira', 'https://instagram.com', 'https://instagram.com/', 'https://instagram.com.golpe.com/x',
            'https://golpe.com/instagram.com/x', 'https://facebook.com/mantiqueira', 'https://user@instagram.com/x',
            'https://instagram.com:8443/x', 'javascript:alert(1)', 'instagram.com/mantiqueira', 'https://m.instagram.com/x'
        ]) {
            const resposta = await definir('instagram_url', valor);
            assert.equal(resposta.status, 422, valor);
        }
    });

    test('campos vazios continuam permitidos: "" e null limpam', async () => {
        await definir('nome_empresa', 'Mantiqueira').expect(200);
        await definir('nome_empresa', '').expect(200);
        await definir('cnpj_empresa', null).expect(200);
        await definir('instagram_url', '').expect(200);
        const corpo = await publicas();
        assert.equal(corpo.nome_empresa, null);
        assert.equal(corpo.cnpj_empresa, null);
        assert.equal(corpo.instagram_url, null);
    });

    test('valores aparecem em GET /configuracoes/publicas, sem login', async () => {
        await definir('nome_empresa', 'Mantiqueira Distribuidora').expect(200);
        await definir('cnpj_empresa', '11222333000181').expect(200);
        await definir('instagram_url', 'https://instagram.com/mantiqueira').expect(200);
        const corpo = await publicas();
        assert.equal(corpo.nome_empresa, 'Mantiqueira Distribuidora');
        assert.equal(corpo.cnpj_empresa, '11222333000181');
        assert.equal(corpo.instagram_url, 'https://instagram.com/mantiqueira');
    });

    test('a leitura pública não expõe configurações internas nem metadados', async () => {
        const resposta = await request(app).get('/api/v1/configuracoes/publicas').expect(200);
        assert.deepEqual(Object.keys(resposta.body).sort(), PUBLICAS);
        for (const interna of ['meta_reposicao', 'carrinho_abandonado_dias', 'estoque_faixa_alta', 'horas_pedido_parado', 'prazo_minimo_dias_uteis']) {
            assert.equal(interna in resposta.body, false, interna);
        }
        assert.ok(Object.values(resposta.body).every((valor) => valor === null || typeof valor === 'string'));
        assert.ok(!JSON.stringify(resposta.body).includes('descricao'));
        const daEquipe = (await request(app).get('/api/v1/configuracoes').set('Authorization', equipe.auth).expect(200)).body.configuracoes;
        assert.ok(daEquipe.find((c) => c.chave === 'cnpj_empresa').publica);
    });

    test('permissões: visitante 401 e cliente 403 ao editar e na lista completa', async () => {
        await definir('nome_empresa', 'Invasor', null).expect(401);
        await definir('nome_empresa', 'Invasor', cliente.auth).expect(403);
        await request(app).get('/api/v1/configuracoes').expect(401);
        await request(app).get('/api/v1/configuracoes').set('Authorization', cliente.auth).expect(403);
        assert.equal((await publicas()).nome_empresa, 'Mantiqueira Distribuidora');
    });

    test('auditoria configuracao.editar com antes e depois', async () => {
        await definir('endereco_empresa', 'Rua Nova, 1').expect(200);
        const [[registro]] = await sequelize.query(
            "SELECT resumo FROM auditoria WHERE acao = 'configuracao.editar' AND id_entidade = 'endereco_empresa' ORDER BY id_auditoria DESC LIMIT 1");
        const resumo = typeof registro.resumo === 'string' ? JSON.parse(registro.resumo) : registro.resumo;
        assert.ok(JSON.stringify(resumo).includes('Rua Nova, 1'));
        assert.ok(JSON.stringify(resumo).includes('Rua das Flores'));
    });
});
