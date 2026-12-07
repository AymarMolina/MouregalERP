CREATE TYPE "public"."estado_pedido_shopify" AS ENUM('creado', 'requiere_revision', 'cancelado', 'error');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shopify_config" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"sincronizar_stock" boolean DEFAULT true NOT NULL,
	"sincronizar_precios" boolean DEFAULT false NOT NULL,
	"tope_stock" integer DEFAULT 20 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shopify_pedidos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shopify_order_id" text NOT NULL,
	"nombre" text NOT NULL,
	"estado" "estado_pedido_shopify" NOT NULL,
	"pedido_id" uuid,
	"cliente_nombre" text NOT NULL,
	"telefono" text,
	"email" text,
	"total" numeric(12, 2) NOT NULL,
	"moneda" text DEFAULT 'PEN' NOT NULL,
	"estado_pago" text,
	"pago_registrado" boolean DEFAULT false NOT NULL,
	"lineas" jsonb NOT NULL,
	"entrega" jsonb NOT NULL,
	"motivos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"payload" jsonb NOT NULL,
	"cancelado_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shopify_pedidos_shopify_order_id_unique" UNIQUE("shopify_order_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shopify_sync_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tipo" text NOT NULL,
	"descripcion" text NOT NULL,
	"referencia" text,
	"solicitud" jsonb,
	"respuesta" jsonb,
	"ok" boolean NOT NULL,
	"error" text,
	"reintentado_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shopify_vinculos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"producto_talla_id" uuid NOT NULL,
	"shopify_product_id" text NOT NULL,
	"shopify_variant_id" text NOT NULL,
	"inventory_item_id" text,
	"sku" text,
	"titulo" text NOT NULL,
	"ultimo_stock" integer,
	"ultimo_precio_erp" numeric(12, 2),
	"sincronizado_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shopify_vinculos_producto_talla_id_unique" UNIQUE("producto_talla_id"),
	CONSTRAINT "shopify_vinculos_shopify_variant_id_unique" UNIQUE("shopify_variant_id")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "shopify_pedidos" ADD CONSTRAINT "shopify_pedidos_pedido_id_pedidos_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "public"."pedidos"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "shopify_vinculos" ADD CONSTRAINT "shopify_vinculos_producto_talla_id_producto_tallas_id_fk" FOREIGN KEY ("producto_talla_id") REFERENCES "public"."producto_tallas"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shopify_pedidos_estado_idx" ON "shopify_pedidos" USING btree ("estado");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shopify_sync_log_fecha_idx" ON "shopify_sync_log" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "shopify_config" ADD CONSTRAINT "shopify_config_una_fila" CHECK ("id" = 1);--> statement-breakpoint
INSERT INTO "shopify_config" ("id") VALUES (1) ON CONFLICT DO NOTHING;
