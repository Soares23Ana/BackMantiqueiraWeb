// Regras de marca por palavra no nome do ERP (migration 033): carga inicial, ordem de decisão na importação,
// origem da marca na prévia, rotas /mapas/marcas-nome e aplicar_aos_produtos.
// Fixture: test/fixtures/portfolio_marcas.xlsx = as 30 linhas de portfolio_amostra.xlsx + RISQUE (COTY), PHEBO (GRANADO),
// COLGATE e PALMOLIVE (fabricante COLGATE) e MONANGE (COTY).
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const { prepararApp, criarUsuario, confirmar } = require('./ajuda');

const PLANILHA = fs.readFileSync(path.join(__dirname, 'fixtures', 'portfolio_marcas.xlsx'));
const SEED = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'seeds', 'marcas_por_nome.json'), 'utf8'));

let app;
let sequelize;
let equipe;
let cliente;
let m;
let servico;
let mapasErp;
let idRisqueAntiga;

const api = (metodo, url, usuario = equipe) => {
    const req = request(app)[metodo](`/api/v1${url}`);
    if (!usuario) return req;
    // Exclusões pedem a senha de login (senha_confirmacao).
    return metodo === 'delete' ? req.set('Authorization', usuario.auth).set(...confirmar()) : req.set('Authorization', usuario.auth);
};
const marcaPorSlug = async (slug) => m.Marca.findOne({ where: { slug } });

before(async () => {
    ({ app, sequelize } = await prepararApp());
    m = require('../models');
    servico = require('../servicos/importacaoCompleta');
    mapasErp = require('../servicos/mapasErp');
    equipe = await criarUsuario('equipe');
    cliente = await criarUsuario('cliente');
    // Marca que já existe com o slug da carga inicial: precisa continuar a mesma (nem renomeada nem duplicada).
    idRisqueAntiga = (await m.Marca.create({ nome: 'Risque (cadastro antigo)', slug: 'risque' })).id_marca;
});

after(async () => {
    await servico.aguardarProcessamentos();
    await sequelize.close();
});

describe('carga inicial (npm run preparar / mapas:carregar)', () => {
    test('cria marcas, regras e mapa de fabricantes; mantém a marca que já existe pelo slug', async () => {
        const relatorio = await mapasErp.carregarRegrasMarcaIniciais(SEED);
        assert.equal(relatorio.regras_inseridas, SEED.regras.length);
        assert.equal(relatorio.marcas_criadas, SEED.marcas.length - 1, 'risque já existia');
        const risque = await marcaPorSlug('risque');
        assert.deepEqual([risque.id_marca, risque.nome], [idRisqueAntiga, 'Risque (cadastro antigo)']);
        for (const slug of ['risque', 'kimberly-clark', 'bic', 'baruel', 'granado', 'colgate-palmolive', 'philips-avent', 'hypera-pharma', 'reckitt']) {
            assert.ok(await marcaPorSlug(slug), slug);
        }
        assert.equal((await marcaPorSlug('colgate-palmolive')).nome, 'Colgate-Palmolive');
        const colgate = await m.MapaFabricante.findOne({ where: { nome_normalizado: 'colgate' } });
        assert.equal(colgate.id_marca, (await marcaPorSlug('colgate-palmolive')).id_marca);
        const reckitt = await m.MapaFabricante.findOne({ where: { nome_normalizado: 'otc - reckitt' } });
        assert.equal(reckitt.id_marca, (await marcaPorSlug('reckitt')).id_marca);
    });

    test('rodar de novo não duplica nem sobrescreve o que a equipe mudou', async () => {
        const regra = await m.MapaMarcaNome.findOne({ where: { nome_normalizado: 'scott' } });
        await regra.update({ prioridade: 77, ativo: false });
        const outra = await m.Marca.create({ nome: 'Colgate Escolha Da Equipe', slug: 'colgate-escolha' });
        await m.MapaFabricante.update({ id_marca: outra.id_marca }, { where: { nome_normalizado: 'colgate' } });
        const [regras, marcas] = [await m.MapaMarcaNome.count(), await m.Marca.count()];

        const relatorio = await mapasErp.carregarRegrasMarcaIniciais(SEED);
        assert.deepEqual([relatorio.marcas_criadas, relatorio.regras_inseridas, relatorio.fabricantes_inseridos, relatorio.fabricantes_completados], [0, 0, 0, 0]);
        assert.deepEqual([await m.MapaMarcaNome.count(), await m.Marca.count()], [regras, marcas]);
        await regra.reload();
        assert.deepEqual([regra.prioridade, regra.ativo], [77, false]);
        assert.equal((await m.MapaFabricante.findOne({ where: { nome_normalizado: 'colgate' } })).id_marca, outra.id_marca);
        // Volta ao estado da carga inicial para os testes seguintes.
        await regra.update({ prioridade: 20, ativo: true });
        await m.MapaFabricante.update({ id_marca: (await marcaPorSlug('colgate-palmolive')).id_marca }, { where: { nome_normalizado: 'colgate' } });
        mapasErp.invalidarMapas();
    });

    test('o script de preparar carrega as regras junto com os mapas', async () => {
        const { carregarMapas } = require('../scripts/carregar-mapas');
        const resultado = await carregarMapas();
        assert.equal(resultado.marcas.regras_inseridas, 0);
        assert.ok(resultado.marcas.mantidos >= SEED.regras.length);
    });
});

describe('importação: marca final e origem', () => {
    let previa;
    let linhas;
    const linha = (sku) => linhas.find((l) => l.sku === sku);

    before(async () => {
        previa = (await api('post', '/importacoes/previa').attach('planilha', PLANILHA, { filename: 'portfolio.xlsx' }).expect(201)).body;
        linhas = (await api('get', `/importacoes/${previa.id_importacao}/linhas?limite=200`).expect(200)).body.itens;
    });

    test('regra por nome vence o fabricante (RISQUE e MONANGE sob COTY, PHEBO sob GRANADO, COLGATE e PALMOLIVE)', () => {
        const esperado = {
            104500: ['Risque (cadastro antigo)', 'regra_nome'], 104501: ['Risque (cadastro antigo)', 'regra_nome'],
            104600: ['Phebo', 'regra_nome'], 105000: ['Colgate-Palmolive', 'regra_nome'], 105001: ['Colgate-Palmolive', 'regra_nome'],
            105100: ['Monange', 'regra_nome'], 100033: ['Huggies', 'regra_nome'], 100029: ['Intimus', 'regra_nome'],
            100087: ['Kleenex', 'regra_nome'], 1391: ['Granado', 'regra_nome'], 111771: ['Bic', 'regra_nome']
        };
        for (const [sku, [marca, origem]] of Object.entries(esperado)) {
            assert.deepEqual([linha(sku).marca_final, linha(sku).origem_marca], [marca, origem], sku);
        }
    });

    test('maior prioridade vence: "TENYS PE BARUEL" vai para Tenys (20), não Baruel (10)', () => {
        assert.deepEqual([linha('101914').marca_final, linha('101914').origem_marca], ['Tenys', 'regra_nome']);
    });

    test('COTY, PRO NOVA, FARMAX, IMPOWER, EUROFARMA, BITUFO e SUZANO não ficam com o nome do fabricante', () => {
        const esperado = {
            104078: 'Paixão', 100846: 'Bozzano', 100834: 'Giovanna Baby', 101089: 'Giovanna Baby',
            102369: 'Powerdent', 102515: 'Powerdent', 100087: 'Kleenex'
        };
        for (const [sku, marca] of Object.entries(esperado)) {
            assert.deepEqual([linha(sku).marca_final, linha(sku).origem_marca], [marca, 'regra_nome'], sku);
        }
        assert.ok(!linhas.some((l) => l.origem_marca === 'fabricante'), 'nenhuma linha da fixture fica com a marca do fabricante');
    });

    test('sem regra: mapa de fabricantes (OTC - RECKITT -> Reckitt; FARMAX -> Farmax); sem mapa: marca com o nome do fabricante', async () => {
        assert.deepEqual([linha('112532').marca_final, linha('112532').origem_marca], ['Reckitt', 'mapa_fabricante']);
        const planilha = Buffer.from([
            'CÓDIGO;PRODUTO;FABRICANTE',
            'SR-1;HIDRATANTE DE VASELINA VASEMAX 100ML;FARMAX',
            'SR-2;PRODUTO SEM MARCA CONHECIDA 1UN;FABRICANTE NOVO LTDA'
        ].join('\n'), 'utf8');
        const lote = (await api('post', '/importacoes/previa').attach('planilha', planilha, { filename: 'sem-regra.csv' }).expect(201)).body;
        const itens = (await api('get', `/importacoes/${lote.id_importacao}/linhas`).expect(200)).body.itens;
        assert.deepEqual(itens.map((l) => [l.marca_final, l.origem_marca]), [['Farmax', 'mapa_fabricante'], ['FABRICANTE NOVO LTDA', 'fabricante']]);
        // Resumo: marcas que serão criadas e o aviso.
        assert.deepEqual([lote.resumo.marcas_criadas, lote.resumo.marcas_criadas_nomes], [1, ['FABRICANTE NOVO LTDA']]);
        assert.deepEqual(lote.resumo.origem_marca, { planilha: 0, regra_nome: 0, mapa_fabricante: 1, fabricante: 1 });
        assert.ok(lote.avisos.some((aviso) => /1 marca\(s\) nova\(s\) será\(ão\) criada\(s\): FABRICANTE NOVO LTDA/.test(aviso)), lote.avisos.join(' | '));
        assert.equal(await marcaPorSlug('fabricante-novo-ltda'), null, 'a prévia não cria a marca');
        assert.deepEqual(lote.pendencias.fabricantes.map((f) => f.nome_erp), ['FABRICANTE NOVO LTDA']);
        await api('post', `/importacoes/${lote.id_importacao}/cancelar`).expect(200);
    });

    test('resumo da fixture: contagem por origem, nenhuma marca nova e nenhum fabricante pendente', async () => {
        const { resumo } = previa;
        const soma = Object.values(resumo.origem_marca).reduce((a, b) => a + b, 0);
        assert.equal(soma, resumo.linhas - resumo.com_erro);
        assert.equal(resumo.origem_marca.mapa_fabricante, 4);
        assert.deepEqual([resumo.origem_marca.planilha, resumo.origem_marca.fabricante], [0, 0]);
        assert.deepEqual([resumo.marcas_criadas, resumo.marcas_criadas_nomes], [0, []]);
        assert.equal(resumo.marcas_novas, undefined);
        assert.deepEqual(previa.pendencias.fabricantes, []);
        await api('post', `/importacoes/${previa.id_importacao}/cancelar`).expect(200);
    });

    test('toda linha traz origem_marca com um dos 4 valores, inclusive as com erro e as sem marca nem fabricante', async () => {
        const ORIGENS = ['planilha', 'regra_nome', 'mapa_fabricante', 'fabricante'];
        assert.ok(linhas.length > 30 && linhas.every((l) => ORIGENS.includes(l.origem_marca)));
        const planilha = Buffer.from([
            'CÓDIGO;PRODUTO;FABRICANTE;CÓDIGO DE BARRAS;marca',
            'OM-1;ESM.RISQUE ERRO 8ML;COTY;123;',
            'OM-2;PRODUTO SEM NADA 1UN;;;',
            'OM-3;LUFTAL ERRO;OTC - RECKITT;123;',
            'OM-4;QUALQUER COISA ERRO;COTY;123;Marca Escrita',
            'OM-5;QUALQUER COISA ERRO;SEM MAPA LTDA;123;'
        ].join('\n'), 'utf8');
        const lote = (await api('post', '/importacoes/previa').attach('planilha', planilha, { filename: 'origens.csv' }).expect(201)).body;
        const itens = (await api('get', `/importacoes/${lote.id_importacao}/linhas`).expect(200)).body.itens;
        assert.deepEqual(itens.map((l) => [l.sku, l.acao === 'erro', l.origem_marca]), [
            ['OM-1', true, 'regra_nome'], ['OM-2', false, 'fabricante'], ['OM-3', true, 'mapa_fabricante'],
            ['OM-4', true, 'planilha'], ['OM-5', true, 'fabricante']
        ]);
        assert.deepEqual(lote.resumo.marcas_criadas_nomes, []);
        await api('post', `/importacoes/${lote.id_importacao}/cancelar`).expect(200);
    });

    test('coluna "marca" da planilha vence a regra; regra desligada não vale', async () => {
        const regra = await m.MapaMarcaNome.findOne({ where: { nome_normalizado: 'phebo' } });
        await api('put', `/mapas/marcas-nome/${regra.id}`).send({ ativo: false }).expect(200);
        const planilha = Buffer.from([
            'CÓDIGO;PRODUTO;FABRICANTE;marca',
            'MN-1;SAB.RISQUE TESTE 90G;COTY;Marca Da Planilha',
            'MN-2;SAB.PHEBO TESTE 90G;GRANADO;'
        ].join('\n'), 'utf8');
        const lote = (await api('post', '/importacoes/previa').attach('planilha', planilha, { filename: 'marca.csv' }).expect(201)).body;
        const itens = (await api('get', `/importacoes/${lote.id_importacao}/linhas`).expect(200)).body.itens;
        assert.deepEqual(itens.map((l) => [l.marca_final, l.origem_marca]), [['Marca Da Planilha', 'planilha'], ['Granado', 'fabricante']]);
        await api('post', `/importacoes/${lote.id_importacao}/cancelar`).expect(200);
        await api('put', `/mapas/marcas-nome/${regra.id}`).send({ ativo: true }).expect(200);
    });

    test('confirmar grava a marca da regra nos produtos', async () => {
        const lote = (await api('post', '/importacoes/previa').attach('planilha', PLANILHA, { filename: 'portfolio.xlsx' }).expect(201)).body;
        await api('post', `/importacoes/${lote.id_importacao}/confirmar`).send({}).expect(202);
        await servico.aguardarProcessamentos();
        const estado = (await api('get', `/importacoes/${lote.id_importacao}`).expect(200)).body;
        assert.equal(estado.status, 'concluida', estado.mensagem);
        assert.deepEqual([estado.resumo.marcas_criadas, estado.resumo.marcas_criadas_nomes], [0, []]);
        assert.ok(estado.resumo.origem_marca.regra_nome > 0);
        const risque = await m.Produto.findOne({ where: { sku: '104500' } });
        assert.deepEqual([risque.id_marca, risque.fabricante_erp], [idRisqueAntiga, 'COTY']);
        const palmolive = await m.Produto.findOne({ where: { sku: '105001' } });
        assert.equal(palmolive.id_marca, (await marcaPorSlug('colgate-palmolive')).id_marca);
    });
});

describe('/mapas/marcas-nome', () => {
    test('lista na ordem de decisão, com a marca', async () => {
        const { body } = await api('get', '/mapas/marcas-nome?limite=500').expect(200);
        assert.equal(body.paginacao.total, SEED.regras.length);
        const prioridades = body.itens.map((r) => r.prioridade);
        assert.deepEqual(prioridades, [...prioridades].sort((a, b) => b - a));
        const risque = body.itens.find((r) => r.palavra === 'RISQUE');
        assert.deepEqual([risque.id_marca, risque.marca_slug, risque.ativo], [idRisqueAntiga, 'risque', true]);
        assert.equal((await api('get', '/mapas/marcas-nome?busca=colg').expect(200)).body.itens[0].palavra, 'COLGATE');
        await api('get', '/mapas/marcas-nome?ativo=talvez').expect(400);
    });

    test('validação: palavra, id_marca, prioridade, ativo, campos extras e duplicada', async () => {
        const bic = (await marcaPorSlug('bic')).id_marca;
        const campos = async (corpo) => (await api('post', '/mapas/marcas-nome').send(corpo).expect(422)).body.detalhes.map((d) => d.campo);
        assert.deepEqual(await campos({ id_marca: bic }), ['palavra']);
        assert.deepEqual(await campos({ palavra: '---', id_marca: bic }), ['palavra']);
        assert.deepEqual(await campos({ palavra: 'X'.repeat(61), id_marca: bic }), ['palavra']);
        assert.deepEqual(await campos({ palavra: 'NOVA' }), ['id_marca']);
        assert.deepEqual(await campos({ palavra: 'NOVA', id_marca: 999999 }), ['id_marca']);
        assert.deepEqual(await campos({ palavra: 'NOVA', id_marca: bic, prioridade: 5000 }), ['prioridade']);
        assert.deepEqual(await campos({ palavra: 'NOVA', id_marca: bic, ativo: 'sim' }), ['ativo']);
        assert.deepEqual(await campos({ palavra: 'NOVA', id_marca: bic, cor: 'azul' }), ['cor']);
        await api('post', '/mapas/marcas-nome').send({ palavra: 'NOVA', id_marca: bic, aplicar_aos_produtos: 'sim' }).expect(422);
        // Mesma palavra sem acento e em minúsculas: duplicada.
        const duplicada = await api('post', '/mapas/marcas-nome').send({ palavra: 'risqué', id_marca: bic }).expect(409);
        assert.equal(duplicada.body.codigo, 'MAPA_DUPLICADO');
    });

    test('aplicar_aos_produtos: reclassifica quem tem a palavra no nome, menos quem teve a marca trocada à mão (avisa)', async () => {
        const grupo = await m.Marca.create({ nome: 'GRUPO TESTE', slug: 'grupo-teste' });
        const outra = await m.Marca.create({ nome: 'Marca Escolhida A Mao', slug: 'marca-escolhida-a-mao' });
        const criar = (sku, nomeErp) => m.Produto.create({ sku, nome: nomeErp, nome_erp: nomeErp, fabricante_erp: 'GRUPO TESTE', id_marca: grupo.id_marca });
        const automatico = await criar('ZF-1', 'CR.DE BARBEAR ZETAFORT 65G MENTOL');
        const aMao = await criar('ZF-2', 'CR.DE BARBEAR ZETAFORT 65G SENSIVEL');
        const outraPalavra = await criar('ZF-3', 'CR.DE BARBEAR ZETAFORTX 65G');
        // A equipe troca a marca de ZF-2 na tela (fica na auditoria como produto.editar com id_marca).
        await api('patch', `/produtos/${aMao.id_produto}`).send({ id_marca: outra.id_marca }).expect(200);

        const zetafort = await m.Marca.create({ nome: 'Zetafort', slug: 'zetafort' });
        const resposta = await api('post', '/mapas/marcas-nome').send({ palavra: 'zetafort', id_marca: zetafort.id_marca, prioridade: 20, aplicar_aos_produtos: true }).expect(201);
        assert.deepEqual([resposta.body.palavra, resposta.body.marca, resposta.body.atualizados, resposta.body.ignorados_editados_a_mao], ['ZETAFORT', 'Zetafort', 1, 1]);
        assert.match(resposta.body.aviso, /trocada à mão/);
        assert.equal((await automatico.reload()).id_marca, zetafort.id_marca);
        assert.equal((await aMao.reload()).id_marca, outra.id_marca);
        assert.equal((await outraPalavra.reload()).id_marca, grupo.id_marca, 'palavra inteira: ZETAFORTX não casa');
    });

    test('PUT muda prioridade e marca; DELETE remove; auditoria mapa_erp', async () => {
        const regra = await m.MapaMarcaNome.findOne({ where: { nome_normalizado: 'zetafort' } });
        const bic = (await marcaPorSlug('bic')).id_marca;
        const atualizada = await api('put', `/mapas/marcas-nome/${regra.id}`).send({ prioridade: 5, id_marca: bic }).expect(200);
        assert.deepEqual([atualizada.body.prioridade, atualizada.body.marca, atualizada.body.atualizados], [5, 'Bic', 0]);
        await api('put', '/mapas/marcas-nome/999999').send({ prioridade: 1 }).expect(404);
        await api('delete', `/mapas/marcas-nome/${regra.id}`).expect(204);
        await api('delete', `/mapas/marcas-nome/${regra.id}`).expect(404);
        const acoes = (await m.Auditoria.findAll({ where: { entidade: 'mapa_erp', id_entidade: String(regra.id) }, order: [['id_auditoria', 'ASC']] }))
            .map((registro) => registro.acao);
        assert.deepEqual(acoes, ['mapa_erp.marca_nome.criar', 'mapa_erp.marca_nome.atualizar', 'mapa_erp.marca_nome.excluir']);
    });

    test('permissões: visitante 401, cliente 403', async () => {
        for (const [metodo, url] of [['get', '/mapas/marcas-nome'], ['post', '/mapas/marcas-nome'], ['put', '/mapas/marcas-nome/1'], ['delete', '/mapas/marcas-nome/1']]) {
            await api(metodo, url, null).expect(401);
            await api(metodo, url, cliente).expect(403);
        }
    });
});
