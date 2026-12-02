const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const bcrypt = require('bcrypt');
const { config } = require('./ajuda');
const { resolverSenhaSeed, verificarAmbienteSeguro } = require('../scripts/seed-dev');
const { aplicarMigracoes, abrirConexao } = require('../db/migracoes');

const RAIZ = path.join(__dirname, '..');
// Montada aos pedaços para este arquivo não conter a senha antiga.
const SENHA_ANTIGA = ['Mantiqueira', '@', '2026'].join('');

describe('senha do seed:dev', () => {
    test('usa SEED_SENHA quando existe (8 a 72 caracteres)', () => {
        assert.deepEqual(resolverSenhaSeed({ SEED_SENHA: 'MinhaSenha#1' }), { senha: 'MinhaSenha#1', gerada: false });
        assert.throws(() => resolverSenhaSeed({ SEED_SENHA: 'curta' }), /SEED_SENHA/);
        assert.throws(() => resolverSenhaSeed({ SEED_SENHA: 'x'.repeat(73) }), /SEED_SENHA/);
    });

    test('sem SEED_SENHA gera uma senha aleatória forte, diferente a cada vez', () => {
        const a = resolverSenhaSeed({});
        const b = resolverSenhaSeed({ SEED_SENHA: '' });
        assert.equal(a.gerada, true);
        assert.notEqual(a.senha, b.senha);
        assert.ok(a.senha.length >= 12 && a.senha.length <= 72);
        assert.match(a.senha, /[A-Z]/);
        assert.match(a.senha, /[a-z]/);
        assert.match(a.senha, /\d/);
        assert.notEqual(a.senha, SENHA_ANTIGA);
    });

    test('os seeds continuam recusando produção e RDS', () => {
        assert.match(verificarAmbienteSeguro({ producao: true, db: { host: 'localhost' } }, {}), /produção/);
        assert.match(verificarAmbienteSeguro({ producao: false, db: { host: 'x.rds.amazonaws.com' } }, {}), /RDS/);
        assert.equal(verificarAmbienteSeguro({ producao: false, db: { host: 'localhost' } }, {}), null);
    });

    test('a senha antiga não aparece em nenhum README, documento, script, exemplo de .env nem no SQL', () => {
        const arquivos = [];
        (function varrer(pasta) {
            for (const entrada of fs.readdirSync(pasta, { withFileTypes: true })) {
                if (['node_modules', '.git', 'publico'].includes(entrada.name)) continue;
                const caminho = path.join(pasta, entrada.name);
                if (entrada.isDirectory()) varrer(caminho);
                else if (/\.(md|js|sql|json|csv)$|^\.env\.example$/.test(entrada.name)) arquivos.push(caminho);
            }
        })(RAIZ);
        const comSenha = arquivos.filter((arquivo) => fs.readFileSync(arquivo, 'utf8').includes(SENHA_ANTIGA));
        assert.deepEqual(comSenha.map((arquivo) => path.relative(RAIZ, arquivo)), []);
        assert.match(fs.readFileSync(path.join(RAIZ, '.env.example'), 'utf8'), /^# SEED_SENHA=$/m);
    });

    test('npm run seed:dev sem SEED_SENHA: imprime a senha gerada UMA vez e ela entra no login', async () => {
        const nomeBanco = 'mantiqueira_seedsenha_test';
        const conexao = await abrirConexao();
        try {
            await conexao.query(`DROP DATABASE IF EXISTS \`${nomeBanco}\``);
            await aplicarMigracoes({ nomeBanco });
            const ambiente = { ...process.env, NODE_ENV: 'development', DB_NAME: nomeBanco, LOG_LEVEL: 'silent' };
            delete ambiente.SEED_SENHA;
            const rodar = (...args) => new Promise((resolve, reject) => {
                execFile(process.execPath, [path.join(RAIZ, 'scripts', 'seed-dev.js'), ...args], { env: ambiente, cwd: RAIZ },
                    (erro, stdout, stderr) => (erro ? reject(new Error(`${erro.message}\n${stderr}`)) : resolve(stdout)));
            });

            const saida = await rodar();
            const linhas = saida.split('\n').filter((linha) => linha.includes('gerada agora'));
            assert.equal(linhas.length, 1, saida);
            const senha = linhas[0].split(': ').pop().trim();
            assert.equal(saida.split(senha).length - 1, 1, 'a senha aparece uma única vez');
            await conexao.query(`USE \`${nomeBanco}\``);
            const [[admin]] = await conexao.query("SELECT senha FROM usuarios WHERE email = 'admin@mantiqueira.com'");
            assert.ok(await bcrypt.compare(senha, admin.senha));

            // Segunda execução: ninguém é criado, nenhuma senha é mostrada e a senha não muda.
            const segunda = await rodar();
            assert.doesNotMatch(segunda, /gerada agora/);
            assert.match(segunda, /Nenhum usuário criado/);
            const [[depois]] = await conexao.query("SELECT senha FROM usuarios WHERE email = 'admin@mantiqueira.com'");
            assert.equal(depois.senha, admin.senha);
        } finally {
            await conexao.query(`DROP DATABASE IF EXISTS \`${nomeBanco}\``);
            await conexao.end();
        }
    });

    test('o banco de teste segue protegido', () => {
        assert.ok(config.db.nome.endsWith('_test'));
    });
});
