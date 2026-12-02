const { DataTypes } = require('sequelize');
const sequelize = require('../db/conn');

// Produto criado ou alterado por um lote, com o estado anterior do catálogo (migration 032). Base do "desfazer".
const ImportacaoItem = sequelize.define('ImportacaoItem', {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    id_importacao: { type: DataTypes.INTEGER, allowNull: false },
    id_produto: { type: DataTypes.INTEGER, allowNull: true },
    acao: { type: DataTypes.ENUM('criado', 'atualizado'), allowNull: false },
    antes: { type: DataTypes.JSON, allowNull: true },
    foto_adicionada: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    imagem_nova: { type: DataTypes.STRING(2048), allowNull: true },
    imagem_substituida: { type: DataTypes.STRING(2048), allowNull: true }
}, {
    tableName: 'importacoes_itens',
    timestamps: false
});

module.exports = ImportacaoItem;
