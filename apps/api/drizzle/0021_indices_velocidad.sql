CREATE INDEX IF NOT EXISTS "consultas_produccion_pedido_idx" ON "consultas_produccion" USING btree ("pedido_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pedido_consumos_item_idx" ON "pedido_consumos" USING btree ("pedido_item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pedido_historial_pedido_idx" ON "pedido_historial_estado" USING btree ("pedido_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pedido_item_cambios_item_idx" ON "pedido_item_cambios" USING btree ("pedido_item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pedido_item_extras_item_idx" ON "pedido_item_extras" USING btree ("pedido_item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pedido_items_pedido_idx" ON "pedido_items" USING btree ("pedido_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pedidos_cliente_idx" ON "pedidos" USING btree ("cliente_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pedidos_created_idx" ON "pedidos" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pagos_pedido_idx" ON "pagos" USING btree ("pedido_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pagos_pagado_idx" ON "pagos" USING btree ("pagado_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "caja_movimientos_caja_idx" ON "caja_movimientos" USING btree ("caja_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pago_evidencias_pago_idx" ON "pago_evidencias" USING btree ("pago_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pedido_pausas_pedido_idx" ON "pedido_pausas" USING btree ("pedido_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reclamos_pedido_idx" ON "reclamos" USING btree ("pedido_id");