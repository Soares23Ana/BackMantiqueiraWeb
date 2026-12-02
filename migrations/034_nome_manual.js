// Nome de exibição editado à mão (produtos.nome_manual).
// A reimportação só troca o "nome" pelo gerado do nome do ERP quando nome_manual = FALSE. Antes, o importador
// deduzia isso comparando o nome atual com o gerado agora, o que deixava de funcionar sempre que o dicionário mudava
// (todo produto parecia "editado à mão" e nenhum nome era corrigido).
//
// Preenchimento dos produtos que já existem (nome_manual = TRUE):
// - sem nome_erp (cadastrados pela tela ou pela planilha antiga com a coluna "nome");
// - com edição registrada na auditoria que mudou o nome (produto.editar com alteracoes.nome);
// - cujo nome não é o gerado do nome_erp pelo gerador e dicionário em uso ATÉ esta migration (cópia congelada
//   abaixo): nome definido na prévia, coluna "nome" da planilha ou edição sem auditoria.
// Os demais (nome ainda igual ao gerado) ficam FALSE e recebem o nome novo na próxima importação.
// Idempotente: só adiciona a coluna se ela não existir; o preenchimento roda junto com a criação da coluna.

const UNIDADES = new Set(['ML', 'L', 'LT', 'G', 'GR', 'KG', 'MG', 'M', 'CM', 'MM', 'UN', 'UND', 'UNID', 'CX', 'PCT', 'PC']);

function capitalizar(palavra) {
    return palavra.toLowerCase().replace(/(^|[-/(])(\p{L})/gu, (_, inicio, letra) => inicio + letra.toUpperCase());
}

// Gerador de nome ANTERIOR a esta migration (só divide por espaço). Não usar em código novo.
function nomeGeradoAntigo(original, dicionario) {
    const texto = String(original ?? '').trim().replace(/\*+\s*$/, '').trim();
    return texto.split(/\s+/).filter(Boolean).map((palavra, indice) => {
        const chave = palavra.toUpperCase();
        if (dicionario.abreviacoes[chave]) return dicionario.abreviacoes[chave];
        if (dicionario.ambiguas.has(chave) || (/\.$/.test(palavra) && palavra.length > 1 && !/\d/.test(palavra))) return capitalizar(palavra);
        if (/\d/.test(palavra) || UNIDADES.has(chave)) return palavra;
        if (indice > 0 && dicionario.minusculas.has(palavra.toLowerCase())) return palavra.toLowerCase();
        return capitalizar(palavra);
    }).join(' ');
}

async function up(conexao, { log = () => {} } = {}) {
    const [[coluna]] = await conexao.query(
        `SELECT COUNT(*) AS total FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'produtos' AND COLUMN_NAME = 'nome_manual'`);
    if (Number(coluna.total) > 0) return;
    await conexao.query(`ALTER TABLE produtos
        ADD COLUMN nome_manual BOOLEAN NOT NULL DEFAULT FALSE
        COMMENT 'Nome de exibição editado à mão: a reimportação não troca pelo nome gerado do nome do ERP'
        AFTER nome_erp`);

    const [semErp] = await conexao.query('UPDATE produtos SET nome_manual = TRUE WHERE nome_erp IS NULL');
    const [comAuditoria] = await conexao.query(`UPDATE produtos SET nome_manual = TRUE
        WHERE id_produto IN (
            SELECT CAST(id_entidade AS UNSIGNED) FROM auditoria
            WHERE entidade = 'produto' AND acao = 'produto.editar' AND JSON_EXTRACT(resumo, '$.alteracoes.nome') IS NOT NULL)`);

    const [linhasDicionario] = await conexao.query('SELECT palavra, expansao, tipo FROM abreviacoes');
    const dicionario = {
        abreviacoes: Object.fromEntries(linhasDicionario.filter((l) => l.tipo === 'expandir' && l.expansao).map((l) => [l.palavra.toUpperCase(), l.expansao])),
        ambiguas: new Set(linhasDicionario.filter((l) => l.tipo === 'ambigua').map((l) => l.palavra.toUpperCase())),
        minusculas: new Set(linhasDicionario.filter((l) => l.tipo === 'minuscula').map((l) => l.palavra.toLowerCase()))
    };
    const [produtos] = await conexao.query('SELECT id_produto, nome, nome_erp FROM produtos WHERE nome_erp IS NOT NULL AND nome_manual = FALSE');
    const manuais = produtos.filter((p) => nomeGeradoAntigo(p.nome_erp, dicionario).slice(0, 150) !== p.nome).map((p) => p.id_produto);
    for (let i = 0; i < manuais.length; i += 1000) {
        await conexao.query('UPDATE produtos SET nome_manual = TRUE WHERE id_produto IN (?)', [manuais.slice(i, i + 1000)]);
    }
    const [[{ total }]] = await conexao.query('SELECT COUNT(*) AS total FROM produtos');
    const marcados = semErp.affectedRows + comAuditoria.affectedRows + manuais.length;
    log(`  nome_manual: ${marcados} de ${total} produto(s) marcados como nome editado à mão ` +
        `(${semErp.affectedRows} sem nome do ERP, ${comAuditoria.affectedRows} com edição do nome na auditoria, ` +
        `${manuais.length} com nome diferente do gerado). Para conferir e regerar os que não foram editados à mão: ` +
        'npm run nomes:regerar.');
}

module.exports = { up, nomeGeradoAntigo };
