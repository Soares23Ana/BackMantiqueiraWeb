const writeXlsxFile = require('write-excel-file/node').default;

/**
 * Modelos para download (GET /importacoes/modelos/completo.xlsx e /estoque.xlsx): primeira aba com o cabeçalho
 * aceito e 2 linhas de exemplo (é a aba que o importador lê), segunda aba com instruções curtas.
 */
const MODELOS = {
    completo: {
        cabecalho: ['CÓDIGO', 'PRODUTO', 'FABRICANTE', 'CÓDIGO DE BARRAS', 'CATEGORIA - Cad. ERP', 'SUBCATEGORIA', 'DESCRIÇÃO', 'QUANTIDADE'],
        exemplos: [
            ['1391', 'COND.GRANADO BEBE 250ML TRADICIONAL', 'GRANADO', '7896512911391', 'CONDICIONADOR', '', 'Condicionador infantil, 250 ml.', 24],
            ['113728', 'RP.PLENITUD PLUS FIT G/XG C/32', 'KIMBERLY-CLARK', '7896007554560', 'FRALDA GERIÁTRICA', 'Fraldas geriátricas', '', 10]
        ],
        instrucoes: [
            'Importação completa do catálogo (planilha + ZIP de fotos opcional).',
            'Só a primeira aba é lida. A coluna CÓDIGO (SKU) é obrigatória; as demais são opcionais.',
            'Célula vazia nunca apaga o que já está no site; célula preenchida substitui o valor atual.',
            'PRODUTO é o nome do ERP: o site gera o nome de exibição expandindo as abreviações.',
            'CATEGORIA - Cad. ERP passa pelo mapa de categorias; SUBCATEGORIA, se preenchida, tem prioridade.',
            'FABRICANTE passa pelo mapa de fabricantes (sem mapa, vira uma marca com o mesmo nome).',
            'CÓDIGO DE BARRAS: só números, 8, 12, 13 ou 14 dígitos (EAN-13 e EAN-8 com dígito verificador válido).',
            'QUANTIDADE (ou SALDO) é opcional: sem ela, produtos novos entram com estoque 0 e os existentes mantêm o estoque.',
            'Fotos: no ZIP, cada arquivo com o nome igual ao CÓDIGO ou ao CÓDIGO DE BARRAS (ex.: 1391.jpg). JPG, PNG ou WEBP até 5 MB.',
            'Limites: planilha até 10 MB e 20.000 linhas; ZIP até 200 MB e 5.000 arquivos.'
        ]
    },
    estoque: {
        cabecalho: ['CÓDIGO', 'QUANTIDADE'],
        exemplos: [['1391', 24], ['113728', 10]],
        instrucoes: [
            'Atualização de estoque: só as colunas CÓDIGO e QUANTIDADE (ou SALDO).',
            'Só a primeira aba é lida. Use números inteiros maiores ou iguais a zero.',
            'Produtos que não estão no site são listados como erro (o arquivo de estoque não cria produtos).',
            'Envie pelo POST /produtos/importar ou deixe na pasta de entrada com o nome estoque*.xlsx (job de estoque).'
        ]
    }
};

const celula = (valor) => (typeof valor === 'number'
    ? { value: valor, type: Number }
    : { value: String(valor), type: String });

async function gerarModelo(nome) {
    const modelo = MODELOS[nome];
    if (!modelo) return null;
    const dados = [
        modelo.cabecalho.map((titulo) => ({ value: titulo, type: String, fontWeight: 'bold' })),
        ...modelo.exemplos.map((linha) => linha.map(celula))
    ];
    return writeXlsxFile([
        { data: dados, sheet: 'Produtos', columns: modelo.cabecalho.map((titulo) => ({ width: Math.max(14, titulo.length + 4) })), stickyRowsCount: 1 },
        { data: [[{ value: 'Instruções', type: String, fontWeight: 'bold' }], ...modelo.instrucoes.map((texto) => [{ value: texto, type: String }])], sheet: 'Instruções', columns: [{ width: 110 }] }
    ]).toBuffer();
}

module.exports = { gerarModelo, MODELOS };
