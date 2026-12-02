// Carga inicial dos mapas do ERP no banco (migrations 031 e 033), a partir de seeds/mapa_categorias.csv, seeds/marcas_por_nome.json
// (ou MAPA_CATEGORIAS) e config/abreviacoes.json. Cria as categorias do site que faltarem.
// Idempotente: só insere o que falta e completa entradas pendentes; NUNCA muda o que a equipe já mapeou.
// Depois da carga inicial, os mapas são editados pela tela (rotas /mapas); os arquivos não são mais lidos.
// Normalmente roda dentro de "npm run preparar" (migrations + mapas).
//
// Uso: npm run mapas:carregar
const fs = require('node:fs');
const path = require('node:path');

// Carrega mapa de categorias e abreviações. Não fecha o banco. log(mensagem, dados?) recebe o andamento.
async function carregarMapas({ log = () => {} } = {}) {
    const config = require('../config/ambiente');
    const { carregarMapaCategoriasCsv, carregarAbreviacoesIniciais, carregarRegrasMarcaIniciais } = require('../servicos/mapasErp');
    const resultado = { categorias: null, abreviacoes: 0, avisos: [] };
    const arquivoMapa = config.importacao.mapaCategorias;
    if (fs.existsSync(arquivoMapa)) {
        resultado.categorias = await carregarMapaCategoriasCsv(fs.readFileSync(arquivoMapa, 'utf8'));
        log(`Mapa de categorias (${path.basename(arquivoMapa)}): ${resultado.categorias.inseridos} inserido(s), ` +
            `${resultado.categorias.completados} completado(s), ${resultado.categorias.mantidos} mantido(s), ` +
            `${resultado.categorias.categorias_criadas} categoria(s) criada(s).`);
    } else {
        resultado.avisos.push(`Mapa de categorias não encontrado em ${arquivoMapa}.`);
    }
    const dicionario = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'abreviacoes.json'), 'utf8'));
    resultado.abreviacoes = await carregarAbreviacoesIniciais(dicionario);
    log(`Abreviações conferidas: ${resultado.abreviacoes}.`);
    // Marcas, regras de marca por palavra no nome e mapa de fabricantes (migration 033).
    const regras = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'seeds', 'marcas_por_nome.json'), 'utf8'));
    resultado.marcas = await carregarRegrasMarcaIniciais(regras);
    log(`Marcas e regras por nome: ${resultado.marcas.marcas_criadas} marca(s) criada(s), ${resultado.marcas.regras_inseridas} regra(s) ` +
        `inserida(s), ${resultado.marcas.fabricantes_inseridos + resultado.marcas.fabricantes_completados} fabricante(s) mapeado(s), ` +
        `${resultado.marcas.mantidos} mantido(s).`);
    return resultado;
}

async function principal() {
    const config = require('../config/ambiente');
    const sequelize = require('../db/conn');
    console.log(`Banco: ${config.db.nome} em ${config.db.host}`);
    try {
        const { avisos } = await carregarMapas({ log: (mensagem) => console.log(mensagem) });
        for (const aviso of avisos) console.warn(`AVISO: ${aviso}`);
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

module.exports = { carregarMapas };
