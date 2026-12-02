const { DataTypes } = require('sequelize');
const sequelize = require('../db/conn');

const TIPOS = ['status_pedido'];

// Notificação no site para o cliente (migration 028). Criada automaticamente, na mesma transação, a cada mudança
// de status e cancelamento do pedido (servicos/notificacoes.js). lida_em NULL = ainda não lida.
const NotificacaoCliente = sequelize.define('NotificacaoCliente', {
    id_notificacao: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    id_usuario: { type: DataTypes.INTEGER, allowNull: false },
    id_pedido: { type: DataTypes.INTEGER, allowNull: false },
    tipo: { type: DataTypes.ENUM(...TIPOS), allowNull: false, defaultValue: 'status_pedido' },
    titulo: { type: DataTypes.STRING(120), allowNull: false },
    mensagem: { type: DataTypes.STRING(500), allowNull: false },
    lida_em: { type: DataTypes.DATE, allowNull: true },
    criado_em: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
}, {
    tableName: 'notificacoes_cliente',
    timestamps: false
});

NotificacaoCliente.TIPOS = TIPOS;

module.exports = NotificacaoCliente;
