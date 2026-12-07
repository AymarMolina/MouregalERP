-- Reversa de 0015_shopify_integracion: borra solo lo que creó la migración.
-- No toca pedidos, productos ni clientes (los pedidos de Shopify ya creados en
-- el ERP quedan como pedidos normales con canal "shopify").
BEGIN;
DROP TABLE IF EXISTS "shopify_sync_log";
DROP TABLE IF EXISTS "shopify_pedidos";
DROP TABLE IF EXISTS "shopify_vinculos";
DROP TABLE IF EXISTS "shopify_config";
DROP TYPE IF EXISTS "estado_pedido_shopify";
-- El registro de control de drizzle (hash de la 0015):
DELETE FROM drizzle.__drizzle_migrations
WHERE created_at = 1796685090840;
COMMIT;
