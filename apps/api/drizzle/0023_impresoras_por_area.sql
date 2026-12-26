DROP INDEX IF EXISTS "impresion_trabajos_automatico_idx";--> statement-breakpoint
ALTER TABLE "impresion_trabajos" ADD COLUMN "documento" text DEFAULT 'comanda' NOT NULL;--> statement-breakpoint
ALTER TABLE "impresoras" ADD COLUMN "documentos" text[] DEFAULT '{comanda}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "impresoras" ADD COLUMN "categorias" text[] DEFAULT '{accesorio,peluche}'::text[] NOT NULL;--> statement-breakpoint
-- Las impresoras ya registradas siguen sacando lo mismo que antes.
UPDATE "impresoras" SET "documentos" = ARRAY["documento"];--> statement-breakpoint
UPDATE "impresion_trabajos" t SET "documento" = i."documento" FROM "impresoras" i WHERE i."id" = t."impresora_id";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "impresion_trabajos_automatico_idx" ON "impresion_trabajos" USING btree ("impresora_id","pedido_id","documento") WHERE "impresion_trabajos"."automatico";