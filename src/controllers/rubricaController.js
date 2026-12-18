// my-node-backend/src/controllers/rubricaController.js
// Controlador para Rúbricas de Evaluación: Carga desde Word (.docx), visualización, modificación y eliminación

const mammoth = require('mammoth');
const { sequelize } = require('../models');
const { QueryTypes } = require('sequelize');

// Tabla en PostgreSQL
const initTable = async () => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS public.rubricas (
        id BIGSERIAL PRIMARY KEY,
        titulo VARCHAR(255) NOT NULL,
        descripcion TEXT,
        tipo VARCHAR(50) NOT NULL DEFAULT 'analitica',
        escala_maxima NUMERIC(6, 2) DEFAULT 10.00,
        asignatura_nombre VARCHAR(255),
        carrera_nombre VARCHAR(255),
        archivo_nombre VARCHAR(255),
        criterios JSONB DEFAULT '[]'::jsonb,
        filas_tabla JSONB DEFAULT '{"headers": [], "rows": []}'::jsonb,
        texto_extraido TEXT,
        creado_por INTEGER,
        creado_por_nombre VARCHAR(255),
        estado VARCHAR(20) NOT NULL DEFAULT 'activo',
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
    `);
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_rubricas_estado ON public.rubricas(estado);
      ALTER TABLE public.rubricas ADD COLUMN IF NOT EXISTS tecnica_id INTEGER;
      ALTER TABLE public.rubricas ADD COLUMN IF NOT EXISTS tecnica_nombre VARCHAR(255);
      CREATE INDEX IF NOT EXISTS idx_rubricas_tecnica_id ON public.rubricas(tecnica_id);
    `);
  } catch (err) {
    console.error('Error al inicializar tabla rubricas:', err);
  }
};

// Ejecutar initTable
initTable();

/**
 * Procesa un archivo Word (.docx) y extrae estructura de rúbrica
 * Soporta el formato oficial UNESUM (con encabezados institucionales y matriz Calificación)
 * así como formatos tabulares generales.
 */
async function extraerRubricaDeWord(buffer, originalname) {
  // 1. Extraer HTML y texto plano
  const [htmlResult, textResult] = await Promise.all([
    mammoth.convertToHtml({ buffer }),
    mammoth.extractRawText({ buffer })
  ]);

  const html = htmlResult.value || '';
  const rawText = textResult.value || '';

  // 2. Extraer posibles metadatos del texto plano
  const textLines = rawText
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);

  let titulo = '';
  let descripcion = '';
  let facultad_nombre = null;
  let carrera_nombre = null;
  let asignatura_nombre = null;
  let semestre = null;
  let docente_nombre = null;
  let tema = null;
  let periodo_nombre = null;

  for (const line of textLines) {
    if (!facultad_nombre && line.match(/FACULTAD\s+(?:DE\s+)?([^\n]+)/i)) {
      facultad_nombre = line.match(/FACULTAD\s+(?:DE\s+)?([^\n]+)/i)[1].trim();
    }
    if (!carrera_nombre && line.match(/CARRERA\s+(?:DE\s+)?([^\n]+)/i)) {
      carrera_nombre = line.match(/CARRERA\s+(?:DE\s+)?([^\n]+)/i)[1].trim();
    }
    if (!titulo && line.match(/RÚBRICA\s+(?:PARA\s+)?([^\n]+)/i)) {
      titulo = line.trim();
    }
    if (!periodo_nombre && line.match(/PERIODO\s+(?:ACADÉMICO|ACADEMICO)?:?\s*([^\n]+)/i)) {
      periodo_nombre = line.match(/PERIODO\s+(?:ACADÉMICO|ACADEMICO)?:?\s*([^\n]+)/i)[1].trim();
    }
    if (!asignatura_nombre && line.match(/ASIGNATURA:\s*([^\n]+)/i)) {
      asignatura_nombre = line.match(/ASIGNATURA:\s*([^\n]+)/i)[1].trim();
    }
    if (!semestre && line.match(/SEMESTRE:\s*([^\n]+)/i)) {
      semestre = line.match(/SEMESTRE:\s*([^\n]+)/i)[1].trim();
    }
    if (!docente_nombre && line.match(/DOCENTE:\s*([^\n]+)/i)) {
      docente_nombre = line.match(/DOCENTE:\s*([^\n]+)/i)[1].trim();
    }
    if (!tema && line.match(/TEMA:\s*([^\n]+)/i)) {
      tema = line.match(/TEMA:\s*([^\n]+)/i)[1].trim();
    }
  }

  // Fallback para título si no se encontró con la palabra RÚBRICA
  if (!titulo) {
    for (let i = 0; i < Math.min(5, textLines.length); i++) {
      const line = textLines[i];
      if (line.toLowerCase().includes('evaluación') || line.toLowerCase().includes('evaluacion') || line.toLowerCase().includes('taller')) {
        titulo = line;
        break;
      }
    }
  }

  if (!titulo) {
    if (textLines.length > 0 && textLines[0].length < 120) {
      titulo = textLines[0];
    } else {
      titulo = (originalname || 'Rúbrica de Evaluación')
        .replace(/\.[^/.]+$/, '')
        .replace(/[-_]+/g, ' ')
        .trim();
    }
  }

  // Descripción
  if (tema) {
    descripcion = `Tema: ${tema}` + (semestre ? ` | Semestre: ${semestre}` : '');
  }

  // 3. Parsear tablas
  const tables = parseHtmlTables(html);
  let headers = [];
  let rows = [];
  let criterios = [];
  let escala_maxima = 10.0;

  if (tables.length > 0) {
    // Buscar si hay una fila con "Criterio" (formato institucional)
    let targetTable = null;
    let critRowIdx = -1;

    for (const tbl of tables) {
      const idx = tbl.findIndex(r => r.some(c => c.toLowerCase().includes('criterio')));
      if (idx !== -1) {
        targetTable = tbl;
        critRowIdx = idx;
        break;
      }
    }

    if (targetTable && critRowIdx !== -1) {
      // Si el título no se había extraído de texto plano, buscarlo en las filas superiores de la tabla
      if (!titulo && critRowIdx > 0) {
        for (let i = 0; i < critRowIdx; i++) {
          const rowText = (targetTable[i].join(' ') || '').trim();
          if (rowText) {
            titulo = rowText;
            break;
          }
        }
      }
      // === FORMATO OFICIAL UNESUM DETECTADO ===
      const headerRow1 = targetTable[critRowIdx]; // e.g. ["Criterios de Evaluación", "Calificación", "Nota final"]
      const headerRow2 = targetTable[critRowIdx + 1]; // e.g. ["", "Excelente (0,1)", "Muy bueno (0,07)", "Bueno (0,05)", "Poco Satisfactorio (0,02)", ""]

      let levelHeaders = [];
      let levelIndices = [];

      if (headerRow2 && headerRow2.length > 1) {
        headerRow2.forEach((cell, idx) => {
          const val = cell.trim();
          if (val && idx > 0 && idx < headerRow2.length - 1) {
            levelHeaders.push(val);
            levelIndices.push(idx);
          } else if (val && !headerRow1.some(h => h.toLowerCase().includes('criterio'))) {
            levelHeaders.push(val);
            levelIndices.push(idx);
          }
        });
      }

      if (levelHeaders.length > 0) {
        // Matriz con niveles identificados
        headers = ["Criterios de Evaluación", ...levelHeaders, "Nota final"];
        const dataRows = targetTable
          .slice(critRowIdx + 2)
          .filter(r => r[0] && r[0].trim() && !r[0].toLowerCase().startsWith('observaci'));
        rows = dataRows;

        let sumaPuntajeMax = 0;
        criterios = dataRows.map((r, rIdx) => {
          const nombreCriterio = r[0] || `Criterio ${rIdx + 1}`;
          let maxCritScore = 0;
          const niveles = levelHeaders.map((lh, lIdx) => {
            const cellIdx = levelIndices[lIdx];
            const desc = r[cellIdx] || '';
            const pts = extraerPuntaje(lh);
            if (pts && pts > maxCritScore) maxCritScore = pts;
            return {
              id: lIdx + 1,
              nombre: lh,
              puntaje: pts,
              descripcion: desc
            };
          });

          sumaPuntajeMax += maxCritScore;
          return {
            id: rIdx + 1,
            nombre: nombreCriterio,
            ponderacion: maxCritScore > 0 ? `${maxCritScore} pts` : '',
            niveles
          };
        });

        if (sumaPuntajeMax > 0) {
          escala_maxima = Math.round(sumaPuntajeMax * 100) / 100;
        }
      } else {
        // Tabla estándar con encabezados en critRowIdx
        headers = headerRow1;
        rows = targetTable.slice(critRowIdx + 1);
      }
    } else {
      // Fallback genérico para cualquier otra tabla
      const mainTable = tables.reduce((prev, current) => {
        const prevCells = prev.reduce((acc, r) => acc + r.length, 0);
        const currCells = current.reduce((acc, r) => acc + r.length, 0);
        return currCells > prevCells ? current : prev;
      }, tables[0]);

      if (mainTable.length >= 2) {
        headers = mainTable[0];
        rows = mainTable.slice(1);

        const headerCol1 = (headers[1] || '').toLowerCase();
        const hasWeightCol = headerCol1.includes('ponder') || headerCol1.includes('%') || headerCol1.includes('peso') || headerCol1.includes('punt');

        const levelStartIndex = hasWeightCol ? 2 : 1;
        const levelHeaders = headers.slice(levelStartIndex);

        let maxScoreFound = 0;
        levelHeaders.forEach(lh => {
          const score = extraerPuntaje(lh);
          if (score && score > maxScoreFound) maxScoreFound = score;
        });
        if (maxScoreFound > 0) escala_maxima = maxScoreFound;

        criterios = rows.map((r, rIdx) => {
          const nombreCriterio = r[0] || `Criterio ${rIdx + 1}`;
          const ponderacion = hasWeightCol ? (r[1] || '') : '';
          const niveles = levelHeaders.map((lh, lIdx) => {
            const cellIndex = levelStartIndex + lIdx;
            const cellContent = r[cellIndex] || '';
            return {
              id: lIdx + 1,
              nombre: lh || `Nivel ${lIdx + 1}`,
              puntaje: extraerPuntaje(lh),
              descripcion: cellContent
            };
          });

          return {
            id: rIdx + 1,
            nombre: nombreCriterio,
            ponderacion,
            niveles
          };
        });
      }
    }
  }

  return {
    titulo,
    descripcion,
    tipo: 'analitica',
    escala_maxima,
    asignatura_nombre,
    carrera_nombre,
    facultad_nombre,
    docente_nombre,
    semestre,
    tema,
    periodo_nombre,
    archivo_nombre: originalname || null,
    criterios,
    filas_tabla: {
      headers,
      rows
    },
    texto_extraido: rawText
  };
}

/**
 * 1. PROCESAR WORD (VISTA PREVIA SIN GUARDAR)
 * POST /api/rubricas/procesar-word
 */
exports.procesarWord = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'No se ha adjuntado ningún archivo Word (.docx o .doc)'
      });
    }

    const resultado = await extraerRubricaDeWord(req.file.buffer, req.file.originalname);

    return res.status(200).json({
      success: true,
      message: 'Documento Word procesado exitosamente',
      preview: resultado
    });
  } catch (error) {
    console.error('Error al procesar archivo Word de rúbrica:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al procesar el archivo Word: ' + error.message
    });
  }
};

/**
 * 2. CARGAR Y GUARDAR DIRECTO DESDE WORD
 * POST /api/rubricas/cargar-word
 */
exports.cargarWord = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'No se ha subido ningún archivo'
      });
    }

    const extraido = await extraerRubricaDeWord(req.file.buffer, req.file.originalname);

    // Permite sobreescribir datos desde el formulario si el usuario los proporcionó
    const titulo = req.body.titulo?.trim() || extraido.titulo;
    const descripcion = req.body.descripcion?.trim() || extraido.descripcion;
    const tipo = req.body.tipo || extraido.tipo;
    const escala_maxima = req.body.escala_maxima ? parseFloat(req.body.escala_maxima) : extraido.escala_maxima;
    const tecnica_id = req.body.tecnica_id ? parseInt(req.body.tecnica_id, 10) : null;
    const tecnica_nombre = req.body.tecnica_nombre?.trim() || null;
    const asignatura_nombre = req.body.asignatura_nombre?.trim() || null;
    const carrera_nombre = req.body.carrera_nombre?.trim() || null;

    const [nueva] = await sequelize.query(`
      INSERT INTO public.rubricas (
        titulo, descripcion, tipo, escala_maxima,
        tecnica_id, tecnica_nombre,
        asignatura_nombre, carrera_nombre, archivo_nombre,
        criterios, filas_tabla, texto_extraido,
        creado_por, creado_por_nombre, estado, created_at, updated_at
      ) VALUES (
        :titulo, :descripcion, :tipo, :escala_maxima,
        :tecnica_id, :tecnica_nombre,
        :asignatura_nombre, :carrera_nombre, :archivo_nombre,
        :criterios::jsonb, :filas_tabla::jsonb, :texto_extraido,
        :creado_por, :creado_por_nombre, 'activo', NOW(), NOW()
      )
      RETURNING *;
    `, {
      replacements: {
        titulo,
        descripcion,
        tipo,
        escala_maxima,
        tecnica_id,
        tecnica_nombre,
        asignatura_nombre,
        carrera_nombre,
        archivo_nombre: req.file.originalname,
        criterios: JSON.stringify(extraido.criterios || []),
        filas_tabla: JSON.stringify(extraido.filas_tabla || { headers: [], rows: [] }),
        texto_extraido: extraido.texto_extraido || '',
        creado_por: req.user?.id || null,
        creado_por_nombre: req.user?.nombre || req.user?.name || 'Administrador'
      },
      type: QueryTypes.INSERT
    });

    const rubricaCreada = Array.isArray(nueva) ? nueva[0] : nueva;

    return res.status(201).json({
      success: true,
      message: 'Rúbrica cargada desde Word y guardada en la base de datos exitosamente',
      data: rubricaCreada
    });
  } catch (error) {
    console.error('Error al cargar rúbrica desde Word:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al cargar rúbrica desde Word: ' + error.message
    });
  }
};

/**
 * 3. OBTENER TODAS LAS RÚBRICAS
 * GET /api/rubricas
 */
exports.getAll = async (req, res) => {
  try {
    const { estado, search, tecnica_id } = req.query;
    let query = `SELECT * FROM public.rubricas WHERE 1=1`;
    const replacements = {};

    if (estado && estado !== 'todos') {
      query += ` AND estado = :estado`;
      replacements.estado = estado;
    }

    if (tecnica_id && tecnica_id !== 'todas') {
      query += ` AND tecnica_id = :tecnica_id`;
      replacements.tecnica_id = parseInt(tecnica_id, 10);
    }

    if (search && search.trim()) {
      query += ` AND (
        titulo ILIKE :search
        OR descripcion ILIKE :search
        OR asignatura_nombre ILIKE :search
        OR carrera_nombre ILIKE :search
        OR archivo_nombre ILIKE :search
      )`;
      replacements.search = `%${search.trim()}%`;
    }

    query += ` ORDER BY id DESC`;

    const rubricas = await sequelize.query(query, {
      replacements,
      type: QueryTypes.SELECT
    });

    return res.status(200).json({
      success: true,
      total: rubricas.length,
      data: rubricas
    });
  } catch (error) {
    console.error('Error al obtener rúbricas:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al obtener rúbricas: ' + error.message
    });
  }
};

/**
 * 4. OBTENER RÚBRICA POR ID
 * GET /api/rubricas/:id
 */
exports.getById = async (req, res) => {
  try {
    const { id } = req.params;
    const [rubrica] = await sequelize.query(`
      SELECT * FROM public.rubricas WHERE id = :id LIMIT 1
    `, {
      replacements: { id },
      type: QueryTypes.SELECT
    });

    if (!rubrica) {
      return res.status(404).json({
        success: false,
        message: `Rúbrica con ID ${id} no encontrada`
      });
    }

    return res.status(200).json({
      success: true,
      data: rubrica
    });
  } catch (error) {
    console.error('Error al obtener rúbrica:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al obtener rúbrica: ' + error.message
    });
  }
};

/**
 * 5. CREAR RÚBRICA MANUALMENTE
 * POST /api/rubricas
 */
exports.create = async (req, res) => {
  try {
    const {
      titulo,
      descripcion,
      tipo = 'analitica',
      escala_maxima = 10.00,
      tecnica_id = null,
      tecnica_nombre = null,
      asignatura_nombre,
      carrera_nombre,
      criterios = [],
      filas_tabla = { headers: [], rows: [] },
      archivo_nombre = null,
      texto_extraido = null
    } = req.body;

    if (!titulo || !titulo.trim()) {
      return res.status(400).json({
        success: false,
        message: 'El título de la rúbrica es obligatorio'
      });
    }

    const [nueva] = await sequelize.query(`
      INSERT INTO public.rubricas (
        titulo, descripcion, tipo, escala_maxima,
        tecnica_id, tecnica_nombre,
        asignatura_nombre, carrera_nombre, archivo_nombre,
        criterios, filas_tabla, texto_extraido,
        creado_por, creado_por_nombre, estado, created_at, updated_at
      ) VALUES (
        :titulo, :descripcion, :tipo, :escala_maxima,
        :tecnica_id, :tecnica_nombre,
        :asignatura_nombre, :carrera_nombre, :archivo_nombre,
        :criterios::jsonb, :filas_tabla::jsonb, :texto_extraido,
        :creado_por, :creado_por_nombre, 'activo', NOW(), NOW()
      )
      RETURNING *;
    `, {
      replacements: {
        titulo: titulo.trim(),
        descripcion: descripcion?.trim() || '',
        tipo,
        escala_maxima: parseFloat(escala_maxima) || 10.00,
        tecnica_id: tecnica_id ? parseInt(tecnica_id, 10) : null,
        tecnica_nombre: tecnica_nombre?.trim() || null,
        asignatura_nombre: asignatura_nombre?.trim() || null,
        carrera_nombre: carrera_nombre?.trim() || null,
        archivo_nombre,
        criterios: JSON.stringify(criterios || []),
        filas_tabla: JSON.stringify(filas_tabla || { headers: [], rows: [] }),
        texto_extraido: texto_extraido || '',
        creado_por: req.user?.id || null,
        creado_por_nombre: req.user?.nombre || req.user?.name || 'Administrador'
      },
      type: QueryTypes.INSERT
    });

    const rubricaCreada = Array.isArray(nueva) ? nueva[0] : nueva;

    return res.status(201).json({
      success: true,
      message: 'Rúbrica creada exitosamente',
      data: rubricaCreada
    });
  } catch (error) {
    console.error('Error al crear rúbrica:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al crear rúbrica: ' + error.message
    });
  }
};

/**
 * 6. MODIFICAR RÚBRICA EXISTENTE
 * PUT /api/rubricas/:id
 */
exports.update = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      titulo,
      descripcion,
      tipo,
      escala_maxima,
      tecnica_id,
      tecnica_nombre,
      asignatura_nombre,
      carrera_nombre,
      criterios,
      filas_tabla,
      estado
    } = req.body;

    const [existente] = await sequelize.query(`
      SELECT id FROM public.rubricas WHERE id = :id LIMIT 1
    `, {
      replacements: { id },
      type: QueryTypes.SELECT
    });

    if (!existente) {
      return res.status(404).json({
        success: false,
        message: `Rúbrica con ID ${id} no encontrada`
      });
    }

    const updates = [];
    const replacements = { id };

    if (titulo !== undefined) {
      updates.push('titulo = :titulo');
      replacements.titulo = titulo.trim();
    }
    if (descripcion !== undefined) {
      updates.push('descripcion = :descripcion');
      replacements.descripcion = descripcion.trim();
    }
    if (tipo !== undefined) {
      updates.push('tipo = :tipo');
      replacements.tipo = tipo;
    }
    if (escala_maxima !== undefined) {
      updates.push('escala_maxima = :escala_maxima');
      replacements.escala_maxima = parseFloat(escala_maxima) || 10.00;
    }
    if (tecnica_id !== undefined) {
      updates.push('tecnica_id = :tecnica_id');
      replacements.tecnica_id = tecnica_id ? parseInt(tecnica_id, 10) : null;
    }
    if (tecnica_nombre !== undefined) {
      updates.push('tecnica_nombre = :tecnica_nombre');
      replacements.tecnica_nombre = tecnica_nombre ? tecnica_nombre.trim() : null;
    }
    if (asignatura_nombre !== undefined) {
      updates.push('asignatura_nombre = :asignatura_nombre');
      replacements.asignatura_nombre = asignatura_nombre ? asignatura_nombre.trim() : null;
    }
    if (carrera_nombre !== undefined) {
      updates.push('carrera_nombre = :carrera_nombre');
      replacements.carrera_nombre = carrera_nombre ? carrera_nombre.trim() : null;
    }
    if (criterios !== undefined) {
      updates.push('criterios = :criterios::jsonb');
      replacements.criterios = JSON.stringify(criterios || []);
    }
    if (filas_tabla !== undefined) {
      updates.push('filas_tabla = :filas_tabla::jsonb');
      replacements.filas_tabla = JSON.stringify(filas_tabla || { headers: [], rows: [] });
    }
    if (estado !== undefined) {
      updates.push('estado = :estado');
      replacements.estado = estado;
    }

    updates.push('updated_at = NOW()');

    const updateQuery = `
      UPDATE public.rubricas
      SET ${updates.join(', ')}
      WHERE id = :id
      RETURNING *;
    `;

    const [actualizada] = await sequelize.query(updateQuery, {
      replacements,
      type: QueryTypes.UPDATE
    });

    const resultado = Array.isArray(actualizada) ? actualizada[0] : actualizada;

    return res.status(200).json({
      success: true,
      message: 'Rúbrica actualizada exitosamente',
      data: resultado
    });
  } catch (error) {
    console.error('Error al actualizar rúbrica:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al actualizar rúbrica: ' + error.message
    });
  }
};

/**
 * 7. ELIMINAR RÚBRICA
 * DELETE /api/rubricas/:id
 */
exports.delete = async (req, res) => {
  try {
    const { id } = req.params;

    const [existente] = await sequelize.query(`
      SELECT id, titulo FROM public.rubricas WHERE id = :id LIMIT 1
    `, {
      replacements: { id },
      type: QueryTypes.SELECT
    });

    if (!existente) {
      return res.status(404).json({
        success: false,
        message: `Rúbrica con ID ${id} no encontrada`
      });
    }

    await sequelize.query(`
      DELETE FROM public.rubricas WHERE id = :id
    `, {
      replacements: { id },
      type: QueryTypes.DELETE
    });

    return res.status(200).json({
      success: true,
      message: `Rúbrica "${existente.titulo}" eliminada correctamente de la base de datos`
    });
  } catch (error) {
    console.error('Error al eliminar rúbrica:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al eliminar rúbrica: ' + error.message
    });
  }
};

/**
 * 8. CAMBIAR ESTADO (ACTIVO/INACTIVO)
 * PATCH /api/rubricas/:id/estado
 */
exports.changeStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { estado } = req.body;

    if (!['activo', 'inactivo'].includes(estado)) {
      return res.status(400).json({
        success: false,
        message: 'Estado inválido. Debe ser "activo" o "inactivo"'
      });
    }

    const [actualizada] = await sequelize.query(`
      UPDATE public.rubricas
      SET estado = :estado, updated_at = NOW()
      WHERE id = :id
      RETURNING *;
    `, {
      replacements: { id, estado },
      type: QueryTypes.UPDATE
    });

    const resultado = Array.isArray(actualizada) ? actualizada[0] : actualizada;

    return res.status(200).json({
      success: true,
      message: `Estado de la rúbrica cambiado a ${estado}`,
      data: resultado
    });
  } catch (error) {
    console.error('Error al cambiar estado de rúbrica:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al cambiar estado: ' + error.message
    });
  }
};

