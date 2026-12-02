// Regera o nome de exibição dos produtos que NÃO foram editados à mão (depois da migration 034, ou depois de
// mudar o dicionário de abreviações). Regras e grupos: servicos/regerarNomes.js.
//
// Uso:
//   npm run nomes:regerar                         simulação: só mostra o que mudaria (não grava nada)
//   npm run nomes:regerar -- --csv=nomes.csv      simulação com a lista completa num CSV (para a equipe conferir)
//   npm run nomes:regerar -- --manter=SKU1,SKU2   não mexe nesses SKUs (nomes que a equipe confirmou como escolhidos à mão)
//   npm run nomes:regerar -- --aplicar            grava (cada produto alterado fica na auditoria: produto.nome_regerado)
// Rode a simulação antes e, na nuvem, faça um snapshot do banco antes do --aplicar.
const fs = require('node:fs');

function lerArgumentos(argv) {
    const opcoes = { aplicar: false, manter: [], csv: null };
    for (const argumento of argv) {
        if (argumento === '--aplicar') opcoes.aplicar = true;
        else if (argumento.startsWith('--manter=')) opcoes.manter = argumento.slice(9).split(',');
        else if (argumento.startsWith('--csv=')) opcoes.csv = argumento.slice(6);
        else throw new Error(`Opção desconhecida: ${argumento}. Use --aplicar, --manter=SKU1,SKU2 ou --csv=arquivo.csv.`);
    }
    return opcoes;
}

const celula = (valor) => `"${String(valor ?? '').replace(/"/g, '""')}"`;

function gerarCsv(resultado) {
    const linhas = [['grupo', 'sku', 'nome_atual', 'nome_novo'].join(';')];
    for (const [grupo, itens] of [['automatico', resultado.automaticos], ['sem_evidencia', resultado.sem_evidencia]]) {
        for (const item of itens) linhas.push([grupo, item.sku, item.nome, item.nome_novo].map(celula).join(';'));
    }
    return `﻿${linhas.join('\r\n')}\r\n`;
}

function exemplos(titulo, itens, log) {
    log(`${titulo}: ${itens.length}`);
    for (const item of itens.slice(0, 15)) log(`   ${item.sku}: "${item.nome}" -> "${item.nome_novo}"`);
    if (itens.length > 15) log(`   ... e mais ${itens.length - 15} (use --csv=arquivo.csv para a lista completa)`);
}

async function executar(argv, log = console.log) {
    const opcoes = lerArgumentos(argv);
    const { regerarNomes } = require('../servicos/regerarNomes');
    const resultado = await regerarNomes({ aplicar: opcoes.aplicar, manter: opcoes.manter });
    log(`Produtos: ${resultado.total}; com nome_manual: ${resultado.nome_manual}.`);
    log(`Ficam como estão (prova de edição à mão): ${resultado.protegidos.sem_nome_erp} sem nome do ERP, ` +
        `${resultado.protegidos.auditoria} com nome gravado pela tela (auditoria), ${resultado.protegidos.importacao} com nome ` +
        `definido na importação, ${resultado.protegidos.manter} em --manter.`);
    exemplos('Automáticos com nome desatualizado (nome_manual = FALSE)', resultado.automaticos, log);
    exemplos('Marcados como manuais SEM prova de edição à mão (voltam a automáticos)', resultado.sem_evidencia, log);
    log(`Já com o nome certo: ${resultado.sem_mudanca}.`);
    if (opcoes.csv) {
        fs.writeFileSync(opcoes.csv, gerarCsv(resultado), 'utf8');
        log(`Lista completa em ${opcoes.csv}.`);
    }
    log(opcoes.aplicar
        ? `Aplicado: ${resultado.atualizados} produto(s) atualizado(s) (auditoria: produto.nome_regerado).`
        : 'Simulação: nada foi gravado. Para gravar, rode de novo com --aplicar.');
    return resultado;
}

async function principal() {
    const config = require('../config/ambiente');
    const sequelize = require('../db/conn');
    console.log(`Banco: ${config.db.nome} em ${config.db.host}`);
    try {
        await executar(process.argv.slice(2));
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

module.exports = { executar, lerArgumentos };
