-- Reversa de 0022_impresoras. Borra las impresoras registradas y el historial de
-- impresión. Los pedidos no se tocan.
DROP TABLE IF EXISTS "impresion_trabajos";
DROP TABLE IF EXISTS "impresoras";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798314510764;
