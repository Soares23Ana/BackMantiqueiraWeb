// Página inicial editável: blocos home.* do CMS, POST /cms/imagens, validação, permissões, cache e auditoria.
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const { prepararApp, criarUsuario, config, confirmar } = require('./ajuda');

const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
);
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

let app;
let sequelize;
let equipe;
let cliente;
let idCategoria;

const api = (metodo, rota, auth) => {
    const chamada = request(app)[metodo](`/api/v1${rota}`);
    if (!auth) return chamada;
    // Exclusões pedem a senha de login (senha_confirmacao).
    return metodo === 'delete' ? chamada.set('Authorization', auth).set(...confirmar()) : chamada.set('Authorization', auth);
};
const salvar = (chave, corpo, auth = equipe.auth) => api('put', `/cms/blocos/${chave}`, auth).send(corpo);
const enviarImagem = (conteudo = PNG, nome = 'foto.png', tipo = 'image/png', auth = equipe.auth) =>
    api('post', '/cms/imagens', auth).attach('arquivo', conteudo, { filename: nome, contentType: tipo });
const arquivoDe = (url) => path.join(config.uploads.dir, url.replace('/arquivos/uploads/', ''));
const publico = async () => (await api('get', '/cms/blocos').expect(200)).body.blocos;
const campos = (resposta) => resposta.body.detalhes.map((item) => item.campo);

before(async () => {
    ({ app, sequelize } = await prepararApp());
    const { Categoria } = require('../models');
    equipe = await criarUsuario('equipe');
    cliente = await criarUsuario('cliente');
    idCategoria = (await Categoria.create({ nome: 'Higiene Home', slug: 'higiene-home' })).id_categoria;
});

after(async () => {
    await sequelize.close();
});

describe('POST /cms/imagens', () => {
    test('equipe envia JPG/PNG/WEBP e recebe { url } do próprio upload, gravado em UPLOADS_DIR', async () => {
        const resposta = await enviarImagem().expect(201);
        assert.match(resposta.body.url, /^\/arquivos\/uploads\/[0-9a-f-]{36}\.png$/);
        assert.ok(fs.existsSync(arquivoDe(resposta.body.url)));
    });

    test('recusa GIF, arquivo maior que 2 MB, assinatura falsa e envio sem arquivo', async () => {
        const gif = await enviarImagem(GIF, 'a.gif', 'image/gif').expect(422);
        assert.match(gif.body.mensagem, /JPG, PNG ou WEBP/);
        const grande = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]);
        const pesada = await enviarImagem(grande).expect(422);
        assert.match(pesada.body.mensagem, /2 MB/);
        await enviarImagem(Buffer.from('<script>alert(1)</script> não é imagem'), 'x.png', 'image/png').expect(400);
        const vazio = await api('post', '/cms/imagens', equipe.auth).expect(422);
        assert.equal(vazio.body.codigo, 'VALIDACAO');
    });

    test('visitante 401 e cliente 403 (nada é gravado)', async () => {
        const antes = fs.readdirSync(config.uploads.dir).length;
        await enviarImagem(PNG, 'a.png', 'image/png', null).expect(401);
        await enviarImagem(PNG, 'a.png', 'image/png', cliente.auth).expect(403);
        assert.equal(fs.readdirSync(config.uploads.dir).length, antes);
    });
});

describe('PUT /cms/blocos/home.*', () => {
    test('home.abertura completo: textos, botão com destino (formato dos banners) e até 3 imagens', async () => {
        const imagens = [];
        for (let i = 0; i < 3; i += 1) imagens.push((await enviarImagem().expect(201)).body.url);
        const resposta = await salvar('home.abertura', {
            conteudo: {
                titulo: '  Distribuidora para o seu negócio  ', subtitulo: 'Higiene, beleza e saúde\ncom entrega na região.',
                botao_texto: 'Ver produtos', botao_destino: { tipo_destino: 'categoria', id_destino: idCategoria }, imagens
            }
        }).expect(200);
        const { conteudo } = resposta.body.bloco;
        assert.equal(conteudo.titulo, 'Distribuidora para o seu negócio');
        assert.deepEqual(conteudo.botao_destino, { tipo: 'categoria', id: idCategoria, link: '/categoria/higiene-home' });
        assert.deepEqual(conteudo.imagens, imagens);

        const lista = await publico();
        assert.deepEqual(lista.map((bloco) => bloco.chave), ['home.abertura']);
        assert.deepEqual(lista[0].conteudo, conteudo);
        const um = await api('get', '/cms/blocos/home.abertura').expect(200);
        assert.deepEqual(um.body.bloco.conteudo, conteudo);
    });

    test('home.faixa e home.beneficios', async () => {
        const faixa = await salvar('home.faixa', { conteudo: { titulo: 'Entrega em até 48 h', imagens: [] } }).expect(200);
        assert.deepEqual(faixa.body.bloco.conteudo, { titulo: 'Entrega em até 48 h', imagens: [] });
        const itens = [{ titulo: 'Entrega rápida', texto: 'Na sua loja em até 2 dias úteis.' }, { titulo: 'Atendimento', texto: null }, { titulo: 'Marcas líderes' }];
        const beneficios = await salvar('home.beneficios', { conteudo: { itens } }).expect(200);
        assert.deepEqual(beneficios.body.bloco.conteudo.itens.map((item) => [item.titulo, item.texto]),
            [['Entrega rápida', 'Na sua loja em até 2 dias úteis.'], ['Atendimento', null], ['Marcas líderes', null]]);
    });

    test('limites de tamanho por campo e de quantidade', async () => {
        const longo = (n) => 'a'.repeat(n);
        assert.deepEqual(campos(await salvar('home.abertura', { conteudo: { titulo: longo(91) } }).expect(422)), ['conteudo.titulo']);
        await salvar('home.abertura', { conteudo: { titulo: longo(90), subtitulo: longo(220) } }).expect(200);
        assert.deepEqual(campos(await salvar('home.abertura', { conteudo: { titulo: 'Ok', subtitulo: longo(221) } }).expect(422)), ['conteudo.subtitulo']);
        const botao = await salvar('home.abertura', { conteudo: { titulo: 'Ok', botao_texto: longo(31), botao_destino: { tipo_destino: 'link', link: '/produtos' } } }).expect(422);
        assert.deepEqual(campos(botao), ['conteudo.botao_texto']);
        assert.deepEqual(campos(await salvar('home.faixa', { conteudo: { titulo: longo(91) } }).expect(422)), ['conteudo.titulo']);
        const muitos = await salvar('home.beneficios', { conteudo: { itens: [1, 2, 3, 4].map((n) => ({ titulo: `B${n}` })) } }).expect(422);
        assert.deepEqual(campos(muitos), ['conteudo.itens']);
        const itemLongo = await salvar('home.beneficios', { conteudo: { itens: [{ titulo: longo(41), texto: longo(121) }] } }).expect(422);
        assert.deepEqual(campos(itemLongo), ['conteudo.itens[0].titulo', 'conteudo.itens[0].texto']);
        await salvar('home.beneficios', { conteudo: { itens: [] } }).expect(422);
        const url = (await enviarImagem().expect(201)).body.url;
        const quatro = await salvar('home.faixa', { conteudo: { titulo: 'Ok', imagens: [url, url, url, url] } }).expect(422);
        assert.match(quatro.body.mensagem, /No máximo 3 imagens/);
    });

    test('obrigatórios, campos desconhecidos, tipos errados e chave desconhecida', async () => {
        assert.deepEqual(campos(await salvar('home.abertura', { conteudo: {} }).expect(422)), ['conteudo.titulo']);
        await salvar('home.abertura', { conteudo: 'texto solto' }).expect(422);
        await salvar('home.abertura', {}).expect(422);
        assert.ok(campos(await salvar('home.abertura', { conteudo: { titulo: 'Ok', cor: 'azul' } }).expect(422)).includes('conteudo.cor'));
        assert.ok(campos(await salvar('home.abertura', { conteudo: { titulo: 'Ok' }, extra: 1 }).expect(422)).includes('extra'));
        assert.deepEqual(campos(await salvar('home.abertura', { conteudo: { titulo: 123 } }).expect(422)), ['conteudo.titulo']);
        await salvar('home.abertura', { conteudo: { titulo: 'Ok' }, ativo: 'sim' }).expect(422);
        const chave = await salvar('home.rodape', { conteudo: { titulo: 'Ok' } }).expect(422);
        assert.match(chave.body.mensagem, /home\.abertura, home\.faixa, home\.beneficios/);
        // Título de uma linha só.
        assert.deepEqual(campos(await salvar('home.faixa', { conteudo: { titulo: 'Linha 1\nLinha 2' } }).expect(422)), ['conteudo.titulo']);
    });

    test('HTML no texto é recusado (título, subtítulo, botão e benefícios), sem gravar nada', async () => {
        const antes = (await api('get', '/cms/blocos/home.abertura').expect(200)).body.bloco.conteudo;
        for (const conteudo of [
            { titulo: '<b>Oferta</b>' },
            { titulo: 'Ok', subtitulo: '<script>alert(1)</script>' },
            { titulo: 'Ok', subtitulo: 'imagem <img src=x onerror=alert(1)>' },
            { titulo: 'Ok', botao_texto: 'Clique >', botao_destino: { tipo_destino: 'link', link: '/produtos' } }
        ]) {
            const resposta = await salvar('home.abertura', { conteudo }).expect(422);
            assert.match(resposta.body.mensagem, /sem HTML/);
        }
        const beneficio = await salvar('home.beneficios', { conteudo: { itens: [{ titulo: 'Ok', texto: '<a href="x">link</a>' }] } }).expect(422);
        assert.deepEqual(campos(beneficio), ['conteudo.itens[0].texto']);
        assert.deepEqual((await api('get', '/cms/blocos/home.abertura').expect(200)).body.bloco.conteudo, antes);
    });

    test('botão: destino validado como nos banners e texto/destino sempre juntos', async () => {
        const inexistente = await salvar('home.abertura', { conteudo: { titulo: 'Ok', botao_texto: 'Ver', botao_destino: { tipo_destino: 'produto', id_destino: 999999 } } }).expect(422);
        assert.deepEqual(campos(inexistente), ['conteudo.botao_destino.id_destino']);
        const linkRuim = await salvar('home.abertura', { conteudo: { titulo: 'Ok', botao_texto: 'Ver', botao_destino: { tipo_destino: 'link', link: 'javascript:alert(1)' } } }).expect(422);
        assert.deepEqual(campos(linkRuim), ['conteudo.botao_destino.link']);
        const tipoRuim = await salvar('home.abertura', { conteudo: { titulo: 'Ok', botao_texto: 'Ver', botao_destino: { tipo_destino: 'pagina' } } }).expect(422);
        assert.deepEqual(campos(tipoRuim), ['conteudo.botao_destino.tipo_destino']);
        assert.deepEqual(campos(await salvar('home.abertura', { conteudo: { titulo: 'Ok', botao_texto: 'Ver' } }).expect(422)), ['conteudo.botao_destino']);
        assert.deepEqual(campos(await salvar('home.abertura', { conteudo: { titulo: 'Ok', botao_destino: { tipo_destino: 'link', link: '/produtos' } } }).expect(422)), ['conteudo.botao_texto']);
        const semBotao = await salvar('home.abertura', { conteudo: { titulo: 'Ok' } }).expect(200);
        assert.deepEqual(semBotao.body.bloco.conteudo.botao_destino, { tipo: 'nenhum', id: null, link: null });
        const link = await salvar('home.abertura', { conteudo: { titulo: 'Ok', botao_texto: 'Fale conosco', botao_destino: { tipo_destino: 'link', link: 'https://wa.me/5519999999999' } } }).expect(200);
        assert.deepEqual(link.body.bloco.conteudo.botao_destino, { tipo: 'link', id: null, link: 'https://wa.me/5519999999999' });
    });

    test('imagens: só URLs do próprio upload (nada de links externos, caminhos forjados ou arquivo inexistente)', async () => {
        for (const url of [
            'https://exemplo.com/foto.png',
            '/arquivos/uploads/../../etc/passwd',
            '/arquivos/uploads/foto.png',
            '/arquivos/uploads/00000000-0000-0000-0000-000000000000.png',
            'javascript:alert(1)',
            42
        ]) {
            const resposta = await salvar('home.faixa', { conteudo: { titulo: 'Ok', imagens: [url] } }).expect(422);
            assert.deepEqual(campos(resposta), ['conteudo.imagens[0]'], String(url));
        }
        await salvar('home.faixa', { conteudo: { titulo: 'Ok', imagens: 'https://exemplo.com/a.png' } }).expect(422);
        const url = (await enviarImagem().expect(201)).body.url;
        assert.deepEqual(campos(await salvar('home.faixa', { conteudo: { titulo: 'Ok', imagens: [url, url] } }).expect(422)), ['conteudo.imagens[1]']);
    });

    test('imagem que sai do bloco é apagada do disco, a não ser que outro bloco ainda use', async () => {
        const [a, b] = [(await enviarImagem().expect(201)).body.url, (await enviarImagem().expect(201)).body.url];
        await salvar('home.faixa', { conteudo: { titulo: 'Faixa', imagens: [a, b] } }).expect(200);
        await salvar('home.abertura', { conteudo: { titulo: 'Abertura', imagens: [b] } }).expect(200);
        await salvar('home.faixa', { conteudo: { titulo: 'Faixa', imagens: [] } }).expect(200);
        assert.equal(fs.existsSync(arquivoDe(a)), false, 'a saiu de todos os blocos');
        assert.equal(fs.existsSync(arquivoDe(b)), true, 'b continua na abertura');
        await api('delete', '/cms/blocos/home.abertura', equipe.auth).expect(200);
        assert.equal(fs.existsSync(arquivoDe(b)), false);
    });
});

describe('Permissões, lista pública, cache e auditoria', () => {
    test('visitante só lê; cliente não edita nem exclui', async () => {
        await salvar('home.faixa', { conteudo: { titulo: 'Oi' } }, null).expect(401);
        await salvar('home.faixa', { conteudo: { titulo: 'Oi' } }, cliente.auth).expect(403);
        await api('delete', '/cms/blocos/home.faixa', null).expect(401);
        await api('delete', '/cms/blocos/home.faixa', cliente.auth).expect(403);
        await api('patch', '/cms/blocos/home.faixa', cliente.auth).send({ ativo: false }).expect(403);
        await api('get', '/cms/blocos', cliente.auth).expect(200);
    });

    test('GET /cms/blocos público: só home.* ativos, sem blocos internos nem pop-up; a equipe vê todos', async () => {
        await api('put', '/cms/blocos/politica-interna', equipe.auth).send({ conteudo: 'Texto interno' }).expect(200);
        await salvar('home.faixa', { conteudo: { titulo: 'Faixa ativa' } }).expect(200);
        await salvar('home.beneficios', { conteudo: { itens: [{ titulo: 'Inativo' }] }, ativo: false }).expect(200);
        await api('put', '/cms/blocos/popup', equipe.auth).send({ titulo: 'Pop' }).expect(200);
        for (const auth of [null, cliente.auth]) {
            const resposta = await api('get', '/cms/blocos', auth).expect(200);
            assert.deepEqual(resposta.body.blocos.map((bloco) => bloco.chave), ['home.faixa']);
            assert.match(resposta.headers['cache-control'], /max-age=30/);
        }
        const daEquipe = await api('get', '/cms/blocos', equipe.auth).expect(200);
        assert.deepEqual(daEquipe.body.blocos.map((bloco) => bloco.chave).sort(), ['home.beneficios', 'home.faixa', 'politica-interna', 'popup']);
        assert.equal(daEquipe.headers['cache-control'], 'no-store');
        await api('get', '/cms/blocos/home.beneficios').expect(404);
    });

    test('cache curto: gravação fora da API só aparece depois de uma edição pela API (que invalida o cache)', async () => {
        const { BlocoCms } = require('../models');
        assert.equal((await publico()).find((bloco) => bloco.chave === 'home.faixa').conteudo.titulo, 'Faixa ativa');
        await BlocoCms.update({ dados: { titulo: 'Mudado direto no banco', imagens: [] } }, { where: { chave: 'home.faixa' } });
        assert.equal((await publico()).find((bloco) => bloco.chave === 'home.faixa').conteudo.titulo, 'Faixa ativa', 'resposta veio do cache');
        await salvar('home.faixa', { conteudo: { titulo: 'Editado pela tela' } }).expect(200);
        assert.equal((await publico()).find((bloco) => bloco.chave === 'home.faixa').conteudo.titulo, 'Editado pela tela');
        // Desligar (PATCH) e excluir também invalidam.
        await api('patch', '/cms/blocos/home.faixa', equipe.auth).send({ ativo: false }).expect(200);
        assert.deepEqual(await publico(), []);
        await api('patch', '/cms/blocos/home.faixa', equipe.auth).send({ ativo: true }).expect(200);
        assert.equal((await publico()).length, 1);
        await api('delete', '/cms/blocos/home.faixa', equipe.auth).expect(200);
        assert.deepEqual(await publico(), []);
    });

    test('auditoria bloco_cms ao salvar e excluir', async () => {
        const { Auditoria } = require('../models');
        await salvar('home.faixa', { conteudo: { titulo: 'Auditada' } }).expect(200);
        await api('delete', '/cms/blocos/home.faixa', equipe.auth).expect(200);
        const registros = await Auditoria.findAll({ where: { entidade: 'bloco_cms', id_entidade: 'home.faixa' }, order: [['id_auditoria', 'ASC']] });
        const acoes = registros.map((registro) => registro.acao);
        assert.ok(acoes.includes('bloco.salvar') && acoes.at(-1) === 'bloco.excluir', acoes.join(','));
        const ultimoSalvar = registros.filter((registro) => registro.acao === 'bloco.salvar').at(-1);
        assert.equal(JSON.stringify(ultimoSalvar.resumo).includes('Auditada'), true);
    });
});

describe('home.marcas', () => {
    const marcas = {};
    let fotoProdutoExterna;
    let fotoProdutoUpload;

    before(async () => {
        const { Marca, Produto } = require('../models');
        for (const [nome, slug, ativo] of [['Granado', 'granado', true], ['Palmolive', 'palmolive', true], ['Marca Inativa', 'marca-inativa', false]]) {
            marcas[slug] = (await Marca.create({ nome, slug, ativo })).id_marca;
        }
        for (let i = 1; i <= 12; i += 1) {
            marcas[`vitrine-${i}`] = (await Marca.create({ nome: `Vitrine ${i}`, slug: `vitrine-${i}` })).id_marca;
        }
        fotoProdutoExterna = 'https://cdn.exemplo.com/granado-sabonete.jpg';
        fotoProdutoUpload = (await enviarImagem().expect(201)).body.url;
        await Produto.create({ sku: 'HM-GRANADO', nome: 'Sabonete Granado', id_marca: marcas.granado, imagem_url: fotoProdutoExterna });
        await Produto.create({ sku: 'HM-GRANADO-2', nome: 'Talco Granado', id_marca: marcas.granado, imagem_url: fotoProdutoUpload });
    });

    const item = (extra = {}) => ({ marca_slug: 'granado', texto: 'Tradição desde 1870.', cor: 'verde', ...extra });

    test('salva na ordem enviada, com a marca resolvida; o público não vê itens desligados', async () => {
        const propria = (await enviarImagem().expect(201)).body.url;
        const itens = [
            item({ imagem: fotoProdutoExterna }),
            { marca_slug: 'palmolive', texto: null, cor: 'azul-escuro', imagem: propria, ativo: false },
            { marca_slug: 'vitrine-1', cor: 'grafite' }
        ];
        const resposta = await salvar('home.marcas', { conteudo: { itens } }).expect(200);
        const salvos = resposta.body.bloco.conteudo.itens;
        assert.deepEqual(salvos.map((i) => [i.marca_slug, i.cor, i.ativo, i.imagem]),
            [['granado', 'verde', true, fotoProdutoExterna], ['palmolive', 'azul-escuro', false, propria], ['vitrine-1', 'grafite', true, null]]);
        assert.deepEqual(salvos[0].marca, { id_marca: marcas.granado, nome: 'Granado', slug: 'granado', ativo: true });
        assert.equal(salvos[0].id_marca, undefined);

        const bloco = (await publico()).find((b) => b.chave === 'home.marcas');
        assert.deepEqual(bloco.conteudo.itens.map((i) => i.marca_slug), ['granado', 'vitrine-1']);
        assert.deepEqual(bloco.conteudo.itens[0].marca, { id_marca: marcas.granado, nome: 'Granado', slug: 'granado' });
        // Marca renomeada depois: a leitura mostra o nome e o slug atuais.
        await api('patch', `/marcas/${marcas['vitrine-1']}`, equipe.auth).send({ nome: 'Vitrine Um' }).expect(200);
        await salvar('home.faixa', { conteudo: { titulo: 'invalida o cache' } }).expect(200);
        const depois = (await publico()).find((b) => b.chave === 'home.marcas').conteudo.itens[1];
        assert.equal(depois.marca.nome, 'Vitrine Um');
        assert.equal(depois.marca_slug, depois.marca.slug);
    });

    test('até 12 itens', async () => {
        const doze = Array.from({ length: 12 }, (_, i) => ({ marca_slug: `vitrine-${i + 1}`, cor: 'roxo' }));
        await salvar('home.marcas', { conteudo: { itens: doze } }).expect(200);
        const treze = await salvar('home.marcas', { conteudo: { itens: [...doze, item()] } }).expect(422);
        assert.deepEqual(campos(treze), ['conteudo.itens']);
        await salvar('home.marcas', { conteudo: { itens: [] } }).expect(422);
        await salvar('home.marcas', { conteudo: {} }).expect(422);
    });

    test('cor: nome da lista (como antes) ou #RRGGBB (guardado em minúsculas)', async () => {
        const salvos = async () => (await api('get', '/cms/blocos/home.marcas', equipe.auth).expect(200)).body.bloco.conteudo.itens.map((i) => i.cor);
        await salvar('home.marcas', { conteudo: { itens: [item({ cor: 'azul-escuro' })] } }).expect(200);
        assert.deepEqual(await salvos(), ['azul-escuro']);
        await salvar('home.marcas', { conteudo: { itens: [item({ cor: '#1A2b3C' }), item({ marca_slug: 'palmolive', cor: '#ff0000' })] } }).expect(200);
        assert.deepEqual(await salvos(), ['#1a2b3c', '#ff0000']);
    });

    test('cor inválida: 400 "cor deve ser um dos nomes da lista ou um código #RRGGBB" (inclui #fff de 3 dígitos)', async () => {
        for (const cor of ['amarelo', 'Azul', '#fff', '#12345', '#1234567', '#gggggg', 'ff0000', ' #ff0000', undefined, null, 123]) {
            const resposta = await salvar('home.marcas', { conteudo: { itens: [item({ cor })] } }).expect(400);
            assert.equal(resposta.body.mensagem, 'cor deve ser um dos nomes da lista ou um código #RRGGBB', String(cor));
            assert.deepEqual(campos(resposta), ['conteudo.itens[0].cor'], String(cor));
        }
    });

    test('marca inexistente, inativa, repetida ou sem slug é recusada', async () => {
        assert.deepEqual(campos(await salvar('home.marcas', { conteudo: { itens: [item({ marca_slug: 'nao-existe' })] } }).expect(422)), ['conteudo.itens[0].marca_slug']);
        assert.deepEqual(campos(await salvar('home.marcas', { conteudo: { itens: [item({ marca_slug: 'marca-inativa' })] } }).expect(422)), ['conteudo.itens[0].marca_slug']);
        assert.deepEqual(campos(await salvar('home.marcas', { conteudo: { itens: [item(), item()] } }).expect(422)), ['conteudo.itens[1].marca_slug']);
        assert.deepEqual(campos(await salvar('home.marcas', { conteudo: { itens: [item({ marca_slug: undefined })] } }).expect(422)), ['conteudo.itens[0].marca_slug']);
    });

    test('texto puro até 140, ativo booleano e campos desconhecidos', async () => {
        assert.deepEqual(campos(await salvar('home.marcas', { conteudo: { itens: [item({ texto: 'a'.repeat(141) })] } }).expect(422)), ['conteudo.itens[0].texto']);
        await salvar('home.marcas', { conteudo: { itens: [item({ texto: 'a'.repeat(140) })] } }).expect(200);
        const html = await salvar('home.marcas', { conteudo: { itens: [item({ texto: '<b>Granado</b>' })] } }).expect(422);
        assert.match(html.body.mensagem, /sem HTML/);
        assert.deepEqual(campos(await salvar('home.marcas', { conteudo: { itens: [item({ ativo: 'sim' })] } }).expect(422)), ['conteudo.itens[0].ativo']);
        assert.deepEqual(campos(await salvar('home.marcas', { conteudo: { itens: [item({ link: '/x' })] } }).expect(422)), ['conteudo.itens[0].link']);
    });

    test('imagem: upload próprio ou foto de produto da própria marca; foto de outra marca ou link externo é recusado', async () => {
        await salvar('home.marcas', { conteudo: { itens: [item({ imagem: fotoProdutoUpload })] } }).expect(200);
        const outraMarca = await salvar('home.marcas', { conteudo: { itens: [item({ marca_slug: 'palmolive', imagem: fotoProdutoExterna })] } }).expect(422);
        assert.deepEqual(campos(outraMarca), ['conteudo.itens[0].imagem']);
        const externa = await salvar('home.marcas', { conteudo: { itens: [item({ imagem: 'https://exemplo.com/logo.png' })] } }).expect(422);
        assert.deepEqual(campos(externa), ['conteudo.itens[0].imagem']);
    });

    test('a foto de produto usada no bloco nunca é apagada ao trocar ou excluir o bloco', async () => {
        await salvar('home.marcas', { conteudo: { itens: [item({ imagem: fotoProdutoUpload })] } }).expect(200);
        await salvar('home.marcas', { conteudo: { itens: [item()] } }).expect(200);
        assert.equal(fs.existsSync(arquivoDe(fotoProdutoUpload)), true);
        const propria = (await enviarImagem().expect(201)).body.url;
        await salvar('home.marcas', { conteudo: { itens: [item({ imagem: propria })] } }).expect(200);
        await api('delete', '/cms/blocos/home.marcas', equipe.auth).expect(200);
        assert.equal(fs.existsSync(arquivoDe(propria)), false, 'a imagem própria sai do disco');
        assert.equal(fs.existsSync(arquivoDe(fotoProdutoUpload)), true);
    });

    test('cliente e visitante não editam home.marcas', async () => {
        await salvar('home.marcas', { conteudo: { itens: [item()] } }, null).expect(401);
        await salvar('home.marcas', { conteudo: { itens: [item()] } }, cliente.auth).expect(403);
    });
});
