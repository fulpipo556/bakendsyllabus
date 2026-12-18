// Repara la tabla `public.roles` y asegura que las columnas esperadas por los modelos
// existan antes de que sequelize.sync() intente crear los índices asociados.

async function preflightRoles(sequelize) {
  try {
    const [rows] = await sequelize.query(`
      SELECT data_type, udt_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'roles'
        AND column_name = 'estado'
    `);

    if (rows.length > 0) {
      const { data_type: dataType, udt_name: udtName } = rows[0];
      const esBoolean = dataType === 'boolean' || udtName === 'bool';

      if (!esBoolean) {
        console.log(`[preflight:roles] Columna estado tiene tipo "${udtName}" (esperado boolean). Recreando tabla roles...`);
        await sequelize.query('DROP TABLE IF EXISTS public.roles CASCADE');
        await sequelize.query('DROP TYPE IF EXISTS public.enum_roles_estado CASCADE');
        console.log('[preflight:roles] Tabla roles eliminada. Sequelize la recreará en el sync.');
      }
    }

    // Asegurar columnas referenciadas por índices de modelos para evitar errores en sync()
    await sequelize.query(`
      -- Profesores
      ALTER TABLE profesores ADD COLUMN IF NOT EXISTS asignatura_id BIGINT REFERENCES asignaturas(id) ON UPDATE CASCADE ON DELETE SET NULL;
      ALTER TABLE profesores ADD COLUMN IF NOT EXISTS nivel_id BIGINT REFERENCES nivel(id) ON UPDATE CASCADE ON DELETE SET NULL;
      ALTER TABLE profesores ADD COLUMN IF NOT EXISTS paralelo_id BIGINT REFERENCES paralelo(id) ON UPDATE CASCADE ON DELETE SET NULL;

      -- Syllabi
      ALTER TABLE syllabi ADD COLUMN IF NOT EXISTS profesor_id INTEGER REFERENCES profesores(id) ON UPDATE CASCADE ON DELETE SET NULL;
      ALTER TABLE syllabi ADD COLUMN IF NOT EXISTS asignatura_id BIGINT REFERENCES asignaturas(id) ON UPDATE CASCADE ON DELETE SET NULL;
      ALTER TABLE syllabi ADD COLUMN IF NOT EXISTS es_plantilla_referencia BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE syllabi ADD COLUMN IF NOT EXISTS titulos_extraidos JSONB;

      -- Programas Analíticos
      ALTER TABLE programas_analiticos ADD COLUMN IF NOT EXISTS periodo VARCHAR(50);
      ALTER TABLE programas_analiticos ADD COLUMN IF NOT EXISTS plantilla_id INTEGER REFERENCES plantillas_programa(id) ON UPDATE CASCADE ON DELETE SET NULL;
      ALTER TABLE programas_analiticos ADD COLUMN IF NOT EXISTS asignatura_id BIGINT REFERENCES asignaturas(id) ON UPDATE CASCADE ON DELETE SET NULL;

      -- Usuarios
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS roles JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS carrera_id INTEGER REFERENCES carreras(id) ON UPDATE CASCADE ON DELETE SET NULL;
    `);
  } catch (error) {
    console.error('[preflight:roles] Error durante preflight:', error.message);
  }
}

module.exports = { preflightRoles };
