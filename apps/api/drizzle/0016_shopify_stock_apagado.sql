ALTER TABLE "shopify_config" ALTER COLUMN "sincronizar_stock" SET DEFAULT false;--> statement-breakpoint
-- El envío de stock a Shopify queda apagado hasta que el admin lo active (Integraciones → Ajustes).
UPDATE "shopify_config" SET "sincronizar_stock" = false, "updated_at" = now();
