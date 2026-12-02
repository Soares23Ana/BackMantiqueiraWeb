// Regera o nome de exibição dos produtos que NÃO foram editados à mão, com o gerador e o dicionário atuais.
// Feito para depois da migration 034 num banco que já tinha produtos: ela marca nome_manual = TRUE em quem tem o nome
// diferente do que o gerador antigo daria, e parte deles é só nome gerado com um dicionário que mudou depois.
//
// Dois grupos são regerados:
// - automáticos: nome_manual = FALSE, com nome_erp, e nome diferente do gerado hoje;
// - sem_evidencia: nome_manual = TRUE, com nome_erp, mas SEM nenhuma prova de edição à mão. Voltam a nome_manual = FALSE.
// Prova de edição à mão (o produto fica como está):
// - sem_nome_erp: não há de onde gerar;
// - auditoria: produto.criar ou produto.editar que gravou o nome (tela);
// - importacao: lote concluído (não desfeito) com o nome definido na prévia para o SKU, ou com a coluna "nome";
// - manter: SKU informado por quem roda (lista da equipe).
// Limite: a rota antiga POST /produtos/importar com a coluna "nome" não deixava registro por produto; quem foi
// nomeado assim aparece em sem_evidencia e deve ir em "manter" depois de conferir a lista da simulação.
const sequelize = require('../db/conn');
const { Produto, Auditoria, ImportacaoLote } = require('../models');
const { gerarNomeExibicao } = require('../lib/nomeProduto');
const mapasErp = require('./mapasErp');

const LIMITE_NOME = 150;

async function idsComAuditoriaDeNome() {
    const [linhas] = await sequelize.query(`SELECT DISTINCT CAST(id_entidade AS UNSIGNED) AS id FROM auditoria
        WHERE entidade = 'produto' AND (
            (acao = 'produto.editar' AND JSON_EXTRACT(resumo, '$.alteracoes.nome') IS NOT NULL)
            OR (acao = 'produto.criar'))`);
    return new Set(linhas.map((l) => Number(l.id)));
}

async function skusComNomeDaImportacao() {
    const lotes = await ImportacaoLote.findAll({ where: { status: 'concluida' }, attributes: ['opcoes', 'colunas', 'analise'] });
    const skus = new Set();
    for (const lote of lotes) {
        const analise = Array.isArray(lote.analise) ? lote.analise : [];
        const reconhecidas = (lote.colunas && lote.colunas.reconhecidas) || [];
        const definidas = new Set(Object.keys((lote.opcoes && lote.opcoes.nomes) || {}).map(Number));
        for (const linha of analise) {
            if (!linha || !linha.sku) continue;
            if (reconhecidas.includes('nome') || linha.nome_definido || definidas.has(Number(linha.linha))) skus.add(String(linha.sku));
        }
    }
    return skus;
}

/**
 * Analisa (e com aplicar, grava) os nomes. Devolve as contagens, os produtos de cada grupo que mudariam
 * ({ id_produto, sku, nome, nome_novo }) e, com aplicar, quantos foram atualizados.
 */
async function regerarNomes({ aplicar = false, manter = [], usuario = null } = {}) {
    const dicionario = await mapasErp.carregarDicionarioDoBanco();
    const manterSkus = new Set(manter.map((sku) => String(sku).trim()).filter(Boolean));
    const [auditados, importados] = await Promise.all([idsComAuditoriaDeNome(), skusComNomeDaImportacao()]);
    const produtos = await Produto.findAll({ attributes: ['id_produto', 'sku', 'nome', 'nome_erp', 'nome_manual'], order: [['id_produto', 'ASC']], raw: true });

    const resultado = {
        total: produtos.length,
        nome_manual: 0,
        protegidos: { sem_nome_erp: 0, auditoria: 0, importacao: 0, manter: 0 },
        automaticos: [],
        sem_evidencia: [],
        sem_mudanca: 0,
        atualizados: 0,
        aplicado: Boolean(aplicar)
    };
    for (const produto of produtos) {
        if (produto.nome_manual) resultado.nome_manual += 1;
        if (!produto.nome_erp) {
            if (produto.nome_manual) resultado.protegidos.sem_nome_erp += 1;
            continue;
        }
        if (produto.nome_manual) {
            if (auditados.has(produto.id_produto)) { resultado.protegidos.auditoria += 1; continue; }
            if (importados.has(produto.sku)) { resultado.protegidos.importacao += 1; continue; }
            if (manterSkus.has(produto.sku)) { resultado.protegidos.manter += 1; continue; }
        }
        const nomeNovo = gerarNomeExibicao(produto.nome_erp, dicionario).nome.slice(0, LIMITE_NOME);
        const item = { id_produto: produto.id_produto, sku: produto.sku, nome: produto.nome, nome_novo: nomeNovo };
        if (produto.nome_manual) resultado.sem_evidencia.push(item);
        else if (nomeNovo && nomeNovo !== produto.nome) resultado.automaticos.push(item);
        else resultado.sem_mudanca += 1;
    }
    if (!aplicar) return resultado;

    await sequelize.transaction(async (transacao) => {
        for (const item of [...resultado.automaticos, ...resultado.sem_evidencia]) {
            const eraManual = resultado.sem_evidencia.includes(item);
            const novo = item.nome_novo || item.nome;
            await Produto.update({ nome: novo, nome_manual: false }, { where: { id_produto: item.id_produto }, transaction: transacao });
            await Auditoria.create({
                id_usuario: usuario,
                acao: 'produto.nome_regerado',
                entidade: 'produto',
                id_entidade: String(item.id_produto),
                resumo: {
                    alteracoes: {
                        ...(novo !== item.nome ? { nome: { antes: item.nome, depois: novo } } : {}),
                        ...(eraManual ? { nome_manual: { antes: true, depois: false } } : {})
                    },
                    detalhe: { origem: 'npm run nomes:regerar', grupo: eraManual ? 'sem_evidencia' : 'automatico' }
                }
            }, { transaction: transacao });
            resultado.atualizados += 1;
        }
    });
    return resultado;
}

module.exports = { regerarNomes };
