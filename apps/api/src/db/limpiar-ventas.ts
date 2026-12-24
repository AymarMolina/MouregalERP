import 'dotenv/config';
import { existsSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { config as cargarEnv } from 'dotenv';
import { sql } from 'drizzle-orm';
import { createDb } from './client';
import { BORRAR } from './tablas-ventas';

/**
 * Deja una base como recién instalada: BORRA todas las ventas y su movimiento, y
 * conserva el catálogo.
 *
 * Borra:
 * - Pedidos con todo lo suyo: ítems, extras, cambios, consumos, consultas,
 *   historial, fotos del arreglo, evidencias de envío, pausas, reclamos y
 *   compras de trabajadoras.
 * - Pagos y links de pago, cajas con sus movimientos y clientes (con sus
 *   fechas y su crédito) y fotos de los pagos.
 * - Comprobantes electrónicos guardados en el ERP (en Nubefact quedan; el
 *   correlativo NO se reinicia, para no chocar con números ya usados allí).
 * - Ramos personalizados con sus pagos e historial.
 * - Suscripciones del club con sus direcciones, pagos y entregas.
 * - Pedidos de Shopify y su registro de sincronización (el log de webhooks se
 *   queda: evita que un webhook repetido vuelva a crear un pedido).
 * - Gastos operativos.
 * - Movimientos de Kardex de ventas (pedido, ramo, club): el stock vuelve.
 *   Se recalcula el saldo y el stock con lo que queda (apertura, compras,
 *   ajustes, merma de almacén).
 * - Reinicia los correlativos de pedidos, ramos y suscripciones.
 *
 * NO toca usuarios, productos, tallas, recetas, insumos, reglas, extras,
 * distritos, tarifario, proveedores, compras, configuración del club, catálogo
 * de ramos, vínculos y ajustes de Shopify ni configuración de facturación.
 *
 * Sin `--confirmar` solo cuenta lo que borraría.
 * `--produccion` toma DATABASE_URL de apps/api/.env.produccion (no va a git).
 * Las fotos de una base remota viven en su servidor: no se borran desde aquí.
 *
 * Uso: pnpm --filter api ventas:limpiar [--produccion] [--confirmar]
 */

const TABLAS: [string, string][] = [
  ['Pedidos', 'pedidos'],
  ['Ítems de pedido', 'pedido_items'],
  ['Pagos y links', 'pagos'],
  ['Cajas', 'cajas'],
  ['Movimientos de caja', 'caja_movimientos'],
  ['Clientes', 'clientes'],
  ['Créditos de clientes', 'cliente_credito'],
  ['Reclamos', 'reclamos'],
  ['Fotos de pagos', 'pago_evidencias'],
  ['Comprobantes', 'comprobantes'],
  ['Ramos personalizados', 'ramo_pedidos'],
  ['Pagos de ramos', 'ramo_pagos'],
  ['Suscripciones del club', 'suscripciones'],
  ['Pagos del club', 'suscripcion_pagos'],
  ['Pedidos de Shopify', 'shopify_pedidos'],
  ['Gastos operativos', 'gastos'],
];

const KARDEX_VENTAS = sql`referencia_tipo in ('pedido', 'ramo', 'club')`;

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production')
    throw new Error('No se corre dentro del servidor de producción.');
  const confirmar = process.argv.includes('--confirmar');
  const produccion = process.argv.includes('--produccion');
  if (produccion) {
    const archivo = join(process.cwd(), '.env.produccion');
    if (!existsSync(archivo))
      throw new Error(
        'Falta apps/api/.env.produccion con la DATABASE_URL de producción.',
      );
    cargarEnv({ path: archivo, override: true });
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL');
  const { db, sql: conexion } = createDb(url);
  const fotosDir =
    process.env.FOTOS_DIR || join(process.cwd(), 'uploads', 'fotos');

  try {
    console.log(
      `Base: ${new URL(url).host}${produccion ? '  (PRODUCCIÓN)' : ''}\n`,
    );
    console.log('Se borra:');
    for (const [nombre, tabla] of TABLAS) {
      const [r] = await db.execute<{ n: number }>(
        sql.raw(`select count(*)::int as n from "${tabla}"`),
      );
      console.log(`  ${nombre}: ${r.n}`);
    }
    const kardex = await db.execute<{ tipo: string | null; n: number }>(
      sql`select referencia_tipo as tipo, count(*)::int as n
          from kardex_movimientos group by referencia_tipo order by 1`,
    );
    const ventas = kardex.filter((k) =>
      ['pedido', 'ramo', 'club'].includes(k.tipo ?? ''),
    );
    const quedan = kardex.filter((k) => !ventas.includes(k));
    console.log(
      `  Kardex de ventas (vuelve al stock): ${ventas.map((k) => `${k.tipo} ${k.n}`).join(', ') || '0'}`,
    );
    console.log('\nSe queda:');
    console.log(
      `  Kardex de inventario: ${quedan.map((k) => `${k.tipo ?? 'sin tipo'} ${k.n}`).join(', ') || '0'}`,
    );
    for (const [nombre, tabla] of [
      ['Usuarios', 'usuarios'],
      ['Productos', 'productos'],
      ['Líneas de receta', 'receta_lineas'],
      ['Insumos', 'insumos'],
      ['Órdenes de compra', 'ordenes_compra'],
    ]) {
      const [r] = await db.execute<{ n: number }>(
        sql.raw(`select count(*)::int as n from "${tabla}"`),
      );
      console.log(`  ${nombre}: ${r.n}`);
    }

    if (!confirmar) {
      console.log('\nSimulación: no se borró nada. Para borrar: --confirmar');
      return;
    }

    // Archivos a borrar después (solo en una base local: los de una remota
    // están en su servidor).
    const fotos = produccion
      ? []
      : await db.execute<{ archivo: string }>(
          sql`select archivo from pedido_fotos where archivo <> ''`,
        );
    const evidencias = produccion
      ? []
      : await db.execute<{ archivo: string }>(
          sql`select envio_evidencia as archivo from pedidos where envio_evidencia is not null`,
        );

    const fotosPagos = produccion
      ? []
      : await db.execute<{ archivo: string }>(
          sql`select archivo from pago_evidencias where archivo <> ''`,
        );

    await db.transaction(async (tx) => {
      await tx.execute(
        sql`delete from kardex_movimientos where ${KARDEX_VENTAS}`,
      );
      for (const tabla of BORRAR)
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
      for (const tabla of ['pedidos', 'ramo_pedidos', 'suscripciones'])
        await tx.execute(
          sql.raw(
            `select setval(pg_get_serial_sequence('${tabla}', 'numero'), 1, false)`,
          ),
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

    for (const f of fotosPagos)
      await unlink(join(fotosDir, 'pagos', f.archivo))
        .then(() => borrados++)
        .catch(() => undefined);

    console.log(
      `\nListo: ventas borradas y stock recalculado.${produccion ? '' : ` Archivos de fotos borrados: ${borrados}.`}`,
    );
  } finally {
    await conexion.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
