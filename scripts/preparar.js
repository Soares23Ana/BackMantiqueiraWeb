// Prepara o banco num comando só: aplica as migrations pendentes e faz a carga dos mapas do ERP e das abreviações.
// Idempotente: pode rodar várias vezes (migrations já aplicadas são puladas; os mapas só recebem o que falta e
// nunca mudam o que a equipe já mapeou).
// Use na instalação nova, ao atualizar a nuvem (snapshot do RDS antes!) e depois de restaurar o BancoMantiqueira.sql.
//
// Uso: npm run preparar
const config = require('../config/ambiente');
const { aplicarMigracoes } = require('../db/migracoes');
const { carregarMapas } = require('./carregar-mapas');

// Não fecha o banco (quem chama decide). Devolve { migracoes: { aplicadas, alertas }, mapas }.
async function preparar({ nomeBanco = config.db.nome, log = () => {} } = {}) {
    log('1/2 Migrations');
    const migracoes = await aplicarMigracoes({ nomeBanco, log: (mensagem) => log(`  ${mensagem}`) });
    for (const alerta of migracoes.alertas) log(`  AVISO: ${alerta}`);
    log(migracoes.aplicadas.length > 0 ? `  ${migracoes.aplicadas.length} migration(s) aplicada(s).` : '  Nenhuma migration pendente.');

    log('2/2 Mapas do ERP e abreviações');
    const mapas = await carregarMapas({ log: (mensagem) => log(`  ${mensagem}`) });
    for (const aviso of mapas.avisos) log(`  AVISO: ${aviso}`);
    return { migracoes, mapas };
}

async function principal() {
    console.log(`Banco: ${config.db.nome} em ${config.db.host}:${config.db.porta}`);
    const sequelize = require('../db/conn');
    try {
        await preparar({ log: (mensagem) => console.log(mensagem) });
        console.log('Banco pronto.');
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

module.exports = { preparar };
