const path = require('node:path');
const dotenv = require('dotenv');
const cron = require('node-cron');

dotenv.config({ quiet: true });

const SEGREDOS_DE_EXEMPLO = new Set([
    'troque_por_uma_chave_longa_e_aleatoria',
    'sua_chave_secreta_jwt'
]);

function inteiro(valor, padrao) {
    if (valor === undefined || valor === '') return padrao;
    const numero = Number(valor);
    return Number.isSafeInteger(numero) ? numero : NaN;
}

// Lê e valida as variáveis de ambiente. Recebe o objeto para poder ser testada sem efeitos colaterais.
function validarAmbiente(env) {
    const erros = [];
    const ambiente = env.NODE_ENV || 'development';
    const producao = ambiente === 'production';
    const teste = ambiente === 'test';

    const jwtSecret = env.JWT_SECRET || '';
    if (jwtSecret.length < 32) {
        erros.push('JWT_SECRET deve ter pelo menos 32 caracteres.');
    } else if (SEGREDOS_DE_EXEMPLO.has(jwtSecret)) {
        erros.push('JWT_SECRET ainda está com o valor de exemplo.');
    }

    const porta = inteiro(env.PORT, 3000);
    if (!(porta >= 1 && porta <= 65535)) {
        erros.push('PORT deve ser um número entre 1 e 65535.');
    }

    if (producao) {
        for (const nome of ['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME']) {
            if (!env[nome]) erros.push(`${nome} é obrigatório em produção.`);
        }
    }

    const nomeBanco = teste
        ? env.DB_NAME_TEST || 'mantiqueira_test'
        : env.DB_NAME || 'mantiqueira_db';
    if (!/^\w{1,64}$/.test(nomeBanco)) {
        erros.push('O nome do banco deve conter apenas letras, números e _.');
    }
    if (teste && !nomeBanco.endsWith('_test')) {
        erros.push('Em testes, o nome do banco deve terminar com _test.');
    }

    const portaBanco = inteiro(env.DB_PORT, 3306);
    if (!(portaBanco >= 1 && portaBanco <= 65535)) {
        erros.push('DB_PORT deve ser um número entre 1 e 65535.');
    }
    const poolMax = inteiro(env.DB_POOL_MAX, 10);
    if (!(poolMax >= 1 && poolMax <= 100)) {
        erros.push('DB_POOL_MAX deve ser um número entre 1 e 100.');
    }

    const origensCors = (env.CORS_ORIGINS || '')
        .split(',')
        .map((origem) => origem.trim())
        .filter(Boolean);
    for (const origem of origensCors) {
        try {
            const url = new URL(origem);
            if (url.origin !== origem) throw new Error();
        } catch {
            erros.push(`CORS_ORIGINS contém uma origem inválida: ${origem}`);
        }
    }

    const limiteLogin = inteiro(env.LOGIN_LIMITE, 10);
    const limiteCadastro = inteiro(env.CADASTRO_LIMITE, 10);
    if (!(limiteLogin >= 1) || !(limiteCadastro >= 1)) {
        erros.push('LOGIN_LIMITE e CADASTRO_LIMITE devem ser inteiros maiores que zero.');
    }
    // Falhas de login por identificador (CNPJ ou e-mail informado) a cada 15 min, de qualquer IP.
    const limiteLoginIdentificador = inteiro(env.LOGIN_LIMITE_IDENTIFICADOR, 10);
    if (!(limiteLoginIdentificador >= 1)) {
        erros.push('LOGIN_LIMITE_IDENTIFICADOR deve ser um inteiro maior que zero.');
    }
    // Falhas de login por IP somando todos os identificadores (trava larga contra quem testa muitos CNPJs de um IP;
    // alta o bastante para vários clientes atrás do mesmo IP). LOGIN_LIMITE conta o par IP + identificador.
    const limiteLoginIp = inteiro(env.LOGIN_LIMITE_IP, 100);
    if (!(limiteLoginIp >= 1)) {
        erros.push('LOGIN_LIMITE_IP deve ser um inteiro maior que zero.');
    }

    // Provedor automático de WhatsApp para os avisos de status. Hoje só "nenhum" (o aviso é semiautomático:
    // a equipe abre o wa.me com a mensagem pronta). Ponto de extensão em servicos/notificacoes.js.
    const PROVEDORES_WHATSAPP = ['nenhum'];
    const whatsappProvider = (env.WHATSAPP_PROVIDER || 'nenhum').trim().toLowerCase();
    if (!PROVEDORES_WHATSAPP.includes(whatsappProvider)) {
        erros.push(`WHATSAPP_PROVIDER deve ser um destes: ${PROVEDORES_WHATSAPP.join(', ')} (o envio automático ainda não foi implementado).`);
    }
    // Nos testes automatizados, centenas de requisições saem do mesmo IP em segundos.
    const limiteGlobal = inteiro(env.LIMITE_GLOBAL, teste ? 10000 : 600);
    if (!(limiteGlobal >= 1)) {
        erros.push('LIMITE_GLOBAL deve ser um inteiro maior que zero.');
    }

    // Duração do token no formato do jsonwebtoken com unidade obrigatória (ex.: 30m, 8h, 1d).
    const jwtExpiraEm = env.JWT_EXPIRES_IN || '8h';
    if (!/^[1-9]\d*[smhd]$/.test(jwtExpiraEm)) {
        erros.push('JWT_EXPIRES_IN deve ser um número seguido de s, m, h ou d (ex.: 8h).');
    }

    if (env.VALIDAR_CNPJ_RECEITA && !['true', 'false'].includes(env.VALIDAR_CNPJ_RECEITA)) {
        erros.push('VALIDAR_CNPJ_RECEITA deve ser true ou false.');
    }

    if (env.JOBS_ATIVOS && !['true', 'false'].includes(env.JOBS_ATIVOS)) {
        erros.push('JOBS_ATIVOS deve ser true ou false.');
    }

    // Horários dos jobs (cron de 5 campos, fuso de São Paulo). Expressão inválida impede a API de subir.
    const PADROES_CRON = { JOB_CATALOGO_CRON: '0 * * * *', JOB_CARGA_COMPLETA_CRON: '0 0 * * *', JOB_ESTOQUE_CRON: '*/30 * * * *' };
    const expressoes = {};
    for (const [nome, padrao] of Object.entries(PADROES_CRON)) {
        const valor = (env[nome] || padrao).trim();
        if (valor.split(/\s+/).length !== 5 || !cron.validate(valor)) {
            erros.push(`${nome} deve ser uma expressão cron válida de 5 campos (ex.: ${padrao}).`);
        }
        expressoes[nome] = valor;
    }

    if (env.UPLOADS_DIR !== undefined && !env.UPLOADS_DIR.trim()) {
        erros.push('UPLOADS_DIR não pode ficar em branco (remova a variável para usar publico/uploads).');
    }
    const manterBackups = inteiro(env.BACKUP_FOTOS_MANTER, 7);
    if (!(manterBackups >= 1 && manterBackups <= 365)) {
        erros.push('BACKUP_FOTOS_MANTER deve ser um inteiro entre 1 e 365.');
    }

    // Validade do link de redefinição de senha, em minutos (5 a 1440; padrão 60).
    // Pedido público de nova senha (POST /auth/redefinicao-senha/solicitar): por IP a cada 15 min e por CNPJ a cada hora.
    const pedidoSenhaIp = inteiro(env.PEDIDO_SENHA_LIMITE_IP, teste ? 10000 : 5);
    const pedidoSenhaCnpj = inteiro(env.PEDIDO_SENHA_LIMITE_CNPJ, teste ? 10000 : 3);
    if (!(pedidoSenhaIp >= 1) || !(pedidoSenhaCnpj >= 1)) {
        erros.push('PEDIDO_SENHA_LIMITE_IP e PEDIDO_SENHA_LIMITE_CNPJ devem ser inteiros maiores que zero.');
    }
    // Endereço público do site, usado para montar o link de redefinição (sem barra no fim). Opcional.
    let siteUrl = null;
    if (env.SITE_URL) {
        try {
            const url = new URL(env.SITE_URL);
            if (!['http:', 'https:'].includes(url.protocol) || url.origin !== env.SITE_URL.replace(/\/$/, '')) throw new Error();
            siteUrl = url.origin;
        } catch {
            erros.push('SITE_URL deve ser um endereço http(s) sem caminho (ex.: https://www.mantiqueira.com.br).');
        }
    }
    const redefinicaoSenhaMinutos = inteiro(env.REDEFINICAO_SENHA_MINUTOS, 60);
    if (!(redefinicaoSenhaMinutos >= 5 && redefinicaoSenhaMinutos <= 1440)) {
        erros.push('REDEFINICAO_SENHA_MINUTOS deve ser um inteiro entre 5 e 1440.');
    }

    const niveisLog = ['debug', 'info', 'warn', 'error', 'silent'];
    const nivelLog = env.LOG_LEVEL || (teste ? 'silent' : 'info');
    if (!niveisLog.includes(nivelLog)) {
        erros.push(`LOG_LEVEL deve ser um destes: ${niveisLog.join(', ')}.`);
    }

    return {
        erros,
        config: {
            ambiente,
            producao,
            teste,
            porta,
            trustProxy: env.TRUST_PROXY
                ? (Number(env.TRUST_PROXY) || env.TRUST_PROXY)
                : null,
            jwtSecret,
            jwtExpiraEm,
            // Cadastro consulta o CNPJ na Receita (existe e está ATIVO). Padrão: ligado só em produção.
            validarCnpjReceita: env.VALIDAR_CNPJ_RECEITA ? env.VALIDAR_CNPJ_RECEITA === 'true' : producao,
            origensCors,
            limiteJson: env.JSON_LIMIT || '200kb',
            // Requisições por minuto em /api/v1 (por IP); falhas de login a cada 15 min por par IP + identificador (login),
            // por identificador (loginIdentificador) e por IP (loginIp); cadastros por hora (por IP).
            limites: {
                global: limiteGlobal, login: limiteLogin, cadastro: limiteCadastro,
                loginIdentificador: limiteLoginIdentificador, loginIp: limiteLoginIp
            },
            whatsappProvider,
            pedidoSenha: { limiteIp: pedidoSenhaIp, limiteCnpj: pedidoSenhaCnpj },
            siteUrl,
            redefinicaoSenhaMinutos,
            // Jobs agendados (carga do catálogo e estoque). Desligados nos testes.
            jobs: {
                ativos: env.JOBS_ATIVOS ? env.JOBS_ATIVOS === 'true' : !teste,
                cron: {
                    catalogo: expressoes.JOB_CATALOGO_CRON,
                    cargaCompleta: expressoes.JOB_CARGA_COMPLETA_CRON,
                    estoque: expressoes.JOB_ESTOQUE_CRON
                }
            },
            importacao: {
                pasta: path.resolve(env.IMPORTACAO_DIR || path.join(__dirname, '..', 'importacao')),
                // Mapa da coluna "CATEGORIA - Cad. ERP" do portfólio para categoria e subcategoria (CSV categoria_erp;categoria;subcategoria).
                mapaCategorias: path.resolve(env.MAPA_CATEGORIAS || path.join(__dirname, '..', 'seeds', 'mapa_categorias.csv'))
            },
            uploads: {
                // Pasta das fotos enviadas. Em produção, deve ficar fora do projeto para sobreviver às publicações.
                dir: path.resolve(env.UPLOADS_DIR || path.join(__dirname, '..', 'publico', 'uploads')),
                definido: Boolean(env.UPLOADS_DIR)
            },
            backupFotos: {
                dir: path.resolve(env.BACKUP_DIR || path.join(__dirname, '..', '..', 'backups-fotos')),
                manter: manterBackups
            },
            log: {
                nivel: nivelLog,
                formato: env.LOG_FORMAT || (producao ? 'json' : 'texto')
            },
            db: {
                host: env.DB_HOST || 'localhost',
                porta: portaBanco,
                usuario: env.DB_USER || 'root',
                senha: env.DB_PASSWORD || '',
                nome: nomeBanco,
                poolMax,
                // O Brasil não tem horário de verão desde 2019; o deslocamento fixo dispensa as tabelas de fuso do MySQL.
                timezone: '-03:00'
            }
        }
    };
}

class ErroConfiguracao extends Error {
    constructor(erros) {
        super(`Configuração inválida:\n- ${erros.join('\n- ')}`);
        this.name = 'ErroConfiguracao';
        this.erros = erros;
    }
}

const { erros, config } = validarAmbiente(process.env);
if (erros.length > 0) {
    throw new ErroConfiguracao(erros);
}

module.exports = config;
module.exports.validarAmbiente = validarAmbiente;
module.exports.ErroConfiguracao = ErroConfiguracao;
