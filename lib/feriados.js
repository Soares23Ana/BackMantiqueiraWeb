/**
 * Feriados nacionais do Brasil e dias úteis de entrega. Todas as datas são texto 'AAAA-MM-DD' (sem fuso):
 * as contas usam meio-dia UTC para nunca "pular" de dia.
 *
 * Fixos: Confraternização Universal (01/01), Tiradentes (21/04), Dia do Trabalho (01/05), Independência (07/09),
 * Nossa Senhora Aparecida (12/10), Finados (02/11), Proclamação da República (15/11), Dia Nacional de Zumbi e da
 * Consciência Negra (20/11, Lei 14.759/2023) e Natal (25/12).
 * Móveis, a partir da Páscoa: Carnaval (segunda e terça), Sexta-feira Santa e Corpus Christi. Carnaval e Corpus
 * Christi são ponto facultativo pela lei, mas a distribuidora não entrega nesses dias.
 * Feriados estaduais e municipais não entram.
 */

const DIA_MS = 24 * 60 * 60 * 1000;

const FIXOS = [
    ['01-01', 'Confraternização Universal'],
    ['04-21', 'Tiradentes'],
    ['05-01', 'Dia do Trabalho'],
    ['09-07', 'Independência do Brasil'],
    ['10-12', 'Nossa Senhora Aparecida'],
    ['11-02', 'Finados'],
    ['11-15', 'Proclamação da República'],
    ['11-20', 'Dia Nacional de Zumbi e da Consciência Negra'],
    ['12-25', 'Natal']
];

function paraData(iso) {
    return new Date(`${iso}T12:00:00Z`);
}

function paraIso(data) {
    return data.toISOString().slice(0, 10);
}

function somarDias(iso, dias) {
    return paraIso(new Date(paraData(iso).getTime() + dias * DIA_MS));
}

// Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher, calendário gregoriano).
function pascoa(ano) {
    const a = ano % 19;
    const b = Math.floor(ano / 100);
    const c = ano % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mes = Math.floor((h + l - 7 * m + 114) / 31);
    const dia = ((h + l - 7 * m + 114) % 31) + 1;
    return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

const cache = new Map();

// Lista ordenada de { data, nome } com os feriados nacionais do ano.
function feriadosNacionais(ano) {
    if (!cache.has(ano)) {
        const domingoPascoa = pascoa(ano);
        const lista = [
            ...FIXOS.map(([diaMes, nome]) => ({ data: `${ano}-${diaMes}`, nome })),
            { data: somarDias(domingoPascoa, -48), nome: 'Carnaval (segunda-feira)' },
            { data: somarDias(domingoPascoa, -47), nome: 'Carnaval (terça-feira)' },
            { data: somarDias(domingoPascoa, -2), nome: 'Sexta-feira Santa' },
            { data: somarDias(domingoPascoa, 60), nome: 'Corpus Christi' }
        ].sort((x, y) => x.data.localeCompare(y.data));
        cache.set(ano, lista);
    }
    return cache.get(ano);
}

function ehFeriado(iso) {
    return feriadosNacionais(Number(iso.slice(0, 4))).some((feriado) => feriado.data === iso);
}

// Dia útil: segunda a sexta, fora dos feriados nacionais.
function ehDiaUtil(iso) {
    const diaSemana = paraData(iso).getUTCDay();
    return diaSemana !== 0 && diaSemana !== 6 && !ehFeriado(iso);
}

// O n-ésimo dia útil DEPOIS de "iso" (o próprio dia não conta).
function somarDiasUteis(iso, n) {
    let atual = iso;
    let contados = 0;
    while (contados < n) {
        atual = somarDias(atual, 1);
        if (ehDiaUtil(atual)) contados += 1;
    }
    return atual;
}

// Data de hoje em São Paulo (UTC-3, sem horário de verão desde 2019), como o resto da API.
function hojeEmSaoPaulo(agora = Date.now()) {
    return new Date(agora - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * Datas de entrega aceitas: os dias úteis a partir do prazo mínimo (o n-ésimo dia útil depois de hoje) até
 * "janelaDias" dias corridos depois de hoje. Devolve { primeira, ultima, datas }.
 */
function datasDeEntrega({ hoje = hojeEmSaoPaulo(), prazoMinimoDiasUteis, janelaDias = 90 }) {
    const primeira = somarDiasUteis(hoje, prazoMinimoDiasUteis);
    const limite = somarDias(hoje, janelaDias);
    const datas = [];
    for (let data = primeira; data <= limite; data = somarDias(data, 1)) {
        if (ehDiaUtil(data)) datas.push(data);
    }
    return { primeira: datas[0] || null, ultima: datas[datas.length - 1] || null, datas };
}

// 'AAAA-MM-DD' -> 'DD/MM' (para mensagens).
function diaMes(iso) {
    return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

module.exports = {
    pascoa, feriadosNacionais, ehFeriado, ehDiaUtil, somarDias, somarDiasUteis, hojeEmSaoPaulo, datasDeEntrega, diaMes
};
