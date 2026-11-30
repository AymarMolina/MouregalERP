import 'dotenv/config';
import { eq, inArray } from 'drizzle-orm';
import type { RolRecetaLinea, Talla } from '@erp/shared';
import { createDb } from './client';
import { insumos, productoTallas, productos, recetaLineas } from './schema';

/**
 * RECETAS DE PRUEBA para los productos que no tienen receta, para poder probar
 * ventas, producción y consumo mientras la empresa carga las reales.
 * NO son recetas reales: se deducen del texto del producto.
 *
 * - Si la descripción dice cuántas flores lleva ("06 rosas rojas, 01 lirio
 *   blanco"), usa esas flores y cantidades. La de mayor cantidad queda como
 *   flor principal (y pasa a ser la flor principal del producto).
 * - Si no lo dice, pone la flor principal del producto con una cantidad según
 *   el precio.
 * - A los arreglos les suma papel coreano, cinta, follaje y tarjeta, y lo que
 *   mencione el texto: peluche, globo, chocolates, caja.
 * - Peluches, chocolates y demás complementos: 1 unidad del insumo parecido.
 * - Solo llena tallas SIN receta; nunca pisa una receta existente.
 *   S y L escalan las flores (×0.75 y ×1.5).
 *
 * Uso: pnpm --filter api recetas:prueba [--dry-run]
 */

interface Insumo {
  id: string;
  codigo: string;
  nombre: string;
  esFlor: boolean;
}

interface Linea {
  insumoId: string;
  cantidad: number;
  rol: RolRecetaLinea;
}

const norm = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Familias de flor que se reconocen en el texto, con su color por defecto. */
const FAMILIAS: { patron: string; base: string; color: string }[] = [
  { patron: 'rosas? ingles[a-z]*', base: 'rosa inglesa', color: 'rosada' },
  { patron: 'rosas?', base: 'rosa', color: 'roja' },
  { patron: 'lirios?', base: 'lirio', color: 'blanco' },
  { patron: 'girasol(?:es)?', base: 'girasol', color: '' },
  { patron: 'tulipan(?:es)?', base: 'tulipan', color: 'rosado' },
  { patron: 'gerberas?', base: 'gerbera', color: 'rosada' },
  { patron: 'clavel(?:es)?', base: 'clavel', color: 'blanco' },
  { patron: 'hortensias?', base: 'hortensia', color: 'azul' },
  { patron: 'astromelias?', base: 'astromelia', color: 'rosada' },
  { patron: 'lisianthus', base: 'lisianthus', color: 'lila' },
  { patron: 'margaritas?', base: 'margarita', color: 'blanca' },
  { patron: 'orquideas?', base: 'orquidea', color: 'morada' },
];

/** Raíz del color: "rojas" → "roj", "rosados" → "rosad", "pink" → "rosad". */
const COLORES: [RegExp, string][] = [
  [/\brojo?a?s?\b/, 'roj'],
  [/\brosad[oa]s?\b|\bpink\b/, 'rosad'],
  [/\bblanc[oa]s?\b|\bwhite\b/, 'blanc'],
  [/\bamarill[oa]s?\b/, 'amarill'],
  [/\blilas?\b/, 'lila'],
  [/\bmorad[oa]s?\b/, 'morad'],
  [/\bfucsias?\b/, 'fucsia'],
  [/\bnaranjas?\b/, 'naranja'],
];

/**
 * Complementos: palabra del texto → insumo (por inicio del nombre), con su
 * grupo. De cada grupo entra solo el primero que coincide (el más específico):
 * un peluche de policía no lleva además un osito.
 */
const COMPLEMENTOS: [RegExp, string, string][] = [
  [/patito|pollito/, 'peluche de patito', 'peluche'],
  [/policia/, 'peluche de policia 20', 'peluche'],
  [
    /peluche|osito|kitty|capibara|cinnamoroll|gatita|oveja/,
    'osito de peluche',
    'peluche',
  ],
  [/ferrero/, 'ferrero rocher', 'chocolate'],
  [/vizzio/, 'chocolate vizzio', 'chocolate'],
  [/sublime/, 'chocolate sublime', 'chocolate'],
  [/chocolate princesa/, 'chocolate princesa', 'chocolate'],
  [/chocolate|innato/, 'chocolate sublime', 'chocolate'],
  [/pringles/, 'pringles', 'snack'],
  [/coronita|vino|licor/, 'coronita', 'bebida'],
  [/collar/, 'collar de corazon', 'collar'],
  [/corona dorada|birrete/, 'birrete', 'adorno'],
  [/globo/, 'globo grande corazon', 'globo'],
];

/** Flores mencionadas en una descripción (sin cantidad). */
const MENCIONA_FLORES =
  /\brosas?\b|\blirios?\b|tulipan|gerbera|clavel|astromelia|hortensia|girasol/;

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL');
  const { db, sql } = createDb(url);
  try {
    const todos: Insumo[] = await db
      .select({
        id: insumos.id,
        codigo: insumos.codigo,
        nombre: insumos.nombre,
        esFlor: insumos.esFlor,
      })
      .from(insumos)
      .where(eq(insumos.activo, true));
    const porInicio = (inicio: string, soloFlor = false) =>
      todos.find(
        (i) => (!soloFlor || i.esFlor) && norm(i.nombre).startsWith(inicio),
      );
    const porCodigo = (c: string) => todos.find((i) => i.codigo === c);

    /** Insumo de flor para una familia y un texto de color. */
    const flor = (base: string, colorPorDefecto: string, texto: string) => {
      const candidatas = todos.filter(
        (i) => i.esFlor && norm(i.nombre).startsWith(base),
      );
      const raiz =
        COLORES.find(([re]) => re.test(texto))?.[1] ??
        COLORES.find(([re]) => re.test(colorPorDefecto))?.[1];
      // Preferir las de prueba (ROS-ROJ, LIR-BLA…), que ya tienen stock.
      const orden = (a: Insumo, b: Insumo) =>
        Number(a.codigo.startsWith('FLO-')) -
        Number(b.codigo.startsWith('FLO-'));
      return (
        (raiz
          ? candidatas
              .filter((i) => norm(i.nombre).includes(raiz))
              .sort(orden)[0]
          : undefined) ?? candidatas.sort(orden)[0]
      );
    };

    // Primero los insumos de prueba, que tienen stock: así los pedidos de
    // prueba se pueden crear. Los del Excel (stock 0) solo si esos no están.
    const papel =
      porCodigo('PAP-KRA') ?? porCodigo('INS-001') ?? porInicio('papel');
    const cinta =
      porCodigo('CIN-SAT') ?? porCodigo('INS-005') ?? porInicio('cinta');
    const tarjeta = porCodigo('TAR-DED') ?? porInicio('tarjeta');
    const eucalipto = porCodigo('EUC-VER');
    const follaje = eucalipto ?? porInicio('ruscus');
    // El eucalipto va en gramos; el ruscus, en tallos.
    const cantidadFollaje = eucalipto ? 30 : 3;
    const caja = porCodigo('CAJ-RED') ?? porInicio('caja / box');
    const osito = porCodigo('PEL-OSS');
    /** Insumo de un complemento; el osito usa el de prueba (con stock). */
    const insumoComplemento = (n: string) =>
      n === 'osito de peluche' && osito ? osito : porInicio(n);

    const lista = await db
      .select({
        id: productos.id,
        nombre: productos.nombre,
        descripcion: productos.descripcion,
        florPrincipalId: productos.florPrincipalId,
      })
      .from(productos)
      .where(eq(productos.activo, true));
    const tallas = await db
      .select({
        id: productoTallas.id,
        productoId: productoTallas.productoId,
        talla: productoTallas.talla,
        precio: productoTallas.precioBase,
      })
      .from(productoTallas)
      .where(eq(productoTallas.activo, true));
    const conReceta = new Set(
      (
        await db
          .selectDistinct({ id: recetaLineas.productoTallaId })
          .from(recetaLineas)
          .where(
            inArray(
              recetaLineas.productoTallaId,
              tallas.map((t) => t.id),
            ),
          )
      ).map((r) => r.id),
    );

    let creadas = 0;
    let productosTocados = 0;
    const sinReceta: string[] = [];
    for (const p of lista) {
      const pendientes = tallas.filter(
        (t) => t.productoId === p.id && !conReceta.has(t.id),
      );
      if (!pendientes.length) continue;
      const texto = norm(`${p.nombre} ${p.descripcion ?? ''}`);

      // Flores con cantidad en el texto: "06 rosas rojas".
      const flores = new Map<string, number>();
      for (const f of FAMILIAS) {
        const re = new RegExp(`(\\d+)\\s+${f.patron}([a-z ]{0,18})`, 'g');
        for (const m of texto.matchAll(re)) {
          const ins = flor(f.base, f.color, m[2]);
          if (!ins) continue;
          // El mismo dato repetido en la descripción no se suma.
          flores.set(ins.id, Math.max(flores.get(ins.id) ?? 0, Number(m[1])));
        }
      }
      // Complemento suelto: su NOMBRE es un complemento (peluche, chocolate…),
      // no es un ramo y su descripción no habla de flores. Así "Mi dulce
      // princesa" (rosas, claveles) sigue siendo un ramo y "Oveja Peluche
      // Girasol" es un peluche.
      const nombre = norm(p.nombre);
      const complemento = COMPLEMENTOS.find(([re]) => re.test(nombre));
      const esComplemento =
        !!complemento &&
        flores.size === 0 &&
        !/ramo|arreglo|bouquet|buchon/.test(nombre) &&
        !MENCIONA_FLORES.test(norm(p.descripcion ?? ''));
      const esArreglo = !esComplemento;
      /** Complementos que menciona el texto: uno por grupo. */
      const grupos = new Set<string>();
      const complementos: string[] = [];
      for (const [re, insumo, grupo] of COMPLEMENTOS) {
        if (grupos.has(grupo) || !re.test(texto)) continue;
        grupos.add(grupo);
        complementos.push(insumo);
      }

      const base: Linea[] = [];
      let principalId = p.florPrincipalId;
      if (esArreglo) {
        if (flores.size) {
          const ordenadas = [...flores].sort((a, b) => b[1] - a[1]);
          principalId = ordenadas[0][0];
          ordenadas.forEach(([id, n], i) =>
            base.push({
              insumoId: id,
              cantidad: n,
              rol: i === 0 ? 'flor_principal' : 'otro',
            }),
          );
        } else {
          const precio = Number(
            pendientes.find((t) => t.talla === 'M')?.precio ??
              pendientes[0].precio,
          );
          base.push({
            insumoId: p.florPrincipalId,
            cantidad: Math.max(3, Math.min(24, Math.round(precio / 12))),
            rol: 'flor_principal',
          });
        }
        if (follaje)
          base.push({
            insumoId: follaje.id,
            cantidad: cantidadFollaje,
            rol: 'otro',
          });
        if (papel) base.push({ insumoId: papel.id, cantidad: 2, rol: 'otro' });
        if (cinta) base.push({ insumoId: cinta.id, cantidad: 1, rol: 'otro' });
        for (const nombre of complementos) {
          const ins = insumoComplemento(nombre);
          if (ins) base.push({ insumoId: ins.id, cantidad: 1, rol: 'otro' });
        }
        if (caja && /\bbox\b|\bcaja\b/.test(texto))
          base.push({ insumoId: caja.id, cantidad: 1, rol: 'otro' });
        if (tarjeta)
          base.push({ insumoId: tarjeta.id, cantidad: 1, rol: 'otro' });
      } else {
        const ins = complemento ? insumoComplemento(complemento[1]) : undefined;
        if (ins) base.push({ insumoId: ins.id, cantidad: 1, rol: 'otro' });
      }

      // Sin líneas repetidas (receta_lineas es única por talla e insumo).
      const unicas = [...new Map(base.map((l) => [l.insumoId, l])).values()];
      if (!unicas.length) {
        sinReceta.push(p.nombre);
        continue;
      }

      const escala: Record<Talla, number> = { S: 0.75, M: 1, L: 1.5 };
      const resumen = unicas
        .map(
          (l) =>
            `${l.cantidad} ${todos.find((i) => i.id === l.insumoId)?.nombre}`,
        )
        .join(', ');
      if (dryRun) console.log(`  ${p.nombre}: ${resumen}`);
      else
        await db.transaction(async (tx) => {
          if (principalId !== p.florPrincipalId)
            await tx
              .update(productos)
              .set({ florPrincipalId: principalId, updatedAt: new Date() })
              .where(eq(productos.id, p.id));
          for (const t of pendientes) {
            const f = escala[t.talla];
            await tx.insert(recetaLineas).values(
              unicas.map((l) => ({
                productoTallaId: t.id,
                insumoId: l.insumoId,
                // Solo las flores escalan por talla; enteras y al menos 1.
                cantidad: String(
                  todos.find((i) => i.id === l.insumoId)?.esFlor
                    ? Math.max(1, Math.round(l.cantidad * f))
                    : l.cantidad,
                ),
                rol: l.rol,
              })),
            );
          }
        });
      creadas += pendientes.length;
      productosTocados++;
    }
    console.log(
      `${dryRun ? '[simulación] ' : ''}Recetas de prueba: ${productosTocados} productos, ${creadas} tallas.`,
    );
    if (sinReceta.length)
      console.log(
        `Sin insumo parecido, quedan sin receta: ${sinReceta.join(', ')}`,
      );
  } finally {
    await sql.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
