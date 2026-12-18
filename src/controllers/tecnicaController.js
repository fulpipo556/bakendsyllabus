const { sequelize } = require('../models');

const Tecnica = sequelize.models.tecnica;

// Obtener todas las técnicas
exports.getAll = async (req, res) => {
  try {
    const where = {};
    if (req.query.estado) where.estado = req.query.estado;
    const tecnicas = await Tecnica.findAll({
      where,
      order: [['id', 'ASC']]
    });
    
    return res.status(200).json({
      success: true,
      data: tecnicas
    });
  } catch (error) {
    console.error('Error al obtener las Técnicas:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al obtener las Técnicas',
      error: error.message
    });
  }
};

// Obtener una Técnica por ID
exports.getById = async (req, res) => {
  try {
    const { id } = req.params;
    
    const tecnica = await Tecnica.findByPk(id);
    
    if (!tecnica) {
      return res.status(404).json({
        success: false,
        message: `Técnica con ID ${id} no encontrada`
      });
    }
    
    return res.status(200).json({
      success: true,
      data: tecnica
    });
  } catch (error) {
    console.error('Error al obtener la Técnica:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al obtener la Técnica',
      error: error.message
    });
  }
};

// Crear una nueva Técnica
exports.create = async (req, res) => {
  try {
    const { nombre, estado } = req.body;
    
    // Validaciones básicas
    if (!nombre || !nombre.trim()) {
      return res.status(400).json({
        success: false,
        message: 'El nombre de la técnica es un campo obligatorio'
      });
    }
    
    // Verificar si ya existe una técnica con el mismo nombre
    const existente = await Tecnica.findOne({ where: { nombre: nombre.trim() } });
    if (existente) {
      return res.status(400).json({
        success: false,
        message: `Ya existe una Técnica con el nombre "${nombre.trim()}"`
      });
    }
    
    // Generar código automático secuencial (TEC-001, TEC-002...)
    const ultimaTecnica = await Tecnica.findOne({
      order: [['id', 'DESC']]
    });
    
    let nuevoCodigo = 'TEC-001';
    if (ultimaTecnica && ultimaTecnica.codigo) {
      const match = ultimaTecnica.codigo.match(/\d+/);
      const ultimoNumero = match ? parseInt(match[0], 10) : 0;
      nuevoCodigo = `TEC-${String(ultimoNumero + 1).padStart(3, '0')}`;
    }
    
    // Crear la nueva técnica
    const nuevaTecnica = await Tecnica.create({
      codigo: nuevoCodigo,
      nombre: nombre.trim(),
      estado: estado || 'activo'
    });
    
    return res.status(201).json({
      success: true,
      message: 'Técnica creada exitosamente',
      data: nuevaTecnica
    });
  } catch (error) {
    console.error('Error al crear la Técnica:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al crear la Técnica',
      error: error.message
    });
  }
};

// Actualizar una Técnica
exports.update = async (req, res) => {
  try {
    const { id } = req.params;
    const { nombre, estado } = req.body;
    
    const tecnica = await Tecnica.findByPk(id);
    
    if (!tecnica) {
      return res.status(404).json({
        success: false,
        message: `Técnica con ID ${id} no encontrada`
      });
    }
    
    // Verificar si el nombre ya existe en otra técnica
    if (nombre && nombre.trim() !== tecnica.nombre) {
      const existente = await Tecnica.findOne({ where: { nombre: nombre.trim() } });
      if (existente && String(existente.id) !== String(id)) {
        return res.status(400).json({
          success: false,
          message: `Ya existe otra Técnica con el nombre "${nombre.trim()}"`
        });
      }
    }
    
    await tecnica.update({
      nombre: nombre ? nombre.trim() : tecnica.nombre,
      estado: estado || tecnica.estado
    });
    
    return res.status(200).json({
      success: true,
      message: 'Técnica actualizada exitosamente',
      data: tecnica
    });
  } catch (error) {
    console.error('Error al actualizar la Técnica:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al actualizar la Técnica',
      error: error.message
    });
  }
};

// Cambiar el estado de la Técnica (activo/inactivo)
exports.changeStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { estado } = req.body;
    
    if (!estado || !['activo', 'inactivo'].includes(estado)) {
      return res.status(400).json({
        success: false,
        message: 'El estado debe ser "activo" o "inactivo"'
      });
    }
    
    const tecnica = await Tecnica.findByPk(id);
    
    if (!tecnica) {
      return res.status(404).json({
        success: false,
        message: `Técnica con ID ${id} no encontrada`
      });
    }
    
    await tecnica.update({ estado });
    
    return res.status(200).json({
      success: true,
      message: `Estado de la Técnica cambiado a ${estado}`,
      data: tecnica
    });
  } catch (error) {
    console.error('Error al cambiar estado de la Técnica:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al cambiar el estado de la Técnica',
      error: error.message
    });
  }
};

// Eliminar una Técnica
exports.delete = async (req, res) => {
  try {
    const { id } = req.params;
    
    const tecnica = await Tecnica.findByPk(id);
    
    if (!tecnica) {
      return res.status(404).json({
        success: false,
        message: `Técnica con ID ${id} no encontrada`
      });
    }
    
    await tecnica.destroy();
    
    return res.status(200).json({
      success: true,
      message: 'Técnica eliminada exitosamente'
    });
  } catch (error) {
    console.error('Error al eliminar la Técnica:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al eliminar la Técnica',
      error: error.message
    });
  }
};

