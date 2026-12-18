// my-node-backend/src/routes/rubrica.routes.js
const express = require('express');
const router = express.Router();
const multer = require('multer');
const rubricaController = require('../controllers/rubricaController');
const { authenticate, authorize } = require('../middlewares/auth.middleware');

// Configuración de multer en memoria para carga de archivos Word (.docx, .doc)
const uploadWord = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25 MB máximo
  fileFilter: (req, file, cb) => {
    const isDocx = file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
                   file.mimetype === 'application/msword' ||
                   file.originalname.match(/\.(docx|doc)$/i);
    if (isDocx) {
      cb(null, true);
    } else {
      cb(new Error('Formato no válido. Debe adjuntar un archivo Word (.docx o .doc).'));
    }
  }
});

// 1. Carga y procesamiento desde Word
router.post(
  '/procesar-word',
  authenticate,
  uploadWord.single('archivo'),
  rubricaController.procesarWord
);

router.post(
  '/cargar-word',
  authenticate,
  uploadWord.single('archivo'),
  rubricaController.cargarWord
);

// 2. Consulta y listado (accesible para admin, docentes, comision)
router.get('/', authenticate, rubricaController.getAll);
router.get('/:id', authenticate, rubricaController.getById);

// 3. Crear, Modificar, Eliminar y Cambiar Estado (administradores y comisión)
router.post('/', authenticate, rubricaController.create);
router.put('/:id', authenticate, rubricaController.update);
router.patch('/:id/estado', authenticate, rubricaController.changeStatus);
router.delete('/:id', authenticate, rubricaController.delete);

module.exports = router;

