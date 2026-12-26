-- Reversa de 0023_impresoras_por_area. Cada impresora vuelve a sacar un solo papel
-- (comanda o ticket) y se borra del historial lo impreso de Almacén y despacho.
UPDATE "impresoras" SET "documento" = CASE WHEN 'comanda' = ANY("documentos") THEN 'comanda' WHEN 'ticket' = ANY("documentos") THEN 'ticket' ELSE 'comanda' END,
  "automatica" = "automatica" AND ("documentos" && '{comanda,ticket}'::text[]);
DELETE FROM "impresion_trabajos" t USING "impresoras" i WHERE i."id" = t."impresora_id" AND t."documento" <> i."documento";
DROP INDEX IF EXISTS "impresion_trabajos_automatico_idx";
ALTER TABLE "impresion_trabajos" DROP COLUMN "documento";
ALTER TABLE "impresoras" DROP COLUMN "documentos", DROP COLUMN "categorias";
CREATE UNIQUE INDEX "impresion_trabajos_automatico_idx" ON "impresion_trabajos" USING btree ("impresora_id","pedido_id") WHERE "automatico";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798318777329;
