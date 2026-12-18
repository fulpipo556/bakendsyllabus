// autorizacionesActividades.controller.js
// Gestión de solicitudes de autorización para Funciones Sustantivas y Actividades Académicas
// Regla institucional:
//   - En área o funciones requeridas están todas las que se bloquean desde el cronograma y se pueden escoger varias
//   - La fecha límite está FIJA de acuerdo al cronograma de actividades
//   - Si está en tiempo del coordinador (cronograma) -> solo el Coordinador/a habilita
//   - Si está en tiempo del decano (cronograma) -> solo el Decano/a autoriza
//   - De lo contrario -> autoriza la Directora Académica

const { sequelize } = require('../models');
const { QueryTypes } = require('sequelize');

// Catálogo de todas las áreas y funciones que se bloquean desde el cronograma de actividades
const AREAS_BLOQUEABLES_CRONOGRAMA = [
  { key: 'actividades_extracurriculares', label: 'Actividades Académicas Extracurriculares', descripcion: 'Eventos académicos, conferencias y talleres', categoria: 'Actividades Académicas' },
  { key: 'plan_trabajo_docente', label: 'Plan de Trabajo Docente / Planificación Académica', descripcion: 'Planificación semestral de actividades docentes', categoria: 'Planificación' },
  { key: 'horas_extracurriculares', label: 'Horas Extracurriculares', descripcion: 'Registro y seguimiento de horas extracurriculares', categoria: 'Actividades Académicas' },
  { key: '/dashboard/docente/editor-syllabus', label: 'Editor de Syllabus', descripcion: 'Llenado y actualización de syllabus de asignaturas', categoria: 'Documentos' },
  { key: '/dashboard/docente/editor-programa-analitico', label: 'Editor de Programa Analítico', descripcion: 'Elaboración del programa analítico de asignaturas', categoria: 'Documentos' },
  { key: '/dashboard/docente/mis-documentos', label: 'Ver e Imprimir mis documentos', descripcion: 'Visualización y descarga de syllabus y programas', categoria: 'Documentos' },
  { key: '/dashboard/docente/mis-revisiones', label: 'Revisiones y Comentarios', descripcion: 'Consulta de observaciones realizadas por la comisión', categoria: 'Documentos' },
  { key: '/dashboard/docente/mis-firmas', label: 'Firmar mis documentos', descripcion: 'Firma electrónica y legalización de syllabus', categoria: 'Documentos' },
];

// Inicializar tabla si no existe
const initTable = async () => {
  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS public.solicitudes_autorizacion_actividades (
      id BIGSERIAL PRIMARY KEY,
      docente_id INTEGER NOT NULL,
      docente_nombre VARCHAR(255),
      carrera_id INTEGER,
      carrera_nombre VARCHAR(255),
      facultad_id INTEGER,
      tipo_solicitud TEXT NOT NULL,
      que_desea TEXT NOT NULL,
      motivo TEXT NOT NULL,
      fecha_fin TIMESTAMP NOT NULL,
      etapa_asignada VARCHAR(50) NOT NULL,
      estado VARCHAR(50) NOT NULL DEFAULT 'pendiente_coordinador',
      autoridad_competente VARCHAR(100) NOT NULL,
      autorizado_por INTEGER,
      autorizado_por_nombre VARCHAR(255),
      autorizado_por_rol VARCHAR(50),
      observacion TEXT,
      resuelto_en TIMESTAMP,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);
  await sequelize.query(`
    CREATE INDEX IF NOT EXISTS idx_saa_docente_estado ON public.solicitudes_autorizacion_actividades (docente_id, estado);
  `);
  await sequelize.query(`
    CREATE INDEX IF NOT EXISTS idx_saa_carrera_estado ON public.solicitudes_autorizacion_actividades (carrera_id, estado);
  `);
};

// Determina la autoridad competente y la fecha límite fija según el cronograma institucional vigente
const determinarEtapaCronograma = async () => {
  const ahora = new Date();

  // Buscar eventos activos en el cronograma institucional
  const eventos = await sequelize.query(
    `SELECT id, titulo, descripcion, fecha_inicio, fecha_fin, para_roles, modulo
       FROM public.cronograma_eventos
      WHERE :ahora >= fecha_inicio AND :ahora <= fecha_fin
      ORDER BY fecha_inicio ASC`,
    { replacements: { ahora }, type: QueryTypes.SELECT }
  );

  // 1. ¿Está en tiempo del coordinador?
  const eventoCoordinador = eventos.find((ev) => {
    const roles = String(ev.para_roles || '').toLowerCase();
    const titulo = String(ev.titulo || '').toLowerCase();
    const mod = String(ev.modulo || '').toLowerCase();
    return roles.includes('coordinador') || titulo.includes('coordinador') || mod.includes('coordinador');
  });

  // 2. ¿Está en tiempo del decano?
  const eventoDecano = eventos.find((ev) => {
    const roles = String(ev.para_roles || '').toLowerCase();
    const titulo = String(ev.titulo || '').toLowerCase();
    const mod = String(ev.modulo || '').toLowerCase();
    return roles.includes('decano') || titulo.includes('decano') || mod.includes('decano');
  });

  let etapa = 'direccion';
  let autoridad = 'Directora Académica';
  let rolAutorizador = 'direccion';
  let estadoPendiente = 'pendiente_direccion';
  let descripcion = 'Fuera de plazos de coordinación y decanato: corresponde a la Directora Académica autorizar la solicitud.';
  let eventoActivo = null;

  if (eventoCoordinador) {
    etapa = 'coordinador';
    autoridad = 'Coordinador/a de Carrera';
    rolAutorizador = 'coordinador';
    estadoPendiente = 'pendiente_coordinador';
    descripcion = 'En tiempo del Coordinador: corresponde al Coordinador/a de Carrera habilitar la solicitud.';
    eventoActivo = eventoCoordinador;
  } else if (eventoDecano) {
    etapa = 'decano';
    autoridad = 'Decano/a de Facultad';
    rolAutorizador = 'decano';
    estadoPendiente = 'pendiente_decano';
    descripcion = 'En tiempo del Decano: corresponde al Decano/a de Facultad autorizar la solicitud.';
    eventoActivo = eventoDecano;
  }

  // Determinar fecha límite FIJA de acuerdo al cronograma de actividades
  let fechaLimiteFija = null;
  let fuenteFechaLimite = '';

  if (eventoActivo && eventoActivo.fecha_fin) {
    fechaLimiteFija = eventoActivo.fecha_fin;
    fuenteFechaLimite = `Evento del cronograma: ${eventoActivo.titulo}`;
  } else if (eventos.length > 0 && eventos[0].fecha_fin) {
    fechaLimiteFija = eventos[0].fecha_fin;
    fuenteFechaLimite = `Cronograma de actividades: ${eventos[0].titulo}`;
  } else {
    // Buscar el periodo académico actual o con fecha fin futura
    const [periodoActual] = await sequelize.query(
      `SELECT nombre, fecha_fin FROM public.periodos WHERE estado = 'actual' OR fecha_fin >= NOW() ORDER BY fecha_fin ASC LIMIT 1`,
      { type: QueryTypes.SELECT }
    ).catch(() => []);

    if (periodoActual && periodoActual.fecha_fin) {
      fechaLimiteFija = periodoActual.fecha_fin;
      fuenteFechaLimite = `Cierre de periodo académico: ${periodoActual.nombre}`;
    } else {
      const def = new Date();
      def.setDate(def.getDate() + 7);
      fechaLimiteFija = def.toISOString();
      fuenteFechaLimite = 'Fecha estándar del cronograma institucional';
    }
  }

  return {
    etapa,
    autoridad,
    rolAutorizador,
    estadoPendiente,
    descripcion,
    fechaLimiteFija,
    fuenteFechaLimite,
    evento: eventoActivo ? {
      titulo: eventoActivo.titulo,
      fecha_fin: eventoActivo.fecha_fin,
    } : null,
    areasBloqueables: AREAS_BLOQUEABLES_CRONOGRAMA,
  };
};

const serializar = (f) => {
  let areasArray = [];
  try {
    const parsed = JSON.parse(f.tipo_solicitud);
    areasArray = Array.isArray(parsed) ? parsed : [f.tipo_solicitud];
  } catch (_) {
    areasArray = f.tipo_solicitud ? f.tipo_solicitud.split(',').map(s => s.trim()) : [];
  }

  return {
    id: Number(f.id),
    docente_id: Number(f.docente_id),
    docente_nombre: f.docente_nombre,
    carrera_id: f.carrera_id ? Number(f.carrera_id) : null,
    carrera_nombre: f.carrera_nombre,
    facultad_id: f.facultad_id ? Number(f.facultad_id) : null,
    tipo_solicitud: f.tipo_solicitud,
    areas_solicitadas: areasArray,
    que_desea: f.que_desea,
    motivo: f.motivo,
    fecha_fin: f.fecha_fin,
    etapa_asignada: f.etapa_asignada,
    estado: f.estado,
    autoridad_competente: f.autoridad_competente,
    autorizado_por: f.autorizado_por ? Number(f.autorizado_por) : null,
    autorizado_por_nombre: f.autorizado_por_nombre,
    autorizado_por_rol: f.autorizado_por_rol,
    observacion: f.observacion,
    resuelto_en: f.resuelto_en,
    created_at: f.created_at,
    updated_at: f.updated_at,
  };
};

// GET /api/autorizaciones-actividades/etapa-cronograma
exports.getEtapaCronograma = async (req, res) => {
  try {
    const info = await determinarEtapaCronograma();
    return res.json({ success: true, data: info });
  } catch (error) {
    console.error('Error getEtapaCronograma:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/autorizaciones-actividades/solicitar (DOCENTE)
exports.solicitar = async (req, res) => {
  try {
    await initTable();
    const { areas_solicitadas = [], tipo_solicitud, que_desea, motivo } = req.body;

    // Normalizar áreas solicitadas (permite escoger varias)
    let areas = Array.isArray(areas_solicitadas) ? areas_solicitadas : [];
    if (areas.length === 0 && tipo_solicitud) {
      areas = [tipo_solicitud];
    }

    if (areas.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Por favor, selecciona al menos una función o área requerida.',
      });
    }

    if (!que_desea || !String(que_desea).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Por favor, especifica qué deseas solicitar o registrar.',
      });
    }

    if (!motivo || !String(motivo).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Por favor, proporciona una justificación para solicitar el acceso.',
      });
    }

    // Determinar la etapa y la fecha límite FIJA de acuerdo al cronograma de actividades
    const infoEtapa = await determinarEtapaCronograma();
    const fechaFinFija = new Date(infoEtapa.fechaLimiteFija || Date.now() + 7 * 86400000);

    // Obtener información del docente autenticado
    const [docente] = await sequelize.query(
      `SELECT p.id, p.nombres, p.apellidos, p.carrera_id, c.nombre AS carrera_nombre, c.facultad_id
         FROM public.profesores p
         LEFT JOIN public.carreras c ON c.id = p.carrera_id
        WHERE p.id = :id AND p."deletedAt" IS NULL`,
      { replacements: { id: req.user?.id }, type: QueryTypes.SELECT }
    );

    const docenteId = docente ? docente.id : req.user?.id;
    const docenteNombre = docente
      ? `${docente.nombres || ''} ${docente.apellidos || ''}`.trim()
      : req.user?.nombres || req.user?.email || 'Docente';
    const carreraId = docente ? docente.carrera_id : null;
    const carreraNombre = docente ? docente.carrera_nombre : null;
    const facultadId = docente ? docente.facultad_id : null;

    const [result] = await sequelize.query(
      `INSERT INTO public.solicitudes_autorizacion_actividades
         (docente_id, docente_nombre, carrera_id, carrera_nombre, facultad_id,
          tipo_solicitud, que_desea, motivo, fecha_fin, etapa_asignada, estado, autoridad_competente)
       VALUES
         (:docente_id, :docente_nombre, :carrera_id, :carrera_nombre, :facultad_id,
          :tipo_solicitud, :que_desea, :motivo, :fecha_fin, :etapa_asignada, :estado, :autoridad_competente)
       RETURNING *`,
      {
        replacements: {
          docente_id: docenteId,
          docente_nombre: docenteNombre,
          carrera_id: carreraId,
          carrera_nombre: carreraNombre,
          facultad_id: facultadId,
          tipo_solicitud: JSON.stringify(areas),
          que_desea: String(que_desea).trim(),
          motivo: String(motivo).trim(),
          fecha_fin: fechaFinFija,
          etapa_asignada: infoEtapa.etapa,
          estado: infoEtapa.estadoPendiente,
          autoridad_competente: infoEtapa.autoridad,
        },
        type: QueryTypes.INSERT,
      }
    );

    const fila = Array.isArray(result) ? result[0] : result;
    return res.status(201).json({
      success: true,
      message: `Solicitud registrada exitosamente. Será atendida por: ${infoEtapa.autoridad}.`,
      data: serializar(fila),
    });
  } catch (error) {
    console.error('Error solicitar autorizacion actividades:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/autorizaciones-actividades/mias (DOCENTE)
exports.misSolicitudes = async (req, res) => {
  try {
    await initTable();
    const docenteId = req.user?.id;
    const filas = await sequelize.query(
      `SELECT * FROM public.solicitudes_autorizacion_actividades
        WHERE docente_id = :docente_id
        ORDER BY created_at DESC
        LIMIT 100`,
      { replacements: { docente_id: docenteId }, type: QueryTypes.SELECT }
    );

    const ahora = new Date();
    return res.json({
      success: true,
      data: filas.map((f) => ({
        ...serializar(f),
        vigente: f.estado === 'aprobada' && new Date(f.fecha_fin) >= ahora,
      })),
    });
  } catch (error) {
    console.error('Error misSolicitudes actividades:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// DELETE /api/autorizaciones-actividades/:id/cancelar (DOCENTE)
exports.cancelar = async (req, res) => {
  try {
    await initTable();
    const [solicitud] = await sequelize.query(
      `SELECT * FROM public.solicitudes_autorizacion_actividades WHERE id = :id`,
      { replacements: { id: req.params.id }, type: QueryTypes.SELECT }
    );

    if (!solicitud) {
      return res.status(404).json({ success: false, message: 'Solicitud no encontrada.' });
    }
    if (Number(solicitud.docente_id) !== Number(req.user?.id)) {
      return res.status(403).json({ success: false, message: 'No tienes permiso para cancelar esta solicitud.' });
    }
    if (solicitud.estado === 'aprobada' || solicitud.estado === 'rechazada') {
      return res.status(409).json({ success: false, message: 'No puedes cancelar una solicitud ya resuelta.' });
    }

    await sequelize.query(
      `DELETE FROM public.solicitudes_autorizacion_actividades WHERE id = :id`,
      { replacements: { id: req.params.id }, type: QueryTypes.DELETE }
    );

    return res.json({ success: true, message: 'Solicitud cancelada correctamente.' });
  } catch (error) {
    console.error('Error cancelar solicitud:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/autorizaciones-actividades (AUTORIDADES: Coordinador, Decano, Dirección, Admin)
exports.listarParaAutoridad = async (req, res) => {
  try {
    await initTable();
    const user = req.user;
    const rol = (user?.rol || '').toLowerCase();

    const condiciones = [];
    const replacements = {};

    if (rol.includes('coordinador')) {
      condiciones.push("estado = 'pendiente_coordinador'");
      if (user.carrera_id) {
        condiciones.push('carrera_id = :carrera_id');
        replacements.carrera_id = user.carrera_id;
      }
    } else if (rol.includes('decano')) {
      condiciones.push("estado = 'pendiente_decano'");
      if (user.facultad_id) {
        condiciones.push('facultad_id = :facultad_id');
        replacements.facultad_id = user.facultad_id;
      }
    } else if (rol.includes('direccion')) {
      condiciones.push("estado = 'pendiente_direccion'");
    }

    const where = condiciones.length > 0 ? `WHERE ${condiciones.join(' AND ')}` : '';
    const filas = await sequelize.query(
      `SELECT * FROM public.solicitudes_autorizacion_actividades ${where} ORDER BY created_at DESC LIMIT 200`,
      { replacements, type: QueryTypes.SELECT }
    );

    const ahora = new Date();
    return res.json({
      success: true,
      data: filas.map((f) => ({
        ...serializar(f),
        vigente: f.estado === 'aprobada' && new Date(f.fecha_fin) >= ahora,
      })),
    });
  } catch (error) {
    console.error('Error listarParaAutoridad:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/autorizaciones-actividades/:id/resolver (AUTORIDADES)
exports.resolver = async (req, res) => {
  try {
    await initTable();
    const { accion, observacion } = req.body;
    if (!['aprobar', 'rechazar'].includes(accion)) {
      return res.status(400).json({ success: false, message: "La acción debe ser 'aprobar' o 'rechazar'." });
    }

    const [solicitud] = await sequelize.query(
      `SELECT * FROM public.solicitudes_autorizacion_actividades WHERE id = :id`,
      { replacements: { id: req.params.id }, type: QueryTypes.SELECT }
    );

    if (!solicitud) {
      return res.status(404).json({ success: false, message: 'Solicitud no encontrada.' });
    }

    const nuevoEstado = accion === 'aprobar' ? 'aprobada' : 'rechazada';
    const nombreAutorizador = `${req.user?.nombres || ''} ${req.user?.apellidos || ''}`.trim() || req.user?.email || 'Autoridad';
    const rolAutorizador = req.user?.rol || 'autoridad';

    const [result] = await sequelize.query(
      `UPDATE public.solicitudes_autorizacion_actividades
          SET estado = :nuevoEstado,
              autorizado_por = :autorizado_por,
              autorizado_por_nombre = :autorizado_por_nombre,
              autorizado_por_rol = :autorizado_por_rol,
              observacion = :observacion,
              resuelto_en = NOW(),
              updated_at = NOW()
        WHERE id = :id
        RETURNING *`,
      {
        replacements: {
          id: req.params.id,
          nuevoEstado,
          autorizado_por: req.user?.id || null,
          autorizado_por_nombre: nombreAutorizador,
          autorizado_por_rol: rolAutorizador,
          observacion: observacion?.trim() || (accion === 'aprobar' ? 'Autorizado conforme a normativa.' : 'Rechazado por autoridad.'),
        },
        type: QueryTypes.UPDATE,
      }
    );

    const fila = Array.isArray(result) ? result[0] : result;
    return res.json({
      success: true,
      message: `Solicitud ${nuevoEstado === 'aprobada' ? 'aprobada' : 'rechazada'} exitosamente.`,
      data: serializar(fila),
    });
  } catch (error) {
    console.error('Error resolver solicitud actividades:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};
