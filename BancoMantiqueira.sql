-- ===================================================
-- Mantiqueira Distribuidora - instalação nova do banco
-- ARQUIVO GERADO por "npm run schema:gerar" a partir de migrations/. Não edite à mão.
-- Para bancos existentes, use "npm run migrar".
-- Dados de exemplo ficam em seeds/ (ver README).
-- ===================================================

CREATE DATABASE IF NOT EXISTS mantiqueira_db CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE mantiqueira_db;

SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE `abreviacoes` (
  `id` int NOT NULL AUTO_INCREMENT,
  `palavra` varchar(60) COLLATE utf8mb4_bin NOT NULL,
  `expansao` varchar(120) COLLATE utf8mb4_bin DEFAULT NULL,
  `tipo` enum('expandir','ambigua','minuscula') COLLATE utf8mb4_bin NOT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_abreviacoes_palavra` (`palavra`),
  KEY `idx_abreviacoes_tipo` (`tipo`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `auditoria` (
  `id_auditoria` bigint NOT NULL AUTO_INCREMENT,
  `id_usuario` int DEFAULT NULL,
  `acao` varchar(60) NOT NULL,
  `entidade` varchar(40) NOT NULL,
  `id_entidade` varchar(60) DEFAULT NULL,
  `resumo` json DEFAULT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_auditoria`),
  KEY `idx_auditoria_entidade` (`entidade`,`id_entidade`),
  KEY `idx_auditoria_usuario` (`id_usuario`),
  KEY `idx_auditoria_data` (`criado_em`),
  CONSTRAINT `fk_auditoria_usuario` FOREIGN KEY (`id_usuario`) REFERENCES `usuarios` (`id_usuario`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `blocos_cms` (
  `id_bloco` int NOT NULL AUTO_INCREMENT,
  `chave` varchar(60) NOT NULL,
  `titulo` varchar(150) DEFAULT NULL,
  `conteudo` text NOT NULL,
  `dados` json DEFAULT NULL,
  `ativo` tinyint(1) NOT NULL DEFAULT '1',
  `atualizado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_bloco`),
  UNIQUE KEY `uk_blocos_chave` (`chave`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `campanhas` (
  `id_campanha` int NOT NULL AUTO_INCREMENT,
  `titulo` varchar(120) NOT NULL,
  `slug` varchar(140) NOT NULL,
  `selo` varchar(40) DEFAULT NULL,
  `inicio_em` datetime NOT NULL,
  `fim_em` datetime NOT NULL,
  `id_usuario` int DEFAULT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_campanha`),
  UNIQUE KEY `uk_campanhas_slug` (`slug`),
  KEY `idx_campanhas_periodo` (`inicio_em`,`fim_em`),
  KEY `fk_campanhas_usuario` (`id_usuario`),
  CONSTRAINT `fk_campanhas_usuario` FOREIGN KEY (`id_usuario`) REFERENCES `usuarios` (`id_usuario`) ON DELETE SET NULL,
  CONSTRAINT `ck_campanhas_periodo` CHECK ((`fim_em` > `inicio_em`))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `campanhas_produtos` (
  `id_campanha` int NOT NULL,
  `id_produto` int NOT NULL,
  PRIMARY KEY (`id_campanha`,`id_produto`),
  KEY `idx_campanhas_produtos_produto` (`id_produto`),
  CONSTRAINT `fk_campanhas_produtos_campanha` FOREIGN KEY (`id_campanha`) REFERENCES `campanhas` (`id_campanha`) ON DELETE CASCADE,
  CONSTRAINT `fk_campanhas_produtos_produto` FOREIGN KEY (`id_produto`) REFERENCES `produtos` (`id_produto`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `carrinho_contatos` (
  `id_contato` int NOT NULL AUTO_INCREMENT,
  `id_usuario` int NOT NULL,
  `observacao` varchar(500) DEFAULT NULL,
  `id_funcionario` int DEFAULT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_contato`),
  KEY `idx_carrinho_contatos_usuario` (`id_usuario`,`criado_em`),
  KEY `fk_carrinho_contatos_funcionario` (`id_funcionario`),
  CONSTRAINT `fk_carrinho_contatos_funcionario` FOREIGN KEY (`id_funcionario`) REFERENCES `usuarios` (`id_usuario`) ON DELETE SET NULL,
  CONSTRAINT `fk_carrinho_contatos_usuario` FOREIGN KEY (`id_usuario`) REFERENCES `usuarios` (`id_usuario`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `carrinhos` (
  `id_carrinho` int NOT NULL AUTO_INCREMENT,
  `id_usuario` int NOT NULL,
  `itens` json NOT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_carrinho`),
  UNIQUE KEY `uk_carrinhos_usuario` (`id_usuario`),
  KEY `idx_carrinhos_atualizado` (`atualizado_em`),
  CONSTRAINT `fk_carrinhos_usuario` FOREIGN KEY (`id_usuario`) REFERENCES `usuarios` (`id_usuario`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `categorias` (
  `id_categoria` int NOT NULL AUTO_INCREMENT,
  `nome` varchar(100) NOT NULL,
  `slug` varchar(120) NOT NULL,
  `id_pai` int DEFAULT NULL,
  `ordem` int NOT NULL DEFAULT '0',
  `ativo` tinyint(1) NOT NULL DEFAULT '1',
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `chave_pai` int GENERATED ALWAYS AS (ifnull(`id_pai`,0)) STORED,
  PRIMARY KEY (`id_categoria`),
  UNIQUE KEY `uk_categorias_slug` (`slug`),
  UNIQUE KEY `uk_categorias_pai_nome` (`chave_pai`,`nome`),
  KEY `idx_categorias_pai` (`id_pai`),
  CONSTRAINT `fk_categorias_pai` FOREIGN KEY (`id_pai`) REFERENCES `categorias` (`id_categoria`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `configuracoes` (
  `chave` varchar(60) NOT NULL,
  `valor` text,
  `publica` tinyint(1) NOT NULL DEFAULT '0',
  `atualizado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `id_usuario` int DEFAULT NULL,
  PRIMARY KEY (`chave`),
  KEY `fk_configuracoes_usuario` (`id_usuario`),
  CONSTRAINT `fk_configuracoes_usuario` FOREIGN KEY (`id_usuario`) REFERENCES `usuarios` (`id_usuario`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `conteudo_cms` (
  `id_banner` int NOT NULL AUTO_INCREMENT,
  `titulo` varchar(150) NOT NULL,
  `link` varchar(2048) DEFAULT NULL,
  `tipo_destino` enum('nenhum','produto','categoria','marca','campanha','link') NOT NULL DEFAULT 'nenhum',
  `id_destino` int DEFAULT NULL,
  `imagem_url` varchar(2048) NOT NULL,
  `ordem` int NOT NULL DEFAULT '0',
  `ativo` tinyint(1) NOT NULL DEFAULT '1',
  `inicio_em` datetime DEFAULT NULL,
  `fim_em` datetime DEFAULT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_banner`),
  KEY `idx_banners_exibicao` (`ativo`,`ordem`),
  CONSTRAINT `ck_banners_janela` CHECK (((`inicio_em` is null) or (`fim_em` is null) or (`fim_em` > `inicio_em`)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `enderecos` (
  `id_endereco` int NOT NULL AUTO_INCREMENT,
  `id_usuario` int NOT NULL,
  `cep` varchar(9) NOT NULL,
  `logradouro` varchar(150) NOT NULL,
  `numero` varchar(20) NOT NULL,
  `complemento` varchar(100) DEFAULT NULL,
  `bairro` varchar(100) NOT NULL,
  `cidade` varchar(100) NOT NULL,
  `estado` char(2) NOT NULL,
  `referencia` varchar(200) DEFAULT NULL,
  `principal` tinyint(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id_endereco`),
  KEY `fk_enderecos_usuario` (`id_usuario`),
  CONSTRAINT `fk_enderecos_usuario` FOREIGN KEY (`id_usuario`) REFERENCES `usuarios` (`id_usuario`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `eventos` (
  `id_evento` bigint NOT NULL AUTO_INCREMENT,
  `tipo` enum('busca','busca_sem_resultado','produto_visto','carrinho_adicionar','checkout_iniciado','pedido_concluido','banner_clique','campanha_clique','visita') NOT NULL,
  `id_usuario` int DEFAULT NULL,
  `sessao` varchar(64) DEFAULT NULL,
  `termo` varchar(100) DEFAULT NULL,
  `resultados` int DEFAULT NULL,
  `id_produto` int DEFAULT NULL,
  `quantidade` int DEFAULT NULL,
  `id_pedido` int DEFAULT NULL,
  `id_banner` int DEFAULT NULL,
  `id_campanha` int DEFAULT NULL,
  `dia_visita` date DEFAULT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_evento`),
  UNIQUE KEY `uk_eventos_visita_dia` (`sessao`,`dia_visita`),
  KEY `idx_eventos_tipo_data` (`tipo`,`criado_em`),
  KEY `idx_eventos_data` (`criado_em`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `favoritos` (
  `id_usuario` int NOT NULL,
  `id_produto` int NOT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_usuario`,`id_produto`),
  KEY `idx_favoritos_produto` (`id_produto`),
  CONSTRAINT `fk_favoritos_produto` FOREIGN KEY (`id_produto`) REFERENCES `produtos` (`id_produto`) ON DELETE CASCADE,
  CONSTRAINT `fk_favoritos_usuario` FOREIGN KEY (`id_usuario`) REFERENCES `usuarios` (`id_usuario`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `fornecedores` (
  `id_fornecedor` int NOT NULL AUTO_INCREMENT,
  `nome_fantasia` varchar(100) NOT NULL,
  `cnpj` varchar(18) NOT NULL,
  `email` varchar(100) DEFAULT NULL,
  PRIMARY KEY (`id_fornecedor`),
  UNIQUE KEY `cnpj` (`cnpj`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `importacoes_itens` (
  `id` int NOT NULL AUTO_INCREMENT,
  `id_importacao` int NOT NULL,
  `id_produto` int DEFAULT NULL,
  `acao` enum('criado','atualizado') NOT NULL,
  `antes` json DEFAULT NULL,
  `foto_adicionada` tinyint(1) NOT NULL DEFAULT '0',
  `imagem_nova` varchar(2048) DEFAULT NULL,
  `imagem_substituida` varchar(2048) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_importacoes_itens_lote` (`id_importacao`),
  KEY `idx_importacoes_itens_produto` (`id_produto`),
  CONSTRAINT `fk_importacoes_itens_lote` FOREIGN KEY (`id_importacao`) REFERENCES `importacoes_lote` (`id_importacao`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `importacoes_lote` (
  `id_importacao` int NOT NULL AUTO_INCREMENT,
  `id_usuario` int DEFAULT NULL,
  `status` enum('previa','processando','concluida','falha','cancelada','desfeita') NOT NULL DEFAULT 'previa',
  `arquivo_planilha` varchar(255) NOT NULL,
  `arquivo_zip` varchar(255) DEFAULT NULL,
  `interpretacao_categoria` enum('erp','site','ambigua') DEFAULT NULL,
  `opcoes` json DEFAULT NULL,
  `colunas` json DEFAULT NULL,
  `resumo` json DEFAULT NULL,
  `pendencias` json DEFAULT NULL,
  `erros` json DEFAULT NULL,
  `avisos` json DEFAULT NULL,
  `progresso` json DEFAULT NULL,
  `analise` json DEFAULT NULL,
  `mensagem` varchar(500) DEFAULT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `confirmado_em` datetime DEFAULT NULL,
  `concluido_em` datetime DEFAULT NULL,
  `desfeito_em` datetime DEFAULT NULL,
  PRIMARY KEY (`id_importacao`),
  KEY `idx_importacoes_lote_status` (`status`,`criado_em`),
  KEY `idx_importacoes_lote_concluido` (`concluido_em`),
  KEY `fk_importacoes_lote_usuario` (`id_usuario`),
  CONSTRAINT `fk_importacoes_lote_usuario` FOREIGN KEY (`id_usuario`) REFERENCES `usuarios` (`id_usuario`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `itens_pedido` (
  `id_pedido` int NOT NULL,
  `id_produto` int NOT NULL,
  `quantidade` int NOT NULL,
  PRIMARY KEY (`id_pedido`,`id_produto`),
  KEY `idx_itens_pedido_produto` (`id_produto`,`id_pedido`,`quantidade`),
  CONSTRAINT `fk_itens_pedido` FOREIGN KEY (`id_pedido`) REFERENCES `pedidos` (`id_pedido`) ON DELETE CASCADE,
  CONSTRAINT `fk_itens_produto` FOREIGN KEY (`id_produto`) REFERENCES `produtos` (`id_produto`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `mapa_categorias_erp` (
  `id` int NOT NULL AUTO_INCREMENT,
  `nome_erp` varchar(255) NOT NULL,
  `nome_normalizado` varchar(255) NOT NULL,
  `id_categoria` int DEFAULT NULL,
  `id_subcategoria` int DEFAULT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_mapa_categorias_erp_nome` (`nome_normalizado`),
  KEY `idx_mapa_categorias_erp_pendente` (`id_categoria`),
  KEY `fk_mapa_categorias_erp_sub` (`id_subcategoria`),
  CONSTRAINT `fk_mapa_categorias_erp_categoria` FOREIGN KEY (`id_categoria`) REFERENCES `categorias` (`id_categoria`) ON DELETE SET NULL,
  CONSTRAINT `fk_mapa_categorias_erp_sub` FOREIGN KEY (`id_subcategoria`) REFERENCES `categorias` (`id_categoria`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `mapa_fabricantes` (
  `id` int NOT NULL AUTO_INCREMENT,
  `nome_erp` varchar(255) NOT NULL,
  `nome_normalizado` varchar(255) NOT NULL,
  `id_marca` int DEFAULT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_mapa_fabricantes_nome` (`nome_normalizado`),
  KEY `idx_mapa_fabricantes_pendente` (`id_marca`),
  CONSTRAINT `fk_mapa_fabricantes_marca` FOREIGN KEY (`id_marca`) REFERENCES `marcas` (`id_marca`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `mapa_marcas_nome` (
  `id` int NOT NULL AUTO_INCREMENT,
  `palavra` varchar(60) NOT NULL,
  `nome_normalizado` varchar(60) NOT NULL,
  `id_marca` int NOT NULL,
  `prioridade` int NOT NULL DEFAULT '0',
  `ativo` tinyint(1) NOT NULL DEFAULT '1',
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_mapa_marcas_nome_palavra` (`nome_normalizado`),
  KEY `idx_mapa_marcas_nome_marca` (`id_marca`),
  CONSTRAINT `fk_mapa_marcas_nome_marca` FOREIGN KEY (`id_marca`) REFERENCES `marcas` (`id_marca`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `marcas` (
  `id_marca` int NOT NULL AUTO_INCREMENT,
  `nome` varchar(100) NOT NULL,
  `slug` varchar(120) NOT NULL,
  `ativo` tinyint(1) NOT NULL DEFAULT '1',
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_marca`),
  UNIQUE KEY `uk_marcas_slug` (`slug`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `movimentacoes_estoque` (
  `id_movimentacao` int NOT NULL AUTO_INCREMENT,
  `id_produto` int NOT NULL,
  `tipo` enum('ajuste','pedido','cancelamento','importacao') NOT NULL,
  `quantidade` int NOT NULL,
  `estoque_anterior` int NOT NULL,
  `estoque_novo` int NOT NULL,
  `observacao` varchar(500) DEFAULT NULL,
  `id_usuario` int DEFAULT NULL,
  `id_pedido` int DEFAULT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_movimentacao`),
  KEY `idx_movimentacoes_produto` (`id_produto`,`criado_em`),
  KEY `fk_movimentacoes_usuario` (`id_usuario`),
  KEY `fk_movimentacoes_pedido` (`id_pedido`),
  CONSTRAINT `fk_movimentacoes_pedido` FOREIGN KEY (`id_pedido`) REFERENCES `pedidos` (`id_pedido`) ON DELETE SET NULL,
  CONSTRAINT `fk_movimentacoes_produto` FOREIGN KEY (`id_produto`) REFERENCES `produtos` (`id_produto`),
  CONSTRAINT `fk_movimentacoes_usuario` FOREIGN KEY (`id_usuario`) REFERENCES `usuarios` (`id_usuario`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `notas_cliente` (
  `id_nota` int NOT NULL AUTO_INCREMENT,
  `id_cliente` int NOT NULL,
  `texto` varchar(1000) NOT NULL,
  `id_autor` int DEFAULT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_nota`),
  KEY `idx_notas_cliente_data` (`id_cliente`,`criado_em`),
  KEY `fk_notas_cliente_autor` (`id_autor`),
  CONSTRAINT `fk_notas_cliente_autor` FOREIGN KEY (`id_autor`) REFERENCES `usuarios` (`id_usuario`) ON DELETE SET NULL,
  CONSTRAINT `fk_notas_cliente_cliente` FOREIGN KEY (`id_cliente`) REFERENCES `usuarios` (`id_usuario`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `notificacoes_cliente` (
  `id_notificacao` int NOT NULL AUTO_INCREMENT,
  `id_usuario` int NOT NULL,
  `id_pedido` int NOT NULL,
  `tipo` enum('status_pedido') NOT NULL DEFAULT 'status_pedido',
  `titulo` varchar(120) NOT NULL,
  `mensagem` varchar(500) NOT NULL,
  `lida_em` datetime DEFAULT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_notificacao`),
  KEY `idx_notificacoes_usuario_data` (`id_usuario`,`criado_em`),
  KEY `idx_notificacoes_usuario_lida` (`id_usuario`,`lida_em`),
  KEY `idx_notificacoes_pedido` (`id_pedido`),
  CONSTRAINT `fk_notificacoes_pedido` FOREIGN KEY (`id_pedido`) REFERENCES `pedidos` (`id_pedido`) ON DELETE CASCADE,
  CONSTRAINT `fk_notificacoes_usuario` FOREIGN KEY (`id_usuario`) REFERENCES `usuarios` (`id_usuario`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `pedido_historico` (
  `id_historico` int NOT NULL AUTO_INCREMENT,
  `id_pedido` int NOT NULL,
  `status_anterior` enum('Aguardando Separação','Em Separação','Saiu para Entrega','Entregue','Cancelado') DEFAULT NULL,
  `status_novo` enum('Aguardando Separação','Em Separação','Saiu para Entrega','Entregue','Cancelado') NOT NULL,
  `id_usuario` int DEFAULT NULL,
  `observacao` varchar(500) DEFAULT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_historico`),
  KEY `idx_historico_pedido` (`id_pedido`,`criado_em`),
  KEY `fk_historico_usuario` (`id_usuario`),
  CONSTRAINT `fk_historico_pedido` FOREIGN KEY (`id_pedido`) REFERENCES `pedidos` (`id_pedido`) ON DELETE CASCADE,
  CONSTRAINT `fk_historico_usuario` FOREIGN KEY (`id_usuario`) REFERENCES `usuarios` (`id_usuario`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `pedidos` (
  `id_pedido` int NOT NULL AUTO_INCREMENT,
  `id_cliente` int NOT NULL,
  `chave_idempotencia` varchar(64) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  `id_funcionario` int DEFAULT NULL,
  `id_endereco` int DEFAULT NULL,
  `endereco_entrega` json DEFAULT NULL,
  `observacao` varchar(500) DEFAULT NULL,
  `data_pedido` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `data_entrega_desejada` date DEFAULT NULL,
  `data_entrega` datetime DEFAULT NULL,
  `status` enum('Aguardando Separação','Em Separação','Saiu para Entrega','Entregue','Cancelado') NOT NULL DEFAULT 'Aguardando Separação',
  `motivo_cancelamento` varchar(500) DEFAULT NULL,
  `visto_em` datetime DEFAULT NULL,
  `visto_por` int DEFAULT NULL,
  `cliente_avisado_em` datetime DEFAULT NULL,
  `ultimo_status_avisado` enum('Aguardando Separação','Em Separação','Saiu para Entrega','Entregue','Cancelado') DEFAULT NULL,
  `atualizado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_pedido`),
  UNIQUE KEY `uq_pedidos_cliente_chave` (`id_cliente`,`chave_idempotencia`),
  KEY `fk_pedidos_funcionario` (`id_funcionario`),
  KEY `idx_pedidos_status_data` (`status`,`data_pedido`),
  KEY `idx_pedidos_cliente_data` (`id_cliente`,`data_pedido`),
  KEY `fk_pedidos_endereco` (`id_endereco`),
  KEY `idx_pedidos_visto_em` (`visto_em`),
  KEY `fk_pedidos_visto_por` (`visto_por`),
  CONSTRAINT `fk_pedidos_cliente` FOREIGN KEY (`id_cliente`) REFERENCES `usuarios` (`id_usuario`),
  CONSTRAINT `fk_pedidos_endereco` FOREIGN KEY (`id_endereco`) REFERENCES `enderecos` (`id_endereco`) ON DELETE SET NULL,
  CONSTRAINT `fk_pedidos_funcionario` FOREIGN KEY (`id_funcionario`) REFERENCES `usuarios` (`id_usuario`) ON DELETE SET NULL,
  CONSTRAINT `fk_pedidos_visto_por` FOREIGN KEY (`visto_por`) REFERENCES `usuarios` (`id_usuario`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `pedidos_redefinicao_senha` (
  `id_pedido` int NOT NULL AUTO_INCREMENT,
  `id_usuario` int NOT NULL,
  `status` enum('pendente','atendido','dispensado','expirado') NOT NULL DEFAULT 'pendente',
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `atendido_em` datetime DEFAULT NULL,
  `atendido_por` int DEFAULT NULL,
  `pendente_de` int GENERATED ALWAYS AS (if((`status` = _utf8mb4'pendente'),`id_usuario`,NULL)) VIRTUAL,
  PRIMARY KEY (`id_pedido`),
  UNIQUE KEY `uq_pedidos_redefinicao_pendente` (`pendente_de`),
  KEY `idx_solicitacoes_redefinicao_usuario` (`id_usuario`,`atendido_em`),
  KEY `fk_solicitacoes_redefinicao_atendente` (`atendido_por`),
  KEY `idx_pedidos_redefinicao_status` (`status`,`criado_em`),
  CONSTRAINT `fk_solicitacoes_redefinicao_atendente` FOREIGN KEY (`atendido_por`) REFERENCES `usuarios` (`id_usuario`) ON DELETE SET NULL,
  CONSTRAINT `fk_solicitacoes_redefinicao_usuario` FOREIGN KEY (`id_usuario`) REFERENCES `usuarios` (`id_usuario`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `produtos` (
  `id_produto` int NOT NULL AUTO_INCREMENT,
  `sku` varchar(40) NOT NULL,
  `codigo_barras` varchar(14) DEFAULT NULL,
  `id_fornecedor` int DEFAULT NULL,
  `id_categoria` int DEFAULT NULL,
  `id_marca` int DEFAULT NULL,
  `nome` varchar(150) NOT NULL,
  `nome_erp` varchar(255) DEFAULT NULL,
  `nome_manual` tinyint(1) NOT NULL DEFAULT '0' COMMENT 'Nome de exibição editado à mão: a reimportação não troca pelo nome gerado do nome do ERP',
  `categoria_erp` varchar(255) DEFAULT NULL,
  `fabricante_erp` varchar(255) DEFAULT NULL,
  `descricao` text,
  `destaques` json DEFAULT NULL,
  `imagem_url` varchar(2048) DEFAULT NULL,
  `preco` decimal(10,2) DEFAULT NULL,
  `quantidade_estoque` int NOT NULL DEFAULT '0',
  `estoque_minimo` int NOT NULL DEFAULT '10',
  `multiplo_venda` int NOT NULL DEFAULT '1',
  `ativo` tinyint(1) NOT NULL DEFAULT '1',
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_produto`),
  UNIQUE KEY `uk_produtos_sku` (`sku`),
  UNIQUE KEY `uk_produtos_codigo_barras` (`codigo_barras`),
  KEY `fk_produtos_fornecedor` (`id_fornecedor`),
  KEY `idx_produtos_ativo_nome` (`ativo`,`nome`),
  KEY `fk_produtos_categoria` (`id_categoria`),
  KEY `fk_produtos_marca` (`id_marca`),
  KEY `idx_produtos_categoria_erp` (`categoria_erp`),
  KEY `idx_produtos_fabricante_erp` (`fabricante_erp`),
  CONSTRAINT `fk_produtos_categoria` FOREIGN KEY (`id_categoria`) REFERENCES `categorias` (`id_categoria`) ON DELETE SET NULL,
  CONSTRAINT `fk_produtos_fornecedor` FOREIGN KEY (`id_fornecedor`) REFERENCES `fornecedores` (`id_fornecedor`) ON DELETE SET NULL,
  CONSTRAINT `fk_produtos_marca` FOREIGN KEY (`id_marca`) REFERENCES `marcas` (`id_marca`) ON DELETE SET NULL,
  CONSTRAINT `ck_produtos_estoque` CHECK ((`quantidade_estoque` >= 0)),
  CONSTRAINT `ck_produtos_estoque_minimo` CHECK ((`estoque_minimo` >= 0)),
  CONSTRAINT `ck_produtos_multiplo` CHECK ((`multiplo_venda` >= 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `redefinicoes_senha` (
  `id_redefinicao` int NOT NULL AUTO_INCREMENT,
  `id_usuario` int NOT NULL,
  `token_hash` char(64) NOT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `expira_em` datetime NOT NULL,
  `usado_em` datetime DEFAULT NULL,
  `criado_por` int DEFAULT NULL,
  PRIMARY KEY (`id_redefinicao`),
  UNIQUE KEY `uq_redefinicoes_senha_token` (`token_hash`),
  KEY `idx_redefinicoes_senha_usuario` (`id_usuario`),
  KEY `fk_redefinicoes_senha_criador` (`criado_por`),
  CONSTRAINT `fk_redefinicoes_senha_criador` FOREIGN KEY (`criado_por`) REFERENCES `usuarios` (`id_usuario`) ON DELETE SET NULL,
  CONSTRAINT `fk_redefinicoes_senha_usuario` FOREIGN KEY (`id_usuario`) REFERENCES `usuarios` (`id_usuario`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `schema_migrations` (
  `versao` varchar(20) NOT NULL,
  `nome` varchar(200) NOT NULL,
  `checksum` char(64) NOT NULL,
  `aplicado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `duracao_ms` int NOT NULL DEFAULT '0',
  PRIMARY KEY (`versao`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `sincronizacoes_log` (
  `id_sincronizacao` int NOT NULL AUTO_INCREMENT,
  `tipo` enum('importacao_manual','catalogo','carga_completa','estoque') NOT NULL,
  `origem` varchar(255) NOT NULL,
  `simulado` tinyint(1) NOT NULL DEFAULT '0',
  `status` enum('em_andamento','sucesso','parcial','falha') NOT NULL DEFAULT 'em_andamento',
  `linhas` int NOT NULL DEFAULT '0',
  `criados` int NOT NULL DEFAULT '0',
  `atualizados` int NOT NULL DEFAULT '0',
  `inalterados` int NOT NULL DEFAULT '0',
  `desativados` int NOT NULL DEFAULT '0',
  `com_erro` int NOT NULL DEFAULT '0',
  `movimentacoes_estoque` int NOT NULL DEFAULT '0',
  `estoque_descontado` int NOT NULL DEFAULT '0',
  `relatorio` json DEFAULT NULL,
  `mensagem` varchar(500) DEFAULT NULL,
  `id_usuario` int DEFAULT NULL,
  `iniciado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `finalizado_em` datetime DEFAULT NULL,
  `duracao_ms` int DEFAULT NULL,
  PRIMARY KEY (`id_sincronizacao`),
  KEY `idx_sincronizacoes_tipo_data` (`tipo`,`iniciado_em`),
  KEY `fk_sincronizacoes_usuario` (`id_usuario`),
  CONSTRAINT `fk_sincronizacoes_usuario` FOREIGN KEY (`id_usuario`) REFERENCES `usuarios` (`id_usuario`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `usuarios` (
  `id_usuario` int NOT NULL AUTO_INCREMENT,
  `nome` varchar(100) NOT NULL,
  `razao_social` varchar(150) DEFAULT NULL,
  `email` varchar(100) NOT NULL,
  `senha` varchar(255) NOT NULL,
  `senha_alterada_em` datetime DEFAULT NULL,
  `cnpj` varchar(14) DEFAULT NULL,
  `cnpj_original` varchar(18) DEFAULT NULL,
  `telefone` varchar(20) DEFAULT NULL,
  `tipo` enum('cliente','equipe') NOT NULL DEFAULT 'cliente',
  `pode_gerenciar_equipe` tinyint(1) NOT NULL DEFAULT '0',
  `pode_excluir` tinyint(1) NOT NULL DEFAULT '0' COMMENT 'Pode excluir (banners, campanhas, CMS, mapas, notas, fotos e produtos sem pedido), sempre com a senha',
  `ativo` tinyint(1) NOT NULL DEFAULT '1',
  `cargo` varchar(50) DEFAULT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_usuario`),
  UNIQUE KEY `email` (`email`),
  UNIQUE KEY `uk_usuarios_cnpj` (`cnpj`),
  CONSTRAINT `ck_usuarios_cnpj` CHECK (((`cnpj` is null) or regexp_like(`cnpj`,_utf8mb4'^[0-9A-Z]{12}[0-9]{2}$',_utf8mb4'c'))),
  CONSTRAINT `ck_usuarios_marca_equipe` CHECK (((`tipo` = _utf8mb4'equipe') or (`pode_gerenciar_equipe` = false))),
  CONSTRAINT `ck_usuarios_pode_excluir_equipe` CHECK (((`tipo` = _utf8mb4'equipe') or (`pode_excluir` = false)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

SET FOREIGN_KEY_CHECKS = 1;

-- Marca as migrations como aplicadas para que "npm run migrar" continue a partir daqui.
INSERT INTO schema_migrations (versao, nome, checksum) VALUES
('001', 'estrutura_base', 'cd0cc3e155651a44ece0755cd0a9200850feb1ea2f269166201a174ffd55a95b'),
('002', 'normalizar_estrutura', '84f0ff32e8c849f2995d050734ffde5fcea6c0224957bc36889377a44d8fcad9'),
('003', 'catalogo', 'dbbb60290a47a4ab6b6f3790a1dc2e0d5fdc0c077815a004b1b3c2783f5c5c56'),
('004', 'autenticacao_b2b', '88bd98595b6de344c817744c8a4710dea2c23fd93668edbc695a7b8819cd5069'),
('005', 'coluna_cnpj', '8a5d7ba4d1f2eb61684c6c6fade49369744d812d0d943c34621ff3d5b024ca9f'),
('006', 'pedidos', 'd1399aba1a98f090112b3989aa9bee2a1e0dd18b65da23fb92324388099c15da'),
('007', 'perfis_cliente_equipe', 'ece3b96f65fab70c24ab937552b739d59f63c48876995f34a795b3ca7fdf72b2'),
('008', 'operacao', '6782d706ec5d18105f84e7daf60553c1cef6107bd5e106400cceb58518547daa'),
('009', 'campanhas', 'd0cf2e273a5be6c2060402809c19bdaa4e94649b8200f56d11a26129488c5f5b'),
('010', 'eventos', 'cd242ad5fd578e83c32f28c87b0790e60ae8f7c3c0c2c623f87936227c3b002c'),
('011', 'idempotencia_pedidos', '14d036b1423cd701d659bf5829f194403767a23d8494e27c4c14618cf8d11852'),
('012', 'senha_alterada_em', 'eb3b1c6617b4f579775cbef86417acbecd6c01b44d29b897a94d1a9d04dc9a15'),
('013', 'cnpj_alfanumerico', 'aa76bf87806aa13ab184fa5f02825f6b870a290980f784b20d482476fcaef128'),
('014', 'popup_cms', 'f2477a282641c24ee184c0df42066b88efdc1d734e32ab968956ad0187842a6b'),
('015', 'banner_destino_campanha_slug', '78a93b3760453b651e364281c07a74180f4b23181d7db5f409c9f0720db0e323'),
('016', 'evento_visita', '61dfa380947d92eef6a533e02de9768bdae1f895acff50a4736f3667cb2bb7d6'),
('017', 'sincronizacao_catalogo', '3cde303d21dda3461605c1cd5c4a4afc37797a0ba42e18244b8fb8f4de422669'),
('018', 'carrinho_favoritos', '98ab7144d64ee3f4b7fd26028f597581f88b623418725a2394e17f7fff927b39'),
('019', 'carrinho_contatos', '8fd4b73a8237f289aba7c605bc534596704dd46e68d5280fbaa07fe4f6f3d461'),
('020', 'suporte_notas_auditoria', '253f198e45a064a310ab3c5280cc08e965ec2b2b422723a5ea7be0c9783f2427'),
('021', 'produto_nome_erp', 'db573e0e0f6e4549876a5dff4733e44b9fd54a076f791f0c852d20880820fed7'),
('022', 'categoria_subcategoria', '43a2a93f0e6cd3866b142a589263a724dde78a8df14e13a9d7c94f968e8e75fe'),
('023', 'sincronizacao_estoque_descontado', '875209a73b4cefba3db54e42cb92114c54129357573b8f7b2f277064b8719ab4'),
('024', 'redefinicoes_senha', 'b66ca28f2562bf5471e8fbdf08bd063d63cc7342f1f45ebbccb99a8ad5b151f3'),
('025', 'solicitacoes_redefinicao', '557c63db121b5a89eb1c5d404dd48cd41831a4a8c561cd1cf69eecb511af00c1'),
('026', 'pedidos_redefinicao_senha', '70f2becd38422876020b42eee2c7ccbcba89f8e0b40d9e9caad7cbcbf0680489'),
('027', 'pedidos_visto', '45cf7940a4a71e3ad8837efd182e7b96b87246e3267f205afb4d5e040397fae9'),
('028', 'notificacoes_cliente', 'a020c741ae41184e21e276672d8c106b6e1a493adcb429cb3ca23d4027e20232'),
('029', 'indice_itens_produto', 'b5cbef6f88f7829a7b82c785ea33fb6539199794100ec3af57d566026f5ac0a7'),
('030', 'codigo_barras_origem_erp', '3c09cf5950c3333f78f58684717fd6e1489debb62b73b7d97173a97ed1556b53'),
('031', 'mapas_erp', 'c5774406c79cd6640b769d95daa5647712b303ea42a7a82c23b11761ff3aa928'),
('032', 'importacoes_lote', '24c71141213eeceae39a5506008195a10faaca2269a37713b545331f48f0652b'),
('033', 'mapa_marcas_nome', '9d5db7450282701ed7fd6b1cb78f005b349f0633ae1ba462d329676efdca06f8'),
('034', 'nome_manual', 'c7e720b8dc17b1b8ad265a3bf7f057a2771d58f83d794b4aea324576782efc68'),
('035', 'pode_excluir', '5b3f609df05a7710abccf01cdd10dcc82dd947c82e26cdcd1923921fd93d3d1c');
