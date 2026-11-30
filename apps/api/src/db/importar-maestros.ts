import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import type { InsumoCategoria, UnidadBase } from '@erp/shared';
import { createDb } from './client';
import { insumos, productoTallas, productos } from './schema';
import { slugDe } from './importar-catalogo';

/**
 * Carga lo que trae INFODEMOURGAL/MORUEGAL_CATALOGOS.xlsx y aún no está en el ERP:
 *
 * 1. Maestro de flores e insumos (`maestro-insumos.json`, 147 filas con nombre):
 *    cada fila es un insumo con su código del Excel (FLO-001, INS-001…), stock 0
 *    y costo 0, porque el Excel todavía no trae precios de compra. Si ya existe un
 *    insumo con el mismo nombre (los de prueba: Rosa roja, Lirio blanco…), no se
 *    duplica.
 * 2. Productos nuevos del catálogo (`catalogo-excel.json`, 31): una talla (M) con
 *    su precio y sin receta, igual que la importación de WhatsApp. No se duplican
 *    nombres que ya existan.
 *
 * Quedan fuera las 4 bromelias sin nombre, las 4 flores "por clasificar", las
 * portadas de colección sin precio y los repetidos con otro nombre (ver CLAUDE.md).
 *
 * Uso: pnpm --filter api maestros:importar [--dry-run]
 */

interface FilaMaestro {
  codigo: string;
  familia: string;
  nombre: string;
}

interface ProductoExcel {
  codigo: string;
  nombre: string;
  descripcion: string | null;
  precio: number;
}

/** Insumos del Excel que ya existen en el ERP con otro nombre o código. */
const YA_EXISTEN: Record<string, string> = {
  'girasol amarillo': 'GIR-AMA',
  'gypsophila blanca': 'GYP-BLA',
  'papel celofan': 'PAP-CEL',
  'tarjeta de dedicatoria': 'TAR-DED',
};

const FAMILIAS_INSUMO: Record<
  string,
  { categoria: InsumoCategoria; unidad: UnidadBase }
> = {
  Papeles: { categoria: 'papel', unidad: 'hoja' },
  'Cintas y moños': { categoria: 'accesorio', unidad: 'und' },
  'Bases y espumas': { categoria: 'relleno', unidad: 'und' },
  Envoltorios: { categoria: 'accesorio', unidad: 'und' },
  Peluches: { categoria: 'peluche', unidad: 'und' },
  Chocolates: { categoria: 'accesorio', unidad: 'und' },
  Globos: { categoria: 'accesorio', unidad: 'und' },
  Tarjetas: { categoria: 'accesorio', unidad: 'und' },
  Complementos: { categoria: 'accesorio', unidad: 'und' },
};

/** Categoría, unidad base y marcas de un insumo según su familia del Excel. */
export function clasificar(fila: FilaMaestro): {
  categoria: InsumoCategoria;
  unidadBase: UnidadBase;
  esFlor: boolean;
  esCaja: boolean;
} {
  const n = normalizar(fila.nombre);
  if (fila.codigo.startsWith('FLO-')) {
    const follaje = fila.familia === 'Follajes y rellenos';
    return {
      categoria: follaje ? 'follaje' : 'flor',
      unidadBase: 'tallo',
      esFlor: !follaje,
      esCaja: false,
    };
  }
  const base = FAMILIAS_INSUMO[fila.familia] ?? {
    categoria: 'accesorio' as const,
    unidad: 'und' as const,
  };
  // El celofán y la cinta se cortan por metro.
  const porMetro = n.startsWith('papel celofan') || n === 'cinta';
  return {
    categoria: base.categoria,
    unidadBase: porMetro ? 'm' : base.unidad,
    esFlor: false,
    // Caja: el pedido que la lleve sale en carro.
    esCaja: n.startsWith('caja'),
  };
}

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Flor principal según el texto del producto; la primera que coincide gana. */
const FLOR_POR_TEXTO: { patron: RegExp; codigo: string }[] = [
  { patron: /girasol|golden sun/i, codigo: 'GIR-AMA' },
  { patron: /rosas?\s+(rosadas?|pink)/i, codigo: 'ROS-ROS' },
  { patron: /rosa/i, codigo: 'ROS-ROJ' },
];

function leer<T>(archivo: string): T {
  return JSON.parse(readFileSync(join(__dirname, archivo), 'utf8')) as T;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL');
  const maestro = leer<FilaMaestro[]>('maestro-insumos.json');
  const catalogo = leer<ProductoExcel[]>('catalogo-excel.json');

  const { db, sql } = createDb(url);
  try {
    // 1. Insumos
    const existentes = await db
      .select({ codigo: insumos.codigo, nombre: insumos.nombre })
      .from(insumos);
    const codigos = new Set(existentes.map((i) => i.codigo));
    const porNombre = new Map(
      existentes.map((i) => [normalizar(i.nombre), i.codigo]),
    );

    let creados = 0;
    const yaEstaban: string[] = [];
    for (const fila of maestro) {
      const n = normalizar(fila.nombre);
      const existente =
        porNombre.get(n) ??
        (YA_EXISTEN[n] && codigos.has(YA_EXISTEN[n]) ? YA_EXISTEN[n] : null);
      if (codigos.has(fila.codigo) || existente) {
        if (existente && !codigos.has(fila.codigo))
          yaEstaban.push(`${fila.codigo} ${fila.nombre} → ${existente}`);
        continue;
      }
      const c = clasificar(fila);
      if (!dryRun)
        await db.insert(insumos).values({
          codigo: fila.codigo,
          nombre: fila.nombre,
          categoria: c.categoria,
          unidadBase: c.unidadBase,
          esFlor: c.esFlor,
          esCaja: c.esCaja,
        });
      codigos.add(fila.codigo);
      porNombre.set(n, fila.codigo);
      creados++;
    }
    console.log(
      `${dryRun ? '[simulación] ' : ''}Insumos: ${creados} ${dryRun ? 'por crear' : 'creados'}.`,
    );
    if (yaEstaban.length)
      console.log(
        `Ya existían con otro código (${yaEstaban.length}), no se duplican:\n  ${yaEstaban.join('\n  ')}`,
      );

    // 2. Productos
    const flores = await db
      .select({ id: insumos.id, codigo: insumos.codigo })
      .from(insumos)
      .where(and(eq(insumos.esFlor, true), eq(insumos.activo, true)));
    const florPorCodigo = new Map(flores.map((f) => [f.codigo, f.id]));
    const florPorDefecto = florPorCodigo.get('ROS-ROJ') ?? flores[0]?.id;
    if (!florPorDefecto && !dryRun)
      throw new Error('No hay flores en el inventario.');

    const slugs = new Set(
      (await db.select({ slug: productos.slug }).from(productos)).map(
        (p) => p.slug,
      ),
    );
    let productosCreados = 0;
    const repetidos: string[] = [];
    for (const p of catalogo) {
      const slug = slugDe(p.nombre) || p.codigo.toLowerCase();
      if (slugs.has(slug)) {
        repetidos.push(`${p.codigo} ${p.nombre}`);
        continue;
      }
      slugs.add(slug);
      const texto = `${p.nombre} ${p.descripcion ?? ''}`;
      const codigo = FLOR_POR_TEXTO.find((f) => f.patron.test(texto))?.codigo;
      const florPrincipalId =
        (codigo && florPorCodigo.get(codigo)) || florPorDefecto!;
      if (dryRun) {
        console.log(`  ${p.codigo}  ${slug}  S/ ${p.precio}`);
      } else {
        await db.transaction(async (tx) => {
          const [nuevo] = await tx
            .insert(productos)
            .values({
              nombre: p.nombre,
              slug,
              descripcion: p.descripcion,
              florPrincipalId,
              usaPapel: false,
            })
            .returning({ id: productos.id });
          await tx.insert(productoTallas).values({
            productoId: nuevo.id,
            talla: 'M',
            precioBase: p.precio.toFixed(2),
          });
        });
      }
      productosCreados++;
    }
    console.log(
      `${dryRun ? '[simulación] ' : ''}Productos: ${productosCreados} ${dryRun ? 'por crear' : 'creados'}, sin receta ni foto.`,
    );
    if (repetidos.length)
      console.log(
        `Ya existían (${repetidos.length}):\n  ${repetidos.join('\n  ')}`,
      );
  } finally {
    await sql.end();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
