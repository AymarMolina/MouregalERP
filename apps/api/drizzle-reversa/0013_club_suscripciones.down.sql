-- Reversa de la migración 0013_club_suscripciones (Club de suscripción).
-- BORRA todos los datos del club. Solo toca objetos que creó la 0013; no
-- modifica ninguna tabla existente. Correr en una transacción:
--   psql "$DATABASE_URL_UNPOOLED" -1 -f apps/api/drizzle-reversa/0013_club_suscripciones.down.sql
-- Después de correrla, quitar 0013 de drizzle/ y de drizzle/meta/_journal.json
-- (o el arranque la vuelve a aplicar).
DROP TABLE IF EXISTS "suscripcion_entregas";
DROP TABLE IF EXISTS "suscripcion_pagos";
DROP TABLE IF EXISTS "suscripcion_direcciones";
DROP TABLE IF EXISTS "suscripciones";
DROP TABLE IF EXISTS "club_distritos";
DROP TABLE IF EXISTS "club_configuracion";
DROP TYPE IF EXISTS "modo_entrega_club";
DROP TYPE IF EXISTS "grupo_club";
DROP TYPE IF EXISTS "estado_suscripcion";
DROP TYPE IF EXISTS "estado_entrega_club";
-- El registro de control de drizzle (hash de la 0013):
DELETE FROM drizzle.__drizzle_migrations
WHERE created_at = 1796191861088;
