// Código de barras (EAN/GTIN) do produto: só dígitos, com 8, 12, 13 ou 14. Com 11 dígitos, é o UPC-A que perdeu o zero
// da frente no Excel: vira 12 com o zero. EAN-13 e EAN-8 têm o dígito verificador conferido.
const TAMANHOS = [8, 12, 13, 14];

// Dígito verificador GS1 (EAN-8, UPC-A, EAN-13 e GTIN-14 usam o mesmo cálculo).
function digitoVerificador(semDigito) {
    let soma = 0;
    const digitos = [...semDigito].reverse();
    digitos.forEach((digito, indice) => {
        soma += Number(digito) * (indice % 2 === 0 ? 3 : 1);
    });
    return (10 - (soma % 10)) % 10;
}

/**
 * Normaliza e valida. Devolve { valor } (texto só com dígitos, ou null quando vazio) ou { erro } (mensagem em português).
 * Aceita número (planilha) ou texto; espaços nas pontas são removidos.
 */
function normalizarCodigoBarras(entrada) {
    if (entrada === undefined || entrada === null) return { valor: null };
    const texto = String(entrada).trim();
    if (texto === '') return { valor: null };
    if (!/^\d+$/.test(texto)) {
        return { erro: 'O código de barras deve ter só números (8, 12, 13 ou 14 dígitos).' };
    }
    const valor = texto.length === 11 ? `0${texto}` : texto;
    if (!TAMANHOS.includes(valor.length)) {
        return { erro: 'O código de barras deve ter 8, 12, 13 ou 14 dígitos.' };
    }
    if ((valor.length === 13 || valor.length === 8) &&
        digitoVerificador(valor.slice(0, -1)) !== Number(valor[valor.length - 1])) {
        return { erro: `Código de barras inválido: o dígito verificador do EAN-${valor.length} não confere.` };
    }
    return { valor };
}

module.exports = { normalizarCodigoBarras, digitoVerificador };
