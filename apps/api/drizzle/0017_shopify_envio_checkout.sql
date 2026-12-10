ALTER TABLE "shopify_config" ADD COLUMN "tipos_perecibles" jsonb DEFAULT '["Ramo","Buchón","Arreglo","Box de regalo"]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "shopify_config" ADD COLUMN "envio_gratis_desde" numeric(12, 2) DEFAULT '220';--> statement-breakpoint
ALTER TABLE "shopify_config" ADD COLUMN "tarifa_shalom" numeric(12, 2) DEFAULT '5' NOT NULL;--> statement-breakpoint
ALTER TABLE "shopify_config" ADD COLUMN "tarifa_fuera_cobertura" boolean DEFAULT false NOT NULL;