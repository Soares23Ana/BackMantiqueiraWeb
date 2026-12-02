// O limite por IP sobe só neste arquivo, para separar o efeito do limite por identificador no app real.
process.env.LOGIN_LIMITE = '1000';

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const bcrypt = require('bcrypt');
const { prepararApp, semRequestId } = require('./ajuda');
const { identificadorDoLogin } = require('../lib/chaveLogin');
const { criarLimitadorLoginIdentificador, criarLimitadorLoginPar } = require('../middlewares/seguranca');

const BLOQUEIO = { sucesso: false, mensagem: 'Muitas tentativas de login. Tente novamente em alguns minutos.', codigo: 'MUITAS_TENTATIVAS' };
const ERRADA = { sucesso: false, mensagem: 'CNPJ ou senha incorretos.', codigo: 'CREDENCIAIS_INVALIDAS' };

let contadorCnpj = 0;
function cnpjNovo() {
    contadorCnpj += 1;
    const digitos = `7${String(contadorCnpj).padStart(7, '0')}0001`.split('').map(Number);
    const calcular = (d) => {
        const pesos = d.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
        const resto = d.reduce((soma, n, i) => soma + n * pesos[i], 0) % 11;
        return resto < 2 ? 0 : 11 - resto;
    };
    digitos.push(calcular(digitos));
    digitos.push(calcular(digitos));
    return digitos.join('');
}
const formatar = (c) => `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;

describe('chave do limite por identificador', () => {
    test('minúsculas; sem @ fica só com letras e números', () => {
        const chave = (identificador) => identificadorDoLogin({ body: { identificador } });
        assert.equal(chave('11.222.333/0001-81'), '11222333000181');
        assert.equal(chave(' 12.ABC.345/01DE-35 '), '12abc34501de35');
        assert.equal(chave('Ana.Silva@Mantiqueira.COM '), 'ana.silva@mantiqueira.com');
        assert.equal(chave(undefined), '');
        assert.equal(identificadorDoLogin({}), '');
    });
});

describe('limitador por identificador (isolado)', () => {
    // Senha "certa" = 200; qualquer outra = 401, como o login.
    const miniApp = (limitador) => {
        const mini = express();
        mini.use(express.json());
        mini.post('/login', limitador, (req, res) => (req.body.senha === 'certa'
            ? res.status(200).json({ ok: true })
            : res.status(401).json({ codigo: 'CREDENCIAIS_INVALIDAS' })));
        return mini;
    };
    const tentar = (mini, identificador, senha = 'errada') => request(mini).post('/login').send({ identificador, senha });

    test('10 falhas (padrão) bloqueiam aquele identificador, mas outro identificador no mesmo IP continua tentando', async () => {
        const mini = miniApp(criarLimitadorLoginIdentificador());
        const alvo = cnpjNovo();
        for (let i = 0; i < 10; i += 1) await tentar(mini, alvo).expect(401);
        const bloqueado = await tentar(mini, alvo, 'certa').expect(429);
        assert.deepEqual(bloqueado.body, BLOQUEIO);
        // Mesmo CNPJ com pontuação é a mesma chave.
        await tentar(mini, formatar(alvo)).expect(429);
        // Outro identificador, mesmo IP: segue normal.
        await tentar(mini, cnpjNovo()).expect(401);
        await tentar(mini, 'equipe@mantiqueira.com', 'certa').expect(200);
    });

    test('par IP + identificador: trava só aquele CNPJ naquele IP (outros clientes do mesmo IP e o mesmo CNPJ em outro IP seguem)', async () => {
        const mini = express();
        mini.set('trust proxy', true);
        mini.use(express.json());
        mini.post('/login', criarLimitadorLoginPar(3), (req, res) => (req.body.senha === 'certa'
            ? res.status(200).json({ ok: true })
            : res.status(401).json({ codigo: 'CREDENCIAIS_INVALIDAS' })));
        const deIp = (ip, identificador, senha = 'errada') => request(mini).post('/login').set('X-Forwarded-For', ip).send({ identificador, senha });
        const alvo = cnpjNovo();
        for (let i = 0; i < 3; i += 1) await deIp('10.0.0.1', alvo).expect(401);
        const bloqueado = await deIp('10.0.0.1', formatar(alvo), 'certa').expect(429);
        assert.deepEqual(bloqueado.body, BLOQUEIO);
        // Outro cliente atrás do mesmo IP: não foi bloqueado.
        await deIp('10.0.0.1', cnpjNovo(), 'certa').expect(200);
        // O mesmo CNPJ em outro IP: também não.
        await deIp('10.0.0.2', alvo, 'certa').expect(200);
        // Login certo zera o par.
        const outroAlvo = cnpjNovo();
        for (let i = 0; i < 2; i += 1) await deIp('10.0.0.3', outroAlvo).expect(401);
        await deIp('10.0.0.3', outroAlvo, 'certa').expect(200);
        for (let i = 0; i < 3; i += 1) await deIp('10.0.0.3', outroAlvo).expect(401);
        await deIp('10.0.0.3', outroAlvo).expect(429);
    });

    test('LOGIN_LIMITE_IP configura a trava larga por IP (padrão 100)', () => {
        const { validarAmbiente } = require('../config/ambiente');
        const base = { JWT_SECRET: 'x'.repeat(40) };
        assert.equal(validarAmbiente(base).config.limites.loginIp, 100);
        assert.equal(validarAmbiente({ ...base, LOGIN_LIMITE_IP: '30' }).config.limites.loginIp, 30);
        assert.match(validarAmbiente({ ...base, LOGIN_LIMITE_IP: '0' }).erros.join(), /LOGIN_LIMITE_IP/);
    });

    test('um login certo zera o contador daquela chave', async () => {
        const mini = miniApp(criarLimitadorLoginIdentificador(3));
        const alvo = 'Pessoa@Equipe.com';
        await tentar(mini, alvo).expect(401);
        await tentar(mini, alvo).expect(401);
        await tentar(mini, alvo.toLowerCase(), 'certa').expect(200);
        // Zerado: mais 3 falhas antes de bloquear.
        for (let i = 0; i < 3; i += 1) await tentar(mini, alvo).expect(401);
        await tentar(mini, alvo).expect(429);
    });

    test('LOGIN_LIMITE_IDENTIFICADOR configura o limite (padrão 10)', () => {
        const { validarAmbiente } = require('../config/ambiente');
        const base = { JWT_SECRET: 'x'.repeat(40) };
        assert.equal(validarAmbiente(base).config.limites.loginIdentificador, 10);
        assert.equal(validarAmbiente({ ...base, LOGIN_LIMITE_IDENTIFICADOR: '5' }).config.limites.loginIdentificador, 5);
        assert.match(validarAmbiente({ ...base, LOGIN_LIMITE_IDENTIFICADOR: '0' }).erros.join(), /LOGIN_LIMITE_IDENTIFICADOR/);
    });
});

describe('POST /auth/login com o limite por identificador', () => {
    let app;
    let sequelize;
    const cliente = { cnpj: cnpjNovo(), senha: 'Senha@Forte1' };
    const outro = { cnpj: cnpjNovo(), senha: 'Senha@Forte2' };

    const login = (identificador, senha) => request(app).post('/api/v1/auth/login').send({ identificador, senha });

    before(async () => {
        ({ app, sequelize } = await prepararApp());
        const { Usuario } = require('../models');
        for (const [i, dados] of [cliente, outro].entries()) {
            await Usuario.create({
                nome: `Cliente ${i}`, email: `limite${i}@teste.com`, tipo: 'cliente', cnpj: dados.cnpj,
                senha: await bcrypt.hash(dados.senha, 4)
            });
        }
    });

    after(async () => {
        await sequelize.close();
    });

    test('10 falhas travam o CNPJ (até com a senha certa); outro CNPJ e um inexistente seguem com 401/200', async () => {
        for (let i = 0; i < 10; i += 1) {
            const resposta = await login(formatar(cliente.cnpj), 'errada').expect(401);
            assert.deepEqual(semRequestId(resposta.body), ERRADA);
        }
        const bloqueado = await login(cliente.cnpj, cliente.senha).expect(429);
        assert.deepEqual(semRequestId(bloqueado.body), BLOQUEIO);

        // Mesmo IP, outro identificador: não foi bloqueado.
        await login(outro.cnpj, outro.senha).expect(200);
        const inexistente = await login(cnpjNovo(), 'qualquer').expect(401);
        assert.deepEqual(semRequestId(inexistente.body), ERRADA);
    });

    test('o 429 é igual para CNPJ que existe e que não existe (não revela a conta)', async () => {
        const naoExiste = cnpjNovo();
        for (let i = 0; i < 10; i += 1) await login(naoExiste, 'errada').expect(401);
        const bloqueado = await login(naoExiste, 'errada').expect(429);
        assert.deepEqual(semRequestId(bloqueado.body), BLOQUEIO);
    });

    test('a mensagem de credencial errada é a mesma para e-mail da equipe (não cita e-mail)', async () => {
        const resposta = await login('ninguem@mantiqueira.com', 'errada').expect(401);
        assert.deepEqual(semRequestId(resposta.body), ERRADA);
    });

    test('login certo zera as falhas anteriores do CNPJ', async () => {
        for (let i = 0; i < 9; i += 1) await login(outro.cnpj, 'errada').expect(401);
        await login(outro.cnpj, outro.senha).expect(200);
        for (let i = 0; i < 10; i += 1) await login(outro.cnpj, 'errada').expect(401);
        await login(outro.cnpj, 'errada').expect(429);
    });
});
