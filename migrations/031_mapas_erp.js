// Mapas do ERP no banco, editáveis pela equipe em /mapas (antes eram os arquivos seeds/mapa_categorias.csv e
// config/abreviacoes.json, que agora são só a CARGA INICIAL):
// - mapa_categorias_erp: categoria do ERP ("CATEGORIA - Cad. ERP") -> categoria e subcategoria do site.
// - mapa_fabricantes: fabricante do ERP ("FABRICANTE") -> marca do site.
// - abreviacoes: dicionário do nome de exibição gerado do nome do portfólio.
// id_categoria / id_marca NULL = entrada PENDENTE (a importação cria a entrada quando encontra um nome novo).
//
// Carga inicial feita aqui:
// - abreviacoes: todo o config/abreviacoes.json.
// - mapa_categorias_erp: só as linhas do CSV cujas categorias JÁ EXISTEM no banco (banco em uso). Em banco novo nada é
//   inserido (as categorias do site ainda não existem); rode `npm run mapas:carregar`, que cria as categorias que faltam.
// Idempotente: CREATE TABLE IF NOT EXISTS e INSERT IGNORE (nunca sobrescreve o que a equipe editou).
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');

// Mesma normalização de servicos/mapasErp.js: sem acento, minúsculas e espaços simples.
const normalizar = (texto) => String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
const normalizarPalavra = (texto) => String(texto || '').replace(/\s+/g, ' ').trim().toUpperCase();

// CSV simples do seeds/mapa_categorias.csv: ; como separador e campos entre aspas.
function lerCsv(texto) {
    return texto.replace(/^﻿/, '').split(/\r?\n/).filter((linha) => linha.trim()).map((linha) => {
        const campos = [];
        let atual = '';
        let aspas = false;
        for (let i = 0; i < linha.length; i += 1) {
            const c = linha[i];
            if (aspas) {
                if (c === '"' && linha[i + 1] === '"') { atual += '"'; i += 1; } else if (c === '"') aspas = false;
                else atual += c;
            } else if (c === '"') aspas = true;
            else if (c === ';') { campos.push(atual.trim()); atual = ''; } else atual += c;
        }
        campos.push(atual.trim());
        return campos;
    });
}

async function up(conexao) {
    await conexao.query(`
        CREATE TABLE IF NOT EXISTS mapa_categorias_erp (
            id INT AUTO_INCREMENT PRIMARY KEY,
            nome_erp VARCHAR(255) NOT NULL,
            nome_normalizado VARCHAR(255) NOT NULL,
            id_categoria INT NULL,
            id_subcategoria INT NULL,
            criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            atualizado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY uk_mapa_categorias_erp_nome (nome_normalizado),
            KEY idx_mapa_categorias_erp_pendente (id_categoria),
            CONSTRAINT fk_mapa_categorias_erp_categoria FOREIGN KEY (id_categoria) REFERENCES categorias(id_categoria) ON DELETE SET NULL,
            CONSTRAINT fk_mapa_categorias_erp_sub FOREIGN KEY (id_subcategoria) REFERENCES categorias(id_categoria) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`);
    await conexao.query(`
        CREATE TABLE IF NOT EXISTS mapa_fabricantes (
            id INT AUTO_INCREMENT PRIMARY KEY,
            nome_erp VARCHAR(255) NOT NULL,
            nome_normalizado VARCHAR(255) NOT NULL,
            id_marca INT NULL,
            criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            atualizado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY uk_mapa_fabricantes_nome (nome_normalizado),
            KEY idx_mapa_fabricantes_pendente (id_marca),
            CONSTRAINT fk_mapa_fabricantes_marca FOREIGN KEY (id_marca) REFERENCES marcas(id_marca) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`);
    await conexao.query(`
        CREATE TABLE IF NOT EXISTS abreviacoes (
            id INT AUTO_INCREMENT PRIMARY KEY,
            palavra VARCHAR(60) NOT NULL,
            expansao VARCHAR(120) NULL,
            tipo ENUM('expandir', 'ambigua', 'minuscula') NOT NULL,
            criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            atualizado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY uk_abreviacoes_palavra (palavra),
            KEY idx_abreviacoes_tipo (tipo)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`);

    // Dicionário inicial.
    let dicionario = {};
    try {
        dicionario = JSON.parse(fs.readFileSync(path.join(RAIZ, 'config', 'abreviacoes.json'), 'utf8'));
    } catch {
        dicionario = {};
    }
    const linhas = [
        ...Object.entries(dicionario.abreviacoes || {}).map(([palavra, expansao]) => [normalizarPalavra(palavra), expansao, 'expandir']),
        ...(dicionario.ambiguas || []).map((palavra) => [normalizarPalavra(palavra), null, 'ambigua']),
        ...(dicionario.minusculas || []).map((palavra) => [normalizarPalavra(palavra), null, 'minuscula'])
    ].filter(([palavra]) => palavra);
    if (linhas.length > 0) {
        await conexao.query('INSERT IGNORE INTO abreviacoes (palavra, expansao, tipo) VALUES ?', [linhas]);
    }

    // Mapa de categorias inicial: só o que já dá para ligar a categorias existentes.
    let csv = [];
    try {
        csv = lerCsv(fs.readFileSync(path.join(RAIZ, 'seeds', 'mapa_categorias.csv'), 'utf8'));
    } catch {
        csv = [];
    }
    const [cabecalho, ...dados] = csv;
    if (!cabecalho) return;
    const indice = (nome) => cabecalho.findIndex((campo) => normalizar(campo) === nome);
    const [iErp, iCategoria, iSub] = [indice('categoria_erp'), indice('categoria'), indice('subcategoria')];
    if (iErp < 0 || iCategoria < 0) return;
    for (const campos of dados) {
        const nomeErp = campos[iErp];
        const nomeCategoria = campos[iCategoria];
        const nomeSub = iSub >= 0 ? campos[iSub] : '';
        if (!nomeErp || !nomeCategoria) continue;
        const [[principal]] = await conexao.query(
            'SELECT id_categoria FROM categorias WHERE id_pai IS NULL AND nome = ? LIMIT 1', [nomeCategoria]);
        if (!principal) continue;
        let idSub = null;
        if (nomeSub) {
            const [[sub]] = await conexao.query(
                'SELECT id_categoria FROM categorias WHERE id_pai = ? AND nome = ? LIMIT 1', [principal.id_categoria, nomeSub]);
            if (!sub) continue;
            idSub = sub.id_categoria;
        }
        await conexao.query(
            'INSERT IGNORE INTO mapa_categorias_erp (nome_erp, nome_normalizado, id_categoria, id_subcategoria) VALUES (?, ?, ?, ?)',
            [nomeErp.slice(0, 255), normalizar(nomeErp).slice(0, 255), principal.id_categoria, idSub]);
    }
}

module.exports = { up };
