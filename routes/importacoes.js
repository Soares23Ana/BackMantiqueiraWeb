const express = require('express');
const autenticarToken = require('../middlewares/authMiddleware');
const { exigirEquipe } = require('../middlewares/roleMiddleware');
const { receberArquivosImportacao } = require('../middlewares/uploadImportacao');
const controlador = require('../controllers/importacaoCompletaControlador');

// Importação completa em etapas (planilha + ZIP de fotos). Só equipe.
const router = express.Router();
router.use(autenticarToken, exigirEquipe);

// Modelos para download (antes de "/:id").
router.get('/modelos/:nome.xlsx', controlador.modelo);
router.get('/', controlador.listar);
router.post('/previa', receberArquivosImportacao, controlador.criarPrevia);
router.get('/:id', controlador.obter);
router.get('/:id/linhas', controlador.linhas);
router.patch('/:id/linhas/:linha', controlador.definirNome);
router.post('/:id/reanalisar', controlador.reanalisar);
router.post('/:id/confirmar', controlador.confirmar);
router.post('/:id/cancelar', controlador.cancelar);
router.post('/:id/desfazer', controlador.desfazer);
router.get('/:id/relatorio.csv', controlador.relatorioCsv);

module.exports = router;
