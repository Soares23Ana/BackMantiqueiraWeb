const express = require('express');
const router = express.Router();
const produtoControlador = require('../controllers/produtoControlador');
const autenticarToken = require('../middlewares/authMiddleware');
const { autenticacaoOpcional } = require('../middlewares/authMiddleware');
const { exigirEquipe } = require('../middlewares/roleMiddleware');
const { limitadorImagemLink } = require('../middlewares/seguranca');
const { receberImagem, verificarConteudoImagem } = require('../middlewares/uploadImagem');
const { receberZip } = require('../middlewares/uploadZip');
const { receberPlanilha } = require('../middlewares/uploadPlanilha');
const importacaoControlador = require('../controllers/importacaoControlador');

const gestao = [autenticarToken, exigirEquipe];

// Públicas: quem estiver logado vê mais detalhes (estoque exato; equipe vê preço e inativos). Escrita: equipe.
router.get('/', autenticacaoOpcional, produtoControlador.listar);
router.get('/sugestoes', autenticacaoOpcional, produtoControlador.sugestoes);
router.get('/filtros', autenticacaoOpcional, produtoControlador.filtrosDisponiveis);

// Importação de catálogo por planilha, .csv ou .xlsx (antes de "/:id" para "importacoes" não ser lido como id).
router.post('/importar', ...gestao, receberPlanilha, importacaoControlador.importar);
// Envio em massa de fotos por ZIP (antes de "/:id"). Mesmo limitador das rotas de importação: o global de /api/v1.
router.post('/imagens/lote', ...gestao, receberZip, produtoControlador.enviarImagensEmLote);
router.get('/importacoes', ...gestao, importacaoControlador.listar);
router.get('/importacoes/:id', ...gestao, importacaoControlador.obter);
// Fila de fotos: produtos sem imagem (antes de "/:id").
router.get('/sem-foto', ...gestao, produtoControlador.listarSemFoto);

router.get('/:id', autenticacaoOpcional, produtoControlador.obter);

router.post('/', ...gestao, produtoControlador.cadastrar);
router.put('/:id', ...gestao, produtoControlador.atualizarCompleto);
router.patch('/:id', ...gestao, produtoControlador.atualizarParcial);
router.delete('/:id', ...gestao, produtoControlador.desativar);
router.post('/:id/imagem', ...gestao, receberImagem, verificarConteudoImagem, produtoControlador.enviarImagem);

router.post('/:id/imagem/link', ...gestao, limitadorImagemLink, produtoControlador.enviarImagemPorLink);

router.patch('/:id/estoque', ...gestao, produtoControlador.ajustarEstoque);
router.get('/:id/movimentacoes', ...gestao, produtoControlador.listarMovimentacoes);

module.exports = router;
