// Permissão de exclusão (usuarios.pode_excluir, migration 035) e confirmação com a senha de login em toda exclusão:
// banners, campanhas, blocos do CMS, mapas do ERP, notas de cliente, foto de produto e exclusão definitiva de produto.
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const request = require('supertest');
const { prepararApp, criarUsuario, config, SENHA_TESTE, confirmar } = require('./ajuda');
const { aplicarMigracoes, abrirConexao } = require('../db/migracoes');

let app;
let sequelize;
let m;
let gestor;
let equipe;
let semPermissao;
let cliente;

const api = (metodo, url, usuario) => {
    const req = request(app)[metodo](`/api/v1${url}`);
    return usuario ? req.set('Authorization', usuario.auth) : req;
};

before(async () => {
    ({ app, sequelize } = await prepararApp());
    m = require('../models');
    gestor = await criarUsuario('equipe', { pode_gerenciar_equipe: true });
    equipe = await criarUsuario('equipe');
    semPermissao = await criarUsuario('equipe', { pode_excluir: false });
    cliente = await criarUsuario('cliente', { telefone: '11988887777' });
});

after(async () => {
    await sequelize.close();
});

// Foto gravada na pasta de uploads, como o upload faria.
function fotoNoServidor() {
    fs.mkdirSync(config.uploads.dir, { recursive: true });
    const nome = `${crypto.randomUUID()}.webp`;
    fs.writeFileSync(path.join(config.uploads.dir, nome), 'RIFF....WEBP');
    return { url: `/arquivos/uploads/${nome}`, arquivo: path.join(config.uploads.dir, nome) };
}

describe('migration 035 com usuários que já existem', () => {
    test('pode_excluir: TRUE para quem gerencia a equipe, FALSE para o resto; cliente nunca pode ter', async () => {
        const nome = 'mantiqueira_pode_excluir_test';
        const conexao = await abrirConexao();
        try {
            await conexao.query(`DROP DATABASE IF EXISTS \`${nome}\``);
            await aplicarMigracoes({ nomeBanco: nome, ateVersao: '034' });
            await conexao.query(`USE \`${nome}\``);
            await conexao.query(`INSERT INTO usuarios (id_usuario, nome, email, senha, tipo, pode_gerenciar_equipe) VALUES
                (1, 'Admin', 'a@x.com', 'h', 'equipe', TRUE), (2, 'Func', 'b@x.com', 'h', 'equipe', FALSE),
                (3, 'Admin inativo', 'c@x.com', 'h', 'equipe', TRUE)`);
            await conexao.query("INSERT INTO usuarios (id_usuario, nome, email, senha, tipo, cnpj) VALUES (4, 'Cliente', 'd@x.com', 'h', 'cliente', '11222333000181')");
            const mensagens = [];
            await aplicarMigracoes({ nomeBanco: nome, log: (mensagem) => mensagens.push(mensagem) });
            const [linhas] = await conexao.query('SELECT id_usuario, pode_excluir FROM usuarios ORDER BY id_usuario');
            assert.deepEqual(linhas.map((l) => Boolean(l.pode_excluir)), [true, false, true, false]);
            assert.ok(mensagens.some((mensagem) => mensagem.includes('pode_excluir: 2 usuário(s)')), mensagens.join(' | '));
            await assert.rejects(conexao.query('UPDATE usuarios SET pode_excluir = TRUE WHERE id_usuario = 4'), /ck_usuarios_pode_excluir_equipe/);
        } finally {
            await conexao.query(`DROP DATABASE IF EXISTS \`${nome}\``);
            await conexao.end();
        }
    });
});

describe('tela Equipe: conceder e retirar pode_excluir', () => {
    test('login e /auth/me trazem pode_excluir', async () => {
        const senha = await require('bcrypt').hash('SenhaDoLogin123', 4);
        await m.Usuario.create({ nome: 'Login', email: 'login.excluir@teste.com', senha, tipo: 'equipe', pode_excluir: true });
        const login = await request(app).post('/api/v1/auth/login').send({ identificador: 'login.excluir@teste.com', senha: 'SenhaDoLogin123' }).expect(200);
        assert.equal(login.body.usuario.pode_excluir, true);
        assert.equal((await api('get', '/auth/me', semPermissao).expect(200)).body.pode_excluir, false);
    });

    test('só quem gerencia a equipe concede/retira (PATCH /admin/usuarios/:id), com auditoria', async () => {
        const alvo = await criarUsuario('equipe', { pode_excluir: false });
        await api('patch', `/admin/usuarios/${alvo.usuario.id_usuario}`, equipe).send({ pode_excluir: true }).expect(403);
        const resposta = await api('patch', `/admin/usuarios/${alvo.usuario.id_usuario}`, gestor).send({ pode_excluir: true }).expect(200);
        assert.equal(resposta.body.usuario.pode_excluir, true);
        const auditoria = await m.Auditoria.findOne({ where: { acao: 'equipe.editar', id_entidade: String(alvo.usuario.id_usuario) }, order: [['id_auditoria', 'DESC']] });
        assert.deepEqual(auditoria.resumo.alteracoes.pode_excluir, { antes: false, depois: true });
        const invalido = await api('patch', `/admin/usuarios/${alvo.usuario.id_usuario}`, gestor).send({ pode_excluir: 'sim' }).expect(422);
        assert.equal(invalido.body.detalhes[0].campo, 'pode_excluir');
        // Cliente não recebe a permissão.
        await api('patch', `/admin/usuarios/${cliente.usuario.id_usuario}`, gestor).send({ pode_excluir: true }).expect(422);
        const lista = await api('get', '/admin/usuarios?tipo=equipe&limite=200', gestor).expect(200);
        assert.equal(lista.body.usuarios.find((u) => u.id_usuario === alvo.usuario.id_usuario).pode_excluir, true);
        await api('patch', `/admin/usuarios/${alvo.usuario.id_usuario}`, gestor).send({ pode_excluir: false }).expect(200);
    });

    test('a permissão de excluir não sai do último usuário ativo que a tem (nem de si mesmo)', async () => {
        // Deixa só o gestor com pode_excluir entre os ativos.
        const outros = await m.Usuario.findAll({ where: { tipo: 'equipe', ativo: true, pode_excluir: true } });
        const ids = outros.map((u) => u.id_usuario).filter((id) => id !== gestor.usuario.id_usuario);
        await m.Usuario.update({ pode_excluir: false }, { where: { id_usuario: ids } });
        try {
            const recusa = await api('patch', `/admin/usuarios/${gestor.usuario.id_usuario}`, gestor).send({ pode_excluir: false }).expect(409);
            assert.deepEqual([recusa.body.codigo, recusa.body.mensagem],
                ['OPERACAO_NAO_PERMITIDA', 'Este é o último usuário ativo que pode excluir. Dê essa permissão a outra pessoa antes.']);
            assert.equal((await m.Usuario.findByPk(gestor.usuario.id_usuario)).pode_excluir, true);
            // Com outra pessoa ativa com a permissão, pode retirar de si mesmo.
            const outra = await criarUsuario('equipe');
            await api('patch', `/admin/usuarios/${gestor.usuario.id_usuario}`, gestor).send({ pode_excluir: false }).expect(200);
            await api('patch', `/admin/usuarios/${gestor.usuario.id_usuario}`, gestor).send({ pode_excluir: true }).expect(200);
            await outra.usuario.update({ ativo: false });
        } finally {
            await m.Usuario.update({ pode_excluir: true }, { where: { id_usuario: ids } });
        }
    });
});

describe('toda exclusão pede a permissão e a senha', () => {
    // Cada caso cria o que vai ser excluído e diz como conferir que continua lá.
    const casos = [
        ['banner', async () => {
            const banner = await m.Banner.create({ titulo: 'Banner a excluir', imagem_url: '/img/b.webp', ordem: 9 });
            return { url: `/cms/${banner.id_banner}`, existe: async () => Boolean(await m.Banner.findByPk(banner.id_banner)), acao: 'banner.excluir' };
        }],
        ['campanha', async () => {
            const campanha = await m.Campanha.create({ titulo: 'Campanha a excluir', slug: `campanha-${crypto.randomUUID()}`, inicio_em: new Date(Date.now() - 864e5), fim_em: new Date(Date.now() - 36e5) });
            return { url: `/campanhas/${campanha.id_campanha}`, existe: async () => Boolean(await m.Campanha.findByPk(campanha.id_campanha)), acao: 'campanha.excluir' };
        }],
        ['bloco do CMS', async () => {
            await api('put', '/cms/blocos/bloco-a-excluir', equipe).send({ titulo: 'Bloco', conteudo: 'Texto do bloco.' }).expect(200);
            return { url: '/cms/blocos/bloco-a-excluir', existe: async () => Boolean(await m.BlocoCms.findOne({ where: { chave: 'bloco-a-excluir' } })) };
        }],
        ['mapa de categoria do ERP', async () => {
            const categoria = await m.Categoria.create({ nome: `Categoria ${crypto.randomUUID()}`, slug: `categoria-${crypto.randomUUID()}` });
            const criado = await api('post', '/mapas/categorias-erp', equipe)
                .send({ nome_erp: `CAT ERP ${crypto.randomUUID()}`, id_categoria: categoria.id_categoria }).expect(201);
            return { url: `/mapas/categorias-erp/${criado.body.id}`, existe: async () => Boolean(await m.MapaCategoriaErp.findByPk(criado.body.id)), acao: 'mapa_erp.categoria.excluir' };
        }],
        ['mapa de fabricante', async () => {
            const criado = await api('post', '/mapas/fabricantes', equipe).send({ nome_erp: `FAB ${crypto.randomUUID()}`, nome_marca_nova: `Marca ${crypto.randomUUID()}` }).expect(201);
            return { url: `/mapas/fabricantes/${criado.body.id}`, existe: async () => Boolean(await m.MapaFabricante.findByPk(criado.body.id)) };
        }],
        ['regra de marca', async () => {
            const marca = await m.Marca.create({ nome: `Marca Regra ${crypto.randomUUID()}`, slug: `marca-regra-${crypto.randomUUID()}` });
            const criado = await api('post', '/mapas/marcas-nome', equipe).send({ palavra: `PALAVRA${Date.now()}`, id_marca: marca.id_marca }).expect(201);
            return { url: `/mapas/marcas-nome/${criado.body.id}`, existe: async () => Boolean(await m.MapaMarcaNome.findByPk(criado.body.id)), acao: 'mapa_erp.marca_nome.excluir' };
        }],
        ['abreviação', async () => {
            const criado = await api('post', '/mapas/abreviacoes', equipe).send({ palavra: `ZQ${Date.now()}.`, expansao: 'Zq', tipo: 'expandir' }).expect(201);
            return { url: `/mapas/abreviacoes/${criado.body.id}`, existe: async () => Boolean(await m.Abreviacao.findByPk(criado.body.id)), acao: 'mapa_erp.abreviacao.excluir' };
        }],
        ['nota de cliente', async () => {
            const criada = await api('post', `/clientes/${cliente.usuario.id_usuario}/notas`, equipe).send({ texto: 'Nota a excluir' }).expect(201);
            const id = criada.body.nota.id_nota;
            return { url: `/clientes/${cliente.usuario.id_usuario}/notas/${id}`, existe: async () => Boolean(await m.NotaCliente.findByPk(id)), acao: 'nota_cliente.excluir' };
        }],
        ['foto de produto', async () => {
            const foto = fotoNoServidor();
            const produto = await m.Produto.create({ sku: `FOTO-${crypto.randomUUID().slice(0, 8)}`, nome: 'Produto com foto', imagem_url: foto.url });
            return { url: `/produtos/${produto.id_produto}/imagem`, existe: async () => Boolean((await produto.reload()).imagem_url), acao: 'produto.excluir_foto' };
        }],
        ['categoria', async () => {
            const categoria = await m.Categoria.create({ nome: `Cat Excluir ${crypto.randomUUID()}`, slug: `cat-excluir-${crypto.randomUUID()}` });
            return { url: `/categorias/${categoria.id_categoria}`, existe: async () => Boolean(await m.Categoria.findByPk(categoria.id_categoria)), acao: 'categoria.excluir' };
        }],
        ['subcategoria', async () => {
            const pai = await m.Categoria.create({ nome: `Pai ${crypto.randomUUID()}`, slug: `pai-${crypto.randomUUID()}` });
            const sub = await m.Categoria.create({ nome: `Sub ${crypto.randomUUID()}`, slug: `sub-${crypto.randomUUID()}`, id_pai: pai.id_categoria });
            return { url: `/categorias/${sub.id_categoria}`, existe: async () => Boolean(await m.Categoria.findByPk(sub.id_categoria)), acao: 'subcategoria.excluir' };
        }],
        ['marca', async () => {
            const marca = await m.Marca.create({ nome: `Marca Excluir ${crypto.randomUUID()}`, slug: `marca-excluir-${crypto.randomUUID()}` });
            return { url: `/marcas/${marca.id_marca}`, existe: async () => Boolean(await m.Marca.findByPk(marca.id_marca)), acao: 'marca.excluir' };
        }],
        ['produto (definitivo)', async () => {
            const produto = await m.Produto.create({ sku: `DEF-${crypto.randomUUID().slice(0, 8)}`, nome: 'Produto sem pedidos' });
            return { url: `/produtos/${produto.id_produto}/definitivo`, existe: async () => Boolean(await m.Produto.findByPk(produto.id_produto)), acao: 'produto.excluir_definitivo' };
        }]
    ];

    for (const [nome, preparar] of casos) {
        test(`${nome}: 403 sem permissão, 401 sem senha ou com senha errada; com os dois, exclui e audita sem a senha`, async () => {
            const alvo = await preparar();
            const negado = await api('delete', alvo.url, semPermissao).set(...confirmar()).expect(403);
            assert.equal(negado.body.codigo, 'SEM_PERMISSAO_EXCLUIR');
            assert.match(negado.body.mensagem, /não tem permissão para excluir/);
            const semSenha = await api('delete', alvo.url, equipe).expect(401);
            assert.deepEqual([semSenha.body.codigo, semSenha.body.mensagem], ['SENHA_CONFIRMACAO_INVALIDA', 'Para excluir, confirme com a sua senha de login.']);
            const errada = await api('delete', alvo.url, equipe).send({ senha_confirmacao: 'errada' }).expect(401);
            assert.deepEqual([errada.body.codigo, errada.body.mensagem], ['SENHA_CONFIRMACAO_INVALIDA', 'Senha incorreta. A exclusão não foi feita.']);
            assert.ok(await alvo.existe(), 'nada foi excluído');
            // Senha certa no corpo (o cabeçalho X-Senha-Confirmacao também vale: usado nos demais testes).
            const ok = await api('delete', alvo.url, equipe).send({ senha_confirmacao: SENHA_TESTE });
            assert.ok([200, 204].includes(ok.status), `${ok.status} ${JSON.stringify(ok.body)}`);
            assert.equal(await alvo.existe(), false);
            if (alvo.acao) {
                const registro = await m.Auditoria.findOne({ where: { acao: alvo.acao }, order: [['id_auditoria', 'DESC']] });
                assert.ok(registro, alvo.acao);
                assert.equal(registro.id_usuario, equipe.usuario.id_usuario);
                assert.ok(!JSON.stringify(registro.resumo).includes(SENHA_TESTE), 'a senha nunca vai para a auditoria');
            }
        });
    }

    test('cabeçalho senha_confirmacao também é aceito; cliente e visitante continuam com 403 e 401 de sempre', async () => {
        const banner = await m.Banner.create({ titulo: 'Banner cabeçalho', imagem_url: '/img/c.webp', ordem: 10 });
        await api('delete', `/cms/${banner.id_banner}`, cliente).set(...confirmar()).expect(403);
        const visitante = await api('delete', `/cms/${banner.id_banner}`).set(...confirmar()).expect(401);
        assert.notEqual(visitante.body.codigo, 'SENHA_CONFIRMACAO_INVALIDA');
        await api('delete', `/cms/${banner.id_banner}`, equipe).set('senha_confirmacao', SENHA_TESTE).expect(200);
    });

    test('nota: pode_excluir da nota é false para quem não tem a permissão de excluir', async () => {
        await api('post', `/clientes/${cliente.usuario.id_usuario}/notas`, semPermissao).send({ texto: 'Minha nota' }).expect(201);
        const lista = await api('get', `/clientes/${cliente.usuario.id_usuario}/notas`, semPermissao).expect(200);
        assert.ok(lista.body.notas.length > 0 && lista.body.notas.every((n) => n.pode_excluir === false));
    });

    test('senha errada demais: 429 (mesmo limite do login); senha certa não conta e zera, mesmo se a exclusão der 404', async () => {
        const usuario = await criarUsuario('equipe');
        const url = '/cms/999999';
        // Senha certa + banner inexistente: 404, e não conta como tentativa.
        for (let i = 0; i < config.limites.login + 2; i += 1) await api('delete', url, usuario).set(...confirmar()).expect(404);
        for (let i = 0; i < config.limites.login - 1; i += 1) await api('delete', url, usuario).set(...confirmar('errada')).expect(401);
        // Uma certa zera o contador: cabem mais LOGIN_LIMITE erradas antes do bloqueio.
        await api('delete', url, usuario).set(...confirmar()).expect(404);
        for (let i = 0; i < config.limites.login; i += 1) await api('delete', url, usuario).set(...confirmar('errada')).expect(401);
        const bloqueado = await api('delete', url, usuario).set(...confirmar()).expect(429);
        assert.equal(bloqueado.body.codigo, 'MUITAS_TENTATIVAS');
        assert.match(bloqueado.body.mensagem, /senha errada/);
        // O limite é por usuário: os outros seguem.
        await api('delete', url, equipe).set(...confirmar()).expect(404);
    });
});

describe('produto: desativar, excluir de vez e excluir foto', () => {
    test('DELETE /produtos/:id continua só desativando, sem senha', async () => {
        const produto = await m.Produto.create({ sku: 'DESATIVAR-1', nome: 'Produto a desativar' });
        await api('delete', `/produtos/${produto.id_produto}`, semPermissao).expect(200);
        assert.equal((await produto.reload()).ativo, false);
    });

    test('definitivo: 409 se o produto tem pedidos; sem pedidos apaga produto, movimentações, favoritos e a foto', async () => {
        const comPedido = await m.Produto.create({ sku: 'COM-PEDIDO', nome: 'Produto pedido', quantidade_estoque: 100 });
        await m.Endereco.create({
            id_usuario: cliente.usuario.id_usuario, cep: '13870-000', logradouro: 'Rua A', numero: '1',
            bairro: 'Centro', cidade: 'São João da Boa Vista', estado: 'SP', principal: true
        });
        await api('post', '/pedidos', cliente).send({ itens: [{ id_produto: comPedido.id_produto, quantidade: 1 }] }).expect(201);
        const recusa = await api('delete', `/produtos/${comPedido.id_produto}/definitivo`, equipe).set(...confirmar()).expect(409);
        assert.equal(recusa.body.codigo, 'PRODUTO_TEM_PEDIDOS');
        assert.equal(recusa.body.mensagem, 'Este produto tem pedidos. Use desativar.');
        assert.ok(await m.Produto.findByPk(comPedido.id_produto));

        const foto = fotoNoServidor();
        const livre = await m.Produto.create({ sku: 'SEM-PEDIDO', nome: 'Produto nunca pedido', imagem_url: foto.url, quantidade_estoque: 0 });
        await api('patch', `/produtos/${livre.id_produto}/estoque`, equipe).send({ ajuste: 5, observacao: 'Entrada de teste' }).expect(200);
        assert.ok(await m.MovimentacaoEstoque.count({ where: { id_produto: livre.id_produto } }) > 0);
        await m.Favorito.create({ id_usuario: cliente.usuario.id_usuario, id_produto: livre.id_produto });
        const ok = await api('delete', `/produtos/${livre.id_produto}/definitivo`, equipe).set(...confirmar()).expect(200);
        assert.deepEqual(ok.body, { mensagem: 'Produto excluído definitivamente.', id_produto: livre.id_produto });
        assert.equal(await m.Produto.findByPk(livre.id_produto), null);
        assert.equal(await m.MovimentacaoEstoque.count({ where: { id_produto: livre.id_produto } }), 0);
        assert.equal(await m.Favorito.count({ where: { id_produto: livre.id_produto } }), 0);
        assert.equal(fs.existsSync(foto.arquivo), false, 'a foto do servidor foi apagada');
        const auditoria = await m.Auditoria.findOne({ where: { acao: 'produto.excluir_definitivo', id_entidade: String(livre.id_produto) } });
        assert.equal(auditoria.resumo.antes.sku, 'SEM-PEDIDO');
        await api('delete', `/produtos/${livre.id_produto}/definitivo`, equipe).set(...confirmar()).expect(404);
        // O carrinho do cliente com o produto apagado continua abrindo.
        await api('get', '/carrinho', cliente).expect(200);
    });

    test('foto: DELETE /produtos/:id/imagem tira a foto e apaga o arquivo; editar outros campos não mexe na foto', async () => {
        const foto = fotoNoServidor();
        const produto = await m.Produto.create({ sku: 'FOTO-PUT', nome: 'Produto foto', imagem_url: foto.url });
        // Contrato atual do PATCH mantido: editar outros campos não mexe na foto.
        await api('patch', `/produtos/${produto.id_produto}`, equipe).send({ nome: 'Produto foto editado' }).expect(200);
        assert.equal((await produto.reload()).imagem_url, foto.url);

        const resposta = await api('delete', `/produtos/${produto.id_produto}/imagem`, equipe).set(...confirmar()).expect(200);
        assert.deepEqual([resposta.body.produto.imagem_url, resposta.body.produto.sem_foto], [null, true]);
        assert.equal(fs.existsSync(foto.arquivo), false);
        await api('delete', `/produtos/${produto.id_produto}/imagem`, equipe).set(...confirmar()).expect(404);
        // Produto sem foto: PATCH com imagem_url null não é exclusão e segue sem senha.
        await api('patch', `/produtos/${produto.id_produto}`, equipe).send({ imagem_url: null }).expect(200);
    });

    test('PATCH/PUT que tira a foto pede pode_excluir + senha; trocar a foto ou editar outros campos segue livre', async () => {
        const foto = fotoNoServidor();
        const produto = await m.Produto.create({ sku: 'FOTO-PATCH', nome: 'Produto foto patch', imagem_url: foto.url });
        const url = `/produtos/${produto.id_produto}`;
        for (const vazia of [null, '']) {
            assert.equal((await api('patch', url, semPermissao).send({ imagem_url: vazia }).expect(403)).body.codigo, 'SEM_PERMISSAO_EXCLUIR');
            assert.equal((await api('patch', url, equipe).send({ imagem_url: vazia }).expect(401)).body.codigo, 'SENHA_CONFIRMACAO_INVALIDA');
            await api('patch', url, equipe).send({ imagem_url: vazia, senha_confirmacao: 'errada' }).expect(401);
        }
        // Corpo inválido: o 422 de sempre vem antes da senha.
        await api('put', url, equipe).send({ nome: 'Sem SKU' }).expect(422);
        await api('patch', url, equipe).send({ imagem_url: null, preco: 'abc' }).expect(422);
        // PUT sem imagem_url zera a foto (contrato do PUT): também é exclusão.
        await api('put', url, equipe).send({ sku: 'FOTO-PATCH', nome: 'Produto foto put' }).expect(401);
        assert.equal((await produto.reload()).imagem_url, foto.url, 'nada mudou sem a senha');

        // Livre: editar outros campos (mesmo mandando senha_confirmacao, que é ignorada) e trocar a foto por outra.
        await api('patch', url, semPermissao).send({ nome: 'Só o nome', senha_confirmacao: 'qualquer' }).expect(200);
        await api('put', url, semPermissao).send({ sku: 'FOTO-PATCH', nome: 'Put com foto', imagem_url: foto.url }).expect(200);
        const outra = fotoNoServidor();
        await api('patch', url, semPermissao).send({ imagem_url: outra.url }).expect(200);
        assert.equal((await produto.reload()).imagem_url, outra.url);

        // Com a permissão e a senha: tira a foto, apaga o arquivo e audita (produto.editar com imagem_url).
        const ok = await api('patch', url, equipe).send({ imagem_url: null, senha_confirmacao: SENHA_TESTE }).expect(200);
        assert.equal(ok.body.produto.sem_foto, true);
        assert.equal(fs.existsSync(outra.arquivo), false);
        const auditoria = await m.Auditoria.findOne({ where: { acao: 'produto.editar', id_entidade: String(produto.id_produto) }, order: [['id_auditoria', 'DESC']] });
        assert.deepEqual(auditoria.resumo.alteracoes.imagem_url, { antes: outra.url, depois: null });
        assert.ok(!JSON.stringify(auditoria.resumo).includes(SENHA_TESTE));

        // PUT sem imagem_url num produto com foto, com a senha no cabeçalho.
        const terceira = fotoNoServidor();
        await produto.update({ imagem_url: terceira.url });
        await api('put', url, equipe).set(...confirmar()).send({ sku: 'FOTO-PATCH', nome: 'Put sem foto' }).expect(200);
        assert.equal((await produto.reload()).imagem_url, null);
    });
});
