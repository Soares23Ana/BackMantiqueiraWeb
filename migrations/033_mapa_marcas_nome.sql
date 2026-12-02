-- Regras de marca por palavra no nome do produto (importação). No portfólio, a marca que o cliente procura costuma
-- estar no NOME do ERP, não no FABRICANTE ("RISQUE" vem do fabricante COTY, "PHEBO" de GRANADO, "HUGGIES" de
-- KIMBERLY-CLARK). Regra: se o nome do ERP (sem acento, palavra inteira) contiver a palavra, o produto vai para a marca
-- indicada; vence a regra de maior prioridade (empate: a mais antiga). Ordem na importação: coluna "marca" da planilha
-- > regra por nome > mapa de fabricantes > marca com o nome do fabricante.
-- nome_normalizado: a palavra em minúsculas, sem acento e com espaços simples (única).
-- Só a tabela: a carga inicial (regras, marcas e mapa de fabricantes) é feita por `npm run preparar` (mapas:carregar),
-- sem sobrescrever o que a equipe editar.

CREATE TABLE mapa_marcas_nome (
    id INT AUTO_INCREMENT PRIMARY KEY,
    palavra VARCHAR(60) NOT NULL,
    nome_normalizado VARCHAR(60) NOT NULL,
    id_marca INT NOT NULL,
    prioridade INT NOT NULL DEFAULT 0,
    ativo BOOLEAN NOT NULL DEFAULT TRUE,
    criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_mapa_marcas_nome_palavra (nome_normalizado),
    KEY idx_mapa_marcas_nome_marca (id_marca),
    CONSTRAINT fk_mapa_marcas_nome_marca FOREIGN KEY (id_marca) REFERENCES marcas(id_marca) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
