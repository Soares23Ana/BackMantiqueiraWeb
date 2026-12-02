const express = require('express');
const router = express.Router();
const cmsControlador = require('../controllers/cmsControlador');
const autenticarToken = require('../middlewares/authMiddleware');
const { autenticacaoOpcional } = require('../middlewares/authMiddleware');
const { exigirEquipe } = require('../middlewares/roleMiddleware');
const { confirmarExclusao } = require('../middlewares/confirmacaoExclusao');
const { receberImagem, verificarConteudoImagem, receberImagemCms } = require('../middlewares/uploadImagem');

const equipe = [autenticarToken, exigirEquipe];
const comImagem = [receberImagem, verificarConteudoImagem];

// Banners
router.get('/', cmsControlador.listarBanners);
router.get('/popup', cmsControlador.obterPopup);
router.get('/todos', ...equipe, cmsControlador.listarTodosBanners);
router.put('/ordem', ...equipe, cmsControlador.reordenarBanners);
router.post('/', ...equipe, ...comImagem, cmsControlador.salvarBanner);

// Imagens da página inicial (multipart "arquivo": JPG, PNG ou WEBP até 2 MB) -> { url }
router.post('/imagens', ...equipe, receberImagemCms, verificarConteudoImagem, cmsControlador.enviarImagemCms);

// Blocos de conteúdo (antes de "/:id")
router.get('/blocos', autenticacaoOpcional, cmsControlador.listarBlocos);
router.get('/blocos/:chave', autenticacaoOpcional, cmsControlador.obterBloco);
router.put('/blocos/:chave', ...equipe, cmsControlador.salvarBloco);
router.post('/blocos/:chave/imagem', ...equipe, ...comImagem, cmsControlador.enviarImagemBloco);
router.patch('/blocos/:chave', ...equipe, cmsControlador.alterarAtivoBloco);
router.delete('/blocos/:chave', ...equipe, ...confirmarExclusao, cmsControlador.excluirBloco);

router.patch('/:id', ...equipe, ...comImagem, cmsControlador.atualizarBanner);
// Exclusões: permissão pode_excluir + senha de login (senha_confirmacao).
router.delete('/:id', ...equipe, ...confirmarExclusao, cmsControlador.excluirBanner);

module.exports = router;
