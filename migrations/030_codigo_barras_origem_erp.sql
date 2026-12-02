-- Importação completa (planilha + fotos):
-- - codigo_barras: EAN/GTIN do produto (só dígitos: 8, 12, 13 ou 14; 11 dígitos é normalizado para 12). Único quando
--   preenchido (vários produtos podem ficar sem código). Também serve para casar a foto do ZIP e para a busca.
-- - categoria_erp / fabricante_erp: os textos ORIGINAIS das colunas "CATEGORIA - Cad. ERP" e "FABRICANTE" do portfólio.
--   São a chave dos mapas do ERP (mapa_categorias_erp e mapa_fabricantes): ao mapear uma entrada pendente, a equipe
--   pode aplicar o mapa aos produtos que vieram com aquele texto.

ALTER TABLE produtos
    ADD COLUMN codigo_barras VARCHAR(14) NULL AFTER sku,
    ADD COLUMN categoria_erp VARCHAR(255) NULL AFTER nome_erp,
    ADD COLUMN fabricante_erp VARCHAR(255) NULL AFTER categoria_erp,
    ADD UNIQUE KEY uk_produtos_codigo_barras (codigo_barras),
    ADD KEY idx_produtos_categoria_erp (categoria_erp),
    ADD KEY idx_produtos_fabricante_erp (fabricante_erp);
