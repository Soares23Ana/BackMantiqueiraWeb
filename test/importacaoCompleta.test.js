const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const { zipSync } = require('fflate');
const { prepararApp, criarUsuario, confirmar } = require('./ajuda');

// Importação completa em etapas (planilha + ZIP de fotos), mapas do ERP no banco, código de barras e avisos.
// Fixtures: test/fixtures/portfolio_amostra.xlsx (30 linhas do portfólio real: CÓDIGO | PRODUTO | FABRICANTE |
// CÓDIGO DE BARRAS | CATEGORIA - Cad. ERP, com fabricantes "OTC - ..." e códigos de 8 e 11 dígitos) e
// test/fixtures/projeto_site_amostra.xlsx (10 linhas com "FABRICANTE " e a coluna CATEGORIA ambígua).
const FIXTURES = path.join(__dirname, 'fixtures');
const PORTFOLIO = fs.readFileSync(path.join(FIXTURES, 'portfolio_amostra.xlsx'));
const PROJETO_SITE = fs.readFileSync(path.join(FIXTURES, 'projeto_site_amostra.xlsx'));

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)]);
const zip = (arquivos) => Buffer.from(zipSync(Object.fromEntries(Object.entries(arquivos).map(([nome, conteudo]) => [nome, new Uint8Array(conteudo)])), { level: 0 }));

let app;
let sequelize;
let m;
let servico;
let mapasErp;
let importarCatalogo;
let equipe;
let cliente;

before(async () => {
    ({ app, sequelize } = await prepararApp());
    m = require('../models');
    servico = require('../servicos/importacaoCompleta');
    mapasErp = require('../servicos/mapasErp');
    ({ importarCatalogo } = require('../servicos/importadorCatalogo'));
    equipe = await criarUsuario('equipe');
    cliente = await criarUsuario('cliente');
});

after(async () => {
    await servico.aguardarProcessamentos();
    await sequelize.close();
});

const api = (metodo, url, usuario = equipe) => {
    const req = request(app)[metodo](`/api/v1${url}`);
    if (!usuario) return req;
    // Exclusões pedem a senha de login (senha_confirmacao).
    return metodo === 'delete' ? req.set('Authorization', usuario.auth).set(...confirmar()) : req.set('Authorization', usuario.auth);
};
function enviarPrevia({ planilha = PORTFOLIO, nome = 'portfolio.xlsx', fotos, campos = {} } = {}) {
    const req = api('post', '/importacoes/previa').attach('planilha', planilha, { filename: nome });
    if (fotos) req.attach('zip', fotos, { filename: 'fotos.zip' });
    for (const [campo, valor] of Object.entries(campos)) req.field(campo, String(valor));
    return req;
}
async function confirmarEAguardar(id, corpo = {}) {
    const resposta = await api('post', `/importacoes/${id}/confirmar`).send(corpo).expect(202);
    assert.deepEqual(resposta.body, { id_importacao: id, status: 'processando' });
    await servico.aguardarProcessamentos();
    return (await api('get', `/importacoes/${id}`).expect(200)).body;
}
const produto = (sku) => m.Produto.findOne({ where: { sku } });
const csv = (linhas) => Buffer.from(linhas.join('\n'), 'utf8');

describe('permissões', () => {
    test('visitante recebe 401 e cliente 403 em importações, mapas, modelos e fila de fotos', async () => {
        const rotas = [
            ['get', '/importacoes'], ['get', '/importacoes/1'], ['post', '/importacoes/previa'], ['post', '/importacoes/1/confirmar'],
            ['post', '/importacoes/1/desfazer'], ['get', '/importacoes/modelos/completo.xlsx'],
            ['get', '/mapas/categorias-erp'], ['put', '/mapas/fabricantes/1'], ['post', '/mapas/abreviacoes'],
            ['get', '/produtos/sem-foto']
        ];
        for (const [metodo, url] of rotas) {
            await api(metodo, url, null).expect(401);
            await api(metodo, url, cliente).expect(403);
        }
    });
});

describe('código de barras', () => {
    const { normalizarCodigoBarras } = require('../lib/codigoBarras');

    test('só dígitos; 8, 12, 13 ou 14; 11 dígitos ganha o zero; EAN-13 e EAN-8 com dígito verificador', () => {
        assert.deepEqual(normalizarCodigoBarras('7896512911391'), { valor: '7896512911391' });
        assert.deepEqual(normalizarCodigoBarras(78922693), { valor: '78922693' });
        assert.deepEqual(normalizarCodigoBarras('70330129627'), { valor: '070330129627' });
        assert.deepEqual(normalizarCodigoBarras(' '), { valor: null });
        assert.match(normalizarCodigoBarras('7896512911392').erro, /dígito verificador do EAN-13/);
        assert.match(normalizarCodigoBarras('78922694').erro, /EAN-8/);
        assert.match(normalizarCodigoBarras('12345').erro, /8, 12, 13 ou 14/);
        assert.match(normalizarCodigoBarras('789-123').erro, /só números/);
    });

    test('na planilha: inválido, repetido no arquivo e já usado por outro produto viram erro da linha', async () => {
        await m.Produto.create({ sku: 'EAN-DONO', nome: 'Dono do código', codigo_barras: '7891000100103' });
        const relatorio = await importarCatalogo(csv([
            'codigo;nome;ean',
            'EAN-1;Produto 1;7891000315507',
            'EAN-2;Produto 2;7891000315507',
            'EAN-3;Produto 3;7891000315508',
            'EAN-4;Produto 4;7891000100103'
        ]));
        assert.equal(relatorio.criados, 1);
        assert.deepEqual(relatorio.erros.map((e) => [e.sku, e.campo]), [['EAN-2', 'codigo_barras'], ['EAN-3', 'codigo_barras'], ['EAN-4', 'codigo_barras']]);
        assert.match(relatorio.erros[0].mensagem, /repetido no arquivo/);
        assert.match(relatorio.erros[2].mensagem, /já usado pelo produto EAN-DONO/);
        assert.equal((await produto('EAN-1')).codigo_barras, '7891000315507');
        // O próprio dono pode repetir o código dele.
        assert.equal((await importarCatalogo(csv(['codigo;nome;ean', 'EAN-DONO;Dono do código;7891000100103']))).com_erro, 0);
    });

    test('POST/PATCH /produtos aceitam codigo_barras; repetido dá 409; a busca acha pelo código (equipe e público)', async () => {
        const criado = await api('post', '/produtos').send({ sku: 'EAN-API', nome: 'Produto com EAN', codigo_barras: '7896512911858' }).expect(201);
        assert.equal(criado.body.produto.codigo_barras, '7896512911858');
        const repetido = await api('post', '/produtos').send({ sku: 'EAN-API-2', nome: 'Outro', codigo_barras: '7896512911858' }).expect(409);
        assert.equal(repetido.body.codigo, 'CODIGO_BARRAS_DUPLICADO');
        await api('patch', `/produtos/${criado.body.id_produto}`).send({ codigo_barras: '123' }).expect(422);
        const publico = await api('get', '/produtos?busca=7896512911858', null).expect(200);
        assert.deepEqual(publico.body.produtos.map((p) => p.sku), ['EAN-API']);
        assert.equal(publico.body.produtos[0].codigo_barras, '7896512911858');
        const daEquipe = await api('get', '/produtos?busca=7896512911858&incluir_inativos=true').expect(200);
        assert.deepEqual(daEquipe.body.produtos.map((p) => p.sku), ['EAN-API']);
        await api('patch', `/produtos/${criado.body.id_produto}`).send({ codigo_barras: null }).expect(200);
        assert.equal((await produto('EAN-API')).codigo_barras, null);
    });
});

describe('interpretação da coluna CATEGORIA (erp / site / ambígua)', () => {
    const simular = (valores, opcoes = {}) => importarCatalogo(csv(['codigo;produto;categoria', ...valores.map((v, i) => `INT-${i};PRODUTO ${i};${v}`)]),
        { simular: true, ...opcoes });

    test('valores que não estão no mapa nem no site: ambígua (e a prévia lê como site, sem criar pendências)', async () => {
        const relatorio = await simular(['XPTO UM', 'XPTO DOIS']);
        assert.equal(relatorio.interpretacao_categoria, 'ambigua');
        assert.match(relatorio.avisos.join(' '), /Escolha como ler a coluna/);
        assert.equal(await m.MapaCategoriaErp.count({ where: { nome_normalizado: 'xpto um' } }), 0);
    });

    test('>= 60% no mapa do ERP (e mais que no site): erp, e passa pelo mapa', async () => {
        await mapasErp.registrarPendentes({ categorias: ['ERP ALFA', 'ERP BETA'] });
        const relatorio = await simular(['erp alfa', 'ERP BETA', 'OUTRA']);
        assert.equal(relatorio.interpretacao_categoria, 'erp');
        assert.deepEqual(relatorio.estatistica_categoria, { valores_distintos: 3, no_mapa_erp: 67, no_site: 0 });
        assert.deepEqual(relatorio.categorias_sem_mapa.map((c) => c.categoria_erp).sort(), ['ERP BETA', 'OUTRA', 'erp alfa']);
    });

    test('>= 60% nas categorias do site: site', async () => {
        await m.Categoria.create({ nome: 'Fralda Geriátrica', slug: 'fralda-geriatrica' });
        await m.Categoria.create({ nome: 'Protetor Íntimo', slug: 'protetor-intimo' });
        const relatorio = await simular(['FRALDA GERIÁTRICA', 'protetor intimo', 'ABSORVENTE']);
        assert.equal(relatorio.interpretacao_categoria, 'site');
    });

    test('categoriaComo força a leitura', async () => {
        assert.equal((await simular(['XPTO UM'], { categoriaComo: 'erp' })).interpretacao_categoria, 'erp');
        assert.equal((await simular(['erp alfa'], { categoriaComo: 'site' })).interpretacao_categoria, 'site');
    });
});

describe('regras: célula vazia não apaga; subcategoria da planilha manda', () => {
    test('vazio nunca apaga o que o produto já tem; preenchido sobrescreve', async () => {
        const marca = await m.Marca.create({ nome: 'Marca Fixa', slug: 'marca-fixa' });
        const categoria = await m.Categoria.create({ nome: 'Categoria Fixa', slug: 'categoria-fixa' });
        await m.Produto.create({
            sku: 'VAZIO-1', nome: 'Nome Atual', nome_erp: 'NOME ERP', descricao: 'Descrição atual', destaques: ['um'],
            imagem_url: '/img/v.webp', id_marca: marca.id_marca, id_categoria: categoria.id_categoria, codigo_barras: '7891234567819'
        });
        const vazio = await importarCatalogo(csv([
            'sku;nome;produto;descricao;destaques;imagem_url;marca;fabricante;categoria;subcategoria;ean;estoque_minimo',
            'VAZIO-1;;;;;;;;;;;'
        ]));
        assert.deepEqual([vazio.inalterados, vazio.com_erro], [1, 0]);
        const atual = await produto('VAZIO-1');
        assert.deepEqual([atual.nome, atual.nome_erp, atual.descricao, atual.imagem_url, atual.id_marca, atual.id_categoria, atual.codigo_barras],
            ['Nome Atual', 'NOME ERP', 'Descrição atual', '/img/v.webp', marca.id_marca, categoria.id_categoria, '7891234567819']);
        assert.deepEqual(atual.destaques, ['um']);

        const preenchido = await importarCatalogo(csv(['sku;descricao', 'VAZIO-1;Descrição nova']));
        assert.equal(preenchido.atualizados, 1);
        assert.equal((await produto('VAZIO-1')).descricao, 'Descrição nova');
    });

    test('a subcategoria da planilha vence o mapa do ERP; sem ela, vale o mapa', async () => {
        const higiene = await m.Categoria.create({ nome: 'Higiene Mapa', slug: 'higiene-mapa' });
        const sabonetes = await m.Categoria.create({ nome: 'Sabonetes Mapa', slug: 'sabonetes-mapa', id_pai: higiene.id_categoria });
        const bebe = await m.Categoria.create({ nome: 'Bebê', slug: 'bebe' });
        const banhoBebe = await m.Categoria.create({ nome: 'Banho do Bebê', slug: 'banho-do-bebe', id_pai: bebe.id_categoria });
        await m.MapaCategoriaErp.create({ nome_erp: 'SABONETE BARRA', nome_normalizado: 'sabonete barra', id_categoria: higiene.id_categoria, id_subcategoria: sabonetes.id_categoria });
        mapasErp.invalidarMapas();
        const relatorio = await importarCatalogo(csv([
            'CÓDIGO;PRODUTO;CATEGORIA - Cad. ERP;SUBCATEGORIA',
            'SUB-1;SAB.GRANADO BEBE 90G LAVANDA;SABONETE BARRA;Banho do Bebê',
            'SUB-2;SAB.PHEBO 90G;SABONETE BARRA;',
            'SUB-3;SAB.NOVO 90G;SABONETE BARRA;Sabonetes Infantis'
        ]), { coletarLinhas: true });
        assert.equal(relatorio.com_erro, 0);
        assert.equal((await produto('SUB-1')).id_categoria, banhoBebe.id_categoria, 'subcategoria da planilha');
        assert.equal((await produto('SUB-2')).id_categoria, sabonetes.id_categoria, 'mapa do ERP');
        // Subcategoria nova: criada sob a categoria do mapa.
        const nova = await m.Categoria.findOne({ where: { nome: 'Sabonetes Infantis' } });
        assert.equal(nova.id_pai, higiene.id_categoria);
        assert.deepEqual(relatorio.linhas_detalhe.map((l) => l.origem_categoria), ['planilha', 'mapa_erp', 'planilha']);
    });

    test('fabricante sem mapa vira marca com o mesmo nome e entrada pendente; mapeado usa a marca do mapa', async () => {
        const relatorio = await importarCatalogo(csv(['codigo;produto;fabricante', 'FAB-1;PRODUTO UM;OTC - HYPERA PHARMA']));
        assert.equal(relatorio.marcas_criadas, 1);
        const pendente = await m.MapaFabricante.findOne({ where: { nome_normalizado: 'otc - hypera pharma' } });
        assert.equal(pendente.id_marca, null);
        assert.equal((await m.Marca.findByPk((await produto('FAB-1')).id_marca)).nome, 'OTC - HYPERA PHARMA');
        assert.equal((await produto('FAB-1')).fabricante_erp, 'OTC - HYPERA PHARMA');

        // Mapeia para "Hypera" e aplica aos produtos que estavam com a marca automática.
        const mapeado = await api('put', `/mapas/fabricantes/${pendente.id}`).send({ nome_marca_nova: 'Hypera', aplicar_aos_produtos: true }).expect(200);
        assert.equal(mapeado.body.marca, 'Hypera');
        assert.equal(mapeado.body.pendente, false);
        assert.equal(mapeado.body.atualizados, 1);
        const hypera = await m.Marca.findOne({ where: { nome: 'Hypera' } });
        assert.equal((await produto('FAB-1')).id_marca, hypera.id_marca);
        await importarCatalogo(csv(['codigo;produto;fabricante', 'FAB-2;PRODUTO DOIS;OTC - Hypera Pharma']));
        assert.equal((await produto('FAB-2')).id_marca, hypera.id_marca);
        assert.ok(await m.Auditoria.findOne({ where: { entidade: 'mapa_erp', acao: 'mapa_erp.fabricante.atualizar' } }));
    });
});

describe('mapas do ERP (API)', () => {
    test('categorias: lista pendentes, mapeia com aplicar_aos_produtos, cria, valida e exclui', async () => {
        const destino = await m.Categoria.create({ nome: 'Destino Mapa', slug: 'destino-mapa' });
        await importarCatalogo(csv(['codigo;produto;categoria - cad. erp', 'MAPA-1;PRODUTO;CATEGORIA PENDENTE X', 'MAPA-2;PRODUTO;categoria pendente x']));
        const lista = await api('get', '/mapas/categorias-erp?pendentes=true&busca=pendente x').expect(200);
        assert.equal(lista.body.itens.length, 1);
        const [item] = lista.body.itens;
        assert.deepEqual([item.nome_erp, item.pendente, item.total_produtos, item.categoria], ['CATEGORIA PENDENTE X', true, 2, null]);
        assert.ok(lista.body.paginacao);

        await api('put', `/mapas/categorias-erp/${item.id}`).send({ id_categoria: 999999 }).expect(422);
        const mapeado = await api('put', `/mapas/categorias-erp/${item.id}`).send({ id_categoria: destino.id_categoria, aplicar_aos_produtos: true }).expect(200);
        assert.deepEqual([mapeado.body.categoria, mapeado.body.pendente, mapeado.body.atualizados], ['Destino Mapa', false, 2]);
        assert.equal((await produto('MAPA-2')).id_categoria, destino.id_categoria);

        const criado = await api('post', '/mapas/categorias-erp').send({ nome_erp: 'SABONETE LIQ.', id_categoria: destino.id_categoria }).expect(201);
        // Variantes de nome do ERP ficam em entradas separadas.
        await api('post', '/mapas/categorias-erp').send({ nome_erp: 'SABONETE LIQUIDO', id_categoria: destino.id_categoria }).expect(201);
        const repetido = await api('post', '/mapas/categorias-erp').send({ nome_erp: 'sabonete liq.', id_categoria: destino.id_categoria }).expect(409);
        assert.equal(repetido.body.codigo, 'MAPA_DUPLICADO');
        await api('delete', `/mapas/categorias-erp/${criado.body.id}`).expect(204);
        assert.ok(await m.Auditoria.findOne({ where: { entidade: 'mapa_erp', acao: 'mapa_erp.categoria.excluir' } }));
    });

    test('abreviações: cria, edita, filtra e a importação usa o dicionário do banco na hora', async () => {
        const antes = await importarCatalogo(csv(['codigo;produto', 'ABR-1;XYZW. TESTE 10ML']), { simular: true });
        assert.deepEqual(antes.abreviacoes_pendentes.map((a) => a.abreviacao), ['XYZW.']);
        await api('post', '/mapas/abreviacoes').send({ palavra: 'xyzw.', tipo: 'expandir' }).expect(422);
        const criada = await api('post', '/mapas/abreviacoes').send({ palavra: 'xyzw.', expansao: 'Xampu', tipo: 'expandir' }).expect(201);
        assert.equal(criada.body.palavra, 'XYZW.');
        await api('post', '/mapas/abreviacoes').send({ palavra: 'XYZW.', expansao: 'Outro', tipo: 'expandir' }).expect(409);
        const depois = await importarCatalogo(csv(['codigo;produto', 'ABR-1;XYZW. TESTE 10ML']));
        assert.equal((await produto('ABR-1')).nome, 'Xampu Teste 10ML');
        assert.deepEqual(depois.abreviacoes_pendentes, []);
        const editada = await api('put', `/mapas/abreviacoes/${criada.body.id}`).send({ tipo: 'ambigua' }).expect(200);
        assert.deepEqual([editada.body.tipo, editada.body.expansao], ['ambigua', null]);
        const filtro = await api('get', '/mapas/abreviacoes?tipo=ambigua&busca=xyzw').expect(200);
        assert.deepEqual(filtro.body.itens.map((a) => a.palavra), ['XYZW.']);
        // A carga inicial do config/abreviacoes.json está no banco.
        assert.ok((await api('get', '/mapas/abreviacoes?busca=SAB.LIQ.').expect(200)).body.itens.some((a) => a.palavra === 'SAB.LIQ.'));
        await api('delete', `/mapas/abreviacoes/${criada.body.id}`).expect(204);
    });
});

describe('importação completa em etapas', () => {
    const estado = {};

    test('prévia do portfólio: nada é gravado no catálogo, pendências criadas, colunas e resumo', async () => {
        const produtosAntes = await m.Produto.count();
        const marcasAntes = await m.Marca.count();
        const resposta = await enviarPrevia().expect(201);
        const corpo = resposta.body;
        estado.id = corpo.id_importacao;
        assert.equal(corpo.status, 'previa');
        assert.equal(corpo.interpretacao_categoria, 'erp');
        assert.deepEqual(corpo.colunas_reconhecidas, ['CÓDIGO', 'PRODUTO', 'FABRICANTE', 'CÓDIGO DE BARRAS', 'CATEGORIA - Cad. ERP']);
        assert.deepEqual(corpo.colunas_ignoradas, []);
        assert.deepEqual([corpo.resumo.linhas, corpo.resumo.novos, corpo.resumo.com_erro, corpo.resumo.produtos_sem_estoque_inicial], [30, 30, 0, 30]);
        assert.match(corpo.avisos.join(' '), /não tem a coluna de estoque/);
        assert.equal(corpo.pode_desfazer, false);
        assert.deepEqual(corpo.progresso, { etapa: null, feito: 0, total: 0 });
        // Nada do catálogo foi gravado.
        assert.equal(await m.Produto.count(), produtosAntes);
        assert.equal(await m.Marca.count(), marcasAntes);
        // As categorias do ERP e os fabricantes viraram pendências do mapa.
        const otc = corpo.pendencias.categorias_erp.find((p) => p.nome_erp === 'OTC');
        assert.equal(otc.quantidade_produtos, 4);
        assert.ok(await m.MapaCategoriaErp.findByPk(otc.id));
        assert.ok(corpo.pendencias.fabricantes.some((p) => p.nome_erp === 'OTC - RECKITT' && p.quantidade_produtos === 4));
        // Com o nome dividido também por ".", "/" e "-" e o dicionário inicial, nenhuma abreviação do portfólio fica pendente
        // (antes: "ABS.INTIMUS", "C/A", "PRES." etc.).
        assert.deepEqual(corpo.pendencias.abreviacoes, []);
        estado.otc = otc.id;
        // Arquivo temporário guardado fora do que é servido.
        assert.ok(fs.existsSync(path.join(servico.PASTA_IMPORTACOES, String(estado.id))));
        const servido = await request(app).get(`/arquivos/uploads/.importacoes_tmp/${estado.id}/planilha.xlsx`);
        assert.notEqual(servido.status, 200);
    });

    test('linhas: filtros, paginação e nome definido à mão', async () => {
        const todas = await api('get', `/importacoes/${estado.id}/linhas?limite=10`).expect(200);
        assert.equal(todas.body.paginacao.total, 30);
        assert.equal(todas.body.itens.length, 10);
        const linha = todas.body.itens[0];
        assert.deepEqual(Object.keys(linha).filter((k) => ['linha', 'sku', 'codigo_barras', 'nome_erp', 'nome_gerado', 'abreviacoes_pendentes',
            'categoria_final', 'subcategoria_final', 'marca_final', 'origem_categoria', 'foto', 'acao', 'erros'].includes(k)).length, 13);
        assert.deepEqual([linha.acao, linha.origem_categoria, linha.foto], ['criar', 'sem_categoria', 'sem']);
        assert.equal((await api('get', `/importacoes/${estado.id}/linhas?filtro=novos`).expect(200)).body.paginacao.total, 30);
        assert.equal((await api('get', `/importacoes/${estado.id}/linhas?filtro=erros`).expect(200)).body.paginacao.total, 0);
        await api('get', `/importacoes/${estado.id}/linhas?filtro=xyz`).expect(400);
        const pendentes = (await api('get', `/importacoes/${estado.id}/linhas?filtro=nome_pendente&limite=200`).expect(200)).body;
        assert.equal(pendentes.paginacao.total, 0);
        const alvo = todas.body.itens[1];
        const editada = await api('patch', `/importacoes/${estado.id}/linhas/${alvo.linha}`).send({ nome: 'Nome Escolhido Pela Equipe' }).expect(200);
        assert.deepEqual([editada.body.nome_gerado, editada.body.abreviacoes_pendentes], ['Nome Escolhido Pela Equipe', []]);
        estado.linhaEditada = alvo;
        await api('patch', `/importacoes/${estado.id}/linhas/${alvo.linha}`).send({ nome: '' }).expect(422);
        await api('patch', `/importacoes/${estado.id}/linhas/99999`).send({ nome: 'X' }).expect(404);
    });

    test('mapear uma pendência some da prévia na hora; reanalisar aplica o mapa nas linhas', async () => {
        const saude = await m.Categoria.create({ nome: 'Saúde', slug: 'saude' });
        await api('put', `/mapas/categorias-erp/${estado.otc}`).send({ id_categoria: saude.id_categoria }).expect(200);
        const atual = (await api('get', `/importacoes/${estado.id}`).expect(200)).body;
        assert.ok(!atual.pendencias.categorias_erp.some((p) => p.id === estado.otc));
        const reanalisado = (await api('post', `/importacoes/${estado.id}/reanalisar`).send({}).expect(200)).body;
        assert.equal(reanalisado.status, 'previa');
        const linhas = (await api('get', `/importacoes/${estado.id}/linhas?limite=200`).expect(200)).body.itens;
        const luftal = linhas.find((l) => l.sku === '112532');
        assert.deepEqual([luftal.categoria_final, luftal.origem_categoria, luftal.marca_final], ['Saúde', 'mapa_erp', 'OTC - RECKITT']);
        // O nome definido à mão continua valendo depois de reanalisar.
        assert.equal(linhas.find((l) => l.linha === estado.linhaEditada.linha).nome_gerado, 'Nome Escolhido Pela Equipe');
        await api('post', `/importacoes/${estado.id}/reanalisar`).send({ categoria_como: 'xyz' }).expect(422);
    });

    test('409 quando outra importação está em andamento (trava do MySQL)', async () => {
        const { TRAVA_IMPORTACAO } = require('../servicos/sincronizacao');
        const outra = await sequelize.connectionManager.getConnection({ type: 'write' });
        try {
            await outra.promise().query('SELECT GET_LOCK(?, 0)', [TRAVA_IMPORTACAO]);
            const resposta = await api('post', `/importacoes/${estado.id}/confirmar`).send({}).expect(409);
            assert.equal(resposta.body.codigo, 'IMPORTACAO_EM_ANDAMENTO');
        } finally {
            await outra.promise().query('SELECT RELEASE_LOCK(?)', [TRAVA_IMPORTACAO]);
            sequelize.connectionManager.releaseConnection(outra);
        }
        assert.equal((await m.ImportacaoLote.findByPk(estado.id)).status, 'previa');
    });

    test('confirmar: 202, processa em segundo plano com progresso e conclui', async () => {
        const final = await confirmarEAguardar(estado.id);
        assert.equal(final.status, 'concluida');
        assert.ok(final.confirmado_em && final.concluido_em);
        assert.deepEqual(final.progresso, { etapa: null, feito: 30, total: 30 });
        assert.equal(final.resumo.novos, 30);
        assert.equal(final.pode_desfazer, true);
        assert.equal(await m.ImportacaoItem.count({ where: { id_importacao: estado.id, acao: 'criado' } }), 30);
        const luftal = await produto('112532');
        assert.equal(luftal.quantidade_estoque, 0, 'sem coluna de estoque: produto novo entra com 0');
        assert.equal(luftal.categoria_erp, 'OTC');
        assert.equal((await m.Categoria.findByPk(luftal.id_categoria)).nome, 'Saúde');
        // 11 dígitos (Excel perdeu o zero) gravado com 12.
        assert.equal((await produto('111771')).codigo_barras, '070330129627');
        // Sem mapa: produto entra ativo, sem categoria.
        const semCategoria = await produto('1391');
        assert.deepEqual([semCategoria.ativo, semCategoria.id_categoria], [true, null]);
        assert.equal((await produto(estado.linhaEditada.sku)).nome, 'Nome Escolhido Pela Equipe');
        // Arquivos temporários apagados; a prévia já não aceita edição.
        assert.ok(!fs.existsSync(path.join(servico.PASTA_IMPORTACOES, String(estado.id))));
        await api('post', `/importacoes/${estado.id}/reanalisar`).send({}).expect(409);
        await api('post', `/importacoes/${estado.id}/confirmar`).send({}).expect(409);
        // Produto sem foto: imagem_url null e sem_foto true para qualquer perfil.
        const publico = (await api('get', '/produtos/1391', null).expect(200)).body.produto;
        assert.deepEqual([publico.imagem_url, publico.sem_foto], [null, true]);
        assert.ok(await m.Auditoria.findOne({ where: { entidade: 'importacao', acao: 'importacao.concluir', id_entidade: String(estado.id) } }));
    });

    test('fotos: casam pelo SKU e pelo código de barras; contagens da prévia; aplicadas na confirmação', async () => {
        await m.Produto.update({ imagem_url: '/img/ja-tem.webp' }, { where: { sku: '1858' } });
        const planilha = csv([
            'CÓDIGO;PRODUTO;FABRICANTE ;CÓDIGO DE BARRAS;QUANTIDADE',
            '1391;COND.GRANADO BEBE 250ML TRADICIONAL NOVO;GRANADO;7896512911391;50',
            'FOTO-NOVO;PRODUTO NOVO DA FOTO;GRANADO;7891234567840;5'
        ]);
        const fotos = zip({
            '1391.JPG': JPEG,
            // Produto novo da planilha: casa pelo código de barras (ainda não existe no banco).
            'pasta/7891234567840.png': PNG,
            '1933.jpg': JPEG, // já existe no banco, casa pelo SKU
            '7896512911933.png': PNG, // mesmo produto (1933) pelo código de barras: duplicada
            '1858.jpg': JPEG, // já tem foto e substituir_fotos=false
            'nao-existe.jpg': JPEG,
            'leia-me.txt': Buffer.from('x'),
            '7493.jpg': Buffer.from('não é imagem de verdade, só o nome')
        });
        const previa = (await enviarPrevia({ planilha, nome: 'atualizacao.csv', fotos }).expect(201)).body;
        estado.id2 = previa.id_importacao;
        assert.equal(previa.interpretacao_categoria, null);
        assert.deepEqual(previa.resumo.fotos, {
            total_arquivos: 8, casadas: 3, ja_tem_foto: 1, sem_produto: 1, formato_invalido: 2, duplicadas: 1,
            grande_demais: 0, produtos_sem_foto_apos: previa.resumo.fotos.produtos_sem_foto_apos
        });
        assert.deepEqual([previa.resumo.novos, previa.resumo.atualizados], [1, 1]);
        const linhas = (await api('get', `/importacoes/${estado.id2}/linhas?filtro=todas`).expect(200)).body.itens;
        assert.deepEqual(linhas.map((l) => [l.sku, l.foto, l.acao]), [['1391', 'casada', 'atualizar'], ['FOTO-NOVO', 'casada', 'criar']]);
        assert.equal((await produto('1391')).imagem_url, null, 'a prévia não aplica fotos');

        estado.estoqueAntes = (await produto('1391')).quantidade_estoque;
        estado.nomeAntes = (await produto('1391')).nome;
        const final = await confirmarEAguardar(estado.id2);
        assert.equal(final.status, 'concluida');
        assert.equal(final.resumo.fotos.aplicadas, 3);
        const p1391 = await produto('1391');
        assert.match(p1391.imagem_url, /^\/arquivos\/uploads\/[0-9a-f-]+\.jpg$/);
        assert.equal(p1391.quantidade_estoque, 50);
        assert.match((await produto('FOTO-NOVO')).imagem_url, /\.png$/);
        assert.match((await produto('1933')).imagem_url, /\.jpg$/);
        assert.equal((await produto('1858')).imagem_url, '/img/ja-tem.webp');
        estado.fotoNova = p1391.imagem_url;
        const { caminhoDoUpload, nomeDeUpload } = require('../lib/uploads');
        assert.ok(fs.existsSync(caminhoDoUpload(nomeDeUpload(estado.fotoNova))));
    });

    test('desfazer: só o último lote; restaura o catálogo, NÃO o estoque; remove criados e as fotos do lote', async () => {
        const anterior = await api('post', `/importacoes/${estado.id}/desfazer`).expect(409);
        assert.equal(anterior.body.codigo, 'NAO_PODE_DESFAZER');
        assert.match(anterior.body.mensagem, /última/);

        const resposta = await api('post', `/importacoes/${estado.id2}/desfazer`).expect(200);
        assert.equal(resposta.body.status, 'desfeita');
        assert.ok(resposta.body.desfeito_em);
        assert.equal(resposta.body.resultado.removidos, 1);
        const p1391 = await produto('1391');
        assert.equal(p1391.nome, estado.nomeAntes);
        assert.equal(p1391.imagem_url, null);
        assert.equal(p1391.quantidade_estoque, 50, 'o estoque não volta');
        assert.equal(await produto('FOTO-NOVO'), null);
        assert.equal((await produto('1933')).imagem_url, null);
        const { caminhoDoUpload, nomeDeUpload } = require('../lib/uploads');
        assert.ok(!fs.existsSync(caminhoDoUpload(nomeDeUpload(estado.fotoNova))), 'foto do lote apagada');
        assert.ok(await m.Auditoria.findOne({ where: { entidade: 'importacao', acao: 'importacao.desfazer' } }));

        const deNovo = await api('post', `/importacoes/${estado.id2}/desfazer`).expect(409);
        assert.match(deNovo.body.mensagem, /já foi desfeita/);
        // Intencional: o desfazer volta UM passo. O lote anterior continua sem poder ser desfeito, e a mensagem diz por quê.
        const anteriorDepois = await api('post', `/importacoes/${estado.id}/desfazer`).expect(409);
        assert.equal(anteriorDepois.body.codigo, 'NAO_PODE_DESFAZER');
        assert.match(anteriorDepois.body.mensagem, new RegExp(`a importação #${estado.id2}, feita depois desta, já foi desfeita`));
    });

    test('desfazer não apaga produto criado que já tem pedido: só desativa e avisa', async () => {
        const previa = (await enviarPrevia({ planilha: csv(['sku;nome;estoque', 'COM-PEDIDO;Produto com pedido;20']), nome: 'pedido.csv' }).expect(201)).body;
        await confirmarEAguardar(previa.id_importacao);
        const novo = await produto('COM-PEDIDO');
        const pedido = await m.Pedido.create({ id_cliente: cliente.usuario.id_usuario, status: 'Aguardando Separação' });
        await m.ItemPedido.create({ id_pedido: pedido.id_pedido, id_produto: novo.id_produto, quantidade: 1 });
        const resposta = await api('post', `/importacoes/${previa.id_importacao}/desfazer`).expect(200);
        assert.deepEqual(resposta.body.resultado.desativados_com_pedido, ['COM-PEDIDO']);
        assert.match(resposta.body.resultado.avisos.join(' '), /só desativados/);
        const depois = await produto('COM-PEDIDO');
        assert.deepEqual([depois.ativo, depois.quantidade_estoque], [false, 20]);
        assert.equal(await m.ItemPedido.count({ where: { id_pedido: pedido.id_pedido } }), 1);
    });

    test('origem_categoria: "mantida" quando o produto existente só mantém a categoria que já tinha', async () => {
        const planilha = csv([
            'CÓDIGO;PRODUTO;CATEGORIA - Cad. ERP',
            'VAZIO-1;NOME ERP;CATEGORIA ERP SEM MAPA MANTIDA',
            '112532;LUFTAL MAX 150MG CEREJA 15ML EM GOTAS;OTC',
            'MANT-NOVO;PRODUTO NOVO SEM MAPA;CATEGORIA ERP SEM MAPA MANTIDA'
        ]);
        const previa = (await enviarPrevia({ planilha, nome: 'mantida.csv' }).expect(201)).body;
        const linhas = (await api('get', `/importacoes/${previa.id_importacao}/linhas`).expect(200)).body.itens;
        assert.deepEqual(linhas.map((l) => [l.sku, l.origem_categoria]), [['VAZIO-1', 'mantida'], ['112532', 'mapa_erp'], ['MANT-NOVO', 'sem_categoria']]);
        assert.equal(linhas[0].categoria_final, 'Categoria Fixa');
        await api('post', `/importacoes/${previa.id_importacao}/cancelar`).expect(200);
    });

    test('CATEGORIA ambígua: confirmar pede a escolha; reanalisar com categoria_como resolve', async () => {
        const previa = (await enviarPrevia({ planilha: PROJETO_SITE, nome: 'projeto_site.xlsx' }).expect(201)).body;
        // "FRALDA GERIÁTRICA" e "PROTETOR ÍNTIMO" já existem no site (teste anterior), "ABSORVENTE" não: 2 de 3 => site.
        assert.equal(previa.interpretacao_categoria, 'site');
        assert.ok(previa.colunas_reconhecidas.includes('FABRICANTE'));
        await api('post', `/importacoes/${previa.id_importacao}/cancelar`).expect(200);
        await m.Categoria.destroy({ where: { slug: ['fralda-geriatrica', 'protetor-intimo'] } });

        const ambigua = (await enviarPrevia({ planilha: PROJETO_SITE, nome: 'projeto_site.xlsx' }).expect(201)).body;
        assert.equal(ambigua.interpretacao_categoria, 'ambigua');
        const recusa = await api('post', `/importacoes/${ambigua.id_importacao}/confirmar`).send({}).expect(422);
        assert.equal(recusa.body.codigo, 'CATEGORIA_AMBIGUA');
        const comoErp = (await api('post', `/importacoes/${ambigua.id_importacao}/reanalisar`).send({ categoria_como: 'erp' }).expect(200)).body;
        assert.equal(comoErp.interpretacao_categoria, 'erp');
        assert.ok(comoErp.pendencias.categorias_erp.some((p) => p.nome_erp === 'FRALDA GERIÁTRICA' && p.quantidade_produtos === 4));
        assert.equal(comoErp.opcoes.categoria_como, 'erp');
        estado.ambigua = ambigua.id_importacao;
    });

    test('cancelar (só prévia), relatório CSV, histórico e limpeza das prévias antigas', async () => {
        const csvRelatorio = await api('get', `/importacoes/${estado.ambigua}/relatorio.csv`).expect(200);
        assert.match(csvRelatorio.headers['content-type'], /text\/csv/);
        assert.ok(csvRelatorio.text.startsWith('﻿tipo;linha;sku;campo;mensagem'));

        const historico = (await api('get', '/importacoes?limite=50').expect(200)).body;
        assert.ok(historico.importacoes.length >= 4);
        assert.ok(historico.importacoes.every((i) => 'resumo' in i && 'status' in i && !('analise' in i)));
        assert.ok(historico.paginacao.total >= 4);

        // Prévia com mais de 24 h vira "cancelada" e os arquivos são apagados.
        const resultado = await servico.limparImportacoes({ agora: Date.now() + 25 * 60 * 60 * 1000 });
        assert.ok(resultado.previas_expiradas >= 1);
        assert.equal((await m.ImportacaoLote.findByPk(estado.ambigua)).status, 'cancelada');
        assert.ok(!fs.existsSync(path.join(servico.PASTA_IMPORTACOES, String(estado.ambigua))));
        await api('post', `/importacoes/${estado.ambigua}/cancelar`).expect(409);
        await api('get', '/importacoes/999999').expect(404);
    });

    test('envio: planilha obrigatória, formato e categoria_como validados', async () => {
        const sem = await api('post', '/importacoes/previa').field('substituir_fotos', 'true').expect(422);
        assert.match(sem.body.mensagem, /planilha/);
        await api('post', '/importacoes/previa').attach('planilha', Buffer.from('x'), { filename: 'a.pdf' }).expect(422);
        await api('post', '/importacoes/previa').attach('planilha', csv(['sku;nome', 'A;B']), { filename: 'a.csv' })
            .attach('zip', Buffer.from('x'), { filename: 'fotos.rar' }).expect(422);
        await enviarPrevia({ planilha: csv(['sku;nome', 'A;B']), nome: 'a.csv', campos: { categoria_como: 'xyz' } }).expect(422);
        const semSku = await enviarPrevia({ planilha: csv(['nome', 'B']), nome: 'a.csv' }).expect(422);
        assert.equal(semSku.body.codigo, 'CSV_INVALIDO');
        const zipRuim = await enviarPrevia({ planilha: csv(['sku;nome', 'A;B']), nome: 'a.csv', fotos: Buffer.from('não é zip') }).expect(422);
        assert.equal(zipRuim.body.codigo, 'ZIP_INVALIDO');
        assert.equal(await m.ImportacaoLote.count({ where: { status: 'previa' } }), 0, 'erro no arquivo não deixa prévia');
    });
});

describe('fotos fora da importação completa', () => {
    test('POST /produtos/imagens/lote também casa pelo código de barras', async () => {
        await m.Produto.create({ sku: 'LOTE-EAN', nome: 'Lote por EAN', codigo_barras: '7891234567857' });
        const resposta = await api('post', '/produtos/imagens/lote')
            .attach('arquivo', zip({ '7891234567857.jpg': JPEG }), { filename: 'fotos.zip' }).expect(200);
        assert.equal(resposta.body.relatorio.aplicadas, 1);
        assert.match((await produto('LOTE-EAN')).imagem_url, /\.jpg$/);
    });

    test('GET /produtos/sem-foto e filtros sem_foto / sem_categoria (só equipe)', async () => {
        const fila = (await api('get', '/produtos/sem-foto?busca=Luftal&limite=50').expect(200)).body;
        assert.ok(fila.produtos.length >= 3, JSON.stringify(fila));
        assert.deepEqual(Object.keys(fila.produtos[0]).sort(), ['ativo', 'categoria', 'codigo_barras', 'id_produto', 'marca', 'nome', 'sku', 'subcategoria']);
        assert.ok(fila.produtos.every((p) => p.sku !== 'LOTE-EAN'));

        const semFoto = (await api('get', '/produtos?sem_foto=true&limite=100').expect(200)).body.produtos;
        assert.ok(semFoto.length > 0 && semFoto.every((p) => p.sem_foto === true && p.imagem_url === null));
        const semCategoria = (await api('get', '/produtos?sem_categoria=true&limite=100').expect(200)).body.produtos;
        assert.ok(semCategoria.length > 0 && semCategoria.every((p) => p.categoria === null));
        await api('get', '/produtos?sem_foto=talvez').expect(400);
        // Para visitante o filtro é ignorado.
        const publico = (await api('get', '/produtos?sem_foto=true&limite=100', null).expect(200)).body;
        assert.ok(publico.produtos.some((p) => p.sem_foto === false));
    });
});

describe('avisos do gestor e modelos', () => {
    test('GET /painel/avisos traz produto_sem_foto, produto_sem_categoria, mapa_pendente e importacao_aguardando', async () => {
        await enviarPrevia({ planilha: csv(['sku;nome', 'AVISO-1;Produto do aviso']), nome: 'aviso.csv' }).expect(201);
        const { body } = await api('get', '/painel/avisos').expect(200);
        const porTipo = Object.fromEntries(body.avisos.map((a) => [a.tipo, a]));
        assert.equal(porTipo.produto_sem_foto.rota, '/gestor/produtos?atencao=sem_foto');
        assert.equal(porTipo.produto_sem_categoria.rota, '/gestor/produtos?atencao=sem_categoria');
        assert.equal(porTipo.mapa_pendente.rota, '/gestor/importacao?aba=mapas');
        assert.equal(porTipo.importacao_aguardando.rota, '/gestor/importacao');
        assert.equal(porTipo.importacao_aguardando.quantidade, 1);
        assert.equal(porTipo.produto_sem_foto.quantidade, await m.Produto.count({ where: { ativo: true, imagem_url: null } }));
        const pendentes = await mapasErp.contarPendentes();
        assert.equal(porTipo.mapa_pendente.quantidade, pendentes.categorias + pendentes.fabricantes);
        const contadores = (await api('get', '/painel/contadores').expect(200)).body;
        assert.equal(contadores.avisos_total, body.total);
    });

    test('modelos .xlsx para download com cabeçalho, 2 exemplos e instruções', async () => {
        const { readSheet } = require('read-excel-file/node');
        const completo = await api('get', '/importacoes/modelos/completo.xlsx').buffer(true)
            .parse((res, callback) => { const partes = []; res.on('data', (p) => partes.push(p)); res.on('end', () => callback(null, Buffer.concat(partes))); })
            .expect(200);
        assert.match(completo.headers['content-type'], /spreadsheetml/);
        const linhas = await readSheet(completo.body);
        assert.deepEqual(linhas[0].slice(0, 5), ['CÓDIGO', 'PRODUTO', 'FABRICANTE', 'CÓDIGO DE BARRAS', 'CATEGORIA - Cad. ERP']);
        assert.equal(linhas.length, 3);
        const instrucoes = await readSheet(completo.body, 2);
        assert.match(instrucoes.flat().join(' '), /Célula vazia nunca apaga/);
        // O modelo é aceito pelo importador.
        const relatorio = await importarCatalogo(completo.body, { formato: 'xlsx', simular: true });
        assert.equal(relatorio.com_erro, 0);
        await api('get', '/importacoes/modelos/estoque.xlsx').expect(200);
        await api('get', '/importacoes/modelos/outro.xlsx').expect(404);
    });
});
