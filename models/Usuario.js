const { DataTypes } = require('sequelize');
const sequelize = require('../db/conn');

const Usuario = sequelize.define('Usuario', {
    id_usuario: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true
    },
    nome: {
        type: DataTypes.STRING(100),
        allowNull: false
    },
    razao_social: {
        type: DataTypes.STRING(150),
        allowNull: true
    },
    email: {
        type: DataTypes.STRING(100),
        allowNull: false,
        unique: true
    },
    senha: {
        type: DataTypes.STRING(255),
        allowNull: false
    },
    // CNPJ do cliente (14 dígitos, único): é a credencial de login. A equipe não tem CNPJ.
    cnpj: {
        type: DataTypes.STRING(14),
        allowNull: true,
        unique: true
    },
    // Valor anterior que não pôde virar um CNPJ válido e único na migração 004 (aguarda correção).
    cnpj_original: {
        type: DataTypes.STRING(18),
        allowNull: true
    },
    telefone: {
        type: DataTypes.STRING(20),
        allowNull: true
    },
    tipo: {
        type: DataTypes.ENUM('cliente', 'equipe'),
        allowNull: false,
        defaultValue: 'cliente'
    },
    // Só para a equipe: permite criar, editar e desativar usuários da equipe (/admin/usuarios).
    pode_gerenciar_equipe: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false
    },
    // Só para a equipe: pode excluir (sempre confirmando com a senha). Concedida por quem gerencia a equipe.
    pode_excluir: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false
    },
    ativo: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true
    },
    // Texto livre (ex.: "Estoquista"); não interfere nas permissões.
    cargo: {
        type: DataTypes.STRING(50),
        allowNull: true
    },
    // Última troca de senha: tokens emitidos antes disso deixam de valer.
    senha_alterada_em: {
        type: DataTypes.DATE,
        allowNull: true
    },
    criado_em: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW
    }
}, {
    tableName: 'usuarios',
    timestamps: false
});

// Guardado sem os milissegundos: o "iat" do token é em segundos, então um token emitido no mesmo
// segundo da troca (o login logo em seguida) continua valendo.
function agoraParaTrocaDeSenha() {
    return new Date(Math.floor(Date.now() / 1000) * 1000);
}

module.exports = Usuario;
module.exports.agoraParaTrocaDeSenha = agoraParaTrocaDeSenha;
