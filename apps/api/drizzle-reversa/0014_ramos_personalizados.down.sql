-- Reversa de la migración 0014_ramos_personalizados (Arma tu ramo).
-- BORRA todos los datos de ramos personalizados (catálogo, pedidos y sus pagos).
-- Solo toca objetos que creó la 0014; no modifica ninguna tabla existente.
-- Correr en una transacción:
--   psql "$DATABASE_URL_UNPOOLED" -1 -f apps/api/drizzle-reversa/0014_ramos_personalizados.down.sql
-- Después, quitar 0014 de drizzle/ y de drizzle/meta/_journal.json (o el
-- arranque la vuelve a aplicar).
DROP TABLE IF EXISTS "ramo_pedido_historial";
DROP TABLE IF EXISTS "ramo_pagos";
DROP TABLE IF EXISTS "ramo_pedidos";
DROP TABLE IF EXISTS "ramo_distritos";
DROP TABLE IF EXISTS "ramo_reglas";
DROP TABLE IF EXISTS "ramo_estilos";
DROP TABLE IF EXISTS "ramo_extras";
DROP TABLE IF EXISTS "ramo_envoltura_colores";
DROP TABLE IF EXISTS "ramo_envolturas";
DROP TABLE IF EXISTS "ramo_flor_colores";
DROP TABLE IF EXISTS "ramo_flores";
DROP TYPE IF EXISTS "estado_pedido_ramo";
DROP TYPE IF EXISTS "icono_extra_ramo";
DROP TYPE IF EXISTS "tipo_envoltura_ramo";
DROP TYPE IF EXISTS "forma_flor_ramo";
-- El registro de control de drizzle (hash de la 0014):
DELETE FROM drizzle.__drizzle_migrations
WHERE created_at = 1796663950813;
