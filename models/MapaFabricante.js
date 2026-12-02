const { DataTypes } = require('sequelize');
const sequelize = require('../db/conn');

// Mapa do fabricante do ERP para a marca do site (migration 031). id_marca NULL = pendente.
const MapaFabricante = sequelize.define('MapaFabricante', {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nome_erp: { type: DataTypes.STRING(255), allowNull: false },
    nome_normalizado: { type: DataTypes.STRING(255), allowNull: false, unique: true },
    id_marca: { type: DataTypes.INTEGER, allowNull: true },
    criado_em: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    atualizado_em: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
}, {
    tableName: 'mapa_fabricantes',
    timestamps: true,
    createdAt: 'criado_em',
    updatedAt: 'atualizado_em'
});

module.exports = MapaFabricante;
