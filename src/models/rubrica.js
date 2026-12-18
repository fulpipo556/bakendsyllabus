// my-node-backend/src/models/rubrica.js
// Modelo Sequelize para Rúbricas de Evaluación
const Sequelize = require('sequelize');

module.exports = function(sequelize, DataTypes) {
  return sequelize.define('rubrica', {
    id: {
      autoIncrement: true,
      autoIncrementIdentity: true,
      type: DataTypes.BIGINT,
      allowNull: false,
      primaryKey: true
    },
    titulo: {
      type: DataTypes.STRING(255),
      allowNull: false
    },
    descripcion: {
      type: DataTypes.TEXT,
      allowNull: true
    },
    tipo: {
      type: DataTypes.STRING(50),
      allowNull: false,
      defaultValue: 'analitica'
    },
    escala_maxima: {
      type: DataTypes.DECIMAL(6, 2),
      allowNull: true,
      defaultValue: 10.00
    },
    asignatura_nombre: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    carrera_nombre: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    tecnica_id: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    tecnica_nombre: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    archivo_nombre: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    criterios: {
      type: DataTypes.JSONB,
      allowNull: true,
      defaultValue: []
    },
    filas_tabla: {
      type: DataTypes.JSONB,
      allowNull: true,
      defaultValue: { headers: [], rows: [] }
    },
    texto_extraido: {
      type: DataTypes.TEXT,
      allowNull: true
    },
    creado_por: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    creado_por_nombre: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    estado: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'activo'
    },
    created_at: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: Sequelize.Sequelize.literal('CURRENT_TIMESTAMP')
    },
    updated_at: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: Sequelize.Sequelize.literal('CURRENT_TIMESTAMP')
    }
  }, {
    sequelize,
    tableName: 'rubricas',
    schema: 'public',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      {
        name: "rubricas_pkey",
        unique: true,
        fields: [{ name: "id" }]
      },
      {
        name: "idx_rubricas_estado",
        fields: [{ name: "estado" }]
      }
    ]
  });
};

