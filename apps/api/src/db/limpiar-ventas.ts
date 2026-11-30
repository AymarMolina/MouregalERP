import 'dotenv/config';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { createDb } from './client';

/**
 * BORRA las ventas de una base de PRUEBA para empezar de cero:
 *
 * - Pedidos con todo lo suyo: ítems, extras, cambios, consumos, consultas,
 *   historial, fotos del arreglo y evidencias de envío (también los archivos).
 * - Pagos y links de pago, cajas con sus movimientos y clientes (con sus fechas).
 * - Devuelve el stock: borra los movimientos de Kardex de esos pedidos
 *   (referencia 'pedido') y recalcula el saldo y el stock de cada insumo con
 *   los movimientos que quedan (apertura, compras, ajustes, merma de almacén).
 * - Reinicia el correlativo interno de pedidos.
 *
 * NO toca catálogo, recetas, insumos, usuarios, tarifario, compras ni proveedores.
 *
 * Sin `--confirmar` solo cuenta lo que borraría. Se niega con NODE_ENV=production.
 * Uso: pnpm --filter api ventas:limpiar [--confirmar]
 */

const CONTEOS: [string, string][] = [
  ['Pedidos', 'pedidos'],
  ['Ítems de pedido', 'pedido_items'],
  ['Pagos y links', 'pagos'],
  ['Cajas', 'cajas'],
  ['Movimientos de caja', 'caja_movimientos'],
  ['Clientes', 'clientes'],
  ['Fotos de arreglos', 'pedido_fotos'],
  ['Consultas a Producción', 'consultas_produccion'],
];

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production')
    throw new Error('No se limpia una base de producción.');
  const confirmar = process.argv.includes('--confirmar');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL');
  const { db, sql: conexion } = createDb(url);
  const fotosDir =
    process.env.FOTOS_DIR || join(process.cwd(), 'uploads', 'fotos');

  try {
    console.log(`Base: ${new URL(url).host}`);
    for (const [nombre, tabla] of CONTEOS) {
      const [r] = await db.execute<{ n: number }>(
        sql.raw(`select count(*)::int as n from "${tabla}"`),
      );
      console.log(`  ${nombre}: ${r.n}`);
    }
    const [k] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from kardex_movimientos where referencia_tipo = 'pedido'`,
    );
    console.log(
      `  Movimientos de Kardex de pedidos (se devuelven al stock): ${k.n}`,
    );

    if (!confirmar) {
      console.log('\nSimulación: no se borró nada. Para borrar: --confirmar');
      return;
    }

    // Archivos a borrar después (fotos del arreglo y evidencias de envío).
    const fotos = await db.execute<{ archivo: string }>(
      sql`select archivo from pedido_fotos where archivo <> ''`,
    );
    const evidencias = await db.execute<{ archivo: string }>(
      sql`select envio_evidencia as archivo from pedidos where envio_evidencia is not null`,
    );

    await db.transaction(async (tx) => {
      await tx.execute(
        sql`delete from kardex_movimientos where referencia_tipo = 'pedido'`,
      );
      await tx.execute(
        sql`delete from pedido_item_extras where pedido_item_id in (select id from pedido_items)`,
      );
      await tx.execute(
        sql`delete from pedido_item_cambios where pedido_item_id in (select id from pedido_items)`,
      );
      for (const tabla of [
        'pedido_consumos',
        'consultas_produccion',
        'pedido_historial_estado',
        'pedido_fotos',
        'pagos',
        'pedido_items',
        'pedidos',
        'caja_movimientos',
        'cajas',
        'cliente_fechas',
        'clientes',
      ])
        await tx.execute(sql.raw(`delete from "${tabla}"`));

      // Saldo corrido de cada movimiento y stock de cada insumo, con lo que quedó.
      await tx.execute(sql`
        update kardex_movimientos k
        set saldo_resultante = x.saldo
        from (
          select id, sum(entrada - salida) over (
            partition by insumo_id order by fecha, created_at, id
          ) as saldo
          from kardex_movimientos
        ) x
        where k.id = x.id`);
      await tx.execute(sql`
        update insumos i
        set stock_actual = coalesce(
          (select sum(entrada - salida) from kardex_movimientos k where k.insumo_id = i.id), 0),
          updated_at = now()`);
      await tx.execute(
        sql`select setval(pg_get_serial_sequence('pedidos', 'numero'), 1, false)`,
      );
    });

    let borrados = 0;
    for (const f of fotos)
      await unlink(join(fotosDir, f.archivo))
        .then(() => borrados++)
        .catch(() => undefined);
    for (const f of evidencias)
      await unlink(join(fotosDir, 'envios', f.archivo))
        .then(() => borrados++)
        .catch(() => undefined);

    console.log(
      `\nListo: ventas borradas y stock recalculado. Archivos de fotos borrados: ${borrados}.`,
    );
  } finally {
    await conexion.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
