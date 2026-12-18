const { sequelize } = require('../models');
const { QueryTypes } = require('sequelize');

// Crear tabla si no existe en la BD
const initTable = async () => {
  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS public.actividades_extracurriculares (
      id BIGSERIAL PRIMARY KEY,
      periodo_id INTEGER NOT NULL,
      semana VARCHAR(20) NOT NULL,
      fecha_inicio DATE NOT NULL,
      fecha_fin DATE NOT NULL,
      actividades TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);
};

// GET /api/actividades-extracurriculares
exports.getAll = async (req, res) => {
  try {
    await initTable();
    const items = await sequelize.query(
      `SELECT a.*, p.nombre as periodo_nombre 
       FROM public.actividades_extracurriculares a
       LEFT JOIN public.periodos p ON p.id = a.periodo_id
       ORDER BY a.fecha_inicio ASC, a.id ASC`,
      { type: QueryTypes.SELECT }
    );
    return res.json({ success: true, data: items });
  } catch (error) {
    console.error('Error al obtener todas las actividades:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/actividades-extracurriculares/periodo/:periodoId
exports.getByPeriodo = async (req, res) => {
  try {
    await initTable();
    const { periodoId } = req.params;
    const items = await sequelize.query(
      `SELECT * FROM public.actividades_extracurriculares 
       WHERE periodo_id = :periodoId 
       ORDER BY CAST(NULLIF(regexp_replace(semana, '\\D', '', 'g'), '') AS INTEGER) ASC, fecha_inicio ASC, id ASC`,
      { replacements: { periodoId }, type: QueryTypes.SELECT }
    );
    return res.json({ success: true, data: items });
  } catch (error) {
    console.error('Error al obtener actividades por periodo:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/actividades-extracurriculares
exports.create = async (req, res) => {
  try {
    await initTable();
    const { periodo_id, semana, fecha_inicio, fecha_fin, actividades } = req.body;
    if (!periodo_id || !semana || !fecha_inicio || !fecha_fin || !actividades) {
      return res.status(400).json({ success: false, message: 'Todos los campos son obligatorios' });
    }

    const [newItem] = await sequelize.query(
      `INSERT INTO public.actividades_extracurriculares 
       (periodo_id, semana, fecha_inicio, fecha_fin, actividades, created_at, updated_at) 
       VALUES (:periodo_id, :semana, :fecha_inicio, :fecha_fin, :actividades, NOW(), NOW()) 
       RETURNING *`,
      {
        replacements: { periodo_id, semana: String(semana), fecha_inicio, fecha_fin, actividades },
        type: QueryTypes.INSERT
      }
    );
    return res.status(201).json({ success: true, data: newItem[0] || newItem });
  } catch (error) {
    console.error('Error al crear actividad:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/actividades-extracurriculares/bulk
exports.bulkCreate = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    await initTable();
    const { periodo_id, items, reemplazar } = req.body;
    if (!periodo_id || !Array.isArray(items) || items.length === 0) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'periodo_id e items válidos son obligatorios' });
    }

    if (reemplazar) {
      await sequelize.query(
        `DELETE FROM public.actividades_extracurriculares WHERE periodo_id = :periodo_id`,
        { replacements: { periodo_id }, type: QueryTypes.DELETE, transaction }
      );
    }

    const inserted = [];
    for (const item of items) {
      const { semana, fecha_inicio, fecha_fin, actividades } = item;
      if (!semana || !fecha_inicio || !fecha_fin || !actividades) continue;

      if (!reemplazar) {
        // Verificar duplicado por periodo, semana y actividad
        const existing = await sequelize.query(
          `SELECT id FROM public.actividades_extracurriculares 
           WHERE periodo_id = :periodo_id AND semana = :semana AND LOWER(TRIM(actividades)) = LOWER(TRIM(:actividades))`,
          { replacements: { periodo_id, semana: String(semana), actividades }, type: QueryTypes.SELECT, transaction }
        );
        if (existing && existing.length > 0) continue;
      }

      const [resInsert] = await sequelize.query(
        `INSERT INTO public.actividades_extracurriculares 
         (periodo_id, semana, fecha_inicio, fecha_fin, actividades, created_at, updated_at) 
         VALUES (:periodo_id, :semana, :fecha_inicio, :fecha_fin, :actividades, NOW(), NOW()) 
         RETURNING *`,
        {
          replacements: { periodo_id, semana: String(semana), fecha_inicio, fecha_fin, actividades },
          type: QueryTypes.INSERT,
          transaction
        }
      );
      inserted.push(resInsert[0] || resInsert);
    }

    await transaction.commit();
    return res.status(201).json({ success: true, count: inserted.length, data: inserted });
  } catch (error) {
    await transaction.rollback();
    console.error('Error en bulkCreate actividades:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/actividades-extracurriculares/:id
exports.update = async (req, res) => {
  try {
    await initTable();
    const { id } = req.params;
    const { semana, fecha_inicio, fecha_fin, actividades } = req.body;
    const [updated] = await sequelize.query(
      `UPDATE public.actividades_extracurriculares 
       SET semana = :semana, fecha_inicio = :fecha_inicio, fecha_fin = :fecha_fin, actividades = :actividades, updated_at = NOW() 
       WHERE id = :id 
       RETURNING *`,
      {
        replacements: { id, semana: String(semana), fecha_inicio, fecha_fin, actividades },
        type: QueryTypes.UPDATE
      }
    );
    if (!updated || updated.length === 0) {
      return res.status(404).json({ success: false, message: 'Actividad no encontrada' });
    }
    return res.json({ success: true, data: updated[0] || updated });
  } catch (error) {
    console.error('Error al actualizar actividad:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// DELETE /api/actividades-extracurriculares/:id
exports.remove = async (req, res) => {
  try {
    await initTable();
    const { id } = req.params;
    await sequelize.query(
      `DELETE FROM public.actividades_extracurriculares WHERE id = :id`,
      { replacements: { id }, type: QueryTypes.DELETE }
    );
    return res.json({ success: true, message: 'Actividad eliminada correctamente' });
  } catch (error) {
    console.error('Error al eliminar actividad:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// DELETE /api/actividades-extracurriculares/periodo/:periodoId
exports.removeByPeriodo = async (req, res) => {
  try {
    await initTable();
    const { periodoId } = req.params;
    await sequelize.query(
      `DELETE FROM public.actividades_extracurriculares WHERE periodo_id = :periodoId`,
      { replacements: { periodoId }, type: QueryTypes.DELETE }
    );
    return res.json({ success: true, message: 'Actividades del periodo eliminadas correctamente' });
  } catch (error) {
    console.error('Error al eliminar actividades del periodo:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};
