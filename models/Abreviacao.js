const { DataTypes } = require('sequelize');
const sequelize = require('../db/conn');

const TIPOS = ['expandir', 'ambigua', 'minuscula'];

// Dicionário do nome de exibição (migration 031). palavra em maiúsculas; expansao só no tipo "expandir".
const Abreviacao = sequelize.define('Abreviacao', {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    palavra: { type: DataTypes.STRING(60), allowNull: false, unique: true },
    expansao: { type: DataTypes.STRING(120), allowNull: true },
    tipo: { type: DataTypes.ENUM(...TIPOS), allowNull: false },
    criado_em: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    atualizado_em: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
}, {
    tableName: 'abreviacoes',
    timestamps: true,
    createdAt: 'criado_em',
    updatedAt: 'atualizado_em'
});

Abreviacao.TIPOS = TIPOS;

module.exports = Abreviacao;
