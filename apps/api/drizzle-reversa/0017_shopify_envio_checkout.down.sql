-- Reversa de 0017_shopify_envio_checkout: quita las columnas del envío calculado
-- en el checkout (solo de shopify_config) y borra el registro de la migración.
ALTER TABLE "shopify_config" DROP COLUMN IF EXISTS "tarifa_fuera_cobertura";
ALTER TABLE "shopify_config" DROP COLUMN IF EXISTS "tarifa_shalom";
ALTER TABLE "shopify_config" DROP COLUMN IF EXISTS "envio_gratis_desde";
ALTER TABLE "shopify_config" DROP COLUMN IF EXISTS "tipos_perecibles";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1796935312922;
