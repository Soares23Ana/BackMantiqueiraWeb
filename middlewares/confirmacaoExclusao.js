// Confirmação de exclusão: exige a permissão pode_excluir E a senha de login de quem está logado.
// Vai depois de autenticarToken e exigirEquipe. A senha vem no corpo (senha_confirmacao) ou no cabeçalho
// X-Senha-Confirmacao (também aceito como senha_confirmacao; atenção: o Nginx descarta cabeçalhos com "_" por padrão).
// - sem a permissão: 403 SEM_PERMISSAO_EXCLUIR (a senha nem é conferida);
// - senha ausente ou errada: 401 SENHA_CONFIRMACAO_INVALIDA (NÃO é sessão expirada: o front não deve deslogar);
// - senhas erradas demais: 429 MUITAS_TENTATIVAS (mesmo limite do login, por usuário).
const bcrypt = require('bcrypt');
const { ErroApi } = require('../lib/erros');
const { limitadorSenhaConfirmacao } = require('./seguranca');

function senhaInformada(req) {
    const doCorpo = req.body && typeof req.body === 'object' ? req.body.senha_confirmacao : undefined;
    const valor = doCorpo !== undefined ? doCorpo : (req.get('x-senha-confirmacao') ?? req.get('senha_confirmacao'));
    return typeof valor === 'string' ? valor : '';
}

async function senhaConfere(senha, hash) {
    if (!senha || senha.length > 200 || !hash) return false;
    try {
        return await bcrypt.compare(senha, hash);
    } catch {
        return false;
    }
}

async function exigirPermissaoExcluir(req, res, next) {
    const { Usuario } = require('../models');
    const usuario = await Usuario.findByPk(req.usuario.id, { attributes: ['id_usuario', 'tipo', 'pode_excluir', 'senha', 'ativo'] });
    if (!usuario || !usuario.ativo || usuario.tipo !== 'equipe' || !usuario.pode_excluir) {
        throw new ErroApi(403, 'SEM_PERMISSAO_EXCLUIR',
            'Você não tem permissão para excluir. Peça a quem gerencia a equipe para liberar na tela Equipe.');
    }
    req.hashSenhaExclusao = usuario.senha;
    next();
}

async function conferirSenha(req, res, next) {
    const senha = senhaInformada(req);
    const hash = req.hashSenhaExclusao;
    delete req.hashSenhaExclusao;
    if (!senha) {
        throw new ErroApi(401, 'SENHA_CONFIRMACAO_INVALIDA', 'Para excluir, confirme com a sua senha de login.',
            [{ campo: 'senha_confirmacao', mensagem: 'Informe a sua senha de login.' }]);
    }
    if (!(await senhaConfere(senha, hash))) {
        throw new ErroApi(401, 'SENHA_CONFIRMACAO_INVALIDA', 'Senha incorreta. A exclusão não foi feita.',
            [{ campo: 'senha_confirmacao', mensagem: 'Senha incorreta.' }]);
    }
    req.senhaConfirmada = true;
    // A senha não segue para o controlador nem para a auditoria.
    if (req.body && typeof req.body === 'object') delete req.body.senha_confirmacao;
    next();
}

const confirmarExclusao = [exigirPermissaoExcluir, limitadorSenhaConfirmacao, conferirSenha];

// PUT/PATCH /produtos/:id: tirar a foto (imagem_url null ou "", ou imagem_url omitida no PUT, que zera o campo) de um
// produto que TEM foto é uma exclusão e passa pelas mesmas regras de DELETE /produtos/:id/imagem. Trocar a foto por
// outra, editar sem mexer na foto ou mandar imagem_url null num produto sem foto seguem livres.
// Corpo com erro de validação: a senha não é pedida e o controlador responde o 422 de sempre (a ordem dos erros
// não muda: 422 antes de 403/401).
function corpoDeProdutoValido(corpo, metodo) {
    const { validarDadosProduto } = require('../helpers/validacaoProduto');
    const { senha_confirmacao: _, ...dados } = corpo;
    try {
        validarDadosProduto(dados, { parcial: metodo === 'PATCH' });
        return true;
    } catch {
        return false;
    }
}

async function marcarRemocaoDeFoto(req, res, next) {
    const corpo = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
    const vazia = corpo && Object.prototype.hasOwnProperty.call(corpo, 'imagem_url') && (corpo.imagem_url === null || corpo.imagem_url === '');
    const omitidaNoPut = corpo && req.method === 'PUT' && corpo.imagem_url === undefined;
    if ((vazia || omitidaNoPut) && corpoDeProdutoValido(corpo, req.method)) {
        const { Produto } = require('../models');
        const valor = String(req.params.id);
        const onde = /^\d+$/.test(valor) ? { id_produto: Number(valor) } : { sku: valor };
        let produto = await Produto.findOne({ where: onde, attributes: ['imagem_url'] });
        if (!produto && /^\d+$/.test(valor)) produto = await Produto.findOne({ where: { sku: valor }, attributes: ['imagem_url'] });
        req.tiraFoto = Boolean(produto && produto.imagem_url);
    }
    // senha_confirmacao não é campo do produto: sai do corpo quando não há exclusão a confirmar.
    if (!req.tiraFoto && corpo) delete corpo.senha_confirmacao;
    next();
}

const soSeTiraFoto = (middleware) => (req, res, next) => (req.tiraFoto ? middleware(req, res, next) : next());
const confirmarRemocaoDeFoto = [marcarRemocaoDeFoto, ...confirmarExclusao.map(soSeTiraFoto)];

module.exports = { confirmarExclusao, confirmarRemocaoDeFoto, exigirPermissaoExcluir, conferirSenha, senhaInformada };
