-- Reversa de 0020_tienda_cobros_reclamos. Borra fotos de pagos (los archivos en
-- FOTOS_DIR/pagos quedan), pausas, reclamos, créditos de clientes y la marca de
-- compras de trabajadoras: respaldar antes. Los pedidos y pagos no se tocan.
DROP TABLE IF EXISTS "pago_evidencias";
DROP TABLE IF EXISTS "pedido_pausas";
DROP TABLE IF EXISTS "reclamos";
DROP TABLE IF EXISTS "cliente_credito";
DROP TABLE IF EXISTS "pedido_trabajadora";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1797892910259;
