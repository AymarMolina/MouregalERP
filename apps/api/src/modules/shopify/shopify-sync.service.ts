import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  TIPOS_PERECIBLES_DEFECTO,
  WEBHOOKS_SHOPIFY,
  normalizarNombreProducto,
  normalizarSku,
  skuErp,
  skusCandidatos,
  tallaDeVariante,
  unidadesArmables,
  type ConfigShopifyInput,
  type MotivoSaltoStock,
} from '@erp/shared';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { DB } from '../../db/db.module';
import type { Db } from '../../db/client';
import {
  insumos,
  productos,
  productoTallas,
  recetaLineas,
  shopifyConfig,
  shopifySyncLog,
  shopifyVinculos,
} from '../../db/schema';
import { DisponibilidadService } from '../pedidos/disponibilidad.service';
import {
  ShopifyClient,
  type ResultadoShopify,
  type VarianteShopify,
} from './shopify.client';

export interface TallaErp {
  productoTallaId: string;
  productoId: string;
  producto: string;
  talla: string;
  precio: number;
  activo: boolean;
  conReceta: boolean;
  skus: string[];
  /** SKU que se escribe en Shopify (null si el producto no tiene foto del catálogo). */
  skuErp: string | null;
}

/** Lo que se publicaría de una talla vinculada: unidades armables o por qué se salta. */
export interface EstadoStock {
  cantidad: number;
  salto: MotivoSaltoStock | null;
}

/** Espera tras el último cambio antes de publicar (agrupa ráfagas de ventas). */
const ESPERA_SYNC_MS = 5_000;

/**
 * ERP → Shopify: vínculos por SKU, unidades que se pueden armar (stock −
 * reservado, según la receta) y precios. Solo se envía lo que cambió, salvo
 * en la reconciliación forzada. Todo queda en shopify_sync_log.
 */
@Injectable()
export class ShopifySyncService implements OnModuleDestroy {
  private readonly log = new Logger('ShopifySync');
  private temporizador: NodeJS.Timeout | null = null;
  private cola: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly shopify: ShopifyClient,
    private readonly disponibilidad: DisponibilidadService,
  ) {}

  onModuleDestroy() {
    if (this.temporizador) clearTimeout(this.temporizador);
  }

  // ---------- Registro ----------

  async registrar(e: {
    tipo: string;
    descripcion: string;
    referencia?: string | null;
    solicitud?: unknown;
    respuesta?: unknown;
    ok: boolean;
    error?: string | null;
  }): Promise<void> {
    await this.db.insert(shopifySyncLog).values({
      tipo: e.tipo,
      descripcion: e.descripcion,
      referencia: e.referencia ?? null,
      solicitud: (e.solicitud ?? null) as object,
      respuesta: (e.respuesta ?? null) as object,
      ok: e.ok,
      error: e.error ?? null,
    });
  }

  registro(limite = 200) {
    return this.db
      .select()
      .from(shopifySyncLog)
      .orderBy(desc(shopifySyncLog.createdAt))
      .limit(limite);
  }

  // ---------- Configuración ----------

  async config() {
    const [c] = await this.db.select().from(shopifyConfig).limit(1);
    return (
      c ?? {
        id: 1,
        sincronizarStock: false,
        sincronizarPrecios: false,
        topeStock: 20,
        tiposPerecibles: TIPOS_PERECIBLES_DEFECTO,
        envioGratisDesde: '220' as string | null,
        tarifaShalom: '5',
        tarifaFueraCobertura: false,
        updatedAt: new Date(),
      }
    );
  }

  async guardarConfig(input: ConfigShopifyInput) {
    const { envioGratisDesde, tarifaShalom, ...resto } = input;
    const valores = {
      ...resto,
      ...(envioGratisDesde !== undefined
        ? {
            envioGratisDesde:
              envioGratisDesde === null ? null : String(envioGratisDesde),
          }
        : {}),
      ...(tarifaShalom !== undefined
        ? { tarifaShalom: String(tarifaShalom) }
        : {}),
      updatedAt: new Date(),
    };
    await this.db
      .insert(shopifyConfig)
      .values({ id: 1, ...valores })
      .onConflictDoUpdate({ target: shopifyConfig.id, set: valores });
    this.solicitar();
    return this.config();
  }

  // ---------- Vínculos ----------

  async tallasErp(): Promise<TallaErp[]> {
    const [filas, conReceta] = await Promise.all([
      this.db
        .select({
          productoTallaId: productoTallas.id,
          productoId: productos.id,
          producto: productos.nombre,
          talla: productoTallas.talla,
          precio: productoTallas.precioBase,
          activo: productoTallas.activo,
          productoActivo: productos.activo,
          imagenUrl: productos.imagenUrl,
        })
        .from(productoTallas)
        .innerJoin(productos, eq(productos.id, productoTallas.productoId))
        .orderBy(productos.nombre, productoTallas.talla),
      this.db
        .selectDistinct({ id: recetaLineas.productoTallaId })
        .from(recetaLineas),
    ]);
    const tallasPorProducto = new Map<string, number>();
    for (const f of filas)
      if (f.activo)
        tallasPorProducto.set(
          f.productoId,
          (tallasPorProducto.get(f.productoId) ?? 0) + 1,
        );
    const receta = new Set(conReceta.map((r) => r.id));
    return filas.map((f) => ({
      skuErp: skuErp({
        imagenUrl: f.imagenUrl,
        talla: f.talla,
        unicaTalla: (tallasPorProducto.get(f.productoId) ?? 0) <= 1,
      }),
      productoTallaId: f.productoTallaId,
      productoId: f.productoId,
      producto: f.producto,
      talla: f.talla,
      precio: Number(f.precio),
      activo: f.activo && f.productoActivo,
      conReceta: receta.has(f.productoTallaId),
      skus: skusCandidatos({
        imagenUrl: f.imagenUrl,
        talla: f.talla,
        unicaTalla: (tallasPorProducto.get(f.productoId) ?? 0) <= 1,
      }),
    }));
  }

  vinculos() {
    return this.db
      .select()
      .from(shopifyVinculos)
      .orderBy(shopifyVinculos.titulo);
  }

  /** Lo que ve la pantalla "Vincular con Shopify". */
  async panelVinculos() {
    const [variantes, tallas, vinculos, config] = await Promise.all([
      this.shopify.listarVariantes(),
      this.tallasErp(),
      this.vinculos(),
      this.config(),
    ]);
    const stock = await this.estadoStock(config.topeStock);
    const porVariante = new Map(vinculos.map((v) => [v.shopifyVariantId, v]));
    const porTalla = new Map(vinculos.map((v) => [v.productoTallaId, v]));
    const tallaPorSku = this.indiceSkus(tallas);
    const tallaPorId = new Map(tallas.map((t) => [t.productoTallaId, t]));
    return {
      variantes: variantes.map((v) => {
        const vinculo = porVariante.get(v.id);
        const sugerida = vinculo ? null : tallaPorSku.get(normalizarSku(v.sku));
        return {
          ...v,
          vinculo: vinculo
            ? {
                id: vinculo.id,
                ...tallaPorId.get(vinculo.productoTallaId),
                ultimoStock: vinculo.ultimoStock,
                stockErp: stock.get(vinculo.productoTallaId)?.cantidad ?? 0,
                saltoStock: stock.get(vinculo.productoTallaId)?.salto ?? null,
              }
            : null,
          sugerida:
            sugerida && !porTalla.has(sugerida.productoTallaId)
              ? sugerida
              : null,
        };
      }),
      tallas: tallas.map((t) => ({
        ...t,
        vinculada: porTalla.has(t.productoTallaId),
      })),
    };
  }

  private indiceSkus(tallas: TallaErp[]) {
    const m = new Map<string, TallaErp>();
    for (const t of tallas) for (const s of t.skus) if (!m.has(s)) m.set(s, t);
    return m;
  }

  private async guardarVinculo(talla: TallaErp, v: VarianteShopify) {
    const valores = {
      productoTallaId: talla.productoTallaId,
      shopifyProductId: v.productId,
      shopifyVariantId: v.id,
      inventoryItemId: v.inventoryItemId,
      sku: v.sku,
      titulo: `${v.productoTitulo} · ${v.titulo}`,
      // Al vincular no se envía precio: solo los cambios que vengan después.
      ultimoPrecioErp: String(talla.precio),
      ultimoStock: null,
      updatedAt: new Date(),
    };
    await this.db.transaction(async (tx) => {
      // Una variante y una talla solo pueden estar en un vínculo.
      await tx
        .delete(shopifyVinculos)
        .where(eq(shopifyVinculos.shopifyVariantId, v.id));
      await tx.insert(shopifyVinculos).values(valores).onConflictDoUpdate({
        target: shopifyVinculos.productoTallaId,
        set: valores,
      });
    });
  }

  async vincular(productoTallaId: string, variantId: string) {
    const [tallas, v] = await Promise.all([
      this.tallasErp(),
      this.shopify.variante(variantId),
    ]);
    const talla = tallas.find((t) => t.productoTallaId === productoTallaId);
    if (!talla) throw new NotFoundException('Producto del ERP no encontrado');
    if (!v) throw new NotFoundException('La variante no existe en Shopify');
    await this.guardarVinculo(talla, v);
    await this.registrar({
      tipo: 'productos',
      descripcion: `Vinculado ${talla.producto} ${talla.talla} ↔ ${v.productoTitulo} · ${v.titulo}`,
      referencia: v.id,
      ok: true,
    });
    this.solicitar();
    return { ok: true };
  }

  /** Prueba token, tienda y ubicación; si falla, deja la respuesta en el Registro. */
  async probarConexion() {
    const r = await this.shopify.probarConexion();
    if (r.error)
      await this.registrar({
        tipo: 'conexion',
        descripcion: r.token
          ? 'Prueba de conexión: token OK, revisar la ubicación'
          : 'Prueba de conexión: Shopify no entregó el token',
        solicitud: r.tokenRespuesta
          ? {
              metodo: 'POST',
              url: r.tokenRespuesta.url,
              contentType: 'application/x-www-form-urlencoded',
              cuerpo: `grant_type=client_credentials&client_id=${r.tokenRespuesta.clientId}&client_secret=***`,
            }
          : null,
        respuesta: r.tokenRespuesta
          ? {
              http: r.tokenRespuesta.http,
              cuerpo: r.tokenRespuesta.cuerpo,
              secreto: r.secreto,
            }
          : { secreto: r.secreto },
        ok: false,
        error: r.error,
      });
    return r;
  }

  /** Webhooks que necesita el ERP, cada uno con su URL en `base`. */
  webhooksEsperados(base: string) {
    return Object.entries(WEBHOOKS_SHOPIFY).map(([ruta, topic]) => ({
      ruta,
      topic: topic.replace('/', '_').toUpperCase(), // orders/create → ORDERS_CREATE
      uri: `${base.replace(/\/$/, '')}/api/webhooks/shopify/${ruta}`,
    }));
  }

  /** Lo que hay en Shopify frente a lo que hace falta. */
  async panelWebhooks(base: string) {
    const existentes = await this.shopify.listarWebhooks();
    const esperados = this.webhooksEsperados(base).map((e) => ({
      ...e,
      registrado: existentes.some(
        (w) => w.topic === e.topic && w.uri === e.uri,
      ),
    }));
    return {
      base,
      esperados,
      existentes: existentes.map((w) => ({
        ...w,
        delErp: esperados.some((e) => e.topic === w.topic && e.uri === w.uri),
      })),
    };
  }

  /** Crea los que faltan (sin duplicar) y devuelve el panel actualizado. */
  async registrarWebhooks(base: string) {
    const existentes = await this.shopify.listarWebhooks();
    const creados: string[] = [];
    const errores: string[] = [];
    for (const e of this.webhooksEsperados(base)) {
      if (existentes.some((w) => w.topic === e.topic && w.uri === e.uri))
        continue;
      const r = await this.shopify.crearWebhook(e.topic, e.uri);
      await this.registrar({
        tipo: 'webhook',
        descripcion: `Registrar webhook ${e.topic} → ${e.uri}`,
        solicitud: r.solicitud,
        respuesta: r.respuesta,
        ok: r.ok,
        error: r.error ?? null,
      });
      if (r.ok) creados.push(e.topic);
      else errores.push(`${e.topic}: ${r.error}`);
    }
    return { creados, errores, ...(await this.panelWebhooks(base)) };
  }

  async borrarWebhook(id: string, base: string) {
    const r = await this.shopify.borrarWebhook(id);
    await this.registrar({
      tipo: 'webhook',
      descripcion: `Borrar webhook ${id}`,
      solicitud: r.solicitud,
      respuesta: r.respuesta,
      ok: r.ok,
      error: r.error ?? null,
    });
    if (!r.ok) throw new BadRequestException(r.error ?? 'Shopify no lo borró');
    return this.panelWebhooks(base);
  }

  async desvincular(id: string) {
    const [b] = await this.db
      .delete(shopifyVinculos)
      .where(eq(shopifyVinculos.id, id))
      .returning();
    if (!b) throw new NotFoundException('Vínculo no encontrado');
    await this.registrar({
      tipo: 'productos',
      descripcion: `Desvinculado ${b.titulo}`,
      referencia: b.shopifyVariantId,
      ok: true,
    });
    return { ok: true };
  }

  /** Vincula toda variante cuyo SKU calce con una talla del ERP aún sin vínculo. */
  async autoVincular() {
    const [variantes, tallas, vinculos] = await Promise.all([
      this.shopify.listarVariantes(),
      this.tallasErp(),
      this.vinculos(),
    ]);
    const varianteVinculada = new Set(vinculos.map((v) => v.shopifyVariantId));
    const tallaVinculada = new Set(vinculos.map((v) => v.productoTallaId));
    const tallaPorSku = this.indiceSkus(tallas);
    const vinculadas: string[] = [];
    const sinCalzar: { id: string; sku: string | null; titulo: string }[] = [];
    for (const v of variantes) {
      if (varianteVinculada.has(v.id)) continue;
      const t = tallaPorSku.get(normalizarSku(v.sku));
      if (!t || tallaVinculada.has(t.productoTallaId)) {
        sinCalzar.push({
          id: v.id,
          sku: v.sku,
          titulo: `${v.productoTitulo} · ${v.titulo}`,
        });
        continue;
      }
      await this.guardarVinculo(t, v);
      tallaVinculada.add(t.productoTallaId);
      vinculadas.push(`${v.sku} → ${t.producto} ${t.talla}`);
    }
    await this.registrar({
      tipo: 'productos',
      descripcion: `Auto-vincular por SKU: ${vinculadas.length} vinculadas, ${sinCalzar.length} sin calzar`,
      respuesta: { vinculadas, sinCalzar },
      ok: true,
    });
    if (vinculadas.length) this.solicitar();
    return { vinculadas, sinCalzar };
  }

  /**
   * Vista previa de "Auto-vincular por nombre": para cada variante sin vínculo
   * y sin SKU, busca un producto del ERP con el mismo nombre normalizado y la
   * talla del título ("Default Title" = M). No guarda nada.
   */
  async propuestaPorNombre() {
    const [variantes, tallas, vinculos] = await Promise.all([
      this.shopify.listarVariantes(),
      this.tallasErp(),
      this.vinculos(),
    ]);
    const varianteVinculada = new Set(vinculos.map((v) => v.shopifyVariantId));
    const tallaVinculada = new Set(vinculos.map((v) => v.productoTallaId));
    // Nombre normalizado → productos del ERP (puede haber repetidos).
    const porNombre = new Map<string, Map<string, TallaErp[]>>();
    for (const t of tallas) {
      if (!t.activo) continue;
      const n = normalizarNombreProducto(t.producto);
      const productosDe = porNombre.get(n) ?? new Map<string, TallaErp[]>();
      productosDe.set(t.productoId, [
        ...(productosDe.get(t.productoId) ?? []),
        t,
      ]);
      porNombre.set(n, productosDe);
    }
    const pares: {
      variantId: string;
      variante: string;
      productoTallaId: string;
      erp: string;
    }[] = [];
    const sinPareja: { variantId: string; variante: string; motivo: string }[] =
      [];
    const usadas = new Set<string>();
    for (const v of variantes) {
      if (varianteVinculada.has(v.id) || normalizarSku(v.sku)) continue;
      const variante = `${v.productoTitulo} · ${v.titulo}`;
      const productosDe = porNombre.get(
        normalizarNombreProducto(v.productoTitulo),
      );
      if (!productosDe) {
        sinPareja.push({
          variantId: v.id,
          variante,
          motivo: 'No hay un producto del ERP con ese nombre',
        });
        continue;
      }
      if (productosDe.size > 1) {
        sinPareja.push({
          variantId: v.id,
          variante,
          motivo: 'Hay varios productos del ERP con ese nombre',
        });
        continue;
      }
      const tallasDe = [...productosDe.values()][0];
      const talla = tallaDeVariante(
        v.titulo,
        tallasDe.map((t) => t.talla),
      );
      const t = tallasDe.find((x) => x.talla === talla);
      if (!t) {
        sinPareja.push({
          variantId: v.id,
          variante,
          motivo: `El ERP no tiene la talla «${v.titulo}» (tiene ${tallasDe.map((x) => x.talla).join(', ')})`,
        });
        continue;
      }
      if (
        tallaVinculada.has(t.productoTallaId) ||
        usadas.has(t.productoTallaId)
      ) {
        sinPareja.push({
          variantId: v.id,
          variante,
          motivo: `${t.producto} ${t.talla} ya está vinculado a otra variante`,
        });
        continue;
      }
      usadas.add(t.productoTallaId);
      pares.push({
        variantId: v.id,
        variante,
        productoTallaId: t.productoTallaId,
        erp: `${t.producto} ${t.talla}`,
      });
    }
    return { pares, sinPareja };
  }

  /** Guarda los vínculos confirmados en la vista previa. */
  async confirmarVinculos(
    pares: { productoTallaId: string; variantId: string }[],
  ) {
    const [variantes, tallas] = await Promise.all([
      this.shopify.listarVariantes(),
      this.tallasErp(),
    ]);
    const varPorId = new Map(variantes.map((v) => [v.id, v]));
    const tallaPorId = new Map(tallas.map((t) => [t.productoTallaId, t]));
    const vinculadas: string[] = [];
    const errores: string[] = [];
    for (const p of pares) {
      const v = varPorId.get(p.variantId);
      const t = tallaPorId.get(p.productoTallaId);
      if (!v || !t) {
        errores.push(`${p.variantId}: ya no existe en Shopify o en el ERP`);
        continue;
      }
      await this.guardarVinculo(t, v);
      vinculadas.push(
        `${v.productoTitulo} · ${v.titulo} → ${t.producto} ${t.talla}`,
      );
    }
    await this.registrar({
      tipo: 'productos',
      descripcion: `Auto-vincular por nombre: ${vinculadas.length} vinculadas${errores.length ? `, ${errores.length} con error` : ''}`,
      respuesta: { vinculadas, errores },
      ok: !errores.length,
      error: errores.join('; ') || null,
    });
    if (vinculadas.length) this.solicitar();
    return { vinculadas, errores };
  }

  /** Vínculos cuya variante no tiene SKU en Shopify y el SKU del ERP que se escribiría. */
  async propuestaSkus() {
    const [variantes, tallas, vinculos] = await Promise.all([
      this.shopify.listarVariantes(),
      this.tallasErp(),
      this.vinculos(),
    ]);
    const varPorId = new Map(variantes.map((v) => [v.id, v]));
    const tallaPorId = new Map(tallas.map((t) => [t.productoTallaId, t]));
    const usados = new Set(
      variantes.map((v) => normalizarSku(v.sku)).filter(Boolean),
    );
    const cambios: { vinculoId: string; variante: string; sku: string }[] = [];
    const sinSku: { vinculoId: string; variante: string; motivo: string }[] =
      [];
    for (const b of vinculos) {
      const v = varPorId.get(b.shopifyVariantId);
      if (!v || normalizarSku(v.sku)) continue;
      const t = tallaPorId.get(b.productoTallaId);
      const variante = `${v.productoTitulo} · ${v.titulo}`;
      if (!t?.skuErp) {
        sinSku.push({
          vinculoId: b.id,
          variante,
          motivo:
            'El producto del ERP no tiene foto del catálogo (de ahí sale el SKU)',
        });
        continue;
      }
      if (usados.has(normalizarSku(t.skuErp))) {
        sinSku.push({
          vinculoId: b.id,
          variante,
          motivo: `El SKU ${t.skuErp} ya lo usa otra variante`,
        });
        continue;
      }
      usados.add(normalizarSku(t.skuErp));
      cambios.push({ vinculoId: b.id, variante, sku: t.skuErp });
    }
    return { cambios, sinSku };
  }

  /** Escribe en Shopify el SKU del ERP (solo el SKU) de los vínculos elegidos. */
  async escribirSkus(vinculoIds: string[]) {
    const { cambios } = await this.propuestaSkus();
    const elegidos = cambios.filter((c) => vinculoIds.includes(c.vinculoId));
    const vinculos = await this.vinculos();
    const porId = new Map(vinculos.map((v) => [v.id, v]));
    const porProducto = new Map<
      string,
      { v: (typeof vinculos)[number]; c: (typeof elegidos)[number] }[]
    >();
    for (const c of elegidos) {
      const v = porId.get(c.vinculoId)!;
      porProducto.set(v.shopifyProductId, [
        ...(porProducto.get(v.shopifyProductId) ?? []),
        { v, c },
      ]);
    }
    const escritos: string[] = [];
    const errores: string[] = [];
    for (const [productId, lote] of porProducto) {
      const r = await this.shopify.escribirSkus(
        productId,
        lote.map((x) => ({ id: x.v.shopifyVariantId, sku: x.c.sku })),
      );
      await this.registrar({
        tipo: 'sku',
        descripcion: `SKU en Shopify: ${lote.map((x) => `${x.c.variante} → ${x.c.sku}`).join(', ')}`,
        referencia: productId,
        solicitud: r.solicitud,
        respuesta: r.respuesta,
        ok: r.ok,
        error: r.error ?? null,
      });
      if (!r.ok) {
        errores.push(`${lote[0].c.variante}: ${r.error}`);
        continue;
      }
      for (const x of lote) {
        await this.db
          .update(shopifyVinculos)
          .set({ sku: x.c.sku, updatedAt: new Date() })
          .where(eq(shopifyVinculos.id, x.v.id));
        escritos.push(`${x.c.variante} → ${x.c.sku}`);
      }
    }
    return { escritos, errores };
  }

  /**
   * Lo que haría "Sincronizar ahora": cuántas variantes quedarían en 0,
   * cuántas cambian, cuántas siguen igual y cuántas se saltan (sin receta o
   * con insumos sin cargar). No envía nada.
   */
  async resumenSincronizacion() {
    const [config, vinculos] = await Promise.all([
      this.config(),
      this.vinculos(),
    ]);
    const stock = await this.estadoStock(config.topeStock);
    const conInventario = vinculos.filter((v) => v.inventoryItemId);
    const saltadas: { titulo: string; motivo: MotivoSaltoStock }[] = [];
    const enCero: string[] = [];
    let cambian = 0;
    let sinCambio = 0;
    for (const v of conInventario) {
      const e = stock.get(v.productoTallaId) ?? {
        cantidad: 0,
        salto: 'sin_receta' as const,
      };
      if (e.salto) {
        saltadas.push({ titulo: v.titulo, motivo: e.salto });
        continue;
      }
      if (e.cantidad === 0) enCero.push(v.titulo);
      if (e.cantidad === v.ultimoStock) sinCambio++;
      else cambian++;
    }
    return {
      publicarStock: config.sincronizarStock,
      sincronizarPrecios: config.sincronizarPrecios,
      tope: config.topeStock,
      total: conInventario.length,
      enCero,
      cambian,
      sinCambio,
      saltadas,
    };
  }

  // ---------- Disponibilidad y precios ----------

  /**
   * Qué se publicaría de cada talla vinculada: las unidades que se pueden armar
   * (con tope) o por qué se salta. Se salta (no se toca en Shopify) si no tiene
   * receta, o si algún insumo de su receta nunca se cargó (stock 0 y costo 0):
   * así no se agota en la tienda algo que el ERP todavía no conoce.
   */
  async estadoStock(tope: number): Promise<Map<string, EstadoStock>> {
    const vinculos = await this.vinculos();
    if (!vinculos.length) return new Map();
    const ids = vinculos.map((v) => v.productoTallaId);
    const [disponible, lineas, tallas, sinCargar] = await Promise.all([
      this.disponibilidad.disponibleDe(),
      this.db
        .select()
        .from(recetaLineas)
        .where(inArray(recetaLineas.productoTallaId, ids)),
      this.db
        .select({
          id: productoTallas.id,
          activo: productoTallas.activo,
          productoActivo: productos.activo,
        })
        .from(productoTallas)
        .innerJoin(productos, eq(productos.id, productoTallas.productoId))
        .where(inArray(productoTallas.id, ids)),
      this.db
        .select({ id: insumos.id })
        .from(insumos)
        .where(
          and(eq(insumos.stockActual, '0'), eq(insumos.costoPromedio, '0')),
        ),
    ]);
    const activa = new Map(
      tallas.map((t) => [t.id, t.activo && t.productoActivo]),
    );
    const noCargado = new Set(sinCargar.map((i) => i.id));
    const r = new Map<string, EstadoStock>();
    for (const id of ids) {
      const receta = lineas
        .filter((l) => l.productoTallaId === id && Number(l.cantidad) > 0)
        .map((l) => ({ insumoId: l.insumoId, cantidad: Number(l.cantidad) }));
      if (!receta.length) r.set(id, { cantidad: 0, salto: 'sin_receta' });
      else if (receta.some((l) => noCargado.has(l.insumoId)))
        r.set(id, { cantidad: 0, salto: 'insumos_sin_cargar' });
      else
        r.set(id, {
          cantidad: activa.get(id)
            ? unidadesArmables(receta, disponible, tope)
            : 0,
          salto: null,
        });
    }
    return r;
  }

  /** Pide una sincronización en unos segundos (agrupa varios cambios seguidos). */
  solicitar(): void {
    if (!this.shopify.configurado()) return;
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => {
      this.temporizador = null;
      void this.sincronizar().catch((err) =>
        this.log.error(`Sincronización: ${(err as Error).message}`),
      );
    }, ESPERA_SYNC_MS);
    this.temporizador.unref?.();
  }

  /**
   * Publica stock y precios. Sin `forzar`, solo lo que cambió desde el último
   * envío; con `forzar` (reconciliación), todo. Van en cola: nunca dos a la vez.
   */
  sincronizar(opciones: { forzar?: boolean; vinculoIds?: string[] } = {}) {
    const p = this.cola.then(() => this.ejecutar(opciones));
    this.cola = p.catch(() => undefined);
    return p;
  }

  private async ejecutar(opciones: {
    forzar?: boolean;
    vinculoIds?: string[];
  }) {
    if (!this.shopify.configurado()) return { stock: 0, precios: 0 };
    const config = await this.config();
    let vinculos = await this.vinculos();
    if (opciones.vinculoIds)
      vinculos = vinculos.filter((v) => opciones.vinculoIds!.includes(v.id));
    let stock = 0;
    let precios = 0;

    if (config.sincronizarStock) {
      const estados = await this.estadoStock(config.topeStock);
      // Sin receta o con insumos sin cargar: no se toca su stock en Shopify.
      const cambios = vinculos
        .filter((v) => v.inventoryItemId)
        .map((v) => ({ v, e: estados.get(v.productoTallaId) }))
        .filter((x) => x.e && !x.e.salto)
        .map((x) => ({ v: x.v, cantidad: x.e!.cantidad }))
        .filter((c) => opciones.forzar || c.cantidad !== c.v.ultimoStock);
      // Shopify acepta hasta 250 cantidades por llamada.
      for (let i = 0; i < cambios.length; i += 250) {
        const lote = cambios.slice(i, i + 250);
        const r = await this.shopify.fijarInventario(
          lote.map((c) => ({
            inventoryItemId: c.v.inventoryItemId!,
            cantidad: c.cantidad,
          })),
        );
        await this.registrarEnvio(
          'inventario',
          r,
          lote.map((c) => c.v.id),
          () =>
            lote.length === 1
              ? `Stock ${lote[0].v.titulo}: ${lote[0].cantidad}`
              : `Stock de ${lote.length} variantes${opciones.forzar ? ' (reconciliación)' : ''}`,
        );
        if (r.ok) {
          stock += lote.length;
          for (const c of lote)
            await this.db
              .update(shopifyVinculos)
              .set({
                ultimoStock: c.cantidad,
                sincronizadoAt: new Date(),
                updatedAt: new Date(),
              })
              .where(eq(shopifyVinculos.id, c.v.id));
        }
      }
    }

    if (config.sincronizarPrecios && vinculos.length) {
      const tallas = await this.db
        .select({ id: productoTallas.id, precio: productoTallas.precioBase })
        .from(productoTallas)
        .where(
          inArray(
            productoTallas.id,
            vinculos.map((v) => v.productoTallaId),
          ),
        );
      const precioDe = new Map(tallas.map((t) => [t.id, Number(t.precio)]));
      const cambios = vinculos
        .map((v) => ({ v, precio: precioDe.get(v.productoTallaId) }))
        .filter(
          (c): c is { v: (typeof vinculos)[number]; precio: number } =>
            c.precio !== undefined &&
            (c.v.ultimoPrecioErp === null ||
              Number(c.v.ultimoPrecioErp) !== c.precio),
        );
      const porProducto = new Map<string, typeof cambios>();
      for (const c of cambios)
        porProducto.set(c.v.shopifyProductId, [
          ...(porProducto.get(c.v.shopifyProductId) ?? []),
          c,
        ]);
      for (const [productId, lote] of porProducto) {
        const r = await this.shopify.actualizarPrecios(
          productId,
          lote.map((c) => ({ id: c.v.shopifyVariantId, precio: c.precio })),
        );
        await this.registrarEnvio(
          'precio',
          r,
          lote.map((c) => c.v.id),
          () =>
            lote
              .map((c) => `Precio ${c.v.titulo}: S/ ${c.precio.toFixed(2)}`)
              .join(' · '),
        );
        if (r.ok) {
          precios += lote.length;
          for (const c of lote)
            await this.db
              .update(shopifyVinculos)
              .set({
                ultimoPrecioErp: String(c.precio),
                sincronizadoAt: new Date(),
                updatedAt: new Date(),
              })
              .where(eq(shopifyVinculos.id, c.v.id));
        }
      }
    }
    return { stock, precios };
  }

  private registrarEnvio(
    tipo: 'inventario' | 'precio',
    r: ResultadoShopify,
    vinculoIds: string[],
    descripcion: () => string,
  ) {
    return this.registrar({
      tipo,
      descripcion: descripcion(),
      referencia: vinculoIds.join(','),
      solicitud: r.solicitud,
      respuesta: r.respuesta,
      ok: r.ok,
      error: r.error,
    });
  }

  /** "Reintentar" de un envío de stock o precio: vuelve a publicar esos vínculos. */
  async reintentarEnvio(logId: string) {
    const [fila] = await this.db
      .select()
      .from(shopifySyncLog)
      .where(and(eq(shopifySyncLog.id, logId)))
      .limit(1);
    if (!fila) throw new NotFoundException('Registro no encontrado');
    if (fila.tipo !== 'inventario' && fila.tipo !== 'precio')
      throw new BadRequestException('Este registro no se reintenta desde aquí');
    const vinculoIds = (fila.referencia ?? '').split(',').filter(Boolean);
    if (fila.tipo === 'precio')
      await this.db
        .update(shopifyVinculos)
        .set({ ultimoPrecioErp: null })
        .where(
          inArray(
            shopifyVinculos.id,
            vinculoIds.length
              ? vinculoIds
              : ['00000000-0000-0000-0000-000000000000'],
          ),
        );
    await this.db
      .update(shopifySyncLog)
      .set({ reintentadoAt: new Date() })
      .where(eq(shopifySyncLog.id, logId));
    return this.sincronizar({ forzar: fila.tipo === 'inventario', vinculoIds });
  }
}
