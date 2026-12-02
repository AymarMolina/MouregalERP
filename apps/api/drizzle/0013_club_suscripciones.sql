CREATE TYPE "public"."estado_entrega_club" AS ENUM('programada', 'entregada', 'reprogramada', 'cancelada');--> statement-breakpoint
CREATE TYPE "public"."estado_suscripcion" AS ENUM('pendiente_pago', 'activa', 'pausada', 'cancelada', 'vencida');--> statement-breakpoint
CREATE TYPE "public"."grupo_club" AS ENUM('A', 'B');--> statement-breakpoint
CREATE TYPE "public"."modo_entrega_club" AS ENUM('persona', 'recepcion');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "club_configuracion" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"precio_mensual" numeric(12, 2) NOT NULL,
	"horario_entrega" text NOT NULL,
	"inscripciones_abiertas" boolean DEFAULT true NOT NULL,
	"producto_talla_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "club_distritos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nombre" text NOT NULL,
	"recargo" numeric(12, 2) DEFAULT '0' NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_distritos_nombre_unique" UNIQUE("nombre")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "suscripcion_direcciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"suscripcion_id" uuid NOT NULL,
	"numero_entrega" integer NOT NULL,
	"direccion" text NOT NULL,
	"distrito" text NOT NULL,
	"modo" "modo_entrega_club" DEFAULT 'persona' NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "suscripcion_entregas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"suscripcion_id" uuid NOT NULL,
	"pago_id" uuid,
	"fecha" date NOT NULL,
	"numero_entrega" integer NOT NULL,
	"direccion_id" uuid,
	"incluye_kit_bienvenida" boolean DEFAULT false NOT NULL,
	"estado" "estado_entrega_club" DEFAULT 'programada' NOT NULL,
	"notas" text,
	"entregada_at" timestamp with time zone,
	"entregada_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "suscripcion_pagos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"suscripcion_id" uuid NOT NULL,
	"periodo" text NOT NULL,
	"monto" numeric(12, 2) NOT NULL,
	"metodo" "metodo_pago" NOT NULL,
	"referencia" text,
	"pagado_at" timestamp with time zone DEFAULT now() NOT NULL,
	"registrado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "suscripciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"numero" serial NOT NULL,
	"codigo" text GENERATED ALWAYS AS ('CLB-' || lpad(numero::text, 6, '0')) STORED NOT NULL,
	"cliente_id" uuid NOT NULL,
	"estado" "estado_suscripcion" DEFAULT 'pendiente_pago' NOT NULL,
	"grupo" "grupo_club" NOT NULL,
	"precio_mensual" numeric(12, 2) NOT NULL,
	"recargo_envio" numeric(12, 2) DEFAULT '0' NOT NULL,
	"nombre_carnet" text NOT NULL,
	"mascotas" boolean DEFAULT false NOT NULL,
	"recibe_el_cliente" boolean DEFAULT true NOT NULL,
	"destinatario_nombre" text,
	"destinatario_telefono" text,
	"fecha_inicio" date,
	"fecha_fin_periodo" date,
	"kit_bienvenida_entregado" boolean DEFAULT false NOT NULL,
	"notas" text,
	"origen" text,
	"pagina" text,
	"datos_originales" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suscripciones_numero_unique" UNIQUE("numero")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "club_configuracion" ADD CONSTRAINT "club_configuracion_producto_talla_id_producto_tallas_id_fk" FOREIGN KEY ("producto_talla_id") REFERENCES "public"."producto_tallas"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "suscripcion_direcciones" ADD CONSTRAINT "suscripcion_direcciones_suscripcion_id_suscripciones_id_fk" FOREIGN KEY ("suscripcion_id") REFERENCES "public"."suscripciones"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "suscripcion_entregas" ADD CONSTRAINT "suscripcion_entregas_suscripcion_id_suscripciones_id_fk" FOREIGN KEY ("suscripcion_id") REFERENCES "public"."suscripciones"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "suscripcion_entregas" ADD CONSTRAINT "suscripcion_entregas_pago_id_suscripcion_pagos_id_fk" FOREIGN KEY ("pago_id") REFERENCES "public"."suscripcion_pagos"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "suscripcion_entregas" ADD CONSTRAINT "suscripcion_entregas_direccion_id_suscripcion_direcciones_id_fk" FOREIGN KEY ("direccion_id") REFERENCES "public"."suscripcion_direcciones"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "suscripcion_entregas" ADD CONSTRAINT "suscripcion_entregas_entregada_por_usuarios_id_fk" FOREIGN KEY ("entregada_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "suscripcion_pagos" ADD CONSTRAINT "suscripcion_pagos_suscripcion_id_suscripciones_id_fk" FOREIGN KEY ("suscripcion_id") REFERENCES "public"."suscripciones"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "suscripcion_pagos" ADD CONSTRAINT "suscripcion_pagos_registrado_por_usuarios_id_fk" FOREIGN KEY ("registrado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "suscripciones" ADD CONSTRAINT "suscripciones_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "suscripcion_direcciones_numero_idx" ON "suscripcion_direcciones" USING btree ("suscripcion_id","numero_entrega");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "suscripcion_entregas_fecha_idx" ON "suscripcion_entregas" USING btree ("fecha");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "suscripcion_entregas_pago_numero_idx" ON "suscripcion_entregas" USING btree ("pago_id","numero_entrega");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "suscripcion_pagos_periodo_idx" ON "suscripcion_pagos" USING btree ("suscripcion_id","periodo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "suscripcion_pagos_pagado_idx" ON "suscripcion_pagos" USING btree ("pagado_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "suscripciones_codigo_idx" ON "suscripciones" USING btree ("codigo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "suscripciones_estado_idx" ON "suscripciones" USING btree ("estado");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "suscripciones_cliente_idx" ON "suscripciones" USING btree ("cliente_id");--> statement-breakpoint
-- Escrito a mano: una sola fila de configuración y 1.ª/2.ª entrega del mes.
ALTER TABLE "club_configuracion" ADD CONSTRAINT "club_configuracion_una_fila" CHECK ("id" = 1);--> statement-breakpoint
ALTER TABLE "suscripcion_direcciones" ADD CONSTRAINT "suscripcion_direcciones_numero_check" CHECK ("numero_entrega" IN (1, 2));--> statement-breakpoint
ALTER TABLE "suscripcion_entregas" ADD CONSTRAINT "suscripcion_entregas_numero_check" CHECK ("numero_entrega" IN (1, 2));--> statement-breakpoint
-- Valores iniciales (se cambian en Club → Configuración).
INSERT INTO "club_configuracion" ("id", "precio_mensual", "horario_entrega", "inscripciones_abiertas") VALUES (1, 200, '3:00 – 5:00 p. m.', true) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "club_distritos" ("nombre", "recargo") VALUES ('Miraflores', 0), ('San Isidro', 0), ('Barranco', 0), ('Surquillo', 0), ('La Molina', 15) ON CONFLICT DO NOTHING;
