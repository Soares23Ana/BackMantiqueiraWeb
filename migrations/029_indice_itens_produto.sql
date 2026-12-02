-- Catálogo "Mais pedidos" / "Já comprei" e métrica de produtos parados: somam as unidades de cada produto
-- em itens_pedido. O índice começa por id_produto e cobre id_pedido e quantidade, então a soma por produto
-- é lida só do índice (o JOIN com pedidos, para tirar os cancelados, usa a chave primária de pedidos).
-- A busca dos pedidos de um cliente já usa idx_pedidos_cliente_data (migration 006).

ALTER TABLE itens_pedido
    ADD KEY idx_itens_pedido_produto (id_produto, id_pedido, quantidade);
