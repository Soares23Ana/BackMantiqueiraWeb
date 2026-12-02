const { version } = require('../package.json');
const { QueryTypes } = require('sequelize');
const sequelize = require('../db/conn');
const { verificarBanco } = require('../db/conexao');
const { listarPendentes } = require('../db/migracoes');
const { ultimaSincronizacao } = require('../servicos/sincronizacao');
const { situacaoJobs } = require('../jobs');
const { estadoPastaUploads } = require('../lib/uploads');
const config = require('../config/ambiente');
const { avaliarRede } = require('../lib/rede');

const iniciadoEm = new Date();
const AVISO_MIGRATIONS = 'migrations pendentes: rode npm run preparar';
// Tabelas das últimas funcionalidades: se faltarem, as telas de importação, mapas e painel falham.
const TABELAS_ESSENCIAIS = ['mapa_categorias_erp', 'mapa_fabricantes', 'abreviacoes', 'importacoes_lote', 'importacoes_itens'];

async function tabelasAusentes() {
    const linhas = await sequelize.query(
        'SELECT TABLE_NAME AS nome FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (:tabelas)',
        { replacements: { tabelas: TABELAS_ESSENCIAIS }, type: QueryTypes.SELECT }
    );
    const existentes = new Set(linhas.map((linha) => linha.nome || linha.TABLE_NAME));
    return TABELAS_ESSENCIAIS.filter((tabela) => !existentes.has(tabela));
}

async function dataUltimaSincronizacao(tipo) {
    try {
        const ultima = await ultimaSincronizacao(tipo);
        return ultima ? ultima.finalizado_em : null;
    } catch {
        return null;
    }
}

// GET /saude (público): para o balanceador e monitoramento simples. Versão, uptime e sincronizações
// ficam só no /saude/detalhado, para não expor detalhes do servidor a qualquer um.
async function verificarSaude(req, res) {
    const bancoOk = await verificarBanco();
    return res.status(bancoOk ? 200 : 503).json({
        status: bancoOk ? 'ok' : 'degradado',
        banco: bancoOk ? 'conectado' : 'indisponivel'
    });
}

// GET /saude/detalhado (equipe): banco, migrations, processo, jobs e sincronizações.
async function verificarSaudeDetalhada(req, res) {
    const inicio = Date.now();
    const bancoOk = await verificarBanco();
    const latencia = Date.now() - inicio;

    let migracoesPendentes = null;
    let ausentes = [];
    if (bancoOk) {
        try {
            migracoesPendentes = (await listarPendentes(sequelize)).map((migracao) => migracao.arquivo);
        } catch {
            migracoesPendentes = null;
        }
        try {
            ausentes = await tabelasAusentes();
        } catch {
            ausentes = [];
        }
    }
    // Migration pendente ou tabela das últimas funcionalidades ausente: o banco precisa de "npm run preparar".
    const avisoBanco = bancoOk && ((migracoesPendentes && migracoesPendentes.length > 0) || ausentes.length > 0) ? AVISO_MIGRATIONS : null;
    const memoria = process.memoryUsage();
    const jobs = situacaoJobs();
    const uploads = await estadoPastaUploads();
    return res.status(bancoOk ? 200 : 503).json({
        status: bancoOk && uploads.gravavel && migracoesPendentes && migracoesPendentes.length === 0 && ausentes.length === 0 && jobs.every((job) => job.situacao === 'ok') ? 'ok' : 'degradado',
        versao: version,
        banco: {
            status: bancoOk ? 'conectado' : 'indisponivel',
            latencia_ms: bancoOk ? latencia : null,
            migracoes_pendentes: migracoesPendentes,
            tabelas_ausentes: ausentes,
            aviso: avisoBanco
        },
        processo: {
            iniciado_em: iniciadoEm.toISOString(),
            uptime_segundos: Math.floor(process.uptime()),
            node: process.version,
            memoria_mb: Math.round(memoria.rss / 1024 / 1024)
        },
        jobs,
        uploads,
        // Só informativo: os avisos não mudam o status geral.
        rede: avaliarRede(config, Boolean(req.get('x-forwarded-for'))),
        sincronizacoes: bancoOk ? {
            ultima: await dataUltimaSincronizacao(),
            ultima_catalogo: await dataUltimaSincronizacao('catalogo'),
            ultima_carga_completa: await dataUltimaSincronizacao('carga_completa'),
            ultima_estoque: await dataUltimaSincronizacao('estoque'),
            ultima_importacao_manual: await dataUltimaSincronizacao('importacao_manual')
        } : null
    });
}

module.exports = { verificarSaude, verificarSaudeDetalhada };
