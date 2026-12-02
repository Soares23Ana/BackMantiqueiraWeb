const { Op } = require('sequelize');
const sequelize = require('../db/conn');
const { Banner, BlocoCms } = require('../models');
const { removerArquivo, removerUploadPorUrl, urlDoUpload } = require('../lib/uploads');
const { ErroApi } = require('../lib/erros');
const { ehEquipe } = require('../lib/perfis');
const { gerarSlug } = require('../lib/texto');
const { lerDataHora } = require('../lib/datas');
const { validarDestino, resolverDestinos } = require('../servicos/destinos');
const { registrarAuditoria, instantaneo } = require('../servicos/auditoria');
const paginaInicial = require('../servicos/paginaInicial');

const CAMPOS_BANNER = ['titulo', 'tipo_destino', 'id_destino', 'link', 'imagem_url', 'ordem', 'ativo', 'inicio_em', 'fim_em'];
// Bloco de conteúdo na trilha: o pop-up traz também imagem, destino e janela (guardados em "dados").
const snapBloco = (bloco) => (bloco ? { titulo: bloco.titulo, conteudo: bloco.conteudo, ativo: bloco.ativo, ...(bloco.dados || {}) } : null);
const auditoriaBloco = (chave) => (chave === 'popup' ? { entidade: 'popup', prefixo: 'popup' } : { entidade: 'bloco_cms', prefixo: 'bloco' });

// Só apaga arquivos gerados pelo upload (nome UUID), nunca caminhos arbitrários gravados no banco.
const removerUploadDoBanner = removerUploadPorUrl;

// Campos do banner vindos de JSON ou multipart (no multipart tudo chega como texto).
// O destino (tipo_destino, id_destino, link) é validado por servicos/destinos.js; só "link" vale como tipo "link".
async function validarBanner(corpo, { parcial, atual = null }) {
    const erros = [];
    const dados = {};
    const permitidos = ['titulo', 'link', 'tipo_destino', 'id_destino', 'ordem', 'ativo', 'inicio_em', 'fim_em'];
    for (const campo of Object.keys(corpo)) {
        if (!permitidos.includes(campo)) erros.push({ campo, mensagem: `Campo não permitido: ${campo}.` });
    }
    if (!parcial || corpo.titulo !== undefined) {
        const titulo = typeof corpo.titulo === 'string' ? corpo.titulo.trim() : '';
        if (!titulo || titulo.length > 150) erros.push({ campo: 'titulo', mensagem: 'O título é obrigatório (até 150 caracteres).' });
        dados.titulo = titulo;
    }
    const destino = await validarDestino(corpo, erros, { atual });
    if (destino) Object.assign(dados, destino);
    if (corpo.ordem !== undefined) {
        const ordem = Number(corpo.ordem);
        if (!Number.isSafeInteger(ordem) || ordem < 0 || ordem > 100000) erros.push({ campo: 'ordem', mensagem: 'A ordem deve ser um inteiro maior ou igual a zero.' });
        dados.ordem = ordem;
    }
    if (corpo.ativo !== undefined) {
        if (![true, false, 'true', 'false'].includes(corpo.ativo)) erros.push({ campo: 'ativo', mensagem: 'O campo ativo deve ser true ou false.' });
        dados.ativo = corpo.ativo === true || corpo.ativo === 'true';
    }
    const inicio = lerDataHora(corpo.inicio_em, 'inicio_em', erros);
    const fim = lerDataHora(corpo.fim_em, 'fim_em', erros);
    if (inicio !== undefined) dados.inicio_em = inicio;
    if (fim !== undefined) dados.fim_em = fim;
    return { dados, erros };
}

// Situação do banner agora: no_ar, agendado, expirado ou inativo.
function situacao(banner, agora = new Date()) {
    if (!banner.ativo) return 'inativo';
    if (banner.inicio_em && banner.inicio_em > agora) return 'agendado';
    if (banner.fim_em && banner.fim_em <= agora) return 'expirado';
    return 'no_ar';
}

// O destino é resolvido em lote (uma consulta por tipo) para a lista inteira.
async function apresentarBanners(banners) {
    const destinos = await resolverDestinos(banners);
    return banners.map((banner, i) => ({ ...banner.toJSON(), situacao: situacao(banner), destino: destinos[i] }));
}

// GET /cms (público): banners no ar, na ordem definida.
async function listarBanners(req, res) {
    const agora = new Date();
    const banners = await Banner.findAll({
        where: {
            ativo: true,
            [Op.and]: [
                { [Op.or]: [{ inicio_em: null }, { inicio_em: { [Op.lte]: agora } }] },
                { [Op.or]: [{ fim_em: null }, { fim_em: { [Op.gt]: agora } }] }
            ]
        },
        attributes: ['id_banner', 'titulo', 'link', 'tipo_destino', 'id_destino', 'imagem_url', 'ordem'],
        order: [['ordem', 'ASC'], ['id_banner', 'DESC']]
    });
    const destinos = await resolverDestinos(banners);
    return res.status(200).json({
        banners: banners.map((banner, i) => {
            const { tipo_destino: _tipo, id_destino: _id, ...dados } = banner.toJSON();
            return { ...dados, destino: destinos[i] };
        })
    });
}

// GET /cms/todos (equipe): todos os banners, com a situação de cada um.
async function listarTodosBanners(req, res) {
    const banners = await Banner.findAll({ order: [['ordem', 'ASC'], ['id_banner', 'DESC']] });
    return res.status(200).json({ banners: await apresentarBanners(banners) });
}

// POST /cms (equipe, multipart): titulo, imagem e opcionalmente link, ordem, ativo, inicio_em, fim_em.
async function salvarBanner(req, res) {
    const { dados, erros } = await validarBanner(req.body || {}, { parcial: false });
    if (!req.file) erros.push({ campo: 'imagem', mensagem: 'O arquivo de imagem é obrigatório.' });
    if (dados.inicio_em && dados.fim_em && dados.fim_em <= dados.inicio_em) {
        erros.push({ campo: 'fim_em', mensagem: 'O fim da exibição deve ser depois do início.' });
    }
    if (erros.length > 0) {
        await removerArquivo(req.file && req.file.path);
        throw new ErroApi(422, 'VALIDACAO', erros[0].mensagem, erros);
    }
    try {
        // Sem ordem informada, o banner novo vai para o fim da fila.
        const ordem = dados.ordem ?? ((await Banner.max('ordem')) || 0) + 1;
        const banner = await Banner.create({ ...dados, ordem, imagem_url: urlDoUpload(req.file.filename) });
        await registrarAuditoria({
            usuario: req.usuario, acao: 'banner.criar', entidade: 'banner', idEntidade: banner.id_banner,
            depois: instantaneo(banner, CAMPOS_BANNER)
        });
        return res.status(201).json({ mensagem: 'Banner salvo com sucesso.', banner: (await apresentarBanners([banner]))[0] });
    } catch (erro) {
        await removerArquivo(req.file.path);
        throw erro;
    }
}

// PATCH /cms/:id (equipe, JSON ou multipart). Com nova "imagem", a anterior é apagada.
async function atualizarBanner(req, res) {
    const banner = await Banner.findByPk(Number(req.params.id) || 0);
    if (!banner) {
        await removerArquivo(req.file && req.file.path);
        throw new ErroApi(404, 'NAO_ENCONTRADO', 'Banner não encontrado.');
    }
    const { dados, erros } = await validarBanner(req.body || {}, { parcial: true, atual: banner });
    const inicio = dados.inicio_em !== undefined ? dados.inicio_em : banner.inicio_em;
    const fim = dados.fim_em !== undefined ? dados.fim_em : banner.fim_em;
    if (inicio && fim && fim <= inicio) {
        erros.push({ campo: 'fim_em', mensagem: 'O fim da exibição deve ser depois do início.' });
    }
    if (!req.file && Object.keys(dados).length === 0 && erros.length === 0) {
        erros.push({ campo: null, mensagem: 'Informe ao menos um campo para atualizar.' });
    }
    if (erros.length > 0) {
        await removerArquivo(req.file && req.file.path);
        throw new ErroApi(422, 'VALIDACAO', erros[0].mensagem, erros);
    }
    const imagemAnterior = banner.imagem_url;
    const antes = instantaneo(banner, CAMPOS_BANNER);
    if (req.file) dados.imagem_url = urlDoUpload(req.file.filename);
    try {
        await banner.update(dados);
    } catch (erro) {
        await removerArquivo(req.file && req.file.path);
        throw erro;
    }
    if (req.file) await removerUploadDoBanner(imagemAnterior);
    await registrarAuditoria({
        usuario: req.usuario, acao: 'banner.editar', entidade: 'banner', idEntidade: banner.id_banner,
        antes, depois: instantaneo(banner, CAMPOS_BANNER)
    });
    return res.status(200).json({ mensagem: 'Banner atualizado.', banner: (await apresentarBanners([banner]))[0] });
}

// DELETE /cms/:id (equipe): exclui o banner e a imagem enviada.
async function excluirBanner(req, res) {
    const banner = await Banner.findByPk(Number(req.params.id) || 0);
    if (!banner) {
        throw new ErroApi(404, 'NAO_ENCONTRADO', 'Banner não encontrado.');
    }
    await banner.destroy();
    await removerUploadDoBanner(banner.imagem_url);
    await registrarAuditoria({
        usuario: req.usuario, acao: 'banner.excluir', entidade: 'banner', idEntidade: banner.id_banner,
        antes: instantaneo(banner, CAMPOS_BANNER)
    });
    return res.status(200).json({ mensagem: 'Banner excluído.' });
}

// PUT /cms/ordem { ids: [3, 1, 2] } (equipe): a lista precisa ter todos os banners, cada um uma vez.
async function reordenarBanners(req, res) {
    const ids = req.body && req.body.ids;
    if (!Array.isArray(ids) || ids.some((id) => !Number.isSafeInteger(id)) || new Set(ids).size !== ids.length) {
        throw new ErroApi(422, 'VALIDACAO', 'Envie { "ids": [...] } com os ids dos banners na ordem desejada, sem repetir.');
    }
    await sequelize.transaction(async (transacao) => {
        const existentes = (await Banner.findAll({ attributes: ['id_banner'], transaction: transacao, lock: transacao.LOCK.UPDATE }))
            .map((banner) => banner.id_banner);
        const faltando = existentes.filter((id) => !ids.includes(id));
        const desconhecidos = ids.filter((id) => !existentes.includes(id));
        if (faltando.length || desconhecidos.length) {
            throw new ErroApi(422, 'VALIDACAO', 'A lista deve conter todos os banners, e só eles.', { faltando, desconhecidos });
        }
        for (const [indice, id] of ids.entries()) {
            await Banner.update({ ordem: indice + 1 }, { where: { id_banner: id }, transaction: transacao });
        }
    });
    await registrarAuditoria({ usuario: req.usuario, acao: 'banner.reordenar', entidade: 'banner', detalhe: { ids } });
    return listarTodosBanners(req, res);
}

// Blocos de conteúdo ------------------------------------------------------------------------

// GET /cms/blocos (público): blocos ativos. A equipe vê também os inativos.
// O pop-up (chave reservada) tem rota própria; no público, só aparece em GET /cms/popup.
const CHAVE_POPUP = 'popup';

async function apresentarBloco(bloco, { publico = false } = {}) {
    const { dados, ...base } = bloco.toJSON();
    // Página inicial: o conteúdo é o objeto JSON validado (com o destino do botão resolvido); sem título solto.
    if (paginaInicial.ehChaveHome(bloco.chave)) {
        return { chave: base.chave, ativo: base.ativo, atualizado_em: base.atualizado_em, conteudo: await paginaInicial.apresentarConteudoHome(bloco.chave, dados, { publico }) };
    }
    if (bloco.chave !== CHAVE_POPUP) return base;
    const extras = dados || {};
    const [destino] = await resolverDestinos([extras]);
    return {
        ...base,
        imagem_url: extras.imagem_url || null,
        destino,
        inicio_em: extras.inicio_em || null,
        fim_em: extras.fim_em || null
    };
}

// Visitante e cliente: só os blocos ativos da página inicial (home.*), com cache curto; nada de blocos internos.
// A equipe vê todos (inclusive inativos e o pop-up), sem cache.
async function listarBlocos(req, res) {
    if (ehEquipe(req.usuario)) {
        const blocos = await BlocoCms.findAll({ order: [['chave', 'ASC']] });
        res.set('Cache-Control', 'no-store');
        return res.status(200).json({ blocos: await Promise.all(blocos.map(apresentarBloco)) });
    }
    let corpo = paginaInicial.lerCache();
    if (!corpo) {
        const blocos = await BlocoCms.findAll({
            where: { ativo: true, chave: { [Op.in]: paginaInicial.CHAVES_HOME } },
            order: [['chave', 'ASC']]
        });
        corpo = { blocos: await Promise.all(blocos.map((bloco) => apresentarBloco(bloco, { publico: true }))) };
        paginaInicial.gravarCache(corpo);
    }
    res.set('Cache-Control', `public, max-age=${paginaInicial.TTL_CACHE_MS / 1000}`);
    return res.status(200).json(corpo);
}

// POST /cms/imagens (equipe, multipart "arquivo"): grava uma imagem para a página inicial e devolve { url }.
// A URL é a que os blocos home.* aceitam em "imagens".
async function enviarImagemCms(req, res) {
    if (!req.file) {
        throw new ErroApi(422, 'VALIDACAO', 'O arquivo de imagem é obrigatório (campo "arquivo").', [{ campo: 'arquivo', mensagem: 'O arquivo de imagem é obrigatório.' }]);
    }
    const url = urlDoUpload(req.file.filename);
    await registrarAuditoria({ usuario: req.usuario, acao: 'bloco.imagem_enviar', entidade: 'bloco_cms', idEntidade: 'imagens', depois: { url } });
    return res.status(201).json({ url });
}

// Apaga do disco as imagens que saíram de um bloco home.* e não são usadas por nenhum outro.
async function removerImagensSemUso(anteriores) {
    if (anteriores.length === 0) return;
    const emUso = await paginaInicial.imagensEmUso(anteriores);
    for (const url of anteriores) {
        if (!emUso.has(url)) await removerUploadPorUrl(url);
    }
}

// PUT /cms/blocos/home.* { conteudo: {...}, ativo? } (equipe): cria ou substitui um bloco da página inicial.
async function salvarBlocoHome(req, res, chave) {
    if (!paginaInicial.CHAVES_HOME.includes(chave)) {
        throw new ErroApi(422, 'VALIDACAO', `Chave desconhecida da página inicial. Use: ${paginaInicial.CHAVES_HOME.join(', ')}.`,
            [{ campo: 'chave', mensagem: `Use: ${paginaInicial.CHAVES_HOME.join(', ')}.` }]);
    }
    const corpo = req.body || {};
    const extras = Object.keys(corpo).filter((campo) => !['conteudo', 'ativo'].includes(campo));
    if (extras.length > 0) {
        throw new ErroApi(422, 'VALIDACAO', `Campo não permitido: ${extras[0]}.`, extras.map((campo) => ({ campo, mensagem: `Campo não permitido: ${campo}.` })));
    }
    if (corpo.ativo !== undefined && typeof corpo.ativo !== 'boolean') {
        throw new ErroApi(422, 'VALIDACAO', 'O campo ativo deve ser true ou false.', [{ campo: 'ativo', mensagem: 'O campo ativo deve ser true ou false.' }]);
    }
    const dados = await paginaInicial.validarConteudoHome(chave, corpo.conteudo);
    const existente = await BlocoCms.findOne({ where: { chave } });
    await BlocoCms.upsert({ chave, titulo: dados.titulo || null, conteudo: JSON.stringify(dados), dados, ativo: corpo.ativo ?? true });
    paginaInicial.invalidarCache();
    const bloco = await BlocoCms.findOne({ where: { chave } });
    await removerImagensSemUso(paginaInicial.imagensDe(existente && existente.dados).filter((url) => !paginaInicial.imagensDe(dados).includes(url)));
    await registrarAuditoria({
        usuario: req.usuario, acao: 'bloco.salvar', entidade: 'bloco_cms', idEntidade: chave,
        ...(existente ? { antes: { ativo: existente.ativo, ...(existente.dados || {}) } } : {}), depois: { ativo: bloco.ativo, ...dados }
    });
    return res.status(200).json({ mensagem: 'Bloco de conteúdo salvo.', bloco: await apresentarBloco(bloco) });
}

// GET /cms/popup (público): o pop-up ativo e dentro da janela de datas, ou { popup: null }.
async function obterPopup(req, res) {
    const bloco = await BlocoCms.findOne({ where: { chave: CHAVE_POPUP, ativo: true } });
    const extras = (bloco && bloco.dados) || {};
    const agora = new Date();
    const noAr = bloco && (!extras.inicio_em || new Date(extras.inicio_em) <= agora) &&
        (!extras.fim_em || new Date(extras.fim_em) > agora);
    if (!noAr) return res.status(200).json({ popup: null });
    const apresentado = await apresentarBloco(bloco);
    return res.status(200).json({
        popup: {
            titulo: apresentado.titulo,
            texto: apresentado.conteudo,
            imagem_url: apresentado.imagem_url,
            destino: apresentado.destino,
            inicio_em: apresentado.inicio_em,
            fim_em: apresentado.fim_em
        }
    });
}

// Pop-up: titulo, texto, tipo_destino/id_destino/link, inicio_em, fim_em e ativo. A imagem vai por
// POST /cms/blocos/popup/imagem e é mantida quando o pop-up é salvo de novo.
async function validarPopup(corpo, existente) {
    const erros = [];
    for (const campo of Object.keys(corpo)) {
        if (!['titulo', 'texto', 'tipo_destino', 'id_destino', 'link', 'inicio_em', 'fim_em', 'ativo'].includes(campo)) {
            erros.push({ campo, mensagem: `Campo não permitido: ${campo}.` });
        }
    }
    const titulo = typeof corpo.titulo === 'string' ? corpo.titulo.trim() : '';
    if (!titulo || titulo.length > 150) erros.push({ campo: 'titulo', mensagem: 'O título é obrigatório (até 150 caracteres).' });
    if (corpo.texto !== undefined && corpo.texto !== null && (typeof corpo.texto !== 'string' || corpo.texto.length > 2000)) {
        erros.push({ campo: 'texto', mensagem: 'O texto deve ter até 2.000 caracteres.' });
    }
    if (corpo.ativo !== undefined && typeof corpo.ativo !== 'boolean') {
        erros.push({ campo: 'ativo', mensagem: 'O campo ativo deve ser true ou false.' });
    }
    const inicio = lerDataHora(corpo.inicio_em, 'inicio_em', erros);
    const fim = lerDataHora(corpo.fim_em, 'fim_em', erros);
    if (inicio && fim && fim <= inicio) erros.push({ campo: 'fim_em', mensagem: 'O fim da exibição deve ser depois do início.' });
    const destino = (await validarDestino(corpo, erros)) || { tipo_destino: 'nenhum', id_destino: null, link: null };
    if (erros.length > 0) throw new ErroApi(422, 'VALIDACAO', erros[0].mensagem, erros);
    return {
        titulo,
        conteudo: typeof corpo.texto === 'string' ? corpo.texto.trim() : '',
        ativo: corpo.ativo ?? true,
        dados: {
            imagem_url: (existente && existente.imagem_url) || null,
            ...destino,
            inicio_em: inicio ? inicio.toISOString() : null,
            fim_em: fim ? fim.toISOString() : null
        }
    };
}

async function salvarPopup(req, res) {
    const existente = await BlocoCms.findOne({ where: { chave: CHAVE_POPUP } });
    const valores = await validarPopup(req.body || {}, existente && existente.dados);
    await BlocoCms.upsert({ chave: CHAVE_POPUP, ...valores });
    const bloco = await BlocoCms.findOne({ where: { chave: CHAVE_POPUP } });
    await registrarAuditoria({
        usuario: req.usuario, acao: 'popup.salvar', entidade: 'popup', idEntidade: CHAVE_POPUP,
        ...(existente ? { antes: snapBloco(existente) } : {}), depois: snapBloco(bloco)
    });
    return res.status(200).json({ mensagem: 'Bloco de conteúdo salvo.', bloco: await apresentarBloco(bloco) });
}

// POST /cms/blocos/popup/imagem (equipe, multipart "imagem"): troca a imagem do pop-up já salvo.
async function enviarImagemBloco(req, res) {
    if (req.params.chave !== CHAVE_POPUP) {
        await removerArquivo(req.file && req.file.path);
        throw new ErroApi(404, 'NAO_ENCONTRADO', 'Só o pop-up aceita imagem.');
    }
    if (!req.file) throw new ErroApi(422, 'VALIDACAO', 'O arquivo de imagem é obrigatório (campo "imagem").');
    const bloco = await BlocoCms.findOne({ where: { chave: CHAVE_POPUP } });
    if (!bloco) {
        await removerArquivo(req.file.path);
        throw new ErroApi(404, 'NAO_ENCONTRADO', 'Salve o pop-up antes de enviar a imagem.');
    }
    const anterior = bloco.dados && bloco.dados.imagem_url;
    try {
        await bloco.update({ dados: { ...(bloco.dados || {}), imagem_url: urlDoUpload(req.file.filename) } });
    } catch (erro) {
        await removerArquivo(req.file.path);
        throw erro;
    }
    await removerUploadDoBanner(anterior);
    await registrarAuditoria({
        usuario: req.usuario, acao: 'popup.imagem', entidade: 'popup', idEntidade: CHAVE_POPUP,
        antes: { imagem_url: anterior || null }, depois: { imagem_url: bloco.dados.imagem_url }
    });
    return res.status(200).json({ mensagem: 'Imagem atualizada.', bloco: await apresentarBloco(bloco) });
}

// GET /cms/blocos/:chave (público; bloco inativo só para a equipe).
async function obterBloco(req, res) {
    const bloco = await BlocoCms.findOne({ where: { chave: req.params.chave } });
    if (!bloco || ((!bloco.ativo || bloco.chave === CHAVE_POPUP) && !ehEquipe(req.usuario))) {
        throw new ErroApi(404, 'NAO_ENCONTRADO', 'Bloco de conteúdo não encontrado.');
    }
    if (!ehEquipe(req.usuario) && paginaInicial.ehChaveHome(bloco.chave)) {
        res.set("Cache-Control", `public, max-age=${paginaInicial.TTL_CACHE_MS / 1000}`);
    }
    return res.status(200).json({ bloco: await apresentarBloco(bloco, { publico: !ehEquipe(req.usuario) }) });
}

// PUT /cms/blocos/:chave { titulo?, conteudo, ativo? } (equipe): cria ou substitui o bloco.
async function salvarBloco(req, res) {
    if (paginaInicial.ehChaveHome(req.params.chave)) return salvarBlocoHome(req, res, req.params.chave);
    const chave = gerarSlug(req.params.chave).slice(0, 60);
    if (!chave || chave !== req.params.chave) {
        throw new ErroApi(422, 'VALIDACAO', 'A chave deve ter só letras minúsculas, números e hífens (ex.: politica-de-entrega).');
    }
    if (chave === CHAVE_POPUP) return salvarPopup(req, res);
    const corpo = req.body || {};
    const erros = [];
    for (const campo of Object.keys(corpo)) {
        if (!['titulo', 'conteudo', 'ativo'].includes(campo)) erros.push({ campo, mensagem: `Campo não permitido: ${campo}.` });
    }
    if (typeof corpo.conteudo !== 'string' || !corpo.conteudo.trim() || corpo.conteudo.length > 20000) {
        erros.push({ campo: 'conteudo', mensagem: 'O conteúdo é obrigatório (até 20.000 caracteres).' });
    }
    if (corpo.titulo !== undefined && corpo.titulo !== null && (typeof corpo.titulo !== 'string' || corpo.titulo.length > 150)) {
        erros.push({ campo: 'titulo', mensagem: 'O título deve ter até 150 caracteres.' });
    }
    if (corpo.ativo !== undefined && typeof corpo.ativo !== 'boolean') {
        erros.push({ campo: 'ativo', mensagem: 'O campo ativo deve ser true ou false.' });
    }
    if (erros.length > 0) throw new ErroApi(422, 'VALIDACAO', erros[0].mensagem, erros);

    const existente = await BlocoCms.findOne({ where: { chave } });
    await BlocoCms.upsert({
        chave,
        titulo: corpo.titulo ? corpo.titulo.trim() : null,
        conteudo: corpo.conteudo,
        ativo: corpo.ativo ?? true
    });
    paginaInicial.invalidarCache();
    // No MySQL o upsert não devolve o registro completo (id, atualizado_em); lê de novo.
    const bloco = await BlocoCms.findOne({ where: { chave } });
    await registrarAuditoria({
        usuario: req.usuario, acao: 'bloco.salvar', entidade: 'bloco_cms', idEntidade: chave,
        ...(existente ? { antes: snapBloco(existente) } : {}), depois: snapBloco(bloco)
    });
    return res.status(200).json({ mensagem: 'Bloco de conteúdo salvo.', bloco: await apresentarBloco(bloco) });
}

// DELETE /cms/blocos/:chave (equipe)
// PATCH /cms/blocos/:chave { ativo } (equipe): liga ou desliga o bloco sem reenviar o conteúdo.
async function alterarAtivoBloco(req, res) {
    const corpo = req.body || {};
    const extras = Object.keys(corpo).filter((campo) => campo !== 'ativo');
    if (extras.length > 0 || typeof corpo.ativo !== 'boolean') {
        const erros = extras.length > 0
            ? extras.map((campo) => ({ campo, mensagem: `Campo não permitido: ${campo}. Para alterar o conteúdo, use PUT.` }))
            : [{ campo: 'ativo', mensagem: 'O campo ativo deve ser true ou false.' }];
        throw new ErroApi(422, 'VALIDACAO', erros[0].mensagem, erros);
    }
    const bloco = await BlocoCms.findOne({ where: { chave: req.params.chave } });
    if (!bloco) {
        throw new ErroApi(404, 'NAO_ENCONTRADO', 'Bloco de conteúdo não encontrado.');
    }
    const ativoAntes = bloco.ativo;
    await bloco.update({ ativo: corpo.ativo });
    paginaInicial.invalidarCache();
    const { entidade, prefixo } = auditoriaBloco(bloco.chave);
    await registrarAuditoria({
        usuario: req.usuario, acao: `${prefixo}.${corpo.ativo ? 'ativar' : 'desativar'}`, entidade, idEntidade: bloco.chave,
        antes: { ativo: ativoAntes }, depois: { ativo: corpo.ativo }
    });
    return res.status(200).json({ mensagem: corpo.ativo ? 'Bloco ativado.' : 'Bloco desativado.', bloco: await apresentarBloco(bloco) });
}

async function excluirBloco(req, res) {
    const bloco = await BlocoCms.findOne({ where: { chave: req.params.chave } });
    if (!bloco) {
        throw new ErroApi(404, 'NAO_ENCONTRADO', 'Bloco de conteúdo não encontrado.');
    }
    await bloco.destroy();
    paginaInicial.invalidarCache();
    await removerUploadDoBanner(bloco.dados && bloco.dados.imagem_url);
    const ehHome = paginaInicial.ehChaveHome(bloco.chave);
    if (ehHome) await removerImagensSemUso(paginaInicial.imagensDe(bloco.dados));
    const { entidade, prefixo } = auditoriaBloco(bloco.chave);
    await registrarAuditoria({
        usuario: req.usuario, acao: `${prefixo}.excluir`, entidade, idEntidade: bloco.chave,
        antes: ehHome ? { ativo: bloco.ativo, ...(bloco.dados || {}) } : snapBloco(bloco)
    });
    return res.status(200).json({ mensagem: 'Bloco de conteúdo excluído.' });
}

module.exports = {
    enviarImagemCms,
    listarBanners,
    listarTodosBanners,
    salvarBanner,
    atualizarBanner,
    excluirBanner,
    reordenarBanners,
    listarBlocos,
    obterPopup,
    enviarImagemBloco,
    obterBloco,
    salvarBloco,
    alterarAtivoBloco,
    excluirBloco
};
