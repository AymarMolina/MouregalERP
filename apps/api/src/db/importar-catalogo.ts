import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { createDb } from './client';
import { insumos, productoTallas, productos } from './schema';

/**
 * Importa el catálogo de WhatsApp Business de Mouregal (118 ramos) como
 * productos del ERP: nombre, descripción, precio (una sola talla, M) y foto.
 *
 * - Las fotos están en `apps/web/public/productos/catalogo/<sku>.webp`
 *   (convertidas desde INFODEMOURGAL/Mouregal_fotos) y se sirven con la web.
 * - Es idempotente: un producto cuya `imagen_url` ya apunta a la foto de ese
 *   SKU se deja como está, para no pisar lo que se haya editado en Recetas.
 * - Si ya existe un producto con el mismo nombre (mismo slug), no se duplica:
 *   se informa y se deja como está.
 * - No crea recetas: cada ramo queda sin receta hasta que se cargue en
 *   Configuración → Recetas. Hasta entonces no se puede vender (el cotizador
 *   avisa "no tiene receta cargada").
 *
 * Uso: pnpm --filter api catalogo:importar [--dry-run]
 */

interface ProductoCatalogo {
  sku: string;
  nombre: string;
  descripcion: string | null;
  precio: number;
  precioRegular: number | null;
  categoria: string | null;
  categorias: string[];
  foto: string;
}

/** Flor principal según el texto: la primera palabra clave que aparece gana. */
const FLOR_POR_TEXTO: { patron: RegExp; codigo: string }[] = [
  { patron: /girasol/i, codigo: 'GIR-AMA' },
  { patron: /rosas?\s+(rosadas?|rosas?|pink)/i, codigo: 'ROS-ROS' },
  { patron: /rosas?\s+blancas?/i, codigo: 'ROS-BLA' },
  { patron: /rosas?\s+rojas?/i, codigo: 'ROS-ROJ' },
  { patron: /lirio|lilium/i, codigo: 'LIR-BLA' },
  { patron: /rosa/i, codigo: 'ROS-ROJ' },
];

export function slugDe(nombre: string): string {
  return nombre
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL');

  const catalogo = JSON.parse(
    readFileSync(join(__dirname, 'catalogo-whatsapp.json'), 'utf8'),
  ) as ProductoCatalogo[];

  const { db, sql } = createDb(url);
  try {
    const flores = await db
      .select({ id: insumos.id, codigo: insumos.codigo })
      .from(insumos)
      .where(and(eq(insumos.esFlor, true), eq(insumos.activo, true)));
    if (!flores.length)
      throw new Error(
        'No hay flores en el inventario. Carga los insumos antes de importar.',
      );
    const florPorCodigo = new Map(flores.map((f) => [f.codigo, f.id]));
    const florPorDefecto = florPorCodigo.get('ROS-ROJ') ?? flores[0].id;

    const existentes = await db
      .select({ slug: productos.slug, imagenUrl: productos.imagenUrl })
      .from(productos);
    const slugsEnBase = new Set(existentes.map((p) => p.slug));
    const slugs = new Set(slugsEnBase);
    const imagenes = new Set(existentes.map((p) => p.imagenUrl));

    let creados = 0;
    let omitidos = 0;
    const mismoNombre: string[] = [];
    for (const p of catalogo) {
      const imagenUrl = `/productos/catalogo/${p.sku.toLowerCase()}.webp`;
      if (imagenes.has(imagenUrl)) {
        omitidos++;
        continue;
      }
      const base = slugDe(p.nombre) || p.sku.toLowerCase();
      if (slugsEnBase.has(base)) {
        mismoNombre.push(`${p.sku} ${p.nombre}`);
        continue;
      }
      let slug = base;
      for (let n = 2; slugs.has(slug); n++) slug = `${base}-${n}`;
      slugs.add(slug);

      const texto = `${p.nombre} ${p.descripcion ?? ''}`;
      const codigo = FLOR_POR_TEXTO.find((f) => f.patron.test(texto))?.codigo;
      const florPrincipalId =
        (codigo && florPorCodigo.get(codigo)) || florPorDefecto;

      if (dryRun) {
        console.log(`${p.sku}  ${slug}  S/ ${p.precio}  flor=${codigo ?? '—'}`);
        creados++;
        continue;
      }

      await db.transaction(async (tx) => {
        const [nuevo] = await tx
          .insert(productos)
          .values({
            nombre: p.nombre,
            slug,
            descripcion: p.descripcion,
            florPrincipalId,
            // Muchos son cajas, globos o arreglos sin papel; se ajusta en Recetas.
            usaPapel: false,
            imagenUrl,
          })
          .returning({ id: productos.id });
        await tx.insert(productoTallas).values({
          productoId: nuevo.id,
          talla: 'M',
          precioBase: p.precio.toFixed(2),
        });
      });
      creados++;
    }

    console.log(
      `${dryRun ? '[simulación] ' : ''}Catálogo: ${creados} productos ${dryRun ? 'por crear' : 'creados'}, ${omitidos} ya estaban.`,
    );
    if (mismoNombre.length)
      console.log(
        `No se importaron porque ya existe un producto con ese nombre (${mismoNombre.length}):\n  ${mismoNombre.join('\n  ')}`,
      );
    if (creados && !dryRun)
      console.log(
        'Quedan sin receta: cárgala en Configuración → Recetas para poder venderlos.',
      );
  } finally {
    await sql.end();
  }
}

// Solo al ejecutarlo como script: importar-maestros.ts reutiliza slugDe().
if (require.main === module) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
