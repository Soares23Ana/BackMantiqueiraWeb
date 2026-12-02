// Usuários de teste para desenvolvimento. Recusa-se a rodar em produção ou contra o RDS.
// Uso: npm run seed:dev
//      npm run seed:dev -- --redefinir-senhas  → aplica a senha também aos usuários de teste que já existem
// Senha: a da variável SEED_SENHA; sem ela, uma senha aleatória gerada nesta execução e mostrada UMA vez no terminal.
// Não existe senha fixa no código nem na documentação.
const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const config = require('../config/ambiente');

/**
 * Senha dos usuários de teste: SEED_SENHA (8 a 72 caracteres, a regra do cadastro) ou uma aleatória forte.
 * Devolve { senha, gerada } ou lança erro se SEED_SENHA estiver fora da regra.
 */
function resolverSenhaSeed(env = process.env) {
    if (env.SEED_SENHA !== undefined && env.SEED_SENHA !== '') {
        if (env.SEED_SENHA.length < 8 || env.SEED_SENHA.length > 72) {
            throw new Error('SEED_SENHA deve ter de 8 a 72 caracteres.');
        }
        return { senha: env.SEED_SENHA, gerada: false };
    }
    // 18 bytes em base64url = 24 caracteres; o sufixo garante maiúscula, minúscula, número e símbolo.
    return { senha: `${crypto.randomBytes(18).toString('base64url')}Aa1!`, gerada: true };
}

const USUARIOS = [
    // O primeiro usuário da equipe pode gerenciar a equipe (criar, editar e desativar usuários).
    { nome: 'Administrador Mantiqueira', email: 'admin@mantiqueira.com', tipo: 'equipe', pode_gerenciar_equipe: true, pode_excluir: true, cargo: 'Administrador' },
    { nome: 'Gerente Geral', email: 'gerente@mantiqueira.com', tipo: 'equipe', cargo: 'Gerente' },
    { nome: 'Carlos Estoquista', email: 'funcionario@mantiqueira.com', tipo: 'equipe', cargo: 'Estoquista', telefone: '11977777777' },
    {
        nome: 'Mercadinho da Esquina',
        razao_social: 'Mercadinho da Esquina LTDA',
        email: 'compras@mercadinho-exemplo.com.br',
        tipo: 'cliente',
        // 11.222.333/0001-81: CNPJ de exemplo com dígitos verificadores válidos.
        cnpj: '11222333000181',
        telefone: '11999999999',
        endereco: {
            cep: '13870-000',
            logradouro: 'Rua das Flores',
            numero: '100',
            bairro: 'Centro',
            cidade: 'São João da Boa Vista',
            estado: 'SP',
            principal: true
        }
    }
];

function verificarAmbienteSeguro(cfg = config, env = process.env) {
    if (cfg.producao) {
        return 'NODE_ENV=production: o seed de desenvolvimento não roda em produção.';
    }
    if (/rds\.amazonaws\.com$/i.test(cfg.db.host) && env.SEED_DEV_PERMITIR_REMOTO !== '1') {
        return `DB_HOST aponta para o RDS (${cfg.db.host}). Defina SEED_DEV_PERMITIR_REMOTO=1 se for mesmo um banco de testes.`;
    }
    return null;
}

async function principal() {
    const motivo = verificarAmbienteSeguro();
    if (motivo) {
        console.error(`Recusado: ${motivo}`);
        process.exitCode = 1;
        return;
    }
    // Antes de abrir o banco: SEED_SENHA fora da regra encerra sem conectar.
    const { senha, gerada } = resolverSenhaSeed();
    const sequelize = require('../db/conn');
    const { Usuario, Endereco } = require('../models');
    const redefinir = process.argv.includes('--redefinir-senhas');
    let alterados = 0;
    try {
        const hash = await bcrypt.hash(senha, 12);
        for (const { endereco, ...dados } of USUARIOS) {
            const [usuario, criado] = await Usuario.findOrCreate({
                where: { email: dados.email },
                defaults: { ...dados, senha: hash }
            });
            if (!criado && redefinir) {
                await usuario.update({ senha: hash, senha_alterada_em: new Date() });
            }
            if (criado || redefinir) alterados += 1;
            if (criado && endereco) {
                await Endereco.create({ ...endereco, id_usuario: usuario.id_usuario });
            }
            console.log(`${criado ? 'criado   ' : 'existente'} ${dados.tipo.padEnd(8)} ${dados.cnpj || dados.email}${dados.pode_gerenciar_equipe ? ' (gerencia a equipe)' : ''}`);
        }
        if (alterados === 0) {
            console.log('\nNenhum usuário criado: as senhas não mudaram. Use -- --redefinir-senhas para trocar a senha dos que já existem.');
        } else if (gerada) {
            // Única vez em que a senha aparece: ela não fica gravada em lugar nenhum além do hash no banco.
            console.log(`\nSenha dos usuários criados${redefinir ? '/redefinidos' : ''} (gerada agora; anote, ela não será mostrada de novo): ${senha}`);
            console.log('Para escolher a senha, defina SEED_SENHA no .env e rode de novo com -- --redefinir-senhas.');
        } else {
            console.log(`\nSenha dos usuários criados${redefinir ? '/redefinidos' : ''}: a definida em SEED_SENHA.`);
        }
    } finally {
        await sequelize.close();
    }
}

if (require.main === module) {
    principal().catch((erro) => {
        console.error(erro.message);
        process.exitCode = 1;
    });
}

module.exports = { verificarAmbienteSeguro, resolverSenhaSeed, USUARIOS };
