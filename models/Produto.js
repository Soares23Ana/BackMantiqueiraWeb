const { DataTypes } = require('sequelize');
const sequelize = require('../db/conn');

const Produto = sequelize.define('Produto', {
    id_produto: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true
    },
    sku: {
        type: DataTypes.STRING(40),
        allowNull: false,
        unique: true
    },
    // EAN/GTIN (migration 030): só dígitos, único quando preenchido.
    codigo_barras: {
        type: DataTypes.STRING(14),
        allowNull: true,
        unique: true
    },
    id_fornecedor: {
        type: DataTypes.INTEGER,
        allowNull: true
    },
    id_categoria: {
        type: DataTypes.INTEGER,
        allowNull: true
    },
    id_marca: {
        type: DataTypes.INTEGER,
        allowNull: true
    },
    nome: {
        type: DataTypes.STRING(150),
        allowNull: false
    },
    // Nome original do portfólio; o "nome" de exibição é gerado dele na importação (e pode ser editado à mão).
    nome_erp: {
        type: DataTypes.STRING(255),
        allowNull: true
    },
    // Nome de exibição editado à mão (pela tela, definido na prévia ou vindo da coluna "nome" da planilha): a
    // reimportação nunca o troca pelo nome gerado do nome do ERP (migration 034).
    nome_manual: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false
    },
    // Textos originais do portfólio, chave dos mapas do ERP (migration 030).
    categoria_erp: {
        type: DataTypes.STRING(255),
        allowNull: true
    },
    fabricante_erp: {
        type: DataTypes.STRING(255),
        allowNull: true
    },
    descricao: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    destaques: {
        type: DataTypes.JSON,
        allowNull: true
    },
    imagem_url: {
        type: DataTypes.STRING(2048),
        allowNull: true
    },
    // Mantido apenas como dado de cadastro: nunca aparece em rotas públicas nem entra em pedidos.
    preco: {
        type: DataTypes.DECIMAL(10, 2),
        allowNull: true
    },
    quantidade_estoque: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0
    },
    estoque_minimo: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 10
    },
    multiplo_venda: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 1
    },
    ativo: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true
    },
    criado_em: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW
    },
    atualizado_em: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW
    }
}, {
    tableName: 'produtos',
    timestamps: true,
    createdAt: 'criado_em',
    updatedAt: 'atualizado_em'
});

module.exports = Produto;
