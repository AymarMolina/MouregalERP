-- Reversa de 0016: vuelve el valor por defecto a true (no reenciende el envío).
ALTER TABLE "shopify_config" ALTER COLUMN "sincronizar_stock" SET DEFAULT true;
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1796923888483;
