const express = require('express');
const autenticarToken = require('../middlewares/authMiddleware');
const { exigirEquipe } = require('../middlewares/roleMiddleware');
const controlador = require('../controllers/mapaErpControlador');

// Mapas do ERP (categorias, fabricantes) e dicionário de abreviações. Só equipe.
const router = express.Router();
router.use(autenticarToken, exigirEquipe);

router.get('/categorias-erp', controlador.listarCategorias);
router.post('/categorias-erp', controlador.criarCategoria);
router.put('/categorias-erp/:id', controlador.atualizarCategoria);
router.delete('/categorias-erp/:id', controlador.excluirCategoria);

router.get('/fabricantes', controlador.listarFabricantes);
router.post('/fabricantes', controlador.criarFabricante);
router.put('/fabricantes/:id', controlador.atualizarFabricante);
router.delete('/fabricantes/:id', controlador.excluirFabricante);

router.get('/marcas-nome', controlador.listarRegrasMarca);
router.post('/marcas-nome', controlador.criarRegraMarca);
router.put('/marcas-nome/:id', controlador.atualizarRegraMarca);
router.delete('/marcas-nome/:id', controlador.excluirRegraMarca);

router.get('/abreviacoes', controlador.listarAbreviacoes);
router.post('/abreviacoes', controlador.criarAbreviacao);
router.put('/abreviacoes/:id', controlador.atualizarAbreviacao);
router.delete('/abreviacoes/:id', controlador.excluirAbreviacao);

module.exports = router;
