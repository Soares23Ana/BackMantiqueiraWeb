// npm run preparar (migrations + mapas, idempotente) e aviso de migrations pendentes no /saude/detalhado.
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepararApp, criarUsuario } = require('./ajuda');

let app;
let sequelize;
let equipe;

before(async () => {
    ({ app, sequelize } = await prepararApp());
    equipe = await criarUsuario('equipe');
});

after(async () => {
    await sequelize.close();
});

async function contar() {
    const { MapaCategoriaErp, Abreviacao, Categoria } = require('../models');
    return { mapas: await MapaCategoriaErp.count(), abreviacoes: await Abreviacao.count(), categorias: await Categoria.count() };
}

describe('npm run preparar', () => {
    test('o script existe no package.json, ao lado de migrar e mapas:carregar', () => {
        const { scripts } = require('../package.json');
        assert.equal(scripts.preparar, 'node scripts/preparar.js');
        assert.ok(scripts.migrar && scripts['mapas:carregar']);
    });

    test('aplica as migrations e carrega os mapas; rodar de novo não duplica nada', async () => {
        const { preparar } = require('../scripts/preparar');
        const { MapaCategoriaErp } = require('../models');
        const config = require('../config/ambiente');
        const mensagens = [];
        const primeira = await preparar({ nomeBanco: config.db.nome, log: (mensagem) => mensagens.push(mensagem) });
        assert.deepEqual(primeira.migracoes.aplicadas, []);
        assert.ok(mensagens.some((mensagem) => mensagem.includes('Nenhuma migration pendente')));
        assert.ok(primeira.mapas.categorias, 'o mapa de categorias do seeds/ deve ser lido');
        const depois = await contar();
        assert.ok(depois.mapas > 0 && depois.abreviacoes > 0);

        // Uma entrada que a equipe mudou não é sobrescrita pela carga.
        const entrada = await MapaCategoriaErp.findOne({ where: { id_categoria: { [require('sequelize').Op.ne]: null } } });
        const outra = await require('../models').Categoria.create({ nome: 'Escolha Da Equipe', slug: 'escolha-da-equipe' });
        await entrada.update({ id_categoria: outra.id_categoria, id_subcategoria: null });

        const segunda = await preparar({ nomeBanco: config.db.nome });
        assert.deepEqual(segunda.migracoes.aplicadas, []);
        assert.equal(segunda.mapas.categorias.inseridos, 0);
        assert.equal(segunda.mapas.categorias.categorias_criadas, 0);
        assert.deepEqual(await contar(), { ...depois, categorias: depois.categorias + 1 });
        await entrada.reload();
        assert.equal(entrada.id_categoria, outra.id_categoria);
    });
});

describe('Migrations pendentes', () => {
    test('banco em dia: /saude/detalhado sem aviso e sem tabelas ausentes', async () => {
        const { body } = await request(app).get('/saude/detalhado').set('Authorization', equipe.auth).expect(200);
        assert.deepEqual(body.banco.tabelas_ausentes, []);
        assert.equal(body.banco.aviso, null);
    });

    test('tabela dos mapas ausente: /saude/detalhado avisa e as telas dão 503 MIGRATIONS_PENDENTES (não 500)', async () => {
        await sequelize.query('RENAME TABLE mapa_fabricantes TO mapa_fabricantes_fora');
        try {
            const saude = await request(app).get('/saude/detalhado').set('Authorization', equipe.auth).expect(200);
            assert.equal(saude.body.status, 'degradado');
            assert.equal(saude.body.banco.aviso, 'migrations pendentes: rode npm run preparar');
            assert.deepEqual(saude.body.banco.tabelas_ausentes, ['mapa_fabricantes']);

            const tela = await request(app).get('/api/v1/mapas/fabricantes').set('Authorization', equipe.auth).expect(503);
            assert.equal(tela.body.codigo, 'MIGRATIONS_PENDENTES');
            assert.match(tela.body.mensagem, /npm run preparar/);
            assert.ok(!/mapa_fabricantes/.test(tela.body.mensagem), 'o nome da tabela não aparece para o usuário');
        } finally {
            await sequelize.query('RENAME TABLE mapa_fabricantes_fora TO mapa_fabricantes');
        }
    });

    test('migration registrada como não aplicada: /saude/detalhado lista e avisa', async () => {
        const [[ultima]] = await sequelize.query('SELECT versao, checksum FROM schema_migrations ORDER BY versao DESC LIMIT 1');
        const [colunas] = await sequelize.query('SELECT * FROM schema_migrations WHERE versao = ?', { replacements: [ultima.versao] });
        await sequelize.query('DELETE FROM schema_migrations WHERE versao = ?', { replacements: [ultima.versao] });
        try {
            const { body } = await request(app).get('/saude/detalhado').set('Authorization', equipe.auth).expect(200);
            assert.equal(body.banco.migracoes_pendentes.length, 1);
            assert.equal(body.banco.aviso, 'migrations pendentes: rode npm run preparar');
        } finally {
            const linha = colunas[0];
            const nomes = Object.keys(linha);
            await sequelize.query(`INSERT INTO schema_migrations (${nomes.join(', ')}) VALUES (${nomes.map(() => '?').join(', ')})`,
                { replacements: nomes.map((nome) => linha[nome]) });
        }
    });
});
