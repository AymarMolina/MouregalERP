CREATE TABLE IF NOT EXISTS "impresion_trabajos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"impresora_id" uuid NOT NULL,
	"pedido_id" uuid NOT NULL,
	"automatico" boolean NOT NULL,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"intentos" integer DEFAULT 0 NOT NULL,
	"error" text,
	"pedido_por" uuid,
	"tomado_at" timestamp with time zone,
	"impreso_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "impresoras" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nombre" text NOT NULL,
	"documento" text DEFAULT 'comanda' NOT NULL,
	"ancho" integer DEFAULT 80 NOT NULL,
	"copias" integer DEFAULT 1 NOT NULL,
	"automatica" boolean DEFAULT true NOT NULL,
	"sin_tildes" boolean DEFAULT false NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"desde" timestamp with time zone DEFAULT now() NOT NULL,
	"equipo" text,
	"vista_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "impresion_trabajos" ADD CONSTRAINT "impresion_trabajos_impresora_id_impresoras_id_fk" FOREIGN KEY ("impresora_id") REFERENCES "public"."impresoras"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "impresion_trabajos" ADD CONSTRAINT "impresion_trabajos_pedido_id_pedidos_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "public"."pedidos"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "impresion_trabajos" ADD CONSTRAINT "impresion_trabajos_pedido_por_usuarios_id_fk" FOREIGN KEY ("pedido_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "impresion_trabajos_automatico_idx" ON "impresion_trabajos" USING btree ("impresora_id","pedido_id") WHERE "impresion_trabajos"."automatico";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "impresion_trabajos_cola_idx" ON "impresion_trabajos" USING btree ("impresora_id","estado");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "impresion_trabajos_pedido_idx" ON "impresion_trabajos" USING btree ("pedido_id");