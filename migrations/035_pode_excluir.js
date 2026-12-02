// Permissão de exclusão (usuarios.pode_excluir).
// Excluir banners, campanhas, blocos do CMS, entradas dos mapas do ERP, notas de cliente, a foto de um produto ou um
// produto de vez exige pode_excluir = TRUE e a senha de login de quem está excluindo (middlewares/confirmacaoExclusao.js).
// Só usuários da equipe podem ter a permissão (mesma regra de pode_gerenciar_equipe). Quem já gerencia a equipe
// (o administrador principal) recebe TRUE; os demais começam com FALSE e recebem pela tela Equipe.
// Idempotente: só adiciona a coluna (e preenche) se ela não existir.

async function up(conexao, { log = () => {} } = {}) {
    const [[coluna]] = await conexao.query(
        `SELECT COUNT(*) AS total FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'usuarios' AND COLUMN_NAME = 'pode_excluir'`);
    if (Number(coluna.total) > 0) return;
    await conexao.query(`ALTER TABLE usuarios
        ADD COLUMN pode_excluir BOOLEAN NOT NULL DEFAULT FALSE
        COMMENT 'Pode excluir (banners, campanhas, CMS, mapas, notas, fotos e produtos sem pedido), sempre com a senha'
        AFTER pode_gerenciar_equipe`);
    const [resultado] = await conexao.query(
        "UPDATE usuarios SET pode_excluir = TRUE WHERE tipo = 'equipe' AND pode_gerenciar_equipe = TRUE");
    await conexao.query(`ALTER TABLE usuarios
        ADD CONSTRAINT ck_usuarios_pode_excluir_equipe CHECK (tipo = 'equipe' OR pode_excluir = FALSE)`);
    log(`  pode_excluir: ${resultado.affectedRows} usuário(s) que gerenciam a equipe receberam a permissão de excluir.`);
}

module.exports = { up };
