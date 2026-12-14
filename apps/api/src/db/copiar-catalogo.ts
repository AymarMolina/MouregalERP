import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'dotenv';
import { readFileSync } from 'node:fs';
import postgres from 'postgres';

/**
 * Copia el CATÁLOGO y la configuración de la base de desarrollo (apps/api/.env)
 * a la de producción (apps/api/.env.produccion), sin ventas ni usuarios.
 *
 * Copia: insumos (con stock 0), productos, tallas, recetas, flores permitidas,
 * reglas de cambio, extras, distritos, tarifario de vehículos, configuración y
 * distritos del club, catálogo y reglas de ramos, ajustes y vínculos de Shopify,
 * configuración de facturación y correlativos de comprobantes (para no repetir
 * números ya usados en Nubefact).
 *
 * No copia: usuarios, proveedores, compras, Kardex, pedidos, pagos, cajas,
 * clientes, comprobantes, ramos vendidos, club, gastos ni registros.
 *
 * Reemplaza esas tablas en el destino (las migraciones siembran algunas). Se
 * niega si el destino ya tiene pedidos, ramos, suscripciones o movimientos de
 * Kardex: es para dejar lista una base nueva, no para pisar una en uso.
 *
 * Sin `--confirmar` solo cuenta. Uso: pnpm --filter api catalogo:copiar [--confirmar]
 */

/** En orden: primero lo que otras tablas referencian. */
const TABLAS = [
  'insumos',
  'productos',
  'producto_tallas',
  'receta_lineas',
  'producto_flores_permitidas',
  'reglas_cambio',
  'extras',
  'distritos',
  'costos_vehiculo',
  'club_configuracion',
  'club_distritos',
  'ramo_flores',
  'ramo_flor_colores',
  'ramo_envolturas',
  'ramo_envoltura_colores',
  'ramo_extras',
  'ramo_estilos',
  'ramo_reglas',
  'ramo_distritos',
  'shopify_config',
  'shopify_vinculos',
  'facturacion_config',
  'comprobante_correlativos',
];

const EN_USO = [
  'pedidos',
  'ramo_pedidos',
  'suscripciones',
  'kardex_movimientos',
];

function urlDe(archivo: string): string {
  const ruta = join(process.cwd(), archivo);
  if (!existsSync(ruta)) throw new Error(`Falta apps/api/${archivo}`);
  const url = parse(readFileSync(ruta)).DATABASE_URL;
  if (!url) throw new Error(`apps/api/${archivo} no tiene DATABASE_URL`);
  return url;
}

async function contar(
  db: postgres.Sql,
  tablas: string[],
): Promise<Record<string, number>> {
  const r: Record<string, number> = {};
  for (const t of tablas) {
    const [f] = await db<
      { n: number }[]
    >`select count(*)::int as n from ${db(t)}`;
    r[t] = f.n;
  }
  return r;
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production')
    throw new Error('No se corre dentro del servidor de producción.');
  const confirmar = process.argv.includes('--confirmar');
  const urlOrigen = urlDe('.env');
  const urlDestino = urlDe('.env.produccion');
  const hostOrigen = new URL(urlOrigen).host;
  const hostDestino = new URL(urlDestino).host;
  if (hostOrigen === hostDestino)
    throw new Error('El origen y el destino son la misma base.');

  const origen = postgres(urlOrigen, { max: 1, onnotice: () => undefined });
  const destino = postgres(urlDestino, { max: 1, onnotice: () => undefined });
  try {
    console.log(`Origen (desarrollo): ${hostOrigen}`);
    console.log(`Destino (producción): ${hostDestino}\n`);

    const usos = await contar(destino, EN_USO);
    const ocupado = Object.entries(usos).filter(([, n]) => n > 0);
    if (ocupado.length)
      throw new Error(
        `El destino ya está en uso (${ocupado.map(([t, n]) => `${t}: ${n}`).join(', ')}). No se copia.`,
      );

    const enOrigen = await contar(origen, TABLAS);
    const enDestino = await contar(destino, TABLAS);
    console.log('Tabla: filas en desarrollo → filas hoy en producción');
    for (const t of TABLAS)
      console.log(`  ${t}: ${enOrigen[t]} → ${enDestino[t]}`);

    if (!confirmar) {
      console.log('\nSimulación: no se copió nada. Para copiar: --confirmar');
      return;
    }

    const datos: Record<string, string> = {};
    for (const t of TABLAS) {
      const [f] = await origen<{ filas: unknown }[]>`
        select coalesce(json_agg(x), '[]'::json) as filas from ${origen(t)} x`;
      datos[t] = JSON.stringify(f.filas);
    }

    await destino.begin(async (tx) => {
      await tx.unsafe(
        `truncate ${TABLAS.map((t) => `"${t}"`).join(', ')} cascade`,
      );
      for (const t of TABLAS)
        await tx.unsafe(
          `insert into "${t}" select * from json_populate_recordset(null::"${t}", $1::text::json)`,
          [datos[t]],
        );
      await tx.unsafe(
        `update insumos set stock_actual = 0, updated_at = now()`,
      );
    });

    const final = await contar(destino, TABLAS);
    const distintas = TABLAS.filter((t) => final[t] !== enOrigen[t]);
    if (distintas.length)
      throw new Error(`No cuadra el conteo en: ${distintas.join(', ')}`);
    console.log(
      '\nListo: catálogo copiado y verificado. Insumos con stock 0. Sin usuarios: créalos con usuario:crear.',
    );
  } finally {
    await origen.end();
    await destino.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
