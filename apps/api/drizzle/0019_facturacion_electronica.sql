CREATE TYPE "public"."estado_comprobante" AS ENUM('pendiente', 'enviado', 'aceptado', 'rechazado', 'error', 'anulado');--> statement-breakpoint
CREATE TYPE "public"."origen_comprobante" AS ENUM('pedido', 'club_pago', 'ramo');--> statement-breakpoint
CREATE TYPE "public"."tipo_comprobante" AS ENUM('boleta', 'factura', 'nota_credito');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "comprobante_correlativos" (
	"tipo" "tipo_comprobante" NOT NULL,
	"serie" text NOT NULL,
	"siguiente" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "comprobante_correlativos_tipo_serie_pk" PRIMARY KEY("tipo","serie")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "comprobantes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tipo" "tipo_comprobante" NOT NULL,
	"serie" text NOT NULL,
	"numero" integer NOT NULL,
	"estado" "estado_comprobante" DEFAULT 'pendiente' NOT NULL,
	"origen" "origen_comprobante" NOT NULL,
	"pedido_id" uuid,
	"suscripcion_pago_id" uuid,
	"ramo_pedido_id" uuid,
	"modifica_id" uuid,
	"motivo" text,
	"cliente_tipo_doc" text NOT NULL,
	"cliente_numero_doc" text NOT NULL,
	"cliente_denominacion" text NOT NULL,
	"cliente_direccion" text,
	"cliente_email" text,
	"total_gravada" numeric(12, 2) NOT NULL,
	"total_igv" numeric(12, 2) NOT NULL,
	"total" numeric(12, 2) NOT NULL,
	"solicitud" jsonb NOT NULL,
	"respuesta" jsonb,
	"enlace" text,
	"enlace_pdf" text,
	"enlace_xml" text,
	"enlace_cdr" text,
	"aceptada_sunat" boolean DEFAULT false NOT NULL,
	"sunat_descripcion" text,
	"codigo_hash" text,
	"cadena_qr" text,
	"errores" text,
	"intentos" integer DEFAULT 0 NOT NULL,
	"emitido_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "facturacion_config" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"serie_boleta" text DEFAULT 'BBB1' NOT NULL,
	"serie_factura" text DEFAULT 'FFF1' NOT NULL,
	"ruc_emisor" text,
	"enviar_sunat" boolean DEFAULT true NOT NULL,
	"enviar_email" boolean DEFAULT false NOT NULL,
	"formato_pdf" text DEFAULT 'TICKET' NOT NULL,
	"emitir_shopify" boolean DEFAULT true NOT NULL,
	"nota_credito_al_cancelar" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_pedido_id_pedidos_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "public"."pedidos"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_suscripcion_pago_id_suscripcion_pagos_id_fk" FOREIGN KEY ("suscripcion_pago_id") REFERENCES "public"."suscripcion_pagos"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_ramo_pedido_id_ramo_pedidos_id_fk" FOREIGN KEY ("ramo_pedido_id") REFERENCES "public"."ramo_pedidos"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_emitido_por_usuarios_id_fk" FOREIGN KEY ("emitido_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "comprobantes_numero_idx" ON "comprobantes" USING btree ("tipo","serie","numero");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "comprobantes_created_idx" ON "comprobantes" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "comprobantes_pedido_idx" ON "comprobantes" USING btree ("pedido_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "comprobantes_pedido_vigente_idx" ON "comprobantes" USING btree ("pedido_id") WHERE tipo <> 'nota_credito' AND estado <> 'anulado';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "comprobantes_club_vigente_idx" ON "comprobantes" USING btree ("suscripcion_pago_id") WHERE tipo <> 'nota_credito' AND estado <> 'anulado';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "comprobantes_ramo_vigente_idx" ON "comprobantes" USING btree ("ramo_pedido_id") WHERE tipo <> 'nota_credito' AND estado <> 'anulado';--> statement-breakpoint
INSERT INTO "facturacion_config" ("id") VALUES (1) ON CONFLICT DO NOTHING;
