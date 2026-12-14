import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lt, max, ne } from 'drizzle-orm';
import {
  armarItems,
  clienteParaComprobante,
  CODIGO_TIPO_COMPROBANTE,
  detectarRuc,
  fechaNubefact,
  PORCENTAJE_IGV,
  type ClienteComprobante,
  type ClienteNubefact,
  type ConfigFacturacionInput,
  type EmitirComprobanteInput,
  type EstadoComprobante,
  type LineaVenta,
  type OrigenComprobante,
  type TipoComprobante,
} from '@erp/shared';
import { DB } from '../../db/db.module';
import type { Db, Tx } from '../../db/client';
import {
  clientes,
  comprobanteCorrelativos,
  comprobantes,
  facturacionConfig,
  pedidoItems,
  pedidos,
  productos,
  productoTallas,
  ramoPedidos,
  shopifyPedidos,
  suscripciones,
  suscripcionPagos,
} from '../../db/schema';
import { NubefactClient, type RespuestaNubefact } from './nubefact.client';

type Comprobante = typeof comprobantes.$inferSelect;
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
/** Números ocupados seguidos que se saltan en un envío antes de dejarlo con error. */
export const MAX_SALTOS_NUMERO = 20;
const VIGENTE = and(
  ne(comprobantes.tipo, 'nota_credito'),
  ne(comprobantes.estado, 'anulado'),
);

interface Venta {
  origen: OrigenComprobante;
  pedidoId?: string;
  suscripcionPagoId?: string;
  ramoPedidoId?: string;
  lineas: LineaVenta[];
  descuento?: number;
  total: number;
  /** Para el aviso y las observaciones: "NO-0031", "CLB-000004 2026-12"… */
  referencia: string;
}

@Injectable()
export class FacturacionService {
  private readonly logger = new Logger('Facturacion');

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly nubefact: NubefactClient,
  ) {}

  // ---------- Configuración ----------

  private async filaConfig(exec: Db | Tx = this.db) {
    const [c] = await exec
      .select()
      .from(facturacionConfig)
      .where(eq(facturacionConfig.id, 1));
    if (c) return c;
    const [nueva] = await exec
      .insert(facturacionConfig)
      .values({ id: 1 })
      .onConflictDoNothing()
      .returning();
    return (
      nueva ??
      (
        await exec
          .select()
          .from(facturacionConfig)
          .where(eq(facturacionConfig.id, 1))
      )[0]
    );
  }

  async configuracion() {
    const c = await this.filaConfig();
    const correlativos = await this.db.select().from(comprobanteCorrelativos);
    const siguiente = (tipo: TipoComprobante, serie: string) =>
      correlativos.find((x) => x.tipo === tipo && x.serie === serie)
        ?.siguiente ?? 1;
    return {
      modo: this.nubefact.modo,
      configurado: this.nubefact.configurado,
      serieBoleta: c.serieBoleta,
      serieFactura: c.serieFactura,
      siguienteBoleta: siguiente('boleta', c.serieBoleta),
      siguienteFactura: siguiente('factura', c.serieFactura),
      siguienteNotaBoleta: siguiente('nota_credito', c.serieBoleta),
      siguienteNotaFactura: siguiente('nota_credito', c.serieFactura),
      rucEmisor: c.rucEmisor ?? '',
      enviarSunat: c.enviarSunat,
      enviarEmail: c.enviarEmail,
      formatoPdf: c.formatoPdf,
      emitirShopify: c.emitirShopify,
      notaCreditoAlCancelar: c.notaCreditoAlCancelar,
      igv: PORCENTAJE_IGV,
      moneda: 'PEN',
    };
  }

  async guardarConfiguracion(input: ConfigFacturacionInput) {
    await this.db.transaction(async (tx) => {
      await this.filaConfig(tx);
      await tx
        .update(facturacionConfig)
        .set({
          serieBoleta: input.serieBoleta,
          serieFactura: input.serieFactura,
          rucEmisor: input.rucEmisor || null,
          enviarSunat: input.enviarSunat,
          enviarEmail: input.enviarEmail,
          formatoPdf: input.formatoPdf,
          emitirShopify: input.emitirShopify,
          notaCreditoAlCancelar: input.notaCreditoAlCancelar,
          updatedAt: new Date(),
        })
        .where(eq(facturacionConfig.id, 1));
      const pares: [TipoComprobante, string, number, string][] = [
        ['boleta', input.serieBoleta, input.siguienteBoleta, 'boleta'],
        ['factura', input.serieFactura, input.siguienteFactura, 'factura'],
        [
          'nota_credito',
          input.serieBoleta,
          input.siguienteNotaBoleta,
          'nota de crédito de boleta',
        ],
        [
          'nota_credito',
          input.serieFactura,
          input.siguienteNotaFactura,
          'nota de crédito de factura',
        ],
      ];
      for (const [tipo, serie, siguiente, nombre] of pares) {
        // Nunca por debajo de un número ya usado: SUNAT no acepta repetidos.
        const [{ usado }] = await tx
          .select({ usado: max(comprobantes.numero) })
          .from(comprobantes)
          .where(
            and(eq(comprobantes.tipo, tipo), eq(comprobantes.serie, serie)),
          );
        if (usado && siguiente <= usado)
          throw new BadRequestException(
            `La ${nombre} ${serie} ya usó hasta el ${usado}: el siguiente debe ser ${usado + 1} o más`,
          );
        await tx
          .insert(comprobanteCorrelativos)
          .values({ tipo, serie, siguiente })
          .onConflictDoUpdate({
            target: [
              comprobanteCorrelativos.tipo,
              comprobanteCorrelativos.serie,
            ],
            set: { siguiente },
          });
      }
    });
    return this.configuracion();
  }

  // ---------- Consultas ----------

  async listar(filtro: {
    desde?: string;
    hasta?: string;
    tipo?: string;
    estado?: string;
  }) {
    const condiciones = [];
    if (filtro.desde && /^\d{4}-\d{2}-\d{2}$/.test(filtro.desde))
      condiciones.push(
        gte(comprobantes.createdAt, new Date(`${filtro.desde}T00:00:00-05:00`)),
      );
    if (filtro.hasta && /^\d{4}-\d{2}-\d{2}$/.test(filtro.hasta)) {
      const fin = new Date(`${filtro.hasta}T00:00:00-05:00`);
      fin.setUTCDate(fin.getUTCDate() + 1);
      condiciones.push(lt(comprobantes.createdAt, fin));
    }
    if (
      filtro.tipo &&
      ['boleta', 'factura', 'nota_credito'].includes(filtro.tipo)
    )
      condiciones.push(eq(comprobantes.tipo, filtro.tipo as TipoComprobante));
    if (filtro.estado)
      condiciones.push(
        eq(comprobantes.estado, filtro.estado as EstadoComprobante),
      );
    const filas = await this.db
      .select({
        c: comprobantes,
        pedidoCodigo: pedidos.codigo,
        ramoCodigo: ramoPedidos.codigo,
        clubCodigo: suscripciones.codigo,
        clubPeriodo: suscripcionPagos.periodo,
      })
      .from(comprobantes)
      .leftJoin(pedidos, eq(pedidos.id, comprobantes.pedidoId))
      .leftJoin(ramoPedidos, eq(ramoPedidos.id, comprobantes.ramoPedidoId))
      .leftJoin(
        suscripcionPagos,
        eq(suscripcionPagos.id, comprobantes.suscripcionPagoId),
      )
      .leftJoin(
        suscripciones,
        eq(suscripciones.id, suscripcionPagos.suscripcionId),
      )
      .where(condiciones.length ? and(...condiciones) : undefined)
      .orderBy(desc(comprobantes.createdAt))
      .limit(2000);
    return filas.map((f) => ({
      ...this.vista(f.c),
      referencia:
        f.pedidoCodigo ??
        f.ramoCodigo ??
        (f.clubCodigo ? `${f.clubCodigo} ${f.clubPeriodo}` : null),
    }));
  }

  /** Comprobantes de una venta (incluye sus notas de crédito). */
  async deVenta(origen: OrigenComprobante, id: string) {
    const col =
      origen === 'pedido'
        ? comprobantes.pedidoId
        : origen === 'ramo'
          ? comprobantes.ramoPedidoId
          : comprobantes.suscripcionPagoId;
    const filas = await this.db
      .select()
      .from(comprobantes)
      .where(eq(col, id))
      .orderBy(asc(comprobantes.createdAt));
    return filas.map((c) => this.vista(c));
  }

  async uno(id: string) {
    const [c] = await this.db
      .select()
      .from(comprobantes)
      .where(eq(comprobantes.id, id));
    if (!c) throw new NotFoundException('Comprobante no encontrado');
    return c;
  }

  vista(c: Comprobante) {
    return {
      id: c.id,
      tipo: c.tipo,
      serie: c.serie,
      numero: c.numero,
      numeroCompleto: `${c.serie}-${c.numero}`,
      estado: c.estado,
      origen: c.origen,
      pedidoId: c.pedidoId,
      ramoPedidoId: c.ramoPedidoId,
      suscripcionPagoId: c.suscripcionPagoId,
      modificaId: c.modificaId,
      motivo: c.motivo,
      cliente: {
        tipoDoc: c.clienteTipoDoc,
        numero: c.clienteNumeroDoc,
        denominacion: c.clienteDenominacion,
        email: c.clienteEmail,
      },
      totalGravada: Number(c.totalGravada),
      totalIgv: Number(c.totalIgv),
      total: Number(c.total),
      enlace: c.enlace,
      enlacePdf: c.enlacePdf || (c.enlace ? `${c.enlace}.pdf` : null),
      enlaceXml: c.enlaceXml,
      enlaceCdr: c.enlaceCdr,
      aceptadaSunat: c.aceptadaSunat,
      sunatDescripcion: c.sunatDescripcion,
      errores: c.errores,
      intentos: c.intentos,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    };
  }

  // ---------- Ventas del ERP ----------

  private async ventaDePedido(pedidoId: string): Promise<Venta> {
    const [p] = await this.db
      .select()
      .from(pedidos)
      .where(eq(pedidos.id, pedidoId));
    if (!p) throw new NotFoundException('Pedido no encontrado');
    if (p.estado === 'cancelado')
      throw new ConflictException('El pedido está cancelado');
    const items = await this.db
      .select({
        cantidad: pedidoItems.cantidad,
        subtotal: pedidoItems.subtotal,
        nombre: productos.nombre,
        talla: productoTallas.talla,
        tallaId: productoTallas.id,
      })
      .from(pedidoItems)
      .innerJoin(
        productoTallas,
        eq(productoTallas.id, pedidoItems.productoTallaId),
      )
      .innerJoin(productos, eq(productos.id, productoTallas.productoId))
      .where(eq(pedidoItems.pedidoId, pedidoId));
    const lineas: LineaVenta[] = items.map((i) => ({
      descripcion: `${i.nombre} (talla ${i.talla})`,
      codigo: i.tallaId.slice(0, 8).toUpperCase(),
      unidad: 'NIU',
      cantidad: i.cantidad,
      precioUnitario: Number(i.subtotal) / i.cantidad,
      importe: Number(i.subtotal),
    }));
    if (Number(p.costoEnvio) > 0)
      lineas.push({
        descripcion: 'Servicio de delivery',
        codigo: 'DELIVERY',
        unidad: 'ZZ',
        cantidad: 1,
        precioUnitario: Number(p.costoEnvio),
        admiteDescuento: false,
      });
    return {
      origen: 'pedido',
      pedidoId,
      lineas,
      descuento: Number(p.descuento),
      total: Number(p.total),
      referencia: p.codigo,
    };
  }

  private async ventaDeRamo(id: string): Promise<Venta> {
    const [p] = await this.db
      .select()
      .from(ramoPedidos)
      .where(eq(ramoPedidos.id, id));
    if (!p) throw new NotFoundException('Pedido no encontrado');
    if (p.estado === 'cancelado')
      throw new ConflictException('El pedido está cancelado');
    const cot = p.cotizacion;
    const envio = Number(cot.costoEnvio ?? 0);
    const lineas: LineaVenta[] = [
      {
        descripcion: `Ramo personalizado ${p.codigo} (${p.tallos} tallos)`,
        codigo: 'RAMO',
        unidad: 'NIU',
        cantidad: 1,
        precioUnitario: r2(Number(p.total) - envio),
      },
    ];
    if (envio > 0)
      lineas.push({
        descripcion: `Servicio de delivery (${p.distrito})`,
        codigo: 'DELIVERY',
        unidad: 'ZZ',
        cantidad: 1,
        precioUnitario: envio,
      });
    return {
      origen: 'ramo',
      ramoPedidoId: id,
      lineas,
      total: Number(p.total),
      referencia: p.codigo,
    };
  }

  private async ventaDeClub(pagoId: string): Promise<Venta> {
    const [f] = await this.db
      .select({ pago: suscripcionPagos, s: suscripciones })
      .from(suscripcionPagos)
      .innerJoin(
        suscripciones,
        eq(suscripciones.id, suscripcionPagos.suscripcionId),
      )
      .where(eq(suscripcionPagos.id, pagoId));
    if (!f) throw new NotFoundException('Pago no encontrado');
    const monto = Number(f.pago.monto);
    const recargo = Number(f.s.recargoEnvio);
    const descripcion = `Club de flores ${f.s.codigo}: mensualidad ${f.pago.periodo}`;
    const lineas: LineaVenta[] =
      recargo > 0 &&
      recargo < monto &&
      r2(Number(f.s.precioMensual) + recargo) === monto
        ? [
            {
              descripcion,
              codigo: 'CLUB',
              unidad: 'NIU',
              cantidad: 1,
              precioUnitario: r2(monto - recargo),
            },
            {
              descripcion: 'Recargo de delivery del mes',
              codigo: 'DELIVERY',
              unidad: 'ZZ',
              cantidad: 1,
              precioUnitario: recargo,
            },
          ]
        : [
            {
              descripcion,
              codigo: 'CLUB',
              unidad: 'NIU',
              cantidad: 1,
              precioUnitario: monto,
            },
          ];
    return {
      origen: 'club_pago',
      suscripcionPagoId: pagoId,
      lineas,
      total: monto,
      referencia: `${f.s.codigo} ${f.pago.periodo}`,
    };
  }

  /** Datos sugeridos del cliente para el formulario de emisión. */
  async clienteSugerido(origen: OrigenComprobante, id: string) {
    if (origen === 'pedido') {
      const [f] = await this.db
        .select({ nombre: clientes.nombre, email: clientes.email })
        .from(pedidos)
        .leftJoin(clientes, eq(clientes.id, pedidos.clienteId))
        .where(eq(pedidos.id, id));
      return { denominacion: f?.nombre ?? '', email: f?.email ?? '' };
    }
    if (origen === 'ramo') {
      const [p] = await this.db
        .select({ n: ramoPedidos.clienteNombre })
        .from(ramoPedidos)
        .where(eq(ramoPedidos.id, id));
      return { denominacion: p?.n ?? '', email: '' };
    }
    const [f] = await this.db
      .select({ nombre: clientes.nombre, email: clientes.email })
      .from(suscripcionPagos)
      .innerJoin(
        suscripciones,
        eq(suscripciones.id, suscripcionPagos.suscripcionId),
      )
      .innerJoin(clientes, eq(clientes.id, suscripciones.clienteId))
      .where(eq(suscripcionPagos.id, id));
    return { denominacion: f?.nombre ?? '', email: f?.email ?? '' };
  }

  async emitir(
    origen: OrigenComprobante,
    id: string,
    input: EmitirComprobanteInput,
    usuarioId: string | null,
  ) {
    const venta =
      origen === 'pedido'
        ? await this.ventaDePedido(id)
        : origen === 'ramo'
          ? await this.ventaDeRamo(id)
          : await this.ventaDeClub(id);
    if (origen !== 'club_pago') {
      const pagado = await this.pagadoDe(origen, id);
      if (pagado + 0.009 < venta.total)
        throw new ConflictException(
          `Falta cobrar S/ ${(venta.total - pagado).toFixed(2)}: el comprobante se emite por la venta pagada`,
        );
    }
    const tipo = input.tipo ?? 'boleta';
    const cliente = clienteParaComprobante(
      tipo,
      input.cliente ?? {},
      venta.total,
    );
    if (!cliente.ok) throw new BadRequestException(cliente.motivo);
    return this.crearYEnviar(tipo, venta, cliente.cliente, usuarioId);
  }

  private async pagadoDe(origen: OrigenComprobante, id: string) {
    if (origen === 'pedido') {
      const [p] = await this.db
        .select({ t: pedidos.totalPagado })
        .from(pedidos)
        .where(eq(pedidos.id, id));
      return Number(p?.t ?? 0);
    }
    const [p] = await this.db
      .select({ t: ramoPedidos.totalPagado })
      .from(ramoPedidos)
      .where(eq(ramoPedidos.id, id));
    return Number(p?.t ?? 0);
  }

  private async crearYEnviar(
    tipo: 'boleta' | 'factura',
    venta: Venta,
    cliente: ClienteNubefact,
    usuarioId: string | null,
  ) {
    let armado: ReturnType<typeof armarItems>;
    try {
      armado = armarItems(venta.lineas, {
        descuento: venta.descuento,
        totalCobrado: venta.total,
      });
    } catch (e) {
      throw new BadRequestException(
        `${venta.referencia}: ${(e as Error).message}`,
      );
    }
    const config = await this.filaConfig();
    const serie = tipo === 'boleta' ? config.serieBoleta : config.serieFactura;
    const c = await this.db.transaction(async (tx) => {
      const col =
        venta.origen === 'pedido'
          ? comprobantes.pedidoId
          : venta.origen === 'ramo'
            ? comprobantes.ramoPedidoId
            : comprobantes.suscripcionPagoId;
      const refId = (venta.pedidoId ??
        venta.ramoPedidoId ??
        venta.suscripcionPagoId)!;
      const [existe] = await tx
        .select({ serie: comprobantes.serie, numero: comprobantes.numero })
        .from(comprobantes)
        .where(and(eq(col, refId), VIGENTE));
      if (existe)
        throw new ConflictException(
          `${venta.referencia} ya tiene el comprobante ${existe.serie}-${existe.numero}`,
        );
      const numero = await this.reservarNumero(tx, tipo, serie);
      const solicitud = {
        tipo_de_comprobante: CODIGO_TIPO_COMPROBANTE[tipo],
        serie,
        numero,
        sunat_transaction: 1,
        ...cliente,
        fecha_de_emision: fechaNubefact(),
        moneda: 1,
        porcentaje_de_igv: PORCENTAJE_IGV,
        ...armado.totales,
        observaciones: `Pedido ${venta.referencia}`,
        enviar_automaticamente_a_la_sunat: config.enviarSunat,
        enviar_automaticamente_al_cliente:
          config.enviarEmail && !!cliente.cliente_email,
        formato_de_pdf: config.formatoPdf,
        items: armado.items,
      };
      const [fila] = await tx
        .insert(comprobantes)
        .values({
          tipo,
          serie,
          numero,
          origen: venta.origen,
          pedidoId: venta.pedidoId ?? null,
          ramoPedidoId: venta.ramoPedidoId ?? null,
          suscripcionPagoId: venta.suscripcionPagoId ?? null,
          clienteTipoDoc: cliente.cliente_tipo_de_documento,
          clienteNumeroDoc: cliente.cliente_numero_de_documento,
          clienteDenominacion: cliente.cliente_denominacion,
          clienteDireccion: cliente.cliente_direccion || null,
          clienteEmail: cliente.cliente_email || null,
          totalGravada: armado.totales.total_gravada.toFixed(2),
          totalIgv: armado.totales.total_igv.toFixed(2),
          total: armado.totales.total.toFixed(2),
          solicitud,
          emitidoPor: usuarioId,
        })
        .returning();
      return fila;
    });
    return this.vista(await this.enviar(c));
  }

  /** Toma el siguiente número de la serie con la fila bloqueada. */
  private async reservarNumero(tx: Tx, tipo: TipoComprobante, serie: string) {
    await tx
      .insert(comprobanteCorrelativos)
      .values({ tipo, serie, siguiente: 1 })
      .onConflictDoNothing();
    const [fila] = await tx
      .select()
      .from(comprobanteCorrelativos)
      .where(
        and(
          eq(comprobanteCorrelativos.tipo, tipo),
          eq(comprobanteCorrelativos.serie, serie),
        ),
      )
      .for('update');
    await tx
      .update(comprobanteCorrelativos)
      .set({ siguiente: fila.siguiente + 1 })
      .where(
        and(
          eq(comprobanteCorrelativos.tipo, tipo),
          eq(comprobanteCorrelativos.serie, serie),
        ),
      );
    return fila.siguiente;
  }

  // ---------- Envío a Nubefact ----------

  /**
   * Envía (o reenvía) el comprobante con su mismo número. Si Nubefact dice
   * que ya existe (código 23):
   * - en un reintento, es el nuestro (llegó, pero se perdió la respuesta): se
   *   consulta y se toma ese estado;
   * - en el primer envío, ese número lo usó otro sistema (p. ej. pruebas en la
   *   cuenta demo): se toma el siguiente número libre de la serie.
   */
  private async enviar(c: Comprobante, saltos = 0): Promise<Comprobante> {
    const primerEnvio = c.intentos === 0;
    // Se cuenta antes de llamar: si el proceso cae a mitad, el reintento ya
    // sabe que el documento pudo llegar a Nubefact.
    await this.db
      .update(comprobantes)
      .set({ intentos: c.intentos + 1 })
      .where(eq(comprobantes.id, c.id));
    const solicitud = {
      ...(c.solicitud as Record<string, unknown>),
      fecha_de_emision: fechaNubefact(),
    };
    let r = await this.nubefact.generar(solicitud);
    // Número tomado por otro sistema y ya se saltaron muchos: queda con error
    // (nunca se toma un documento ajeno). Vuelve a 0 intentos para que
    // «Reintentar» siga buscando un número libre.
    let numeroAjeno = false;
    if (!r.ok && r.codigo === 23) {
      if (primerEnvio && saltos < MAX_SALTOS_NUMERO) {
        this.logger.warn(
          `${c.serie}-${c.numero} ya existe en Nubefact: se usa el siguiente número`,
        );
        return this.enviar(await this.renumerar(c), saltos + 1);
      }
      if (primerEnvio) {
        numeroAjeno = true;
        r = {
          ok: false,
          red: false,
          codigo: 23,
          error: `${c.serie}-${c.numero} y los ${MAX_SALTOS_NUMERO} anteriores ya existen en Nubefact: sube el siguiente número de la serie en Configuración → Facturación electrónica y pulsa Reintentar`,
        };
      } else
        r = await this.nubefact.consultar(
          CODIGO_TIPO_COMPROBANTE[c.tipo],
          c.serie,
          c.numero,
        );
    }
    const cambios: Partial<typeof comprobantes.$inferInsert> = {
      solicitud,
      intentos: numeroAjeno ? 0 : c.intentos + 1,
      updatedAt: new Date(),
    };
    if (r.ok)
      Object.assign(cambios, this.segunRespuesta(c, r.respuesta), {
        errores: null,
      });
    else
      Object.assign(cambios, {
        estado: r.red ? 'pendiente' : 'error',
        errores: r.codigo ? `${r.error} (código ${r.codigo})` : r.error,
        respuesta: r.respuesta ?? null,
      });
    const [fila] = await this.db
      .update(comprobantes)
      .set(cambios)
      .where(eq(comprobantes.id, c.id))
      .returning();
    await this.alAnularOriginal(fila);
    return fila;
  }

  /** Le da al comprobante el siguiente número libre de su serie. */
  private renumerar(c: Comprobante): Promise<Comprobante> {
    return this.db.transaction(async (tx) => {
      const numero = await this.reservarNumero(tx, c.tipo, c.serie);
      const [fila] = await tx
        .update(comprobantes)
        .set({
          numero,
          intentos: 0,
          solicitud: { ...(c.solicitud as Record<string, unknown>), numero },
        })
        .where(eq(comprobantes.id, c.id))
        .returning();
      return fila;
    });
  }

  private segunRespuesta(c: Comprobante, r: RespuestaNubefact) {
    const codigo = Number(r.sunat_responsecode ?? '');
    const rechazado = !r.aceptada_por_sunat && codigo >= 2000 && codigo < 4000;
    const estado: EstadoComprobante =
      c.estado === 'anulado' || r.anulado
        ? 'anulado'
        : r.aceptada_por_sunat
          ? 'aceptado'
          : rechazado
            ? 'rechazado'
            : 'enviado';
    const nota = [r.sunat_description, r.sunat_note, r.sunat_soap_error]
      .filter(Boolean)
      .join(' · ');
    return {
      estado,
      respuesta: r,
      enlace: r.enlace || c.enlace,
      enlacePdf: r.enlace_del_pdf || c.enlacePdf,
      enlaceXml: r.enlace_del_xml || c.enlaceXml,
      enlaceCdr: r.enlace_del_cdr || c.enlaceCdr,
      aceptadaSunat: !!r.aceptada_por_sunat,
      sunatDescripcion: nota || null,
      codigoHash: r.codigo_hash || c.codigoHash,
      cadenaQr: r.cadena_para_codigo_qr || c.cadenaQr,
    };
  }

  /** Una nota de crédito recibida por Nubefact deja anulado al original. */
  private async alAnularOriginal(c: Comprobante) {
    if (c.tipo !== 'nota_credito' || !c.modificaId) return;
    if (c.estado !== 'enviado' && c.estado !== 'aceptado') return;
    await this.db
      .update(comprobantes)
      .set({ estado: 'anulado', updatedAt: new Date() })
      .where(eq(comprobantes.id, c.modificaId));
  }

  /**
   * Reintenta uno pendiente o con error, con el mismo número. Si es por un
   * dato del cliente, se puede corregir aquí (el tipo y la serie no cambian).
   */
  async reintentar(id: string, cliente?: ClienteComprobante) {
    const c = await this.uno(id);
    if (c.estado !== 'pendiente' && c.estado !== 'error')
      throw new ConflictException(
        `${c.serie}-${c.numero} ya está en Nubefact: consulta su estado`,
      );
    if (cliente && c.tipo !== 'nota_credito') {
      const nuevo = clienteParaComprobante(c.tipo, cliente, Number(c.total));
      if (!nuevo.ok) throw new BadRequestException(nuevo.motivo);
      const k = nuevo.cliente;
      const [act] = await this.db
        .update(comprobantes)
        .set({
          clienteTipoDoc: k.cliente_tipo_de_documento,
          clienteNumeroDoc: k.cliente_numero_de_documento,
          clienteDenominacion: k.cliente_denominacion,
          clienteDireccion: k.cliente_direccion || null,
          clienteEmail: k.cliente_email || null,
          solicitud: { ...(c.solicitud as Record<string, unknown>), ...k },
        })
        .where(eq(comprobantes.id, id))
        .returning();
      return this.vista(await this.enviar(act));
    }
    return this.vista(await this.enviar(c));
  }

  async consultar(id: string) {
    const c = await this.uno(id);
    if (c.estado === 'pendiente' || c.estado === 'error')
      throw new ConflictException('Aún no está en Nubefact: usa Reintentar');
    const r = await this.nubefact.consultar(
      CODIGO_TIPO_COMPROBANTE[c.tipo],
      c.serie,
      c.numero,
    );
    if (!r.ok) throw new BadRequestException(`Nubefact: ${r.error}`);
    const [fila] = await this.db
      .update(comprobantes)
      .set({ ...this.segunRespuesta(c, r.respuesta), updatedAt: new Date() })
      .where(eq(comprobantes.id, id))
      .returning();
    await this.alAnularOriginal(fila);
    return this.vista(fila);
  }

  /** Pendientes por falla de red: se reintentan solos (tarea periódica). */
  async reintentarPendientes() {
    const filas = await this.db
      .select()
      .from(comprobantes)
      .where(
        and(
          eq(comprobantes.estado, 'pendiente'),
          lt(comprobantes.intentos, 10),
          lt(comprobantes.updatedAt, new Date(Date.now() - 2 * 60_000)),
        ),
      )
      .limit(20);
    for (const c of filas) await this.enviar(c).catch(() => undefined);
    return filas.length;
  }

  // ---------- Nota de crédito ----------

  /**
   * Nota de crédito por anulación de la operación (tipo 1): misma serie del
   * original, su propio correlativo y las mismas líneas. Nunca se borra nada.
   */
  async notaCredito(id: string, motivo: string, usuarioId: string | null) {
    const original = await this.uno(id);
    if (original.tipo === 'nota_credito')
      throw new BadRequestException(
        'No se emite una nota de crédito sobre otra nota',
      );
    if (original.estado === 'anulado')
      throw new ConflictException(
        `${original.serie}-${original.numero} ya está anulado`,
      );
    if (original.estado === 'pendiente' || original.estado === 'error')
      throw new ConflictException(
        `${original.serie}-${original.numero} no llegó a Nubefact: reinténtalo o déjalo sin emitir`,
      );
    const config = await this.filaConfig();
    const base = original.solicitud as Record<string, unknown>;
    const nota = await this.db.transaction(async (tx) => {
      const [abierta] = await tx
        .select({
          id: comprobantes.id,
          serie: comprobantes.serie,
          numero: comprobantes.numero,
        })
        .from(comprobantes)
        .where(
          and(
            eq(comprobantes.modificaId, id),
            inArray(comprobantes.estado, ['pendiente', 'enviado', 'aceptado']),
          ),
        );
      if (abierta)
        throw new ConflictException(
          `Ya tiene la nota de crédito ${abierta.serie}-${abierta.numero}`,
        );
      const numero = await this.reservarNumero(
        tx,
        'nota_credito',
        original.serie,
      );
      const solicitud = {
        ...base,
        tipo_de_comprobante: 3,
        serie: original.serie,
        numero,
        fecha_de_emision: fechaNubefact(),
        documento_que_se_modifica_tipo: CODIGO_TIPO_COMPROBANTE[original.tipo],
        documento_que_se_modifica_serie: original.serie,
        documento_que_se_modifica_numero: original.numero,
        tipo_de_nota_de_credito: 1,
        observaciones: motivo.slice(0, 250),
        enviar_automaticamente_a_la_sunat: config.enviarSunat,
        formato_de_pdf: config.formatoPdf,
      };
      const [fila] = await tx
        .insert(comprobantes)
        .values({
          tipo: 'nota_credito',
          serie: original.serie,
          numero,
          origen: original.origen,
          pedidoId: original.pedidoId,
          ramoPedidoId: original.ramoPedidoId,
          suscripcionPagoId: original.suscripcionPagoId,
          modificaId: original.id,
          motivo,
          clienteTipoDoc: original.clienteTipoDoc,
          clienteNumeroDoc: original.clienteNumeroDoc,
          clienteDenominacion: original.clienteDenominacion,
          clienteDireccion: original.clienteDireccion,
          clienteEmail: original.clienteEmail,
          totalGravada: original.totalGravada,
          totalIgv: original.totalIgv,
          total: original.total,
          solicitud,
          emitidoPor: usuarioId,
        })
        .returning();
      return fila;
    });
    return this.vista(await this.enviar(nota));
  }

  /**
   * Al cancelar una venta: si tiene comprobante en Nubefact, emite la nota de
   * crédito; si nunca llegó (pendiente o con error), lo marca anulado sin
   * enviarlo. No lanza: la cancelación no se detiene por la facturación.
   */
  async alCancelar(
    origen: 'pedido' | 'ramo',
    id: string,
    motivo: string | null,
  ) {
    try {
      const config = await this.filaConfig();
      const col =
        origen === 'pedido' ? comprobantes.pedidoId : comprobantes.ramoPedidoId;
      const [c] = await this.db
        .select()
        .from(comprobantes)
        .where(and(eq(col, id), VIGENTE));
      if (!c) return null;
      if (c.estado === 'pendiente' || c.estado === 'error') {
        await this.db
          .update(comprobantes)
          .set({
            estado: 'anulado',
            errores: 'Venta cancelada antes de enviarse',
            updatedAt: new Date(),
          })
          .where(eq(comprobantes.id, c.id));
        return null;
      }
      if (!config.notaCreditoAlCancelar) return null;
      return await this.notaCredito(
        c.id,
        `Anulación: venta cancelada${motivo ? ` (${motivo})` : ''}`.slice(
          0,
          100,
        ),
        null,
      );
    } catch (e) {
      this.logger.error(
        `Nota de crédito al cancelar ${origen} ${id}: ${(e as Error).message}`,
      );
      return null;
    }
  }

  // ---------- Shopify ----------

  /**
   * Pedido de Shopify pagado: boleta, o factura si la nota o un atributo del
   * pedido trae un RUC válido (razón social de la empresa de facturación o
   * del nombre; dirección de facturación). No lanza.
   */
  async emitirShopify(pedidoId: string) {
    try {
      const config = await this.filaConfig();
      if (!config.emitirShopify) return null;
      const [p] = await this.db
        .select({
          total: pedidos.total,
          pagado: pedidos.totalPagado,
          estado: pedidos.estado,
        })
        .from(pedidos)
        .where(eq(pedidos.id, pedidoId));
      if (
        !p ||
        p.estado === 'cancelado' ||
        Number(p.pagado) + 0.009 < Number(p.total)
      )
        return null;
      const [ya] = await this.db
        .select({ id: comprobantes.id })
        .from(comprobantes)
        .where(and(eq(comprobantes.pedidoId, pedidoId), VIGENTE));
      if (ya) return null;
      const [sp] = await this.db
        .select({
          payload: shopifyPedidos.payload,
          email: shopifyPedidos.email,
          nombre: shopifyPedidos.clienteNombre,
        })
        .from(shopifyPedidos)
        .where(eq(shopifyPedidos.pedidoId, pedidoId));
      const datos = datosFacturaShopify(
        sp?.payload,
        sp?.nombre ?? '',
        sp?.email ?? '',
      );
      let input: EmitirComprobanteInput = {
        tipo: 'boleta',
        cliente: {
          tipoDoc: datos.dni ? 'dni' : 'ninguno',
          numero: datos.dni ?? '',
          denominacion: datos.nombre,
          email: datos.email,
        },
      };
      if (datos.ruc)
        input = {
          tipo: 'factura',
          cliente: {
            tipoDoc: 'ruc',
            numero: datos.ruc,
            denominacion: datos.razonSocial,
            direccion: datos.direccion,
            email: datos.email,
          },
        };
      return await this.emitir('pedido', pedidoId, input, null);
    } catch (e) {
      this.logger.warn(
        `Comprobante de Shopify (${pedidoId}): ${(e as Error).message}`,
      );
      return null;
    }
  }

  /** Pedidos de Shopify sin comprobante (para emitir por si faltó). */
  async pedidoEsDeShopify(pedidoId: string) {
    const [p] = await this.db
      .select({ canal: pedidos.canal })
      .from(pedidos)
      .where(eq(pedidos.id, pedidoId));
    return p?.canal === 'shopify';
  }
}

interface DireccionPayload {
  name?: string | null;
  company?: string | null;
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
}

/** Lee del pedido de Shopify los datos para la boleta o factura. */
export function datosFacturaShopify(
  payload: unknown,
  nombre: string,
  email: string,
) {
  const o = (payload ?? {}) as {
    note?: string | null;
    note_attributes?: { name?: string; value?: unknown }[];
    billing_address?: DireccionPayload | null;
    shipping_address?: DireccionPayload | null;
    line_items?: { properties?: { name?: string; value?: unknown }[] }[];
  };
  const atributos = [
    ...(o.note_attributes ?? []),
    ...(o.line_items ?? []).flatMap((l) => l.properties ?? []),
  ].map((a) => ({
    nombre: String(a.name ?? '').toLowerCase(),
    valor: String(a.value ?? ''),
  }));
  const textos = [
    o.note ?? '',
    ...atributos.map((a) => a.valor),
    o.billing_address?.company ?? '',
  ];
  const ruc = textos.map((t) => detectarRuc(t)).find(Boolean) ?? null;
  const atributo = (...claves: string[]) =>
    atributos
      .find((a) => claves.some((k) => a.nombre.includes(k)) && a.valor.trim())
      ?.valor.trim() ?? '';
  const dniTexto = atributo('dni');
  const dni = /^\d{8}$/.test(dniTexto.replace(/\D/g, ''))
    ? dniTexto.replace(/\D/g, '')
    : null;
  const fact = o.billing_address ?? o.shipping_address ?? {};
  const razonSocial =
    atributo('razón social', 'razon social', 'empresa') ||
    (fact.company && !detectarRuc(fact.company) ? fact.company : '') ||
    fact.name ||
    nombre;
  const direccion =
    atributo('dirección fiscal', 'direccion fiscal') ||
    [fact.address1, fact.address2, fact.city].filter(Boolean).join(', ');
  return {
    ruc,
    dni,
    razonSocial,
    direccion: direccion.slice(0, 100),
    nombre: fact.name || nombre,
    email,
  };
}
