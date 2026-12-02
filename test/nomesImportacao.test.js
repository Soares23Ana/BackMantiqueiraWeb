// Nome de exibição na importação: nome editado à mão (migration 034), dicionário reaplicado nos produtos já
// importados, chaves com espaço, carga inicial que corrige ambíguas antigas e busca pelo nome do ERP.
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepararApp, criarUsuario } = require('./ajuda');
const { aplicarMigracoes, abrirConexao } = require('../db/migracoes');

let app;
let sequelize;
let equipe;
let m;

const api = (metodo, url, usuario = equipe) => {
    const req = request(app)[metodo](`/api/v1${url}`);
    return usuario ? req.set('Authorization', usuario.auth) : req;
};

before(async () => {
    ({ app, sequelize } = await prepararApp());
    m = require('../models');
    equipe = await criarUsuario('equipe');
});

after(async () => {
    await sequelize.close();
});

describe('migration 034 com produtos que já existem', () => {
    test('nome_manual: TRUE sem nome_erp, com edição de nome na auditoria ou com nome diferente do gerado', async () => {
        const nome = 'mantiqueira_nome_manual_test';
        const conexao = await abrirConexao();
        try {
            await conexao.query(`DROP DATABASE IF EXISTS \`${nome}\``);
            await aplicarMigracoes({ nomeBanco: nome, ateVersao: '033' });
            await conexao.query(`USE \`${nome}\``);
            await conexao.query(`
                INSERT INTO produtos (id_produto, sku, nome, nome_erp) VALUES
                (1, 'GER-1', 'Sabonete Lux 85G', 'SAB. LUX 85G'),
                (2, 'MAO-1', 'Nome Escolhido Pela Equipe', 'SAB. LUX 90G'),
                (3, 'LEG-1', 'Produto Legado', NULL),
                (4, 'AUD-1', 'Sabonete Dove 90G', 'SAB. DOVE 90G')`);
            // AUD-1 tem o nome igual ao gerado, mas a auditoria diz que a equipe editou o nome.
            await conexao.query(`INSERT INTO auditoria (acao, entidade, id_entidade, resumo) VALUES
                ('produto.editar', 'produto', '4', '{"alteracoes": {"nome": {"antes": "X", "depois": "Sabonete Dove 90G"}}}'),
                ('produto.editar', 'produto', '1', '{"alteracoes": {"preco": {"antes": 1, "depois": 2}}}')`);
            const mensagens = [];
            await aplicarMigracoes({ nomeBanco: nome, log: (mensagem) => mensagens.push(mensagem) });
            const [linhas] = await conexao.query('SELECT sku, nome_manual FROM produtos ORDER BY id_produto');
            assert.deepEqual(linhas.map((l) => [l.sku, Boolean(l.nome_manual)]),
                [['GER-1', false], ['MAO-1', true], ['LEG-1', true], ['AUD-1', true]]);
            // A migration informa quantos marcou e por quê.
            assert.ok(mensagens.some((m) => m.includes('nome_manual: 3 de 4 produto(s) marcados como nome editado à mão ' +
                '(1 sem nome do ERP, 1 com edição do nome na auditoria, 1 com nome diferente do gerado)') &&
                m.includes('npm run nomes:regerar')), mensagens.join(' | '));
        } finally {
            await conexao.query(`DROP DATABASE IF EXISTS \`${nome}\``);
            await conexao.end();
        }
    });
});

describe('dicionário do nome', () => {
    test('carga inicial: ambígua antiga nunca editada passa a expandir; editada pela equipe não muda', async () => {
        const { carregarAbreviacoesIniciais } = require('../servicos/mapasErp');
        const dicionario = require('../config/abreviacoes.json');
        await sequelize.query("UPDATE abreviacoes SET tipo = 'ambigua', expansao = NULL, atualizado_em = criado_em WHERE palavra IN ('PRES.', 'CHUP.')");
        // CHUP. foi editada pela equipe depois da carga (atualizado_em diferente de criado_em).
        await sequelize.query("UPDATE abreviacoes SET atualizado_em = DATE_ADD(criado_em, INTERVAL 1 DAY) WHERE palavra = 'CHUP.'");
        await carregarAbreviacoesIniciais(dicionario);
        const pres = await m.Abreviacao.findOne({ where: { palavra: 'PRES.' } });
        const chup = await m.Abreviacao.findOne({ where: { palavra: 'CHUP.' } });
        assert.deepEqual([pres.tipo, pres.expansao], ['expandir', 'Preservativo']);
        assert.deepEqual([chup.tipo, chup.expansao], ['ambigua', null]);
        await chup.update({ tipo: 'expandir', expansao: 'Chupeta' });
    });

    test('aplicar_aos_produtos: gera de novo o nome dos já importados, menos os editados à mão; chave pode ter espaço', async () => {
        const automatico = await m.Produto.create({ sku: 'DIC-1', nome: 'Gel Zz. Marca 90G', nome_erp: 'GEL ZZ.MARCA 90G' });
        const aMao = await m.Produto.create({ sku: 'DIC-2', nome: 'Gel da Equipe', nome_erp: 'GEL ZZ.MARCA 70G', nome_manual: true });
        const outro = await m.Produto.create({ sku: 'DIC-3', nome: 'Creme Zz. Marca', nome_erp: 'CREME ZZ.MARCA' });

        const criada = await api('post', '/mapas/abreviacoes')
            .send({ palavra: 'gel zz.', expansao: 'Gel Zeta', tipo: 'expandir', aplicar_aos_produtos: true }).expect(201);
        assert.deepEqual([criada.body.palavra, criada.body.atualizados], ['GEL ZZ.', 1]);
        assert.equal((await automatico.reload()).nome, 'Gel Zeta Marca 90G');
        assert.equal((await aMao.reload()).nome, 'Gel da Equipe');
        assert.equal((await outro.reload()).nome, 'Creme Zz. Marca', '"ZZ." sem "GEL" antes não é a chave "GEL ZZ."');
        await api('post', '/mapas/abreviacoes').send({ palavra: 'ZZ.', expansao: 'Zeta', tipo: 'expandir', aplicar_aos_produtos: 'sim' }).expect(422);

        // Sem aplicar_aos_produtos a resposta não muda (nem traz "atualizados") e os produtos ficam para a próxima importação.
        const semAplicar = await api('post', '/mapas/abreviacoes').send({ palavra: 'ZZ.', expansao: 'Zeta', tipo: 'expandir' }).expect(201);
        assert.equal(semAplicar.body.atualizados, undefined);
        assert.equal((await outro.reload()).nome, 'Creme Zz. Marca');
        // PUT só com aplicar_aos_produtos: reaplica sem mudar a palavra.
        const reaplicada = await api('put', `/mapas/abreviacoes/${semAplicar.body.id}`).send({ aplicar_aos_produtos: true }).expect(200);
        assert.deepEqual([reaplicada.body.palavra, reaplicada.body.expansao, reaplicada.body.atualizados], ['ZZ.', 'Zeta', 1]);
        assert.equal((await outro.reload()).nome, 'Creme Zeta Marca');
        const auditoria = await m.Auditoria.findOne({ where: { acao: 'mapa_erp.abreviacao.atualizar', id_entidade: String(semAplicar.body.id) } });
        assert.equal(auditoria.resumo.detalhe.atualizados, 1);
    });
});

describe('busca pelo nome do ERP', () => {
    test('loja e gestor acham o produto pelo nome do site e pelo nome do ERP', async () => {
        await m.Produto.create({ sku: 'BUSCA-ERP', nome: 'Absorvente Intimus Noturno Suave', nome_erp: 'ABS.INTIMUS NOT.SUAVE C/A' });
        const skus = (resposta) => resposta.body.produtos.map((p) => p.sku);
        for (const busca of ['ABS.INTIMUS', 'not.suave', 'Absorvente Intimus']) {
            assert.ok(skus(await api('get', `/produtos?busca=${encodeURIComponent(busca)}`, null).expect(200)).includes('BUSCA-ERP'), busca);
            assert.ok(skus(await api('get', `/produtos?busca=${encodeURIComponent(busca)}&incluir_inativos=true`).expect(200)).includes('BUSCA-ERP'), busca);
        }
        const sugestoes = await api('get', '/produtos/sugestoes?busca=ABS.INTIMUS', null).expect(200);
        assert.ok(sugestoes.body.produtos.some((p) => p.sku === 'BUSCA-ERP'));
        // O nome do ERP não aparece para o público.
        const publico = await api('get', '/produtos?busca=ABS.INTIMUS', null).expect(200);
        assert.equal(publico.body.produtos.find((p) => p.sku === 'BUSCA-ERP').nome_erp, undefined);
    });
});

describe('npm run nomes:regerar', () => {
    test('simula, depois regera os automáticos e os manuais sem prova de edição; protege tela, importação, sem ERP e --manter', async () => {
        const { executar, lerArgumentos } = require('../scripts/regerar-nomes');
        await m.Produto.destroy({ where: {} });
        const criar = (sku, nome, nomeErp, nomeManual) => m.Produto.create({ sku, nome, nome_erp: nomeErp, nome_manual: nomeManual });
        const desatualizado = await criar('RG-A1', 'Abs.intimus Not. C/8', 'ABS.INTIMUS NOT. C/8', false);
        await criar('RG-A2', 'Sabonete Lux 85G', 'SAB. LUX 85G', false);
        const semProva = await criar('RG-M1', 'Sab.liq.lux 250ML', 'SAB.LIQ.LUX 250ML', true);
        const pelaTela = await criar('RG-M2', 'Nome Da Tela', 'SAB.LIQ.DOVE 250ML', true);
        await criar('RG-M3', 'Nome Da Previa', 'SAB.LIQ.PROTEX 250ML', true);
        await criar('RG-M4', 'Nome Confirmado', 'SAB.LIQ.NIVEA 250ML', true);
        await criar('RG-L1', 'Produto Legado', null, true);
        await m.Auditoria.create({ acao: 'produto.editar', entidade: 'produto', id_entidade: String(pelaTela.id_produto),
            resumo: { alteracoes: { nome: { antes: 'X', depois: 'Nome Da Tela' } } } });
        await m.ImportacaoLote.create({ status: 'concluida', arquivo_planilha: 'x.xlsx', opcoes: { nomes: { 2: 'Nome Da Previa' } },
            colunas: { reconhecidas: ['sku', 'nome_erp'] }, analise: [{ linha: 2, sku: 'RG-M3', nome_definido: true }] });
        // Lote desfeito não conta como prova.
        await m.ImportacaoLote.create({ status: 'desfeita', arquivo_planilha: 'y.xlsx', colunas: { reconhecidas: ['sku', 'nome'] },
            analise: [{ linha: 2, sku: 'RG-M1' }] });

        const log = [];
        const simulacao = await executar(['--manter=RG-M4'], (linha) => log.push(linha));
        assert.deepEqual(simulacao.protegidos, { sem_nome_erp: 1, auditoria: 1, importacao: 1, manter: 1 });
        assert.deepEqual(simulacao.automaticos.map((i) => [i.sku, i.nome_novo]), [['RG-A1', 'Absorvente Intimus Noturno 8 unidades']]);
        assert.deepEqual(simulacao.sem_evidencia.map((i) => [i.sku, i.nome_novo]), [['RG-M1', 'Sabonete Líquido Lux 250ML']]);
        assert.deepEqual([simulacao.total, simulacao.nome_manual, simulacao.sem_mudanca, simulacao.atualizados], [7, 5, 1, 0]);
        assert.ok(log.some((linha) => linha.startsWith('Simulação: nada foi gravado')));
        assert.equal((await desatualizado.reload()).nome, 'Abs.intimus Not. C/8', 'a simulação não grava');

        const aplicado = await executar(['--aplicar', '--manter=RG-M4'], () => {});
        assert.equal(aplicado.atualizados, 2);
        assert.deepEqual([(await desatualizado.reload()).nome, desatualizado.nome_manual], ['Absorvente Intimus Noturno 8 unidades', false]);
        assert.deepEqual([(await semProva.reload()).nome, semProva.nome_manual], ['Sabonete Líquido Lux 250ML', false]);
        assert.equal((await pelaTela.reload()).nome, 'Nome Da Tela');
        assert.equal((await m.Produto.findOne({ where: { sku: 'RG-M4' } })).nome, 'Nome Confirmado');
        const auditoria = await m.Auditoria.findOne({ where: { acao: 'produto.nome_regerado', id_entidade: String(semProva.id_produto) } });
        assert.deepEqual(auditoria.resumo.alteracoes, {
            nome: { antes: 'Sab.liq.lux 250ML', depois: 'Sabonete Líquido Lux 250ML' }, nome_manual: { antes: true, depois: false }
        });
        // Rodar de novo não muda nada.
        const deNovo = await executar(['--aplicar', '--manter=RG-M4'], () => {});
        assert.deepEqual([deNovo.automaticos.length, deNovo.sem_evidencia.length, deNovo.atualizados], [0, 0, 0]);
        assert.throws(() => lerArgumentos(['--forcar']), /Opção desconhecida/);
    });

    test('--csv grava a lista completa para a equipe conferir', async () => {
        const fs = require('node:fs');
        const os = require('node:os');
        const path = require('node:path');
        const { executar } = require('../scripts/regerar-nomes');
        await m.Produto.create({ sku: 'RG-CSV', nome: 'Gel D. "Teste"', nome_erp: 'GEL D.TESTE', nome_manual: false });
        const arquivo = path.join(os.tmpdir(), `nomes-${process.pid}.csv`);
        try {
            await executar([`--csv=${arquivo}`], () => {});
            const conteudo = fs.readFileSync(arquivo, 'utf8');
            assert.ok(conteudo.startsWith('﻿grupo;sku;nome_atual;nome_novo'));
            assert.ok(conteudo.includes('"automatico";"RG-CSV";"Gel D. ""Teste""";"Gel Dental Teste"'), conteudo);
        } finally {
            fs.rmSync(arquivo, { force: true });
        }
    });
});
