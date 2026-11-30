ALTER TABLE "pedidos" ADD COLUMN "envio_costo_real" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "pedidos" ADD COLUMN "envio_transportista" text;--> statement-breakpoint
ALTER TABLE "pedidos" ADD COLUMN "envio_evidencia" text;--> statement-breakpoint
ALTER TABLE "pedidos" ADD COLUMN "envio_evidencia_mime" text;--> statement-breakpoint
ALTER TABLE "pedidos" ADD COLUMN "envio_registrado_por" uuid;--> statement-breakpoint
ALTER TABLE "pedidos" ADD COLUMN "envio_registrado_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_envio_registrado_por_usuarios_id_fk" FOREIGN KEY ("envio_registrado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
