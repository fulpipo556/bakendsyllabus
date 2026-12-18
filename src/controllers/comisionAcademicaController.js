// comisionAcademicaController.js
// Controlador para la Comisión Académica

const db = require('../models');
const { Op } = require('sequelize');

// Helper: verificar documentos existentes para un listado de asignaturas en un periodo
async function verificarDocumentosPorPeriodo(asignaturas, periodoId) {
  if (!periodoId || !asignaturas.length) return asignaturas;
  
  const asignaturaIds = asignaturas.map(a => a.id);
  
  // Resolver nombre del periodo para buscar por AMBOS formatos (ID y nombre)
  // Algunos registros guardaron el nombre, otros el ID
  const periodoStr = periodoId.toString();
  let periodoValues = [periodoStr];
  try {
    const periodoRecord = await db.Periodo.findByPk(parseInt(periodoStr));
    if (periodoRecord && periodoRecord.nombre) {
      periodoValues.push(periodoRecord.nombre);
    }
  } catch(e) { /* si falla, solo busca por ID */ }
  
  console.log('🔍 verificarDocumentosPorPeriodo:', {
    periodoId,
    periodoValues,
    totalAsignaturas: asignaturaIds.length,
    primerosIds: asignaturaIds.slice(0, 5)
  });
  
  const periodoWhere = { [Op.in]: periodoValues };
  
  // Buscar syllabi en tabla general (Syllabus) — paranoid:true filtra deletedAt
  const syllabiExistentes = await db.Syllabus.findAll({
    where: {
      asignatura_id: { [Op.in]: asignaturaIds },
      periodo: periodoWhere
    },
    attributes: ['id', 'asignatura_id'],
    raw: true
  });
  
  // Buscar syllabi en tabla de comisión académica
  const syllabiComision = await db.SyllabusComisionAcademica.findAll({
    where: {
      asignatura_id: { [Op.in]: asignaturaIds },
      periodo: periodoWhere
    },
    attributes: ['id', 'asignatura_id'],
    raw: true
  });
  
  // Buscar programas analíticos — varias estrategias en orden de prioridad

  // 1) POR NOMBRE en columna 'nombre' (funciona para programas subidos por archivo)
  //    La columna nombre = nombre de la asignatura guardado al subir el archivo
  const nombresAsignaturas = asignaturas.map(a => a.nombre).filter(Boolean);
  let programasPorNombre = [];
  if (nombresAsignaturas.length > 0) {
    // Buscar todos los programas sin asignatura_id y comparar nombre en JS (case insensitive)
    const sinId = await db.ProgramasAnaliticos.findAll({
      where: { asignatura_id: null },
      attributes: ['id', 'nombre', 'datos_tabla'],
      raw: true
    });
    for (const prog of sinId) {
      // Comparar contra columna 'nombre'
      const progNombre = (prog.nombre || '').toLowerCase().trim();
      let matchedAsig = asignaturas.find(a =>
        a.nombre && progNombre && (
          progNombre.includes(a.nombre.toLowerCase().trim()) ||
          a.nombre.toLowerCase().trim().includes(progNombre)
        )
      );
      // Si no coincide por 'nombre', intentar por datos_tabla.datos_generales.asignatura
      if (!matchedAsig && prog.datos_tabla) {
        try {
          const datos = typeof prog.datos_tabla === 'string' ? JSON.parse(prog.datos_tabla) : prog.datos_tabla;
          const jsonAsig = (datos?.datos_generales?.asignatura || '').toLowerCase().trim();
          if (jsonAsig) {
            matchedAsig = asignaturas.find(a =>
              a.nombre && jsonAsig && (
                jsonAsig.includes(a.nombre.toLowerCase().trim()) ||
                a.nombre.toLowerCase().trim().includes(jsonAsig)
              )
            );
          }
        } catch (e) { /* ignore */ }
      }
      if (matchedAsig) {
        programasPorNombre.push({ id: prog.id, asignatura_id: matchedAsig.id });
      }
    }
  }

  // 2) Por asignatura_id (sin filtrar periodo) — cubre cualquier discrepancia de formato de periodo
  const programasPorAsignatura = await db.ProgramasAnaliticos.findAll({
    where: {
      asignatura_id: { [Op.in]: asignaturaIds }
    },
    attributes: ['id', 'asignatura_id', 'periodo'],
    raw: true
  });

  // 3) Por asignatura_id + periodo exacto (más específico, sobreescribe el anterior)
  const programasExistentes = await db.ProgramasAnaliticos.findAll({
    where: {
      asignatura_id: { [Op.in]: asignaturaIds },
      periodo: periodoWhere
    },
    attributes: ['id', 'asignatura_id'],
    raw: true
  });

  console.log('📊 Resultados verificación:', {
    syllabiGeneral: syllabiExistentes.length,
    syllabiComision: syllabiComision.length,
    programasPorNombre: programasPorNombre.length,
    programasPorAsignatura: programasPorAsignatura.length,
    programasExactos: programasExistentes.length
  });
  
  // Crear mapas de lookup — comisión tiene prioridad sobre la tabla general
  const syllabiMap = {};
  const syllabiSourceMap = {};
  syllabiExistentes.forEach(s => { syllabiMap[s.asignatura_id] = s.id; syllabiSourceMap[s.asignatura_id] = 'general'; });
  syllabiComision.forEach(s => { syllabiMap[s.asignatura_id] = s.id; syllabiSourceMap[s.asignatura_id] = 'comision'; }); // sobrescribe si hay en ambas
  
  const programasMap = {};
  // Por nombre tiene menor prioridad
  programasPorNombre.forEach(p => { programasMap[p.asignatura_id] = p.id; });
  // Por asignatura_id (sin periodo) tiene prioridad media
  programasPorAsignatura.forEach(p => { programasMap[p.asignatura_id] = p.id; });
  // Con asignatura_id + periodo exacto tiene mayor prioridad
  programasExistentes.forEach(p => { programasMap[p.asignatura_id] = p.id; });
  
  // Enriquecer asignaturas con estado real
  return asignaturas.map(asig => ({
    ...asig,
    tiene_syllabus: !!syllabiMap[asig.id],
    syllabus_id: syllabiMap[asig.id] || null,
    syllabus_source: syllabiSourceMap[asig.id] || null,
    tiene_programa: !!programasMap[asig.id],
    programa_id: programasMap[asig.id] || null
  }));
}

// 🏫 OBTENER ESTRUCTURA COMPLETA DE LA FACULTAD O CARRERA ESPECÍFICA
exports.obtenerEstructuraFacultad = async (req, res) => {
  try {
    const user = req.user;
    const periodoId = req.query.periodo || null; // Periodo para verificar documentos
    
    console.log('👤 Usuario:', {
      id: user.id,
      nombre: user.nombres,
      rol: user.rol,
      facultad: user.facultad,
      carrera: user.carrera,
      carrera_id: user.carrera_id
    });
    
    // CASO 1b: Si no tiene carrera_id pero sí tiene carrera (texto), buscar por nombre
    if (!user.carrera_id && user.carrera) {
      const carreraNombre = (user.carrera || '').trim();
      console.log(`🔍 CASO 1b: Buscando carrera por nombre: "${carreraNombre}"`);
      const { Op } = require('sequelize');
      // 1) Buscar coincidencia exacta insensible a mayúsculas
      let carreraByName = await db.Carrera.findOne({
        where: { nombre: { [Op.iLike]: carreraNombre } }
      });
      // 2) Si no encuentra, buscar por LIKE parcial (contiene el texto)
      if (!carreraByName) {
        carreraByName = await db.Carrera.findOne({
          where: { nombre: { [Op.iLike]: `%${carreraNombre}%` } }
        });
      }
      if (carreraByName) {
        user.carrera_id = carreraByName.id;
        console.log(`✅ Carrera encontrada por nombre: "${carreraByName.nombre}", id: ${user.carrera_id}`);
      } else {
        // Mostrar todas las carreras disponibles para diagnóstico
        const todasCarreras = await db.Carrera.findAll({ attributes: ['id', 'nombre'] });
        console.log(`⚠️ No se encontró carrera con nombre "${carreraNombre}". Disponibles:`, todasCarreras.map(c => c.nombre));
      }
    }

    // CASO 1: Si el usuario tiene carrera_id asignada, mostrar SOLO esa carrera
    if (user.carrera_id) {
      console.log(`🎓 ✅ CASO 1: Usuario tiene carrera_id asignada: ${user.carrera_id}`);
      
      const carrera = await db.Carrera.findByPk(user.carrera_id, {
        include: [
          {
            model: db.Facultad,
            as: 'facultad',
            attributes: ['id', 'nombre']
          },
          {
            model: db.Malla,
            as: 'mallas',
            required: false
          },
          {
            model: db.Asignatura,
            as: 'asignaturas',
            required: false,
            include: [
              {
                model: db.Nivel,
                as: 'nivel',
                attributes: ['id', 'nombre']
              },
              {
                model: db.DistribucionHoras,
                as: 'horas'
              }
            ]
          }
        ]
      });
      
      if (!carrera) {
        return res.status(404).json({
          success: false,
          message: 'Carrera no encontrada'
        });
      }
      
      const asignaturasBase = (carrera.asignaturas || []).map(asig => ({
        id: asig.id,
        nombre: asig.nombre,
        codigo: asig.codigo,
        nivel: asig.nivel ? asig.nivel.nombre : 'Sin nivel',
        estado: asig.estado,
        horas: asig.horas ? {
          horasDocencia: asig.horas.horas_docencia,
          horasPractica: asig.horas.horas_practica,
          horasAutonoma: asig.horas.horas_autonoma,
          horasVinculacion: asig.horas.horas_vinculacion,
          horasPracticaPreprofesional: asig.horas.horas_practica_preprofesional
        } : null,
        tiene_syllabus: false,
        syllabus_id: null,
        tiene_programa: false,
        programa_id: null
      }));
      
      // Verificar documentos reales si hay periodo
      const asignaturasConEstado = await verificarDocumentosPorPeriodo(asignaturasBase, periodoId);
      
      const estructura = {
        facultad: {
          id: carrera.facultad.id,
          nombre: carrera.facultad.nombre
        },
        carreras: [{
          id: carrera.id,
          nombre: carrera.nombre,
          mallas: carrera.mallas || [],
          asignaturas: asignaturasConEstado
        }]
      };
      
      console.log('📦 RESPUESTA (CASO 1 - Una sola carrera):', {
        facultad: estructura.facultad.nombre,
        total_carreras: estructura.carreras.length,
        carrera: estructura.carreras[0].nombre,
        total_asignaturas: estructura.carreras[0].asignaturas.length,
        conSyllabus: asignaturasConEstado.filter(a => a.tiene_syllabus).length,
        conPrograma: asignaturasConEstado.filter(a => a.tiene_programa).length
      });
      
      return res.status(200).json({
        success: true,
        data: estructura
      });
    }
    
    // CASO 2: Si no tiene carrera_id pero tiene facultad, mostrar todas las carreras
    if (!user.facultad) {
      return res.status(400).json({
        success: false,
        message: 'El usuario no tiene una facultad ni carrera asignada'
      });
    }
    
    console.log(`🏫 ⚠️ CASO 2: Usuario NO tiene carrera_id, usando facultad: ${user.facultad}`);
    
    // Buscar la facultad
    const facultad = await db.Facultad.findOne({
      where: { nombre: user.facultad }
    });
    
    if (!facultad) {
      return res.status(404).json({
        success: false,
        message: 'Facultad no encontrada'
      });
    }
    
    // Obtener todas las carreras de la facultad
    const carreras = await db.Carrera.findAll({
      where: { facultad_id: facultad.id },
      order: [['nombre', 'ASC']],
      include: [
        {
          model: db.Malla,
          as: 'mallas',
          required: false
        },
        {
          model: db.Asignatura,
          as: 'asignaturas',
          required: false,
          include: [
            {
              model: db.Nivel,
              as: 'nivel',
              attributes: ['id', 'nombre']
            },
            {
              model: db.DistribucionHoras,
              as: 'horas'
            }
          ]
        }
      ]
    });
    
    // Construir la estructura jerárquica con verificación real de documentos
    const carrerasConEstado = await Promise.all(carreras.map(async (carrera) => {
      const asignaturasBase = (carrera.asignaturas || []).map(asig => ({
        id: asig.id,
        nombre: asig.nombre,
        codigo: asig.codigo,
        nivel: asig.nivel ? asig.nivel.nombre : 'Sin nivel',
        estado: asig.estado,
        horas: asig.horas ? {
          horasDocencia: asig.horas.horas_docencia,
          horasPractica: asig.horas.horas_practica,
          horasAutonoma: asig.horas.horas_autonoma,
          horasVinculacion: asig.horas.horas_vinculacion,
          horasPracticaPreprofesional: asig.horas.horas_practica_preprofesional
        } : null,
        tiene_syllabus: false,
        syllabus_id: null,
        tiene_programa: false,
        programa_id: null
      }));
      
      const asignaturasConEstado = await verificarDocumentosPorPeriodo(asignaturasBase, periodoId);
      
      return {
        id: carrera.id,
        nombre: carrera.nombre,
        mallas: carrera.mallas || [],
        asignaturas: asignaturasConEstado
      };
    }));
    
    const estructura = {
      facultad: {
        id: facultad.id,
        nombre: facultad.nombre
      },
      carreras: carrerasConEstado
    };
    
    console.log('📦 RESPUESTA (CASO 2 - Todas las carreras):', {
      facultad: estructura.facultad.nombre,
      total_carreras: estructura.carreras.length,
      carreras: estructura.carreras.map(c => c.nombre)
    });
    
    return res.status(200).json({
      success: true,
      data: estructura
    });
    
  } catch (error) {
    console.error('❌ Error al obtener estructura de facultad:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al obtener la estructura de la facultad',
      error: error.message
    });
  }
};

// 📚 OBTENER ASIGNATURAS DE UNA CARRERA ESPECÍFICA
exports.obtenerAsignaturasCarrera = async (req, res) => {
  try {
    const { carrera_id } = req.params;
    const user = req.user;
    
    // Verificar que la carrera pertenezca a la facultad del usuario
    const carrera = await db.Carrera.findByPk(carrera_id, {
      include: [
        {
          model: db.Facultad,
          as: 'facultad',
          attributes: ['id', 'nombre']
        }
      ]
    });
    
    if (!carrera) {
      return res.status(404).json({
        success: false,
        message: 'Carrera no encontrada'
      });
    }
    
    // Si es comision_academica, validar que sea de su facultad o carrera
    if (user.rol === 'comision_academica' || user.rol === 'comision') {
      // Si tiene carrera_id, validar que sea su carrera
      if (user.carrera_id && carrera.id !== user.carrera_id) {
        return res.status(403).json({
          success: false,
          message: 'No tienes permisos para acceder a esta carrera'
        });
      }
      
      // Si no tiene carrera_id pero tiene facultad, validar facultad
      if (!user.carrera_id && carrera.facultad.nombre !== user.facultad) {
        return res.status(403).json({
          success: false,
          message: 'No tienes permisos para acceder a esta carrera'
        });
      }
    }
    
    // Obtener asignaturas
    const asignaturas = await db.Asignatura.findAll({
      where: { carrera_id: carrera_id },
      order: [['nombre', 'ASC']],
      include: [
        {
          model: db.Nivel,
          as: 'nivel',
          attributes: ['id', 'nombre']
        },
        {
          model: db.Organizacion,
          as: 'organizacion',
          attributes: ['id', 'nombre']
        },
        {
          model: db.DistribucionHoras,
          as: 'horas'
        }
      ]
    });
    
    // Mapear asignaturas
    const asignaturasConInfo = asignaturas.map(asig => ({
      id: asig.id,
      nombre: asig.nombre,
      codigo: asig.codigo,
      estado: asig.estado,
      nivel: asig.nivel ? asig.nivel.nombre : null,
      organizacion: asig.organizacion ? asig.organizacion.nombre : null,
      horas: asig.horas ? {
        horasDocencia: asig.horas.horas_docencia,
        horasPractica: asig.horas.horas_practica,
        horasAutonoma: asig.horas.horas_autonoma,
        horasVinculacion: asig.horas.horas_vinculacion,
        horasPracticaPreprofesional: asig.horas.horas_practica_preprofesional
      } : null,
      tiene_syllabus: false,
      syllabus_id: null,
      tiene_programa: false,
      programa_id: null
    }));
    
    return res.status(200).json({
      success: true,
      data: {
        carrera: {
          id: carrera.id,
          nombre: carrera.nombre,
          facultad: carrera.facultad.nombre
        },
        asignaturas: asignaturasConInfo
      }
    });
    
  } catch (error) {
    console.error('❌ Error al obtener asignaturas de carrera:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al obtener las asignaturas',
      error: error.message
    });
  }
};

module.exports = exports;

// =========================================================================
// HABILITAR FIRMA QR PARA DOCUMENTOS DE DOCENTES
// POST /api/comision-academica/habilitar-firma
// Body: { syllabus_ids: [1,2,3], programa_ids: [4,5], estado: 'enviado' }
// =========================================================================
exports.habilitarFirma = async (req, res) => {
  try {
    const { syllabus_ids = [], programa_ids = [], estado = 'enviado' } = req.body;

    const estadosValidos = ['enviado', 'aprobado', 'borrador'];
    if (!estadosValidos.includes(estado)) {
      return res.status(400).json({ success: false, message: 'Estado inválido. Use: enviado, aprobado, borrador' });
    }

    let syllabusActualizados = 0;
    let programasActualizados = 0;

    if (syllabus_ids.length > 0) {
      const ids = syllabus_ids.map(Number).filter(n => !isNaN(n));
      if (ids.length > 0) {
        const [count] = await db.SyllabusDocente.update(
          { estado },
          { where: { id: { [Op.in]: ids } } }
        );
        syllabusActualizados = count;
      }
    }

    if (programa_ids.length > 0) {
      const ids = programa_ids.map(Number).filter(n => !isNaN(n));
      if (ids.length > 0) {
        const [count] = await db.ProgramaAnaliticoDocente.update(
          { estado },
          { where: { id: { [Op.in]: ids } } }
        );
        programasActualizados = count;
      }
    }

    return res.status(200).json({
      success: true,
      message: `Aprobados: ${syllabusActualizados} syllabus y ${programasActualizados} programas actualizados a estado "${estado}"`,
      data: { syllabusActualizados, programasActualizados, estado }
    });
  } catch (error) {
    console.error('❌ Error en habilitarFirma:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// =========================================================================
// CRUD SYLLABUS COMISIÓN ACADÉMICA
// =========================================================================

// 📝 CREAR SYLLABUS COMISIÓN
exports.crearSyllabusComision = async (req, res) => {
  try {
    const { nombre, periodo, materias, datos_syllabus, asignatura_id } = req.body;
    const usuario_id = req.user?.id || null;

    if (!periodo) {
      return res.status(400).json({ success: false, message: 'El periodo es obligatorio' });
    }
    if (!asignatura_id) {
      return res.status(400).json({ success: false, message: 'La asignatura_id es obligatoria' });
    }

    // Verificar duplicado: mismo asignatura_id + periodo (buscar por ID o nombre)
    let periodoValues = [periodo.toString()];
    try {
      const periodoRecord = await db.Periodo.findByPk(parseInt(periodo.toString()));
      if (periodoRecord && periodoRecord.nombre) periodoValues.push(periodoRecord.nombre);
    } catch(e) {}
    
    const existente = await db.SyllabusComisionAcademica.findOne({
      where: { asignatura_id, periodo: { [Op.in]: periodoValues } }
    });
    if (existente) {
      return res.status(409).json({
        success: false,
        message: 'Ya existe un syllabus para esta asignatura en este periodo',
        data: existente
      });
    }

    const nuevo = await db.SyllabusComisionAcademica.create({
      nombre: nombre || 'Syllabus',
      periodo: periodo.toString(),
      materias,
      datos_syllabus: typeof datos_syllabus === 'string' ? datos_syllabus : JSON.stringify(datos_syllabus),
      asignatura_id,
      usuario_id,
      estado: 'activo'
    });

    // Devolver con datos_syllabus parseado
    const result = nuevo.toJSON();
    try { result.datos_syllabus = JSON.parse(result.datos_syllabus); } catch(e) {}

    return res.status(201).json({ success: true, data: result });
  } catch (error) {
    console.error('❌ Error al crear syllabus comisión:', error);
    return res.status(500).json({ success: false, message: 'Error al crear syllabus', error: error.message });
  }
};

// 📖 OBTENER SYLLABUS COMISIÓN POR ID
exports.obtenerSyllabusComision = async (req, res) => {
  try {
    const { id } = req.params;
    const syllabus = await db.SyllabusComisionAcademica.findByPk(id);
    if (!syllabus) {
      return res.status(404).json({ success: false, message: 'Syllabus no encontrado' });
    }
    const result = syllabus.toJSON();
    try { result.datos_syllabus = JSON.parse(result.datos_syllabus); } catch(e) {}
    // Aplicar bloqueos del admin SIEMPRE antes de devolver
    result.datos_syllabus = await applyAdminLocksToData(result.datos_syllabus, result.periodo);
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    console.error('❌ Error al obtener syllabus comisión:', error);
    return res.status(500).json({ success: false, message: 'Error al obtener syllabus', error: error.message });
  }
};

// ============================================================
// HELPER: Aplica los bloqueos del admin (tabla syllabi) sobre
// los datos_syllabus de la comisión. Matching por posición.
// ============================================================
async function applyAdminLocksToData(datosSyllabus, periodoStr) {
  if (!datosSyllabus || !datosSyllabus.tabs) return datosSyllabus;
  try {
    // Obtener todos los periodos para resolver ID ↔ nombre
    let periodoValues = [periodoStr];
    try {
      const periodoRecord = await db.Periodo.findByPk(parseInt(periodoStr));
      if (periodoRecord && periodoRecord.nombre) periodoValues.push(periodoRecord.nombre);
      // También buscar si el periodoStr ya es el nombre
      const byNombre = await db.Periodo.findOne({ where: { nombre: periodoStr } });
      if (byNombre) periodoValues.push(byNombre.id.toString());
    } catch(e) {}

    // Buscar plantilla admin para este periodo (preferir sin asignatura_id = plantilla general)
    const Syllabus = db.Syllabus;
    const adminTemplate = await Syllabus.findOne({
      where: { periodo: { [Op.in]: periodoValues }, asignatura_id: null },
      order: [['updatedAt', 'DESC']],
      attributes: ['id', 'periodo', 'datos_syllabus']
    }) || await Syllabus.findOne({
      where: { periodo: { [Op.in]: periodoValues } },
      order: [['asignatura_id', 'ASC NULLS FIRST'], ['updatedAt', 'DESC']],
      attributes: ['id', 'periodo', 'datos_syllabus']
    });

    if (!adminTemplate) {
      console.log('[applyAdminLocksToData] No hay plantilla admin para periodo:', periodoStr, '| buscado en:', periodoValues);
      return datosSyllabus;
    }

    let templateData = adminTemplate.datos_syllabus;
    if (typeof templateData === 'string') templateData = JSON.parse(templateData);
    if (!templateData || !templateData.tabs) return datosSyllabus;

    console.log('[applyAdminLocksToData] ✅ Aplicando locks del admin ID:', adminTemplate.id);

    const newTabs = datosSyllabus.tabs.map((tab, tIdx) => {
      const tTab = templateData.tabs.find(t => t.title === tab.title) || templateData.tabs[tIdx];
      if (!tTab || !tTab.rows) return tab;

      const lockedCells = tTab.rows.flatMap(r => r.cells || []).filter(c => c.isLocked === true);

      // ¿La estructura de esta pestaña coincide con la plantilla? (mismo nº de filas)
      const tabAligned = Array.isArray(tab.rows) && tab.rows.length === tTab.rows.length;

      // ESTRATEGIA: emparejar las filas por su ETIQUETA (el texto de la primera
      // celda), no por su número de fila. Emparejar por índice es lo que producía
      // el desplazamiento: basta con que la plantilla tenga una fila de más —cosa
      // que pasa al resubir un Word— para que la fila 0 del documento se compare
      // contra la fila 0 de la plantilla, que ya es otra cosa, y los bloqueos (y
      // antes también el texto) caigan corridos una fila.
      const normEtiqueta = (s) =>
        (s || '')
          .toString()
          .toUpperCase()
          .normalize('NFD')
          .replace(/[̀-ͯ]/g, '')
          .replace(/\s+/g, ' ')
          .replace(/:+$/, '')
          .trim();

      const filasPlantillaPorEtiqueta = new Map();
      for (const tr of tTab.rows) {
        const clave = normEtiqueta(tr.cells && tr.cells[0] && tr.cells[0].content);
        if (clave && !filasPlantillaPorEtiqueta.has(clave)) filasPlantillaPorEtiqueta.set(clave, tr);
      }

      const newRows = (tab.rows || []).map((row, rIdx) => {
        const etiqueta = normEtiqueta(row.cells && row.cells[0] && row.cells[0].content);
        let tRow = etiqueta ? filasPlantillaPorEtiqueta.get(etiqueta) : null;
        // Filas sin etiqueta (encabezados, cuerpos de tabla) no se pueden emparejar
        // por texto: ahí sí usamos el índice, pero SOLO si la pestaña tiene
        // exactamente el mismo número de filas, que es cuando el índice es fiable.
        if (!tRow && tabAligned) tRow = tTab.rows[rIdx];

        // Dentro de una fila ya emparejada, las columnas solo son comparables si
        // coincide el número de celdas.
        const rowAligned = tRow && Array.isArray(tRow.cells) &&
          Array.isArray(row.cells) && tRow.cells.length === row.cells.length;
        // BLOQUEAR = LA CELDA NO SE PUEDE ESCRIBIR. Nada más.
        //
        // Esta función toca EXCLUSIVAMENTE la bandera `isLocked`. No copia el
        // texto de la plantilla, ni sus colores, ni ningún otro estilo. Cada vez
        // que arrastraba algo además del bloqueo, el documento se veía alterado
        // al bloquear: el texto aterrizaba en la columna equivocada, o la celda
        // cambiaba de aspecto y de ancho. El contenido y la apariencia son del
        // documento; la plantilla del admin solo decide qué se puede editar.
        const newCells = (row.cells || []).map((cell, cIdx) => {
          let isLocked = cell.isLocked;

          // 1. Celda de la fila ya emparejada por etiqueta, misma columna
          if (rowAligned && tRow.cells[cIdx] && tRow.cells[cIdx].isLocked === true) {
            isLocked = true;
          }

          // 2. Respaldo: la plantilla bloquea una celda con este mismo texto
          if (isLocked !== true && cell.content && cell.content.trim().length > 0) {
            const norm = cell.content.trim().toUpperCase();
            if (lockedCells.some(tc => tc.content && tc.content.trim().toUpperCase() === norm)) {
              isLocked = true;
            }
          }

          // La comisión puede liberar explícitamente una celda por encima del admin
          if (cell.docenteEditable === true) isLocked = false;

          return { ...cell, isLocked };
        });
        return { ...row, cells: newCells };
      });
      return { ...tab, rows: newRows };
    });

    return { ...datosSyllabus, tabs: newTabs };
  } catch(e) {
    console.error('[applyAdminLocksToData] Error:', e.message);
    return datosSyllabus;
  }
}

// 📖 OBTENER SYLLABUS COMISIÓN POR ASIGNATURA + PERIODO
exports.obtenerSyllabusPorAsignaturaPeriodo = async (req, res) => {
  try {
    const { asignatura_id, periodo } = req.query;
    if (!asignatura_id || !periodo) {
      return res.status(400).json({ success: false, message: 'asignatura_id y periodo son obligatorios' });
    }
    
    const periodoStr = periodo.toString();
    let periodoValues = [periodoStr];
    try {
      const periodoRecord = await db.Periodo.findByPk(parseInt(periodoStr));
      if (periodoRecord && periodoRecord.nombre) periodoValues.push(periodoRecord.nombre);
    } catch(e) {}
    
    const syllabus = await db.SyllabusComisionAcademica.findOne({
      where: { asignatura_id, periodo: { [Op.in]: periodoValues } }
    });
    if (!syllabus) {
      return res.status(404).json({ success: false, message: 'Syllabus no encontrado para esa asignatura/periodo' });
    }
    const result = syllabus.toJSON();
    try { result.datos_syllabus = JSON.parse(result.datos_syllabus); } catch(e) {}
    // Aplicar bloqueos del admin SIEMPRE antes de devolver
    result.datos_syllabus = await applyAdminLocksToData(result.datos_syllabus, periodoStr);
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    console.error('❌ Error al buscar syllabus comisión:', error);
    return res.status(500).json({ success: false, message: 'Error al buscar syllabus', error: error.message });
  }
};

// ✏️ ACTUALIZAR SYLLABUS COMISIÓN
exports.actualizarSyllabusComision = async (req, res) => {
  try {
    const { id } = req.params;
    const { nombre, periodo, materias, datos_syllabus } = req.body;

    const syllabus = await db.SyllabusComisionAcademica.findByPk(id);
    if (!syllabus) {
      return res.status(404).json({ success: false, message: 'Syllabus no encontrado' });
    }

    await syllabus.update({
      nombre: nombre || syllabus.nombre,
      periodo: periodo ? periodo.toString() : syllabus.periodo,
      materias: materias || syllabus.materias,
      datos_syllabus: datos_syllabus 
        ? (typeof datos_syllabus === 'string' ? datos_syllabus : JSON.stringify(datos_syllabus))
        : syllabus.datos_syllabus,
      usuario_id: req.user?.id || syllabus.usuario_id
    });

    const result = syllabus.toJSON();
    try { result.datos_syllabus = JSON.parse(result.datos_syllabus); } catch(e) {}
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    console.error('❌ Error al actualizar syllabus comisión:', error);
    return res.status(500).json({ success: false, message: 'Error al actualizar syllabus', error: error.message });
  }
};

// 🗑️ ELIMINAR SYLLABUS COMISIÓN
exports.eliminarSyllabusComision = async (req, res) => {
  try {
    const { id } = req.params;
    const syllabus = await db.SyllabusComisionAcademica.findByPk(id);
    if (!syllabus) {
      return res.status(404).json({ success: false, message: 'Syllabus no encontrado' });
    }

    // Desvincular registros de docentes que referencien este syllabus (FK constraint)
    if (db.SyllabusDocente) {
      await db.SyllabusDocente.update(
        { syllabus_comision_id: null },
        { where: { syllabus_comision_id: id } }
      );
    }

    await syllabus.destroy();
    return res.status(200).json({ success: true, message: 'Syllabus eliminado correctamente' });
  } catch (error) {
    console.error('❌ Error al eliminar syllabus comisión:', error);
    return res.status(500).json({ success: false, message: 'Error al eliminar syllabus: ' + error.message, error: error.message });
  }
};

// =========================================================================
// � VER SYLLABUS DE UN DOCENTE (comisión puede leer, no editar)
// GET /api/comision-academica/syllabus-docente/:id
// =========================================================================
exports.verSyllabusDocente = async (req, res) => {
  try {
    const { id } = req.params;
    let result = null;

    // 1. Buscar en SyllabusDocente
    const sd = await db.SyllabusDocente.findByPk(id, {
      include: [
        { model: db.Profesor, as: 'profesor', attributes: ['id', 'nombres', 'apellidos', 'email'] }
      ]
    });
    if (sd) {
      result = sd.toJSON();
      if (sd.asignatura_id) {
        try {
          const asig = await db.Asignatura.findByPk(sd.asignatura_id, { attributes: ['id', 'nombre', 'codigo'] });
          if (asig) result.asignatura = asig.toJSON();
        } catch (e) { /* ignore */ }
      }
    }

    // 2. Buscar en SyllabusComisionAcademica
    if (!result) {
      const sca = await db.SyllabusComisionAcademica.findByPk(id);
      if (sca) {
        result = sca.toJSON();
        if (sca.asignatura_id) {
          try {
            const asig = await db.Asignatura.findByPk(sca.asignatura_id, { attributes: ['id', 'nombre', 'codigo'] });
            if (asig) result.asignatura = asig.toJSON();
          } catch (e) { /* ignore */ }
        }
        // Obtener profesor desde firmas_documento
        try {
          const firma = await db.sequelize.query(
            `SELECT usuario_id, usuario_nombre FROM firmas_documento WHERE documento_tipo = 'syllabus' AND documento_id = :id AND etapa = 'docente' LIMIT 1`,
            { replacements: { id }, type: db.sequelize.QueryTypes.SELECT }
          );
          if (firma && firma.length > 0) {
            result.profesor = { id: firma[0].usuario_id, nombres: firma[0].usuario_nombre, apellidos: '' };
          }
        } catch (e) { /* ignore */ }
      }
    }

    // 3. Buscar en Syllabi legado
    if (!result) {
      const syllabus = await db.Syllabus.findByPk(id, {
        attributes: ['id', 'periodo', 'datos_syllabus', 'profesor_id', 'asignatura_id', 'createdAt', 'updatedAt']
      });
      if (syllabus) {
        result = syllabus.toJSON();
        result.estado = result.estado || 'subido';
        result.created_at = result.created_at || result.createdAt;
        result.updated_at = result.updated_at || result.updatedAt;

        if (syllabus.profesor_id) {
          const profesor = await db.Profesor.findByPk(syllabus.profesor_id, {
            attributes: ['id', 'nombres', 'apellidos', 'email']
          });
          result.profesor = profesor ? profesor.toJSON() : null;
        }
        if (syllabus.asignatura_id) {
          const asig = await db.Asignatura.findByPk(syllabus.asignatura_id, {
            attributes: ['id', 'nombre', 'codigo']
          });
          result.asignatura = asig ? asig.toJSON() : null;
        }
      }
    }

    if (!result) {
      return res.status(404).json({ success: false, message: 'Syllabus de docente no encontrado' });
    }

    if (typeof result.datos_syllabus === 'string') {
      try { result.datos_syllabus = JSON.parse(result.datos_syllabus); } catch (e) {}
    }

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    console.error('❌ Error al ver syllabus docente:', error);
    return res.status(500).json({ success: false, message: 'Error al obtener el syllabus', error: error.message });
  }
};

// =========================================================================
// 📄 VER PROGRAMA ANALÍTICO DE UN DOCENTE (comisión puede leer, no editar)
// GET /api/comision-academica/programa-docente/:id
// =========================================================================
exports.verProgramaDocente = async (req, res) => {
  try {
    const { id } = req.params;
    let result = null;

    // 1. Buscar en ProgramaAnaliticoDocente
    const pd = await db.ProgramaAnaliticoDocente.findByPk(id, {
      include: [
        { model: db.Profesor, as: 'profesor', attributes: ['id', 'nombres', 'apellidos', 'email'] }
      ]
    });
    if (pd) {
      result = pd.toJSON();
      try { result.datos_programa = typeof result.datos_programa === 'string' ? JSON.parse(result.datos_programa) : result.datos_programa; } catch (e) { /* keep raw */ }
      if (pd.asignatura_id) {
        try {
          const asig = await db.Asignatura.findByPk(pd.asignatura_id, { attributes: ['id', 'nombre', 'codigo'] });
          if (asig) result.asignatura = asig.toJSON();
        } catch (e) { /* ignore */ }
      }
    }

    // 2. Buscar en ProgramasAnaliticos
    if (!result) {
      const pa = await db.ProgramasAnaliticos.findByPk(id);
      if (pa) {
        result = pa.toJSON();
        try {
          result.datos_programa = typeof result.datos_tabla === 'string' ? JSON.parse(result.datos_tabla) : result.datos_tabla;
        } catch (e) {}
        if (pa.asignatura_id) {
          try {
            const asig = await db.Asignatura.findByPk(pa.asignatura_id, { attributes: ['id', 'nombre', 'codigo'] });
            if (asig) result.asignatura = asig.toJSON();
          } catch (e) { /* ignore */ }
        }
        try {
          const firma = await db.sequelize.query(
            `SELECT usuario_id, usuario_nombre FROM firmas_documento WHERE documento_tipo = 'programa_analitico' AND documento_id = :id AND etapa = 'docente' LIMIT 1`,
            { replacements: { id }, type: db.sequelize.QueryTypes.SELECT }
          );
          if (firma && firma.length > 0) {
            result.profesor = { id: firma[0].usuario_id, nombres: firma[0].usuario_nombre, apellidos: '' };
          }
        } catch (e) { /* ignore */ }
      }
    }

    if (!result) return res.status(404).json({ success: false, message: 'Programa de docente no encontrado' });

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    console.error('❌ Error al ver programa docente:', error);
    return res.status(500).json({ success: false, message: 'Error al obtener el programa analítico', error: error.message });
  }
};

// =========================================================================
// �👨‍🏫 SEGUIMIENTO DE DOCENTES POR ASIGNATURA
// GET /api/comision-academica/docentes-por-asignatura?periodo=X
// Devuelve, para cada asignatura de la carrera del usuario,
// la lista de profesores asignados y si ya entregaron syllabus / programa analítico
// =========================================================================
exports.obtenerDocentesPorAsignatura = async (req, res) => {
  try {
    const user = req.user;
    const periodoId = req.query.periodo || null;

    // ── 1. Resolver carrera_id ────────────────────────────────────────────
    // Priority: query param > user token > user.carrera name
    let resolvedCarreraId = req.query.carrera_id ? parseInt(req.query.carrera_id) : null;

    if (!resolvedCarreraId && user.carrera_id) {
      resolvedCarreraId = parseInt(user.carrera_id);
    }

    if (!resolvedCarreraId && user.carrera) {
      const carreraNombre = (user.carrera || '').trim();
      let carreraByName = await db.Carrera.findOne({
        where: { nombre: { [Op.iLike]: carreraNombre } }
      });
      if (!carreraByName) {
        carreraByName = await db.Carrera.findOne({
          where: { nombre: { [Op.iLike]: `%${carreraNombre}%` } }
        });
      }
      if (carreraByName) resolvedCarreraId = carreraByName.id;
    }

    if (!resolvedCarreraId) {
      return res.status(400).json({
        success: false,
        message: 'Debe especificar una carrera (parámetro carrera_id)'
      });
    }

    // ── 2. Obtener carrera y sus asignaturas ──────────────────────────────
    const carrera = await db.Carrera.findByPk(resolvedCarreraId, {
      include: [
        { model: db.Facultad, as: 'facultad', attributes: ['id', 'nombre'] },
        {
          model: db.Asignatura,
          as: 'asignaturas',
          required: false,
          include: [
            { model: db.Nivel, as: 'nivel', attributes: ['id', 'nombre'] },
            { model: db.DistribucionHoras, as: 'horas' }
          ]
        }
      ]
    });
    if (!carrera) {
      return res.status(404).json({ success: false, message: 'Carrera no encontrada' });
    }

    const asignaturas = carrera.asignaturas || [];
    const asignaturaIds = asignaturas.map(a => parseInt(a.id));

    if (asignaturaIds.length === 0) {
      return res.status(200).json({
        success: true,
        data: { facultad: carrera.facultad, carrera: { id: carrera.id, nombre: carrera.nombre }, asignaturas: [] }
      });
    }

    // ── 3. Resolver periodo (ID y nombre como texto) ──────────────────────
    let periodoValues = [];
    let periodoInfo = null;
    if (periodoId) {
      periodoValues.push(periodoId.toString());
      try {
        if (!isNaN(parseInt(periodoId))) {
          periodoInfo = await db.Periodo.findByPk(parseInt(periodoId));
        } else {
          periodoInfo = await db.Periodo.findOne({ where: { nombre: periodoId } });
        }
        if (periodoInfo) {
          if (periodoInfo.id) periodoValues.push(periodoInfo.id.toString());
          if (periodoInfo.nombre) periodoValues.push(periodoInfo.nombre);
          if (periodoInfo.codigo) periodoValues.push(periodoInfo.codigo);
        }
      } catch (e) { /* ignore */ }
    }
    periodoValues = [...new Set(periodoValues.filter(Boolean))];
    const periodoWhere = periodoValues.length > 0 ? { [Op.in]: periodoValues } : undefined;

    // ── 4. Obtener profesores asignados a esas asignaturas ────────────────
    // 4a) Vía M2M: profesor_asignaturas
    const { Sequelize } = db;
    const profsM2M = await db.sequelize.query(
      `SELECT pa.asignatura_id, p.id as profesor_id, p.nombres, p.apellidos, p.email
       FROM profesor_asignaturas pa
       JOIN profesores p ON p.id = pa.profesor_id AND p."deletedAt" IS NULL
       WHERE pa.asignatura_id IN (:ids)`,

      {
        replacements: { ids: asignaturaIds },
        type: db.sequelize.QueryTypes.SELECT
      }
    );

    // 4b) Vía columna directa: profesores.asignatura_id (un solo asignatura por profesor)
    const profsDirect = await db.sequelize.query(
      `SELECT p.asignatura_id, p.id as profesor_id, p.nombres, p.apellidos, p.email
       FROM profesores p
       WHERE p.asignatura_id IN (:ids) AND p."deletedAt" IS NULL`,
      {
        replacements: { ids: asignaturaIds },
        type: db.sequelize.QueryTypes.SELECT
      }
    );

    // Combinar y deduplicar por (asignatura_id, profesor_id)
    const allProfs = [...profsM2M, ...profsDirect];
    const profsByAsig = {}; // { asignatura_id: { profesor_id: {...} } }
    for (const p of allProfs) {
      const aid = parseInt(p.asignatura_id);
      if (!profsByAsig[aid]) profsByAsig[aid] = {};
      profsByAsig[aid][p.profesor_id] = {
        profesor_id: p.profesor_id,
        nombres: p.nombres,
        apellidos: p.apellidos,
        email: p.email
      };
    }

    // Collect all unique profesor_ids
    const allProfIds = [...new Set(allProfs.map(p => p.profesor_id))];

    // ── 5. Obtener SOLO documentos FIRMADOS por los docentes en firmas_documento ──────────────
    const sdMap = {};
    const padMap = {};

    if (allProfIds.length > 0) {
      // 5a. Consultar firmas registradas por docentes
      const firmasDocentes = await db.sequelize.query(
        `SELECT documento_tipo, documento_id, usuario_id, usuario_nombre, firmado_at 
         FROM firmas_documento 
         WHERE etapa = 'docente' AND usuario_id IN (:profIds) 
         ORDER BY id DESC`,
        { replacements: { profIds: allProfIds }, type: db.sequelize.QueryTypes.SELECT }
      );

      for (const f of firmasDocentes) {
        if (f.documento_tipo === 'syllabus') {
          let doc = await db.SyllabusComisionAcademica.findByPk(f.documento_id);
          if (!doc) doc = await db.SyllabusDocente.findByPk(f.documento_id);
          if (!doc) doc = await db.Syllabus.findByPk(f.documento_id);
          if (doc && doc.asignatura_id && asignaturaIds.includes(parseInt(doc.asignatura_id))) {
            const perMatch = periodoValues.length === 0 || periodoValues.some(pv => 
              (doc.periodo && doc.periodo.toString() === pv.toString()) || 
              (doc.periodo_id && doc.periodo_id.toString() === pv.toString())
            );
            if (perMatch) {
              const key = `${parseInt(doc.asignatura_id)}:${f.usuario_id}`;
              if (!sdMap[key]) {
                sdMap[key] = { id: f.documento_id, estado: doc.estado || 'firmado', firmado_at: f.firmado_at };
              }
            }
          }
        } else if (f.documento_tipo === 'programa_analitico') {
          let doc = await db.ProgramasAnaliticos.findByPk(f.documento_id);
          if (!doc) doc = await db.ProgramaAnaliticoDocente.findByPk(f.documento_id);
          if (doc && doc.asignatura_id && asignaturaIds.includes(parseInt(doc.asignatura_id))) {
            const perMatch = periodoValues.length === 0 || periodoValues.some(pv => 
              (doc.periodo && doc.periodo.toString() === pv.toString()) || 
              (doc.periodo_id && doc.periodo_id.toString() === pv.toString())
            );
            if (perMatch) {
              const key = `${parseInt(doc.asignatura_id)}:${f.usuario_id}`;
              if (!padMap[key]) {
                padMap[key] = { id: f.documento_id, estado: doc.estado || 'firmado', firmado_at: f.firmado_at };
              }
            }
          }
        }
      }

      // 5b. También revisar si algún SyllabusDocente o ProgramaAnaliticoDocente fue enviado/aprobado directamente
      const sdWhere = { profesor_id: { [Op.in]: allProfIds }, asignatura_id: { [Op.in]: asignaturaIds }, estado: { [Op.in]: ['enviado', 'aprobado'] } };
      if (periodoWhere) sdWhere.periodo = periodoWhere;
      const sdsDirect = await db.SyllabusDocente.findAll({ where: sdWhere, raw: true });
      for (const sd of sdsDirect) {
        const key = `${parseInt(sd.asignatura_id)}:${sd.profesor_id}`;
        if (!sdMap[key]) sdMap[key] = { id: sd.id, estado: sd.estado };
      }

      const padWhere = { profesor_id: { [Op.in]: allProfIds }, asignatura_id: { [Op.in]: asignaturaIds }, estado: { [Op.in]: ['enviado', 'aprobado'] } };
      if (periodoWhere) padWhere.periodo = periodoWhere;
      const padsDirect = await db.ProgramaAnaliticoDocente.findAll({ where: padWhere, raw: true });
      for (const pd of padsDirect) {
        const key = `${parseInt(pd.asignatura_id)}:${pd.profesor_id}`;
        if (!padMap[key]) padMap[key] = { id: pd.id, estado: pd.estado };
      }
    }

    // ── 7. Construir respuesta ────────────────────────────────────────────
    const asignaturasConDocentes = asignaturas.map(asig => {
      const aid = parseInt(asig.id);
      const docentesMap = profsByAsig[aid] || {};
      const docentes = Object.values(docentesMap).map(prof => {
        const sdEntry = sdMap[`${aid}:${prof.profesor_id}`];
        const padEntry = padMap[`${aid}:${prof.profesor_id}`];
        return {
          ...prof,
          tiene_syllabus: !!sdEntry,
          syllabus_id: sdEntry ? sdEntry.id : null,
          estado_syllabus: sdEntry ? sdEntry.estado : null,
          tiene_programa: !!padEntry,
          programa_id: padEntry ? padEntry.id : null,
          estado_programa: padEntry ? padEntry.estado : null
        };
      });

      return {
        id: asig.id,
        nombre: asig.nombre,
        codigo: asig.codigo,
        nivel: asig.nivel ? asig.nivel.nombre : 'Sin nivel',
        horas: asig.horas ? {
          horasDocencia: asig.horas.horas_docencia,
          horasPractica: asig.horas.horas_practica,
          horasAutonoma: asig.horas.horas_autonoma,
          horasVinculacion: asig.horas.horas_vinculacion,
          horasPracticaPreprofesional: asig.horas.horas_practica_preprofesional
        } : null,
        docentes,
        stats: {
          total_docentes: docentes.length,
          con_syllabus: docentes.filter(d => d.tiene_syllabus).length,
          con_programa: docentes.filter(d => d.tiene_programa).length
        }
      };
    });

    return res.status(200).json({
      success: true,
      data: {
        facultad: { id: carrera.facultad.id, nombre: carrera.facultad.nombre },
        carrera: { id: carrera.id, nombre: carrera.nombre },
        periodo: periodoInfo ? { id: periodoInfo.id, nombre: periodoInfo.nombre } : { id: periodoId, nombre: periodoId },
        asignaturas: asignaturasConDocentes
      }
    });
  } catch (error) {
    console.error('❌ Error en obtenerDocentesPorAsignatura:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al obtener docentes por asignatura',
      error: error.message
    });
  }
};

// 📋 LISTAR TODOS LOS SYLLABUS COMISIÓN (con filtro periodo opcional)
exports.listarSyllabusComision = async (req, res) => {
  try {
    const { periodo } = req.query;
    const where = {};
    if (periodo) where.periodo = periodo.toString();

    const lista = await db.SyllabusComisionAcademica.findAll({
      where,
      order: [['createdAt', 'DESC']]
    });

    // Parsear datos_syllabus para cada registro
    const listaConDatos = lista.map(s => {
      const item = s.toJSON();
      if (typeof item.datos_syllabus === 'string') {
        try { item.datos_syllabus = JSON.parse(item.datos_syllabus); } catch(e) {}
      }
      return item;
    });

    return res.status(200).json({ success: true, data: listaConDatos });
  } catch (error) {
    console.error('❌ Error al listar syllabus comisión:', error);
    return res.status(500).json({ success: false, message: 'Error al listar', error: error.message });
  }
};

// ============================================================
// APLICAR BLOQUEOS DE UN SYLLABUS A OTROS (misma estructura)
// POST /api/comision-academica/syllabus/:id/aplicar-bloqueos
// Toma la configuración de bloqueos (isLocked / docenteEditable) del syllabus
// :id y la replica sobre los demás syllabus de comisión. El match es por
// POSICIÓN cuando la estructura coincide, con respaldo por CONTENIDO de la
// etiqueta. NUNCA modifica el contenido de las celdas destino: solo copia las
// banderas de bloqueo y los colores.
// ============================================================

// Normaliza texto (mayúsculas, sin tildes) para comparar etiquetas de celda
const _normLockContent = (s) =>
  (s || '')
    .toString()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

// Devuelve una celda "tiene opinión" de bloqueo si el admin o la comisión la
// configuraron explícitamente (bloqueada o desbloqueada).
const _cellTieneOpinion = (cell) =>
  cell && (cell.isLocked === true || cell.docenteEditable === true || cell.docenteEditable === false);

// Construye, por pestaña del syllabus origen, un índice de bloqueos por posición
// (`row:col`) y por contenido normalizado.
function _extraerBloqueosFuente(sourceData) {
  const tabs = Array.isArray(sourceData?.tabs) ? sourceData.tabs : [];
  return tabs.map((tab) => {
    const byPosition = {};
    const byContent = new Map();
    (tab.rows || []).forEach((row, rIdx) => {
      (row.cells || []).forEach((cell, cIdx) => {
        if (!_cellTieneOpinion(cell)) return;
        const info = {
          isLocked: !!cell.isLocked,
          docenteEditable: cell.docenteEditable,
          backgroundColor: cell.backgroundColor || (cell.styles && cell.styles.backgroundColor),
          textColor: cell.textColor || (cell.styles && cell.styles.textColor),
        };
        byPosition[`${rIdx}:${cIdx}`] = info;
        const key = _normLockContent(cell.content);
        if (key && !byContent.has(key)) byContent.set(key, info);
      });
    });
    return { title: tab.title, rowCount: (tab.rows || []).length, byPosition, byContent };
  });
}

// Aplica el índice de bloqueos de la fuente sobre los datos de un syllabus destino.
function _aplicarBloqueosATarget(targetData, fuenteTabs) {
  let aplicados = 0;
  if (!Array.isArray(targetData?.tabs)) return { data: targetData, aplicados };

  const nuevoTabs = targetData.tabs.map((tab, tIdx) => {
    const fuente = fuenteTabs.find((f) => f.title && tab.title && f.title === tab.title) || fuenteTabs[tIdx];
    if (!fuente) return tab;

    // Solo confiamos en la posición si la pestaña tiene el mismo número de filas.
    const tabAligned = (tab.rows || []).length === fuente.rowCount;

    const nuevoRows = (tab.rows || []).map((row, rIdx) => {
      const nuevoCells = (row.cells || []).map((cell, cIdx) => {
        let info = null;
        if (tabAligned) info = fuente.byPosition[`${rIdx}:${cIdx}`] || null;
        if (!info) {
          const key = _normLockContent(cell.content);
          if (key) info = fuente.byContent.get(key) || null;
        }
        if (!info) return cell;
        aplicados++;
        return {
          ...cell,
          isLocked: info.isLocked,
          docenteEditable: info.docenteEditable,
          backgroundColor: info.backgroundColor || cell.backgroundColor,
          textColor: info.textColor || cell.textColor,
        };
      });
      return { ...row, cells: nuevoCells };
    });
    return { ...tab, rows: nuevoRows };
  });

  return { data: { ...targetData, tabs: nuevoTabs }, aplicados };
}

// Reutilizados por bloqueos.controller.js (menú unificado de bloqueos), donde
// la misma lógica se aplica a los programas analíticos: los dos documentos
// comparten la estructura tabs → rows → cells.
exports._extraerBloqueosFuente = _extraerBloqueosFuente;
exports._aplicarBloqueosATarget = _aplicarBloqueosATarget;
// Expuesta para poder probarla aislada (probar-bloqueo.js): es la que inyecta
// los bloqueos del admin al leer y la que históricamente pisaba contenido.
exports._applyAdminLocksToData = applyAdminLocksToData;

exports.aplicarBloqueosASyllabi = async (req, res) => {
  try {
    const { id } = req.params;
    const { scope = 'periodo', targetIds } = req.body || {};

    const source = await db.SyllabusComisionAcademica.findByPk(id);
    if (!source) {
      return res.status(404).json({ success: false, message: 'Syllabus origen no encontrado' });
    }

    let sourceData = source.datos_syllabus;
    if (typeof sourceData === 'string') { try { sourceData = JSON.parse(sourceData); } catch (e) {} }
    if (!sourceData || !Array.isArray(sourceData.tabs)) {
      return res.status(400).json({ success: false, message: 'El syllabus origen no tiene una estructura válida' });
    }

    const fuenteTabs = _extraerBloqueosFuente(sourceData);
    const totalBloqueosFuente = fuenteTabs.reduce((n, t) => n + Object.keys(t.byPosition).length, 0);
    if (totalBloqueosFuente === 0) {
      return res.status(400).json({ success: false, message: 'El syllabus origen no tiene bloqueos configurados para aplicar' });
    }

    // Determinar los syllabus destino
    const where = {};
    if (Array.isArray(targetIds) && targetIds.length > 0) {
      where.id = { [Op.in]: targetIds };
    } else if (scope === 'periodo') {
      where.periodo = source.periodo;
    } // scope === 'todos' => sin filtro de periodo

    const posibles = await db.SyllabusComisionAcademica.findAll({ where });
    const destinos = posibles.filter((s) => String(s.id) !== String(source.id));

    const detalles = [];
    let totalAplicados = 0;

    for (const destino of destinos) {
      let targetData = destino.datos_syllabus;
      if (typeof targetData === 'string') { try { targetData = JSON.parse(targetData); } catch (e) {} }
      if (!targetData || !Array.isArray(targetData.tabs)) {
        detalles.push({ id: destino.id, nombre: destino.nombre, asignatura_id: destino.asignatura_id, aplicados: 0, motivo: 'estructura inválida' });
        continue;
      }
      const { data, aplicados } = _aplicarBloqueosATarget(targetData, fuenteTabs);
      if (aplicados > 0) {
        await destino.update({ datos_syllabus: JSON.stringify(data) });
        totalAplicados += aplicados;
      }
      detalles.push({ id: destino.id, nombre: destino.nombre, asignatura_id: destino.asignatura_id, aplicados });
    }

    const afectados = detalles.filter((d) => d.aplicados > 0).length;
    return res.status(200).json({
      success: true,
      message: `Bloqueos aplicados a ${afectados} de ${destinos.length} syllabus del ${scope === 'todos' ? 'sistema' : 'periodo'}.`,
      data: {
        origen: { id: source.id, bloqueos: totalBloqueosFuente },
        totalDestinos: destinos.length,
        totalCeldasAplicadas: totalAplicados,
        detalles,
      },
    });
  } catch (error) {
    console.error('❌ Error al aplicar bloqueos a otros syllabus:', error);
    return res.status(500).json({ success: false, message: 'Error al aplicar bloqueos', error: error.message });
  }
};