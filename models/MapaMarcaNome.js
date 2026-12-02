const { DataTypes } = require('sequelize');
const sequelize = require('../db/conn');

// Regra de marca por palavra no nome do ERP (migration 033): nome contém a palavra => produto vai para id_marca.
const MapaMarcaNome = sequelize.define('MapaMarcaNome', {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    palavra: { type: DataTypes.STRING(60), allowNull: false },
    nome_normalizado: { type: DataTypes.STRING(60), allowNull: false, unique: true },
    id_marca: { type: DataTypes.INTEGER, allowNull: false },
    prioridade: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    ativo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    criado_em: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    atualizado_em: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
}, {
    tableName: 'mapa_marcas_nome',
    timestamps: true,
    createdAt: 'criado_em',
    updatedAt: 'atualizado_em'
});

module.exports = MapaMarcaNome;
