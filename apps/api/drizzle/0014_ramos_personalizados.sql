CREATE TYPE "public"."estado_pedido_ramo" AS ENUM('nuevo', 'confirmado', 'pagado', 'en_preparacion', 'en_ruta', 'entregado', 'cancelado');--> statement-breakpoint
CREATE TYPE "public"."forma_flor_ramo" AS ENUM('rosa', 'girasol', 'tulipan', 'lirio', 'gerbera', 'hortensia', 'peonia', 'clavel', 'paniculata', 'follaje');--> statement-breakpoint
CREATE TYPE "public"."icono_extra_ramo" AS ENUM('peluche', 'globo', 'chocolate', 'luces', 'tarjeta', 'mariposa', 'vino', 'otro');--> statement-breakpoint
CREATE TYPE "public"."tipo_envoltura_ramo" AS ENUM('papel', 'caja', 'sombrerera', 'canasta');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ramo_distritos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nombre" text NOT NULL,
	"costo" numeric(12, 2) DEFAULT '0' NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ramo_distritos_nombre_unique" UNIQUE("nombre")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ramo_envoltura_colores" (
	"envoltura_id" text NOT NULL,
	"color_id" text NOT NULL,
	"nombre" text NOT NULL,
	"hex" text NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"insumo_id" uuid,
	"insumo_cantidad" numeric(12, 3) DEFAULT '1' NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ramo_envoltura_colores_envoltura_id_color_id_pk" PRIMARY KEY("envoltura_id","color_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ramo_envolturas" (
	"id" text PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"precio" numeric(12, 2) NOT NULL,
	"tipo" "tipo_envoltura_ramo" NOT NULL,
	"imagen" text,
	"activo" boolean DEFAULT true NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ramo_estilos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nombre" text NOT NULL,
	"descripcion" text DEFAULT '' NOT NULL,
	"receta" jsonb NOT NULL,
	"imagen" text,
	"activo" boolean DEFAULT true NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ramo_extras" (
	"id" text PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"precio" numeric(12, 2) NOT NULL,
	"icono" "icono_extra_ramo" NOT NULL,
	"imagen" text,
	"activo" boolean DEFAULT true NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	"insumo_id" uuid,
	"insumo_cantidad" numeric(12, 3) DEFAULT '1' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ramo_flor_colores" (
	"flor_id" text NOT NULL,
	"color_id" text NOT NULL,
	"nombre" text NOT NULL,
	"hex" text NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"insumo_id" uuid,
	"insumo_cantidad" numeric(12, 3) DEFAULT '1' NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ramo_flor_colores_flor_id_color_id_pk" PRIMARY KEY("flor_id","color_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ramo_flores" (
	"id" text PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"precio" numeric(12, 2) NOT NULL,
	"forma" "forma_flor_ramo" NOT NULL,
	"imagen" text,
	"nota" text,
	"activo" boolean DEFAULT true NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ramo_pagos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pedido_id" uuid NOT NULL,
	"monto" numeric(12, 2) NOT NULL,
	"metodo" "metodo_pago" NOT NULL,
	"referencia" text,
	"pagado_at" timestamp with time zone DEFAULT now() NOT NULL,
	"registrado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ramo_pedido_historial" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pedido_id" uuid NOT NULL,
	"estado_anterior" "estado_pedido_ramo",
	"estado_nuevo" "estado_pedido_ramo" NOT NULL,
	"nota" text,
	"usuario_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ramo_pedidos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"numero" serial NOT NULL,
	"codigo" text GENERATED ALWAYS AS ('RAM-' || lpad(numero::text, 6, '0')) STORED NOT NULL,
	"estado" "estado_pedido_ramo" DEFAULT 'nuevo' NOT NULL,
	"cliente_id" uuid NOT NULL,
	"cliente_nombre" text NOT NULL,
	"cliente_telefono" text NOT NULL,
	"recibe_nombre" text,
	"recibe_telefono" text,
	"fecha_entrega" date NOT NULL,
	"horario" text NOT NULL,
	"distrito" text NOT NULL,
	"direccion" text NOT NULL,
	"dedicatoria" text,
	"cotizacion" jsonb NOT NULL,
	"tallos" integer NOT NULL,
	"total" numeric(12, 2) NOT NULL,
	"total_estimado" numeric(12, 2),
	"total_pagado" numeric(12, 2) DEFAULT '0' NOT NULL,
	"stock_descontado_at" timestamp with time zone,
	"notas" text,
	"origen" text,
	"pagina" text,
	"datos_originales" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ramo_pedidos_numero_unique" UNIQUE("numero")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ramo_reglas" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"min_tallos" integer NOT NULL,
	"max_tallos" integer NOT NULL,
	"precio_base" numeric(12, 2) NOT NULL,
	"anticipacion_horas" integer NOT NULL,
	"hora_corte" integer NOT NULL,
	"horarios" jsonb NOT NULL,
	"fechas_bloqueadas" jsonb NOT NULL,
	"recepcion_abierta" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ramo_envoltura_colores" ADD CONSTRAINT "ramo_envoltura_colores_envoltura_id_ramo_envolturas_id_fk" FOREIGN KEY ("envoltura_id") REFERENCES "public"."ramo_envolturas"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ramo_envoltura_colores" ADD CONSTRAINT "ramo_envoltura_colores_insumo_id_insumos_id_fk" FOREIGN KEY ("insumo_id") REFERENCES "public"."insumos"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ramo_extras" ADD CONSTRAINT "ramo_extras_insumo_id_insumos_id_fk" FOREIGN KEY ("insumo_id") REFERENCES "public"."insumos"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ramo_flor_colores" ADD CONSTRAINT "ramo_flor_colores_flor_id_ramo_flores_id_fk" FOREIGN KEY ("flor_id") REFERENCES "public"."ramo_flores"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ramo_flor_colores" ADD CONSTRAINT "ramo_flor_colores_insumo_id_insumos_id_fk" FOREIGN KEY ("insumo_id") REFERENCES "public"."insumos"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ramo_pagos" ADD CONSTRAINT "ramo_pagos_pedido_id_ramo_pedidos_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "public"."ramo_pedidos"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ramo_pagos" ADD CONSTRAINT "ramo_pagos_registrado_por_usuarios_id_fk" FOREIGN KEY ("registrado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ramo_pedido_historial" ADD CONSTRAINT "ramo_pedido_historial_pedido_id_ramo_pedidos_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "public"."ramo_pedidos"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ramo_pedido_historial" ADD CONSTRAINT "ramo_pedido_historial_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ramo_pedidos" ADD CONSTRAINT "ramo_pedidos_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ramo_pagos_pedido_idx" ON "ramo_pagos" USING btree ("pedido_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ramo_pagos_pagado_idx" ON "ramo_pagos" USING btree ("pagado_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ramo_pedido_historial_pedido_idx" ON "ramo_pedido_historial" USING btree ("pedido_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ramo_pedidos_codigo_idx" ON "ramo_pedidos" USING btree ("codigo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ramo_pedidos_estado_idx" ON "ramo_pedidos" USING btree ("estado");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ramo_pedidos_fecha_idx" ON "ramo_pedidos" USING btree ("fecha_entrega");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ramo_pedidos_cliente_idx" ON "ramo_pedidos" USING btree ("cliente_id");--> statement-breakpoint
ALTER TABLE "ramo_reglas" ADD CONSTRAINT "ramo_reglas_una_fila" CHECK ("id" = 1);--> statement-breakpoint
-- Catálogo inicial de "Arma tu ramo" (ids iguales a los de la web). Precios de
-- ejemplo: se revisan en Ramos personalizados → Catálogo. La recepción empieza
-- CERRADA (el POST público responde 409) hasta abrirla en Reglas.
INSERT INTO "ramo_flores" ("id", "nombre", "precio", "forma", "nota", "orden") VALUES
  ('rosa', 'Rosa', 8, 'rosa', 'Precio por tallo', 1),
  ('girasol', 'Girasol', 10, 'girasol', 'Precio por tallo', 2),
  ('tulipan', 'Tulipán', 12, 'tulipan', 'Precio por tallo', 3),
  ('lirio', 'Lirio', 15, 'lirio', 'Precio por tallo', 4),
  ('gerbera', 'Gerbera', 6, 'gerbera', 'Precio por tallo', 5),
  ('hortensia', 'Hortensia', 25, 'hortensia', 'Precio por tallo', 6),
  ('peonia', 'Peonía', 30, 'peonia', 'Precio por tallo', 7),
  ('clavel', 'Clavel', 5, 'clavel', 'Precio por tallo', 8),
  ('paniculata', 'Paniculata', 4, 'paniculata', 'Precio por tallo', 9),
  ('eucalipto', 'Eucalipto', 3, 'follaje', 'Precio por tallo', 10)
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "ramo_flor_colores" ("flor_id", "color_id", "nombre", "hex", "orden") VALUES
  ('rosa', 'rojo', 'Rojo', '#c8102e', 1),
  ('rosa', 'blanco', 'Blanco', '#f5f3ee', 2),
  ('rosa', 'rosado', 'Rosado', '#f4a6c1', 3),
  ('rosa', 'amarillo', 'Amarillo', '#f6d32d', 4),
  ('girasol', 'amarillo', 'Amarillo', '#f2c200', 1),
  ('tulipan', 'rojo', 'Rojo', '#c8102e', 1),
  ('tulipan', 'rosado', 'Rosado', '#f4a6c1', 2),
  ('tulipan', 'blanco', 'Blanco', '#f5f3ee', 3),
  ('tulipan', 'amarillo', 'Amarillo', '#f6d32d', 4),
  ('tulipan', 'morado', 'Morado', '#7b3f99', 5),
  ('lirio', 'blanco', 'Blanco', '#f5f3ee', 1),
  ('lirio', 'rosado', 'Rosado', '#f4a6c1', 2),
  ('gerbera', 'rojo', 'Rojo', '#c8102e', 1),
  ('gerbera', 'rosado', 'Rosado', '#f4a6c1', 2),
  ('gerbera', 'amarillo', 'Amarillo', '#f6d32d', 3),
  ('gerbera', 'naranja', 'Naranja', '#f28c28', 4),
  ('hortensia', 'azul', 'Azul', '#6c8ebf', 1),
  ('hortensia', 'blanco', 'Blanco', '#f5f3ee', 2),
  ('hortensia', 'rosado', 'Rosado', '#f4a6c1', 3),
  ('peonia', 'rosado', 'Rosado', '#f4a6c1', 1),
  ('peonia', 'blanco', 'Blanco', '#f5f3ee', 2),
  ('clavel', 'rojo', 'Rojo', '#c8102e', 1),
  ('clavel', 'blanco', 'Blanco', '#f5f3ee', 2),
  ('clavel', 'rosado', 'Rosado', '#f4a6c1', 3),
  ('paniculata', 'blanco', 'Blanco', '#f5f3ee', 1),
  ('eucalipto', 'verde', 'Verde', '#6b8f71', 1)
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "ramo_envolturas" ("id", "nombre", "precio", "tipo", "orden") VALUES
  ('papel', 'Papel coreano', 15, 'papel', 1),
  ('sombrerera', 'Sombrerera', 45, 'sombrerera', 2),
  ('box', 'Box', 40, 'caja', 3),
  ('canasta', 'Canasta', 35, 'canasta', 4)
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "ramo_envoltura_colores" ("envoltura_id", "color_id", "nombre", "hex", "orden") VALUES
  ('papel', 'negro', 'Negro', '#222222', 1),
  ('papel', 'blanco', 'Blanco', '#f5f3ee', 2),
  ('papel', 'rosado', 'Rosado', '#f4a6c1', 3),
  ('papel', 'kraft', 'Kraft', '#c8a27a', 4),
  ('sombrerera', 'negro', 'Negro', '#222222', 1),
  ('sombrerera', 'blanco', 'Blanco', '#f5f3ee', 2),
  ('sombrerera', 'rosado', 'Rosado', '#f4a6c1', 3),
  ('box', 'negro', 'Negro', '#222222', 1),
  ('box', 'blanco', 'Blanco', '#f5f3ee', 2),
  ('canasta', 'natural', 'Natural', '#c19a6b', 1)
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "ramo_extras" ("id", "nombre", "precio", "icono", "orden") VALUES
  ('peluche', 'Peluche', 35, 'peluche', 1),
  ('globo', 'Globo', 15, 'globo', 2),
  ('chocolates', 'Chocolates', 25, 'chocolate', 3),
  ('luces', 'Luces', 12, 'luces', 4),
  ('mariposas', 'Mariposas', 10, 'mariposa', 5),
  ('tarjeta', 'Tarjeta', 5, 'tarjeta', 6)
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "ramo_estilos" ("nombre", "descripcion", "receta", "orden") VALUES
  ('Clásico rojo', '12 rosas rojas con paniculata', '{"flores":[{"flor_id":"rosa","color":"Rojo","cantidad":12},{"flor_id":"paniculata","color":"Blanco","cantidad":3}],"envoltura":{"id":"papel","color":"Negro"},"extras":[]}', 1),
  ('Girasoles alegres', '6 girasoles con eucalipto', '{"flores":[{"flor_id":"girasol","color":"Amarillo","cantidad":6},{"flor_id":"eucalipto","color":"Verde","cantidad":4}],"envoltura":{"id":"papel","color":"Kraft"},"extras":[]}', 2),
  ('Rosado romántico', '12 rosas rosadas en sombrerera', '{"flores":[{"flor_id":"rosa","color":"Rosado","cantidad":12},{"flor_id":"paniculata","color":"Blanco","cantidad":3}],"envoltura":{"id":"sombrerera","color":"Rosado"},"extras":["tarjeta"]}', 3);--> statement-breakpoint
INSERT INTO "ramo_reglas" ("id", "min_tallos", "max_tallos", "precio_base", "anticipacion_horas", "hora_corte", "horarios", "fechas_bloqueadas", "recepcion_abierta") VALUES
  (1, 6, 100, 20, 2, 20,
   '[{"nombre":"Temprano","inicio":8,"fin":10},{"nombre":"Media mañana","inicio":10,"fin":12},{"nombre":"Mediodía","inicio":12,"fin":14},{"nombre":"Tarde","inicio":14,"fin":16},{"nombre":"Media tarde","inicio":16,"fin":18},{"nombre":"Noche","inicio":18,"fin":20},{"nombre":"Última entrega","inicio":20,"fin":22}]',
   '["2026-12-25","2027-01-01"]', false)
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "ramo_distritos" ("nombre", "costo", "orden") VALUES
  ('Miraflores', 0, 1), ('Barranco', 0, 2), ('San Isidro', 0, 3), ('Surquillo', 0, 4),
  ('Surco', 10, 5), ('San Borja', 10, 6), ('Lince', 10, 7), ('Jesús María', 10, 8),
  ('Magdalena', 10, 9), ('Chorrillos', 12, 10), ('La Molina', 15, 11), ('San Miguel', 15, 12)
ON CONFLICT DO NOTHING;
