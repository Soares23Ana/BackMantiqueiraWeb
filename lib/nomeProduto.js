const fs = require('node:fs');
const path = require('node:path');

const ARQUIVO_DICIONARIO = path.join(__dirname, '..', 'config', 'abreviacoes.json');
// Unidades soltas ("ML", "KG"...) ficam como vieram; pedaços com número ("200ML", "3.0") também.
const UNIDADES = new Set(['ML', 'L', 'LT', 'G', 'GR', 'KG', 'MG', 'M', 'CM', 'MM', 'UN', 'UND', 'UNID', 'CX', 'PCT', 'PC']);

let cache = { mtime: null, dicionario: null };

function normalizarDicionario(bruto) {
    return {
        abreviacoes: Object.fromEntries(Object.entries(bruto.abreviacoes || {}).map(([chave, valor]) => [chave.toUpperCase(), valor])),
        ambiguas: new Set((bruto.ambiguas || []).map((item) => item.toUpperCase())),
        minusculas: new Set((bruto.minusculas || []).map((item) => item.toLowerCase()))
    };
}

/**
 * Lê config/abreviacoes.json (CARGA INICIAL e padrão das funções puras). A importação usa o dicionário do banco
 * (tabela abreviacoes, editável em /mapas/abreviacoes) e o passa explicitamente para gerarNomeExibicao.
 * Sem o arquivo, a geração do nome só capitaliza e remove o "*" final.
 */
function carregarDicionario() {
    try {
        const { mtimeMs } = fs.statSync(ARQUIVO_DICIONARIO);
        if (cache.mtime !== mtimeMs) {
            cache = { mtime: mtimeMs, dicionario: normalizarDicionario(JSON.parse(fs.readFileSync(ARQUIVO_DICIONARIO, 'utf8'))) };
        }
        return cache.dicionario;
    } catch {
        return normalizarDicionario({});
    }
}

// Primeira letra de cada parte (separada por "-", "/", "(" ou "&") em maiúscula e o resto em minúscula ("C&B").
function capitalizar(palavra) {
    return palavra.toLowerCase().replace(/(^|[-/(&])(\p{L})/gu, (_, inicio, letra) => inicio + letra.toUpperCase());
}

const ehLetra = (caractere) => /\p{L}/u.test(caractere || '');

/**
 * Divide uma palavra (sem espaços) em pedaços, cada um com o separador que vem logo depois dele:
 * "SAB.LIQ.GRANADO" => ["SAB.", "LIQ.", "GRANADO"]; "C/A" => ["C/", "A"]; "C/14" => ["C/", "14"].
 * "." separa depois de letra ("1.5" e "3.0" não); "/" separa quando há letra de algum lado ("125/260ML" não);
 * "-" separa entre letras ("ROLL-ON" => ["ROLL-", "ON"]; "100-200" não).
 */
function dividirPalavra(palavra) {
    const pedacos = [];
    let atual = '';
    for (let i = 0; i < palavra.length; i += 1) {
        const caractere = palavra[i];
        atual += caractere;
        const anterior = palavra[i - 1];
        const proximo = palavra[i + 1];
        if (proximo === undefined) break;
        const separa = (caractere === '.' && ehLetra(anterior) && proximo !== '.')
            || (caractere === '/' && (ehLetra(anterior) || ehLetra(proximo)))
            || (caractere === '-' && ehLetra(anterior) && ehLetra(proximo));
        if (separa) {
            pedacos.push(atual);
            atual = '';
        }
    }
    if (atual) pedacos.push(atual);
    return pedacos;
}

// Tamanhos ("P/M", "G/XG", "XXG"): não são abreviações e ficam em maiúsculas.
const TAMANHOS = new Set(['PP', 'P', 'M', 'G', 'GG', 'XG', 'XXG', 'XXXG', 'EG', 'EXG', 'RN']);

// Expansão de uma chave: exata ou sem o ponto final ("SH." acha "SH"). Chave que já tem "." no meio também tenta com
// o ponto final ("SAB.LIQ" acha "SAB.LIQ."); palavra solta sem ponto ("SEM") NÃO acha "SEM." (seria outra palavra).
function expansaoDe(chave, dicionario) {
    const { abreviacoes } = dicionario;
    const semPonto = chave.replace(/\.$/, '');
    if (abreviacoes[chave]) return abreviacoes[chave];
    if (semPonto !== chave && abreviacoes[semPonto]) return abreviacoes[semPonto];
    if (semPonto.includes('.') && abreviacoes[`${semPonto}.`]) return abreviacoes[`${semPonto}.`];
    return null;
}

// Pedaço com cara de abreviação: só letras terminando em "." ("AMEND.") ou 1 a 2 letras terminando em "/" ("S/").
// "ROXO/AZUL" e "MEDIO/ESCURO" não são abreviações. Unidade ("ML.", "UND.") não conta.
function pareceAbreviacao(pedaco) {
    const corpo = pedaco.slice(0, -1).toUpperCase();
    if (UNIDADES.has(corpo)) return false;
    return /^\p{L}+\.$/u.test(pedaco) || /^\p{L}{1,2}\/$/u.test(pedaco);
}

// Pedaços do nome inteiro: cada um sabe se vem depois um espaço (fim da palavra) ou se estava colado ao seguinte.
function pedacosDoNome(texto) {
    const pedacos = [];
    for (const palavra of texto.split(/\s+/).filter(Boolean)) {
        const daPalavra = dividirPalavra(palavra);
        daPalavra.forEach((pedaco, indice) => pedacos.push({ texto: pedaco, espaco: indice === daPalavra.length - 1 }));
    }
    return pedacos;
}

// Texto de uma sequência de pedaços, como estava no nome ("GEL" + espaço + "D." => "GEL D.").
const juntar = (pedacos) => pedacos.map((p, i) => p.texto + (p.espaco && i < pedacos.length - 1 ? ' ' : '')).join('');

// Maior número de pedaços que uma chave do dicionário pode cobrir (ex.: "CR. D." = 2; "EMB.ECON." = 2).
const MAXIMO_PEDACOS = 6;

/**
 * Gera o nome de exibição a partir do nome do portfólio (ex.: "SAB.LIQ.PHEBO 250ML*" => "Sabonete Líquido Phebo 250ML").
 * - O nome é dividido por espaço e também por ".", "/" e "-" (ver dividirPalavra), então "ABS.INTIMUS" e "C/A"
 *   expandem. Em cada ponto vale a MAIOR sequência de pedaços que está no dicionário ("SAB.LIQ." vence "SAB.";
 *   chaves podem ter espaço: "GEL D.").
 * - "C/<número>" vira "<número> unidades" ("C/14" => "14 unidades", "C/1" => "1 unidade", "C/08" => "8 unidades").
 * - Tamanhos ("P/M", "G/XG", "XXG") ficam em maiúsculas; "ROXO/AZUL" fica junto ("Roxo/Azul").
 * - NÃO expande as ambíguas nem outra abreviação desconhecida (só letras terminando em "." ou 1 a 2 letras e "/"):
 *   mantém a palavra (capitalizada, separada do resto por espaço) e a devolve em "pendentes". Nada disso bloqueia a
 *   importação.
 * - Capitalização de título, com as preposições em minúsculas (menos no começo); pedaços com número ("200ML", "3.0")
 *   e unidades ficam como vieram; o "*" final é removido.
 * Devolve { nome, pendentes: [abreviação em maiúsculas] }.
 */
function gerarNomeExibicao(original, dicionario = carregarDicionario()) {
    const texto = String(original ?? '').trim().replace(/\*+\s*$/, '').trim();
    const pedacos = pedacosDoNome(texto);
    const pendentes = [];
    // Partes do nome final: { texto, colada } (colada: fica junto da parte seguinte, ex.: "Roll-" + "On").
    const partes = [];
    const acrescentar = (textoParte, colada = false) => partes.push({ texto: textoParte, colada });
    let i = 0;
    while (i < pedacos.length) {
        const pedaco = pedacos[i].texto;
        const chave = pedaco.toUpperCase();
        const proximo = pedacos[i + 1] && !pedacos[i].espaco ? pedacos[i + 1].texto : undefined;
        // "C/14" => "14 unidades".
        if (chave === 'C/' && proximo && /^\d+$/.test(proximo)) {
            const quantidade = Number(proximo);
            acrescentar(`${quantidade} ${quantidade === 1 ? 'unidade' : 'unidades'}`);
            i += 2;
            continue;
        }
        // "P/M", "G/XG": tamanho, fica como veio.
        if (chave.endsWith('/') && TAMANHOS.has(chave.slice(0, -1)) && proximo && TAMANHOS.has(proximo.toUpperCase())) {
            acrescentar(`${chave}${proximo.toUpperCase()}`);
            i += 2;
            continue;
        }
        // Maior sequência de pedaços com expansão no dicionário.
        let achada = null;
        for (let fim = Math.min(pedacos.length, i + MAXIMO_PEDACOS); fim > i && !achada; fim -= 1) {
            const expansao = expansaoDe(juntar(pedacos.slice(i, fim)).toUpperCase(), dicionario);
            if (expansao) achada = { expansao, fim };
        }
        if (achada) {
            acrescentar(achada.expansao);
            i = achada.fim;
            continue;
        }
        if (dicionario.ambiguas.has(chave) || pareceAbreviacao(pedaco)) {
            // Desconhecida com "/" seguida de letras (ex.: "S/X"): a pendência é o par, que é o que a equipe cadastra.
            if (chave.endsWith('/') && proximo && /^\p{L}+\.?$/u.test(proximo)) {
                pendentes.push(chave + proximo.toUpperCase());
                acrescentar(capitalizar(pedaco + proximo));
                i += 2;
            } else {
                pendentes.push(chave);
                acrescentar(capitalizar(pedaco));
                i += 1;
            }
            continue;
        }
        const colada = /[-/]$/.test(pedaco) && proximo !== undefined;
        const limpo = colada ? pedaco : pedaco.replace(/(.)[-/]$/, '$1');
        const base = limpo.toUpperCase().replace(/[./-]$/, '');
        if (/\d/.test(limpo) || UNIDADES.has(base)) acrescentar(limpo, colada);
        else if (TAMANHOS.has(base) && base.length > 1) acrescentar(limpo.toUpperCase(), colada);
        else if (partes.length > 0 && dicionario.minusculas.has(limpo.toLowerCase())) acrescentar(limpo.toLowerCase(), colada);
        else acrescentar(capitalizar(limpo), colada);
        i += 1;
    }
    const nome = partes.map((parte, indice) => parte.texto + (parte.colada || indice === partes.length - 1 ? '' : ' ')).join('');
    // Uma expansão em minúsculas ("com", "a partir de") não começa o nome.
    return { nome: nome.charAt(0).toUpperCase() + nome.slice(1), pendentes };
}

module.exports = { gerarNomeExibicao, dividirPalavra, carregarDicionario, normalizarDicionario };
