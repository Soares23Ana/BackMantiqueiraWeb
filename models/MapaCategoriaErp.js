const { DataTypes } = require('sequelize');
const sequelize = require('../db/conn');

// Mapa da categoria do ERP para categoria e subcategoria do site (migration 031). id_categoria NULL = pendente.
const MapaCategoriaErp = sequelize.define('MapaCategoriaErp', {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nome_erp: { type: DataTypes.STRING(255), allowNull: false },
    nome_normalizado: { type: DataTypes.STRING(255), allowNull: false, unique: true },
    id_categoria: { type: DataTypes.INTEGER, allowNull: true },
    id_subcategoria: { type: DataTypes.INTEGER, allowNull: true },
    criado_em: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    atualizado_em: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
}, {
    tableName: 'mapa_categorias_erp',
    timestamps: true,
    createdAt: 'criado_em',
    updatedAt: 'atualizado_em'
});

module.exports = MapaCategoriaErp;
