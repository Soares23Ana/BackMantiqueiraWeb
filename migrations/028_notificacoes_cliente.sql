-- Aviso de status do pedido em duas camadas:
-- 1) notificacoes_cliente: notificação no site, criada automaticamente (na mesma transação) a cada mudança de status
--    e cancelamento. O cliente lê e marca como lida em /minha-conta/notificacoes.
-- 2) pedidos.cliente_avisado_em / ultimo_status_avisado: registro do aviso semiautomático pelo WhatsApp
--    (POST /pedidos/:id/avisar-cliente). "cliente_avisado" na resposta = ultimo_status_avisado igual ao status atual.

CREATE TABLE notificacoes_cliente (
    id_notificacao INT AUTO_INCREMENT PRIMARY KEY,
    id_usuario INT NOT NULL,
    id_pedido INT NOT NULL,
    tipo ENUM('status_pedido') NOT NULL DEFAULT 'status_pedido',
    titulo VARCHAR(120) NOT NULL,
    mensagem VARCHAR(500) NOT NULL,
    lida_em DATETIME NULL,
    criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_notificacoes_usuario_data (id_usuario, criado_em),
    KEY idx_notificacoes_usuario_lida (id_usuario, lida_em),
    KEY idx_notificacoes_pedido (id_pedido),
    CONSTRAINT fk_notificacoes_usuario FOREIGN KEY (id_usuario) REFERENCES usuarios(id_usuario) ON DELETE CASCADE,
    CONSTRAINT fk_notificacoes_pedido FOREIGN KEY (id_pedido) REFERENCES pedidos(id_pedido) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE pedidos
    ADD COLUMN cliente_avisado_em DATETIME NULL AFTER visto_por,
    ADD COLUMN ultimo_status_avisado ENUM('Aguardando Separação', 'Em Separação', 'Saiu para Entrega', 'Entregue', 'Cancelado')
        NULL AFTER cliente_avisado_em;
