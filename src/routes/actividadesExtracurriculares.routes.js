const express = require('express');
const router = express.Router();
const controller = require('../controllers/actividadesExtracurriculares.controller');
const { authenticate } = require('../middlewares/auth.middleware');

router.get('/publico', controller.getAll);
router.get('/', authenticate, controller.getAll);
router.get('/periodo/:periodoId', authenticate, controller.getByPeriodo);
router.post('/bulk', authenticate, controller.bulkCreate);
router.post('/', authenticate, controller.create);
router.put('/:id', authenticate, controller.update);
router.delete('/periodo/:periodoId', authenticate, controller.removeByPeriodo);
router.delete('/:id', authenticate, controller.remove);

module.exports = router;
