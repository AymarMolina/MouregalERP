-- Reversa de 0021_indices_velocidad. Solo quita índices: no toca ningún dato.
DROP INDEX IF EXISTS "consultas_produccion_pedido_idx";
DROP INDEX IF EXISTS "pedido_consumos_item_idx";
DROP INDEX IF EXISTS "pedido_historial_pedido_idx";
DROP INDEX IF EXISTS "pedido_item_cambios_item_idx";
DROP INDEX IF EXISTS "pedido_item_extras_item_idx";
DROP INDEX IF EXISTS "pedido_items_pedido_idx";
DROP INDEX IF EXISTS "pedidos_cliente_idx";
DROP INDEX IF EXISTS "pedidos_created_idx";
DROP INDEX IF EXISTS "pagos_pedido_idx";
DROP INDEX IF EXISTS "pagos_pagado_idx";
DROP INDEX IF EXISTS "caja_movimientos_caja_idx";
DROP INDEX IF EXISTS "pago_evidencias_pago_idx";
DROP INDEX IF EXISTS "pedido_pausas_pedido_idx";
DROP INDEX IF EXISTS "reclamos_pedido_idx";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798077515780;
