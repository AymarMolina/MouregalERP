import { FacturacionService } from '../facturacion/facturacion.service';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  CODIGO_TARIFA,
  buscarDistrito,
  dedicatoriaConRemitente,
  esRecojoEnTienda,
  esTextoProvincia,
  extraerDatosEntrega,
  normalizarClave,
  gidShopify,
  horaInicioDeHorario,
  idNumericoShopify,
  normalizarSku,
  normalizarTelefonoPe,
  parsearFechaEntrega,
  type DatosEntregaShopify,
  type EstadoPedidoShopify,
  type PropiedadShopify,
  type ReintentoPedidoShopifyInput,
} from '@erp/shared';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client';
import { DB } from '../../db/db.module';
import {
  distritos,
  integracionesLog,
  pedidos,
  productoTallas,
  shopifyPedidos,
  shopifyVinculos,
} from '../../db/schema';
import { PedidosService } from '../pedidos/pedidos.service';
import { ShopifySyncService } from './shopify-sync.service';

/** Lo que usamos del payload de orders/create, orders/paid y orders/cancelled. */
export interface OrdenShopify {
  id: number | string;
  name?: string;
  email?: string | null;
  phone?: string | null;
  currency?: string;
  total_price?: string;
  total_discounts?: string;
  total_outstanding?: string;
  financial_status?: string | null;
  cancelled_at?: string | null;
  cancel_reason?: string | null;
  note?: string | null;
  note_attributes?: PropiedadShopify[];
  customer?: {
    first_name?: string | null;
    last_name?: string | null;
    phone?: string | null;
    email?: string | null;
  } | null;
  shipping_address?: DireccionShopify | null;
  billing_address?: DireccionShopify | null;
  shipping_lines?: {
    price?: string;
    discounted_price?: string;
    title?: string | null;
    code?: string | null;
  }[];
  total_shipping_price_set?: { shop_money?: { amount?: string } };
  line_items?: LineaShopify[];
}

interface DireccionShopify {
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
  province?: string | null;
}

interface LineaShopify {
  id?: number;
  title?: string;
  variant_title?: string | null;
  sku?: string | null;
  variant_id?: number | string | null;
  quantity?: number;
  price?: string;
  properties?: PropiedadShopify[] | null;
}

export interface LineaPedidoShopify {
  titulo: string;
  sku: string | null;
  variantId: string | null;
  cantidad: number;
  precio: number;
  productoTallaId: string | null;
  erp: string | null;
}

export interface EntregaPedidoShopify extends DatosEntregaShopify {
  fechaEntrega: string | null;
  horaEntrega: string | null;
  distritoId: string | null;
  distritoNombre: string | null;
  direccion: string | null;
  referencia: string | null;
  /** Envío a provincia por agencia (Shalom): sin fecha, horario ni distrito. */
  provincia?: boolean;
  /** El cliente recoge en la tienda física: sin distrito ni dirección. */
  recojoTienda?: boolean;
  /** Agencia Shalom elegida (atributo del carrito "Agencia Shalom"). */
  agenciaShalom?: string | null;
  /** Título de la tarifa de envío elegida en el checkout. */
  envio?: string | null;
}

const hoyLima = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });

const num = (s: string | number | null | undefined) => {
  const n = Number(s ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** Pagado según Shopify: total menos lo pendiente; nada si no está pagado. */
function montoPagado(o: OrdenShopify): number {
  const estado = o.financial_status ?? '';
  if (estado === 'paid') return num(o.total_price);
  if (estado === 'partially_paid')
    return Math.max(0, num(o.total_price) - num(o.total_outstanding));
  return 0;
}

/**
 * Shopify → ERP. Guarda cada pedido en shopify_pedidos y, si todo calza
 * (SKU vinculado con receta, fecha y distrito), crea el pedido del ERP:
 * reserva sus insumos y aparece en Producción. Si no, queda "Requiere
 * revisión" con los motivos, hasta que el admin lo arregle y lo reintente.
 */
@Injectable()
export class ShopifyPedidosService {
  private readonly log = new Logger('ShopifyPedidos');

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly pedidosService: PedidosService,
    private readonly sync: ShopifySyncService,
    private readonly facturacion: FacturacionService,
  ) {}

  // ---------- Webhooks ----------

  /**
   * Guarda el webhook (idempotente por tema + id del pedido). Devuelve el id
   * del registro si es nuevo, o null si ya había llegado.
   */
  async recibirWebhook(
    topic: string,
    payload: OrdenShopify,
  ): Promise<string | null> {
    const externalId = idNumericoShopify(payload?.id);
    if (!externalId) throw new BadRequestException('El pedido no trae id');
    const [fila] = await this.db
      .insert(integracionesLog)
      .values({
        fuente: 'shopify',
        topic,
        externalId,
        payload: payload as object,
      })
      .onConflictDoNothing()
      .returning({ id: integracionesLog.id });
    return fila?.id ?? null;
  }

  /** Procesa un webhook guardado; marca procesado o el error. */
  async procesarWebhook(logId: string): Promise<void> {
    const [w] = await this.db
      .select()
      .from(integracionesLog)
      .where(eq(integracionesLog.id, logId))
      .limit(1);
    if (!w || w.procesado) return;
    const orden = w.payload as OrdenShopify;
    try {
      if (w.topic === 'orders/create') await this.procesarOrden(orden);
      else if (w.topic === 'orders/paid') await this.procesarPago(orden);
      else if (w.topic === 'orders/cancelled')
        await this.procesarCancelacion(orden);
      await this.db
        .update(integracionesLog)
        .set({ procesado: true, error: null })
        .where(eq(integracionesLog.id, logId));
    } catch (err) {
      const mensaje = (err as Error).message;
      this.log.error(`${w.topic} ${w.externalId}: ${mensaje}`);
      await this.db
        .update(integracionesLog)
        .set({ error: mensaje })
        .where(eq(integracionesLog.id, logId));
      await this.sync.registrar({
        tipo: 'pedido',
        descripcion: `Error al procesar ${w.topic} del pedido ${orden.name ?? w.externalId}`,
        referencia: `webhook:${logId}`,
        solicitud: { topic: w.topic, id: w.externalId },
        ok: false,
        error: mensaje,
      });
    }
    this.sync.solicitar();
  }

  /** Webhooks que no se pudieron procesar (para la reconciliación). */
  async pendientes(dias = 7) {
    return this.db
      .select({ id: integracionesLog.id })
      .from(integracionesLog)
      .where(
        and(
          eq(integracionesLog.fuente, 'shopify'),
          eq(integracionesLog.procesado, false),
          sql`${integracionesLog.createdAt} > now() - make_interval(days => ${dias})`,
        ),
      )
      .orderBy(integracionesLog.createdAt);
  }

  // ---------- Pedido ----------

  private async lineas(orden: OrdenShopify): Promise<LineaPedidoShopify[]> {
    const vinculos = await this.db
      .select({
        variantId: shopifyVinculos.shopifyVariantId,
        sku: shopifyVinculos.sku,
        productoTallaId: shopifyVinculos.productoTallaId,
      })
      .from(shopifyVinculos);
    const porVariante = new Map(
      vinculos.map((v) => [idNumericoShopify(v.variantId), v]),
    );
    const porSku = new Map(
      vinculos.filter((v) => v.sku).map((v) => [normalizarSku(v.sku), v]),
    );
    return (orden.line_items ?? []).map((l) => {
      const variantId = idNumericoShopify(l.variant_id ?? null);
      const v =
        (variantId ? porVariante.get(variantId) : undefined) ??
        (l.sku ? porSku.get(normalizarSku(l.sku)) : undefined);
      return {
        titulo:
          [l.title, l.variant_title].filter(Boolean).join(' · ') || 'Producto',
        sku: l.sku || null,
        variantId: variantId ? gidShopify('ProductVariant', variantId) : null,
        cantidad: Math.max(1, l.quantity ?? 1),
        precio: num(l.price),
        productoTallaId: v?.productoTallaId ?? null,
        erp: null,
      };
    });
  }

  private async entrega(
    orden: OrdenShopify,
    datos: DatosEntregaShopify,
    ajuste?: ReintentoPedidoShopifyInput,
  ): Promise<EntregaPedidoShopify> {
    const dir = orden.shipping_address ?? orden.billing_address ?? null;
    const envio = orden.shipping_lines?.[0] ?? null;
    const envioTitulo = envio?.title?.trim() || null;
    const agenciaShalom =
      (orden.note_attributes ?? [])
        .find((a) =>
          ['agencia shalom', 'agencia'].includes(normalizarClave(a.name)),
        )
        ?.value?.toString()
        .trim() || null;
    const provincia =
      !!agenciaShalom ||
      esTextoProvincia(datos.distrito) ||
      envio?.code === CODIGO_TARIFA.shalom ||
      esTextoProvincia(envioTitulo);
    const listaDistritos = await this.db
      .select({
        id: distritos.id,
        nombre: distritos.nombre,
        activo: distritos.activo,
      })
      .from(distritos);
    const activos = listaDistritos.filter((d) => d.activo);
    const distrito = ajuste?.distritoId
      ? (activos.find((d) => d.id === ajuste.distritoId) ?? null)
      : (buscarDistrito(datos.distrito, activos) ??
        buscarDistrito(dir?.city, activos) ??
        buscarDistrito(dir?.address2, activos) ??
        buscarDistrito(dir?.province, activos) ??
        // "Delivery en Lima – Miraflores": la tarifa que calculó el ERP.
        (envio?.code === CODIGO_TARIFA.lima
          ? buscarDistrito(envioTitulo?.split(/[–-]/).pop(), activos)
          : null));
    const horario = ajuste?.horario || datos.horario;
    if (
      !provincia &&
      (esRecojoEnTienda(datos.tipoEntrega) || esRecojoEnTienda(envioTitulo))
    )
      return {
        ...datos,
        horario,
        provincia: false,
        recojoTienda: true,
        agenciaShalom: null,
        envio: envioTitulo,
        fechaEntrega: ajuste?.fechaEntrega ?? parsearFechaEntrega(datos.fecha),
        horaEntrega: horaInicioDeHorario(horario),
        distritoId: null,
        distritoNombre: null,
        direccion: null,
        referencia: orden.note?.trim() || null,
      };
    if (provincia)
      return {
        ...datos,
        horario,
        provincia: true,
        agenciaShalom,
        envio: envioTitulo,
        fechaEntrega:
          ajuste?.fechaEntrega ?? parsearFechaEntrega(datos.fecha) ?? hoyLima(),
        horaEntrega: horaInicioDeHorario(horario),
        distritoId: null,
        distritoNombre: null,
        direccion:
          `Agencia Shalom` + (agenciaShalom ? `: ${agenciaShalom}` : ''),
        referencia:
          [dir?.address1, dir?.address2, dir?.city, dir?.province, orden.note]
            .map((x) => x?.trim())
            .filter(Boolean)
            .join(' · ') || null,
      };
    return {
      ...datos,
      horario,
      provincia: false,
      agenciaShalom,
      envio: envioTitulo,
      fechaEntrega: ajuste?.fechaEntrega ?? parsearFechaEntrega(datos.fecha),
      horaEntrega: horaInicioDeHorario(horario),
      distritoId: distrito?.id ?? null,
      distritoNombre: distrito?.nombre ?? datos.distrito ?? dir?.city ?? null,
      direccion: dir?.address1?.trim() || null,
      referencia:
        [dir?.address2, orden.note]
          .map((s) => s?.trim())
          .filter(Boolean)
          .join(' · ') || null,
    };
  }

  /** orders/create (y base de paid/cancelled si llegan antes): idempotente. */
  async procesarOrden(
    orden: OrdenShopify,
    ajuste?: ReintentoPedidoShopifyInput,
  ) {
    const shopifyOrderId = idNumericoShopify(orden.id)!;
    const [existente] = await this.db
      .select()
      .from(shopifyPedidos)
      .where(eq(shopifyPedidos.shopifyOrderId, shopifyOrderId))
      .limit(1);
    if (
      existente &&
      !ajuste &&
      existente.estado !== 'requiere_revision' &&
      existente.estado !== 'error'
    )
      return existente;
    if (existente?.pedidoId) return existente;

    const datos = extraerDatosEntrega(
      orden.line_items ?? [],
      orden.note_attributes ?? [],
    );
    const [lineas, entrega] = await Promise.all([
      this.lineas(orden),
      this.entrega(orden, datos, ajuste),
    ]);
    const dir = orden.shipping_address ?? orden.billing_address ?? null;
    const clienteNombre =
      [orden.customer?.first_name, orden.customer?.last_name]
        .filter(Boolean)
        .join(' ')
        .trim() ||
      dir?.name?.trim() ||
      'Cliente Shopify';
    const telefono = normalizarTelefonoPe(
      orden.customer?.phone ??
        orden.phone ??
        orden.billing_address?.phone ??
        dir?.phone,
    );
    const nombre = orden.name ?? `#${shopifyOrderId}`;
    const costoEnvio =
      num(orden.total_shipping_price_set?.shop_money?.amount) ||
      (orden.shipping_lines ?? []).reduce(
        (a, s) => a + num(s.discounted_price ?? s.price),
        0,
      );

    // Tallas vinculadas: nombre y si tienen receta.
    const ids = [
      ...new Set(
        lineas.map((l) => l.productoTallaId).filter((x): x is string => !!x),
      ),
    ];
    const tallas = ids.length
      ? await this.db
          .select({
            id: productoTallas.id,
            productoId: productoTallas.productoId,
            talla: productoTallas.talla,
          })
          .from(productoTallas)
          .where(inArray(productoTallas.id, ids))
      : [];
    const tallaPorId = new Map(tallas.map((t) => [t.id, t]));

    const motivos: string[] = [];
    for (const l of lineas)
      if (!l.productoTallaId)
        motivos.push(`SKU sin vincular: ${l.sku ?? 'sin SKU'} (${l.titulo})`);
    if (!lineas.length) motivos.push('El pedido no trae productos');
    if (!entrega.provincia && !entrega.fechaEntrega)
      motivos.push(
        entrega.fecha
          ? `Fecha de entrega no reconocida: "${entrega.fecha}"`
          : 'Falta la fecha de entrega',
      );
    if (!entrega.provincia && !entrega.recojoTienda && !entrega.distritoId)
      motivos.push(
        entrega.distritoNombre
          ? `Distrito no reconocido o sin cobertura: "${entrega.distritoNombre}"`
          : 'Falta el distrito de entrega',
      );
    if (!entrega.provincia && !entrega.recojoTienda && !entrega.direccion)
      motivos.push('Falta la dirección de entrega');

    const base = {
      shopifyOrderId,
      nombre,
      clienteNombre,
      telefono,
      email: orden.email ?? orden.customer?.email ?? null,
      total: String(num(orden.total_price)),
      moneda: orden.currency ?? 'PEN',
      estadoPago: orden.financial_status ?? null,
      lineas: lineas as object,
      entrega: entrega as object,
      payload: orden as object,
      updatedAt: new Date(),
    };

    const guardar = async (
      tx: Tx | Db,
      estado: EstadoPedidoShopify,
      extra: { pedidoId?: string; motivos: string[]; pagoRegistrado?: boolean },
    ) => {
      const valores = {
        ...base,
        estado,
        ...extra,
        motivos: extra.motivos as object,
      };
      const [fila] = await tx
        .insert(shopifyPedidos)
        .values(valores)
        .onConflictDoUpdate({
          target: shopifyPedidos.shopifyOrderId,
          set: valores,
        })
        .returning();
      return fila;
    };

    if (motivos.length) {
      const fila = await guardar(this.db, 'requiere_revision', { motivos });
      await this.sync.registrar({
        tipo: 'pedido',
        descripcion: `Pedido ${nombre} requiere revisión: ${motivos.join(' · ')}`,
        referencia: fila.id,
        ok: false,
        error: motivos.join(' · '),
      });
      return fila;
    }

    try {
      const fila = await this.db.transaction(async (tx) => {
        const r = await this.pedidosService.crearDesdeShopify(tx, {
          shopifyOrderId,
          nombre,
          cliente: { nombre: clienteNombre, telefono, email: base.email },
          fechaEntrega: entrega.fechaEntrega!,
          horaEntrega: entrega.horaEntrega ?? '12:00',
          tipoEntrega:
            entrega.provincia || entrega.recojoTienda ? 'recojo' : 'delivery',
          distritoId: entrega.distritoId,
          direccion: entrega.direccion,
          notaEntrega: entrega.provincia
            ? `Envío a provincia por ${entrega.direccion}${entrega.referencia ? ` (${entrega.referencia})` : ''}`
            : entrega.recojoTienda
              ? 'Recoge en tienda (pedido de la tienda online)'
              : null,
          referencia: entrega.referencia,
          nombreReceptor: entrega.recibe ?? null,
          telefonoReceptor: normalizarTelefonoPe(entrega.telefonoRecibe),
          dedicatoria: dedicatoriaConRemitente(entrega.dedicatoria, entrega.de),
          lineas: lineas.map((l) => {
            const t = tallaPorId.get(l.productoTallaId!)!;
            return {
              productoId: t.productoId,
              talla: t.talla,
              cantidad: l.cantidad,
              precioUnitario: l.precio,
            };
          }),
          costoEnvio,
          descuento: num(orden.total_discounts),
          total: num(orden.total_price),
          pagado: montoPagado(orden),
        });
        const avisos = [
          ...(entrega.provincia
            ? [`Provincia: despachar por ${entrega.direccion}`]
            : []),
          ...(entrega.recojoTienda ? ['Recoge en tienda'] : []),
          ...(entrega.horaEntrega || entrega.provincia
            ? []
            : ['Sin horario reconocido: quedó a las 12:00']),
          ...(r.faltantes.length
            ? [`Stock insuficiente: ${r.faltantes.join(', ')}`]
            : []),
        ];
        return {
          fila: await guardar(tx, 'creado', {
            pedidoId: r.pedidoId,
            motivos: avisos,
            pagoRegistrado: montoPagado(orden) > 0,
          }),
          codigo: r.codigo,
          avisos,
        };
      });
      await this.sync.registrar({
        tipo: 'pedido',
        descripcion: `Pedido ${nombre} → ${fila.codigo}${fila.avisos.length ? ` (${fila.avisos.join(' · ')})` : ''}`,
        referencia: fila.fila.id,
        ok: true,
      });
      return fila.fila;
    } catch (err) {
      // orders/create y orders/paid llegan casi juntos y se procesan en
      // paralelo: si el otro ya creó el pedido (shopify_order_id es único),
      // no es un error, y no hay que pisar su estado con "requiere revisión".
      const ganador = await this.yaCreado(shopifyOrderId);
      if (ganador) return ganador;
      const mensaje = (err as Error).message;
      const fila = await guardar(this.db, 'requiere_revision', {
        motivos: [mensaje],
      });
      await this.sync.registrar({
        tipo: 'pedido',
        descripcion: `Pedido ${nombre} requiere revisión: ${mensaje}`,
        referencia: fila.id,
        ok: false,
        error: mensaje,
      });
      return fila;
    }
  }

  /** Fila de shopify_pedidos si otro proceso ya creó el pedido del ERP. */
  private async yaCreado(shopifyOrderId: string) {
    const [p] = await this.db
      .select({ id: pedidos.id })
      .from(pedidos)
      .where(eq(pedidos.shopifyOrderId, shopifyOrderId))
      .limit(1);
    if (!p) return null;
    const [fila] = await this.db
      .select()
      .from(shopifyPedidos)
      .where(eq(shopifyPedidos.shopifyOrderId, shopifyOrderId))
      .limit(1);
    if (fila?.pedidoId === p.id && fila.estado === 'creado') return fila;
    // El ganador no alcanzó a guardar su fila: se deja como creado.
    const [actualizada] = await this.db
      .update(shopifyPedidos)
      .set({ estado: 'creado', pedidoId: p.id, updatedAt: new Date() })
      .where(eq(shopifyPedidos.shopifyOrderId, shopifyOrderId))
      .returning();
    return actualizada ?? null;
  }

  /** orders/paid: registra el cobro de Shopify en el pedido del ERP (una vez). */
  async procesarPago(orden: OrdenShopify) {
    const fila = await this.procesarOrden(orden);
    const pagado = montoPagado({
      ...orden,
      financial_status: orden.financial_status ?? 'paid',
    });
    await this.db
      .update(shopifyPedidos)
      .set({
        estadoPago: orden.financial_status ?? 'paid',
        updatedAt: new Date(),
      })
      .where(eq(shopifyPedidos.id, fila.id));
    if (!fila.pedidoId || pagado <= 0) return;
    const monto = await this.db.transaction(async (tx) => {
      const m = await this.pedidosService.registrarPagoShopifyEnTx(
        tx,
        fila.pedidoId!,
        pagado,
        fila.nombre,
      );
      await tx
        .update(shopifyPedidos)
        .set({ pagoRegistrado: true })
        .where(eq(shopifyPedidos.id, fila.id));
      return m;
    });
    if (monto > 0)
      await this.sync.registrar({
        tipo: 'pedido',
        descripcion: `Pago de ${fila.nombre}: S/ ${monto.toFixed(2)}`,
        referencia: fila.id,
        ok: true,
      });
    await this.emitirComprobante(fila.pedidoId, fila.nombre, fila.id);
  }

  /** Boleta o factura del pedido pagado (no detiene el webhook si falla). */
  private async emitirComprobante(
    pedidoId: string,
    nombre: string,
    ref: string,
  ) {
    const c = await this.facturacion.emitirShopify(pedidoId);
    if (c)
      await this.sync.registrar({
        tipo: 'pedido',
        descripcion: `Comprobante de ${nombre}: ${c.numeroCompleto} (${c.estado})`,
        referencia: ref,
        ok: c.estado !== 'error' && c.estado !== 'pendiente',
        error: c.errores,
      });
  }

  /** orders/cancelled: cancela la comanda y libera los insumos reservados. */
  async procesarCancelacion(orden: OrdenShopify) {
    const shopifyOrderId = idNumericoShopify(orden.id)!;
    let [fila] = await this.db
      .select()
      .from(shopifyPedidos)
      .where(eq(shopifyPedidos.shopifyOrderId, shopifyOrderId))
      .limit(1);
    // Si la cancelación llega antes que el pedido: se guarda ya cancelado.
    if (!fila) {
      [fila] = await this.db
        .insert(shopifyPedidos)
        .values({
          shopifyOrderId,
          nombre: orden.name ?? `#${shopifyOrderId}`,
          estado: 'cancelado',
          clienteNombre: orden.customer?.first_name ?? 'Cliente Shopify',
          total: String(num(orden.total_price)),
          lineas: [],
          entrega: {},
          payload: orden as object,
          canceladoAt: new Date(),
        })
        .onConflictDoNothing()
        .returning();
      if (!fila) return;
    }
    const reembolsado = ['refunded', 'voided'].includes(
      orden.financial_status ?? '',
    );
    let resultado = 'sin_pedido';
    await this.db.transaction(async (tx) => {
      if (fila.pedidoId)
        resultado = await this.pedidosService.cancelarDesdeShopify(
          tx,
          fila.pedidoId,
          `Cancelado en Shopify${orden.cancel_reason ? ` (${orden.cancel_reason})` : ''}`,
          reembolsado,
        );
      await tx
        .update(shopifyPedidos)
        .set({
          estado: resultado === 'entregado' ? fila.estado : 'cancelado',
          estadoPago: orden.financial_status ?? fila.estadoPago,
          canceladoAt: new Date(),
          motivos:
            resultado === 'entregado'
              ? ([
                  ...(fila.motivos as string[]),
                  'Cancelado en Shopify, pero ya estaba entregado',
                ] as object)
              : fila.motivos,
          updatedAt: new Date(),
        })
        .where(eq(shopifyPedidos.id, fila.id));
    });
    if (resultado === 'cancelado' && fila.pedidoId)
      await this.facturacion.alCancelar(
        'pedido',
        fila.pedidoId,
        'Cancelado en Shopify',
      );
    await this.sync.registrar({
      tipo: 'pedido',
      descripcion:
        resultado === 'entregado'
          ? `${fila.nombre} cancelado en Shopify, pero ya estaba entregado: no se tocó`
          : `${fila.nombre} cancelado: insumos liberados`,
      referencia: fila.id,
      ok: resultado !== 'entregado',
      error: resultado === 'entregado' ? 'El pedido ya estaba entregado' : null,
    });
  }

  // ---------- Pantalla ----------

  listar() {
    return this.db
      .select({
        id: shopifyPedidos.id,
        nombre: shopifyPedidos.nombre,
        estado: shopifyPedidos.estado,
        pedidoId: shopifyPedidos.pedidoId,
        codigo: pedidos.codigo,
        clienteNombre: shopifyPedidos.clienteNombre,
        telefono: shopifyPedidos.telefono,
        total: sql<number>`${shopifyPedidos.total}::float`,
        estadoPago: shopifyPedidos.estadoPago,
        lineas: shopifyPedidos.lineas,
        entrega: shopifyPedidos.entrega,
        motivos: shopifyPedidos.motivos,
        createdAt: shopifyPedidos.createdAt,
      })
      .from(shopifyPedidos)
      .leftJoin(pedidos, eq(pedidos.id, shopifyPedidos.pedidoId))
      .orderBy(desc(shopifyPedidos.createdAt))
      .limit(300);
  }

  /** "Reintentar": vuelve a leer los vínculos (y los datos que completó el admin). */
  async reintentar(id: string, ajuste: ReintentoPedidoShopifyInput) {
    const [fila] = await this.db
      .select()
      .from(shopifyPedidos)
      .where(eq(shopifyPedidos.id, id))
      .limit(1);
    if (!fila) throw new NotFoundException('Pedido de Shopify no encontrado');
    if (fila.pedidoId)
      throw new BadRequestException('Este pedido ya está en el ERP');
    if (fila.estado === 'cancelado')
      throw new BadRequestException('El pedido se canceló en Shopify');
    const r = await this.procesarOrden(fila.payload as OrdenShopify, ajuste);
    // Si el pago llegó mientras estaba en revisión, orders/paid ya pasó sin
    // pedido: la boleta se emite ahora (emitirShopify solo emite si está
    // pagado completo y no tiene otra vigente).
    if (r.pedidoId)
      await this.emitirComprobante(r.pedidoId, r.nombre, r.id).catch((err) =>
        this.log.error(`Comprobante de ${r.nombre}: ${(err as Error).message}`),
      );
    this.sync.solicitar();
    return r;
  }

  /** "Reintentar" de un webhook con error. */
  async reintentarWebhook(logId: string) {
    await this.procesarWebhook(logId);
    const [w] = await this.db
      .select({
        procesado: integracionesLog.procesado,
        error: integracionesLog.error,
      })
      .from(integracionesLog)
      .where(eq(integracionesLog.id, logId))
      .limit(1);
    return w ?? { procesado: false, error: 'No encontrado' };
  }
}
