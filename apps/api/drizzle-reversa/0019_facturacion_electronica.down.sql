-- Reversa de 0019_facturacion_electronica. Borra los comprobantes guardados en el ERP
-- (en Nubefact/SUNAT siguen existiendo): respaldar la tabla antes.
DROP TABLE IF EXISTS "comprobantes";
DROP TABLE IF EXISTS "comprobante_correlativos";
DROP TABLE IF EXISTS "facturacion_config";
DROP TYPE IF EXISTS "public"."estado_comprobante";
DROP TYPE IF EXISTS "public"."origen_comprobante";
DROP TYPE IF EXISTS "public"."tipo_comprobante";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1797265365195;
