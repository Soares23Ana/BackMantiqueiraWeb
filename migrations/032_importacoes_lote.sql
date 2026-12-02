-- Importação completa em etapas: enviar -> prévia (nada do catálogo é gravado) -> resolver pendências -> confirmar
-- (em segundo plano) -> desfazer (só a última concluída).
-- importacoes_lote guarda o estado do lote (resumo, pendências, erros, progresso e a análise linha a linha da prévia).
-- Os arquivos enviados ficam em UPLOADS_DIR/.importacoes_tmp/<id>/ até o lote terminar, ser cancelado ou expirar (24 h).
-- importacoes_itens: cada produto criado ou alterado pelo lote, com o estado ANTERIOR dos campos de catálogo (antes),
-- usado pelo "desfazer". imagem_nova / imagem_substituida: foto gravada pelo lote e a que ela substituiu (o arquivo
-- substituído só é apagado quando o lote deixa de poder ser desfeito).

CREATE TABLE importacoes_lote (
    id_importacao INT AUTO_INCREMENT PRIMARY KEY,
    id_usuario INT NULL,
    status ENUM('previa', 'processando', 'concluida', 'falha', 'cancelada', 'desfeita') NOT NULL DEFAULT 'previa',
    arquivo_planilha VARCHAR(255) NOT NULL,
    arquivo_zip VARCHAR(255) NULL,
    interpretacao_categoria ENUM('erp', 'site', 'ambigua') NULL,
    opcoes JSON NULL,
    colunas JSON NULL,
    resumo JSON NULL,
    pendencias JSON NULL,
    erros JSON NULL,
    avisos JSON NULL,
    progresso JSON NULL,
    analise JSON NULL,
    mensagem VARCHAR(500) NULL,
    criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    confirmado_em DATETIME NULL,
    concluido_em DATETIME NULL,
    desfeito_em DATETIME NULL,
    KEY idx_importacoes_lote_status (status, criado_em),
    KEY idx_importacoes_lote_concluido (concluido_em),
    CONSTRAINT fk_importacoes_lote_usuario FOREIGN KEY (id_usuario) REFERENCES usuarios(id_usuario) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE importacoes_itens (
    id INT AUTO_INCREMENT PRIMARY KEY,
    id_importacao INT NOT NULL,
    id_produto INT NULL,
    acao ENUM('criado', 'atualizado') NOT NULL,
    antes JSON NULL,
    foto_adicionada BOOLEAN NOT NULL DEFAULT FALSE,
    imagem_nova VARCHAR(2048) NULL,
    imagem_substituida VARCHAR(2048) NULL,
    KEY idx_importacoes_itens_lote (id_importacao),
    KEY idx_importacoes_itens_produto (id_produto),
    CONSTRAINT fk_importacoes_itens_lote FOREIGN KEY (id_importacao) REFERENCES importacoes_lote(id_importacao) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
