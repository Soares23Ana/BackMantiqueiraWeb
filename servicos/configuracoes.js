const { Configuracao } = require('../models');
const { ErroApi } = require('../lib/erros');
const { somenteDigitos, normalizarCnpj, cnpjValido } = require('../lib/cnpj');
const { registrarAuditoria } = require('./auditoria');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function texto(maximo) {
    return (valor) => {
        if (typeof valor !== 'string' || valor.trim().length > maximo) {
            throw new Error(`deve ser um texto de até ${maximo} caracteres`);
        }
        return valor.trim() || null;
    };
}

// Texto puro (dados da empresa no rodapé): sem HTML, uma linha, até "maximo" caracteres.
function textoPuro(maximo) {
    return (valor) => {
        if (typeof valor !== 'string' || valor.trim().length > maximo) {
            throw new Error(`deve ser um texto de até ${maximo} caracteres`);
        }
        if (/[<>]/.test(valor) || /[\u0000-\u001F\u007F]/.test(valor.trim())) {
            throw new Error('deve ser só texto, sem HTML nem quebra de linha');
        }
        return valor.trim() || null;
    };
}

// CNPJ da empresa: mesma regra do cadastro (numérico ou alfanumérico, com dígitos verificadores); gravado sem pontuação.
function cnpjEmpresa(valor) {
    const cnpj = typeof valor === 'string' ? normalizarCnpj(valor) : '';
    if (!cnpjValido(cnpj)) throw new Error('deve ser um CNPJ válido');
    return cnpj;
}

// Instagram: só https://instagram.com/... ou https://www.instagram.com/... (com o perfil no caminho).
function instagramUrl(valor) {
    let url;
    try {
        url = typeof valor === 'string' && valor.trim().length <= 200 ? new URL(valor.trim()) : null;
    } catch {
        url = null;
    }
    const valido = url && url.protocol === 'https:' && ['instagram.com', 'www.instagram.com'].includes(url.hostname) &&
        !url.username && !url.password && !url.port && url.pathname.length > 1 && /^\/[A-Za-z0-9._\/-]+$/.test(url.pathname);
    if (!valido) throw new Error('deve ser um link https://instagram.com/perfil ou https://www.instagram.com/perfil');
    return url.toString();
}

function telefone(minimo, maximo) {
    return (valor) => {
        const digitos = somenteDigitos(valor);
        if (typeof valor !== 'string' || digitos.length < minimo || digitos.length > maximo) {
            throw new Error(`deve ter de ${minimo} a ${maximo} dígitos`);
        }
        return digitos;
    };
}

/**
 * Chaves aceitas, com descrição, validação e se aparecem em GET /configuracoes/publicas.
 * O valor null limpa a configuração (o padrão, se houver, passa a valer).
 */
const DEFINICOES = {
    meta_reposicao: {
        descricao: 'Estoque-alvo usado na sugestão de compra dos alertas de reposição.',
        publica: false,
        padrao: '50',
        validar: (valor) => {
            const numero = Number(valor);
            if (!Number.isSafeInteger(numero) || numero < 1 || numero > 1000000) {
                throw new Error('deve ser um número inteiro entre 1 e 1.000.000');
            }
            return String(numero);
        }
    },
    carrinho_abandonado_dias: {
        descricao: 'Dias parado para um carrinho com itens ser considerado abandonado.',
        publica: false,
        padrao: '2',
        validar: (valor) => {
            const numero = Number(valor);
            if (typeof valor === 'boolean' || !Number.isSafeInteger(numero) || numero < 1 || numero > 365) {
                throw new Error('deve ser um número inteiro entre 1 e 365');
            }
            return String(numero);
        }
    },
    estoque_faixa_alta: {
        descricao: 'Acima deste estoque, a vitrine mostra "Mais de N disponíveis" em vez de uma quantidade.',
        publica: false,
        padrao: '50',
        validar: (valor) => {
            const numero = Number(valor);
            if (typeof valor === 'boolean' || !Number.isSafeInteger(numero) || numero < 1 || numero > 10000) {
                throw new Error('deve ser um número inteiro entre 1 e 10.000');
            }
            return String(numero);
        }
    },
    horas_pedido_parado: {
        descricao: 'Horas sem mudar de status para um pedido em "Aguardando Separação" ou "Em Separação" ser considerado parado.',
        publica: false,
        padrao: '24',
        validar: (valor) => {
            const numero = Number(valor);
            if (typeof valor === 'boolean' || !Number.isSafeInteger(numero) || numero < 1 || numero > 720) {
                throw new Error('deve ser um número inteiro entre 1 e 720');
            }
            return String(numero);
        }
    },
    prazo_minimo_dias_uteis: {
        descricao: 'Dias úteis mínimos entre o pedido e a data de entrega que o cliente pode escolher.',
        publica: false,
        padrao: '2',
        validar: (valor) => {
            const numero = Number(valor);
            if (typeof valor === 'boolean' || !Number.isSafeInteger(numero) || numero < 1 || numero > 15) {
                throw new Error('deve ser um número inteiro entre 1 e 15');
            }
            return String(numero);
        }
    },
    whatsapp: { descricao: 'WhatsApp de atendimento, com DDI e DDD (ex.: 5519999990000).', publica: true, validar: telefone(12, 13) },
    telefone_contato: { descricao: 'Telefone de contato com DDD.', publica: true, validar: telefone(10, 11) },
    email_contato: {
        descricao: 'E-mail de contato.',
        publica: true,
        validar: (valor) => {
            if (typeof valor !== 'string' || !EMAIL.test(valor.trim()) || valor.trim().length > 100) {
                throw new Error('deve ser um e-mail válido');
            }
            return valor.trim().toLowerCase();
        }
    },
    horario_atendimento: { descricao: 'Horário de atendimento exibido no site.', publica: true, validar: texto(200) },
    aviso_topo: { descricao: 'Aviso exibido no topo do site (vazio para esconder).', publica: true, validar: texto(200) },
    nome_empresa: { descricao: 'Nome da empresa exibido no site (rodapé).', publica: true, validar: textoPuro(120) },
    endereco_empresa: { descricao: 'Endereço da empresa exibido no site (rodapé).', publica: true, validar: textoPuro(200) },
    cnpj_empresa: { descricao: 'CNPJ da empresa exibido no site (numérico ou alfanumérico).', publica: true, validar: cnpjEmpresa },
    instagram_url: { descricao: 'Link do Instagram (https://instagram.com/perfil).', publica: true, validar: instagramUrl }
};

function valorEfetivo(chave, registro) {
    const definicao = DEFINICOES[chave];
    return registro && registro.valor !== null ? registro.valor : (definicao.padrao ?? null);
}

async function listar({ somentePublicas = false } = {}) {
    const registros = new Map((await Configuracao.findAll()).map((registro) => [registro.chave, registro]));
    return Object.entries(DEFINICOES)
        .filter(([, definicao]) => !somentePublicas || definicao.publica)
        .map(([chave, definicao]) => ({
            chave,
            valor: valorEfetivo(chave, registros.get(chave)),
            publica: definicao.publica,
            descricao: definicao.descricao,
            atualizado_em: registros.get(chave) ? registros.get(chave).atualizado_em : null
        }));
}

async function atualizar(chave, valor, idUsuario) {
    const definicao = DEFINICOES[chave];
    if (!definicao) {
        throw new ErroApi(404, 'NAO_ENCONTRADO', `Configuração desconhecida: ${chave}.`);
    }
    let normalizado = null;
    if (valor !== null && valor !== '') {
        try {
            normalizado = definicao.validar(valor);
        } catch (erro) {
            throw new ErroApi(422, 'VALIDACAO', `${chave} ${erro.message}.`, [{ campo: 'valor', mensagem: `${chave} ${erro.message}.` }]);
        }
    }
    const anterior = await Configuracao.findByPk(chave);
    await Configuracao.upsert({ chave, valor: normalizado, publica: definicao.publica, id_usuario: idUsuario });
    if (idUsuario) {
        await registrarAuditoria({
            usuario: { id: idUsuario },
            acao: 'configuracao.editar',
            entidade: 'configuracao',
            idEntidade: chave,
            antes: { valor: anterior ? anterior.valor : null },
            depois: { valor: normalizado }
        });
    }
    return { chave, valor: valorEfetivo(chave, { valor: normalizado }) };
}

async function obterNumero(chave) {
    const registro = await Configuracao.findByPk(chave);
    return Number(valorEfetivo(chave, registro));
}

module.exports = { listar, atualizar, obterNumero, DEFINICOES };
