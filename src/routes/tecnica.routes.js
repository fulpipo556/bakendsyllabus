const express = require('express');
const router = express.Router();
const tecnicaController = require('../controllers/tecnicaController');
const { authenticate, authorize } = require('../middlewares/auth.middleware');

// Rutas GET: autenticadas pero sin restricción de rol (para poder usarse en combos de otros módulos)
router.get('/', authenticate, tecnicaController.getAll);
router.get('/:id', authenticate, tecnicaController.getById);

// Rutas POST, PUT, DELETE: solo administradores
router.post('/', authenticate, authorize(['administrador']), tecnicaController.create);
router.put('/:id', authenticate, authorize(['administrador']), tecnicaController.update);
router.patch('/:id/estado', authenticate, authorize(['administrador']), tecnicaController.changeStatus);
router.delete('/:id', authenticate, authorize(['administrador']), tecnicaController.delete);

module.exports = router;
