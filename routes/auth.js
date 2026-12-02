const express = require('express');
const router = express.Router();
const usuarioControlador = require('../controllers/usuarioControlador');
const autenticarToken = require('../middlewares/authMiddleware');
const { limitadorLogin, limitadorLoginIp, limitadorLoginIdentificador, limitadorCadastro, limitadorRedefinicaoPublica, limitadorPedidoSenhaIp, limitadorPedidoSenhaCnpj } = require('../middlewares/seguranca');
const pedidosRedefinicaoSenhaControlador = require('../controllers/pedidosRedefinicaoSenhaControlador');
const redefinicaoSenhaControlador = require('../controllers/redefinicaoSenhaControlador');

router.post('/register', limitadorCadastro, usuarioControlador.cadastrar);
// Dois limites de falhas: por IP e por identificador (CNPJ/e-mail informado).
router.post('/login', limitadorLoginIp, limitadorLogin, limitadorLoginIdentificador, usuarioControlador.autenticar);
router.post('/redefinicao-senha/solicitar', limitadorPedidoSenhaIp, limitadorPedidoSenhaCnpj, pedidosRedefinicaoSenhaControlador.solicitar);
router.post('/redefinir-senha/validar', limitadorRedefinicaoPublica, redefinicaoSenhaControlador.validar);
router.post('/redefinir-senha', limitadorRedefinicaoPublica, redefinicaoSenhaControlador.redefinir);
router.get('/me', autenticarToken, usuarioControlador.obterSessao);

module.exports = router;
