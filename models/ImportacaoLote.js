const { DataTypes } = require('sequelize');
const sequelize = require('../db/conn');

const STATUS = ['previa', 'processando', 'concluida', 'falha', 'cancelada', 'desfeita'];

// Lote da importação completa (migration 032).
const ImportacaoLote = sequelize.define('ImportacaoLote', {
    id_importacao: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    id_usuario: { type: DataTypes.INTEGER, allowNull: true },
    status: { type: DataTypes.ENUM(...STATUS), allowNull: false, defaultValue: 'previa' },
    arquivo_planilha: { type: DataTypes.STRING(255), allowNull: false },
    arquivo_zip: { type: DataTypes.STRING(255), allowNull: true },
    interpretacao_categoria: { type: DataTypes.ENUM('erp', 'site', 'ambigua'), allowNull: true },
    opcoes: { type: DataTypes.JSON, allowNull: true },
    colunas: { type: DataTypes.JSON, allowNull: true },
    resumo: { type: DataTypes.JSON, allowNull: true },
    pendencias: { type: DataTypes.JSON, allowNull: true },
    erros: { type: DataTypes.JSON, allowNull: true },
    avisos: { type: DataTypes.JSON, allowNull: true },
    progresso: { type: DataTypes.JSON, allowNull: true },
    analise: { type: DataTypes.JSON, allowNull: true },
    mensagem: { type: DataTypes.STRING(500), allowNull: true },
    criado_em: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    confirmado_em: { type: DataTypes.DATE, allowNull: true },
    concluido_em: { type: DataTypes.DATE, allowNull: true },
    desfeito_em: { type: DataTypes.DATE, allowNull: true }
}, {
    tableName: 'importacoes_lote',
    timestamps: false
});

ImportacaoLote.STATUS = STATUS;

module.exports = ImportacaoLote;
