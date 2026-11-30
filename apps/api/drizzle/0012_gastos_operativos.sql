CREATE TABLE IF NOT EXISTS "gastos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fecha" date NOT NULL,
	"periodo" text NOT NULL,
	"categoria" text NOT NULL,
	"descripcion" text,
	"beneficiario" text,
	"metodo" text,
	"monto" numeric(12, 2) NOT NULL,
	"comprobante" text,
	"comprobante_mime" text,
	"registrado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "gastos" ADD CONSTRAINT "gastos_registrado_por_usuarios_id_fk" FOREIGN KEY ("registrado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gastos_periodo_idx" ON "gastos" USING btree ("periodo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gastos_fecha_idx" ON "gastos" USING btree ("fecha");