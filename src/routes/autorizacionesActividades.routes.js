const express = require('express');
const router = express.Router();
const controller = require('../controllers/autorizacionesActividades.controller');
const { authenticate, authorize } = require('../middlewares/auth.middleware');

const ROLES_DOCENTE = ['docente', 'profesor', 'administrador'];
const ROLES_AUTORIDADES = ['coordinador', 'comision', 'comision_academica', 'decano', 'subdecano', 'direccion', 'administrador'];

router.use(authenticate);

// Consultar qué etapa corresponde actualmente según el cronograma
router.get('/etapa-cronograma', authorize([...ROLES_DOCENTE, ...ROLES_AUTORIDADES]), controller.getEtapaCronograma);

// Docente: solicitar, listar sus solicitudes y cancelar
router.post('/solicitar', authorize(ROLES_DOCENTE), controller.solicitar);
router.get('/mias', authorize(ROLES_DOCENTE), controller.misSolicitudes);
router.delete('/:id/cancelar', authorize(ROLES_DOCENTE), controller.cancelar);

// Autoridades: listar bandeja de solicitudes y resolver (aprobar/rechazar)
router.get('/', authorize(ROLES_AUTORIDADES), controller.listarParaAutoridad);
router.put('/:id/resolver', authorize(ROLES_AUTORIDADES), controller.resolver);

module.exports = router;

