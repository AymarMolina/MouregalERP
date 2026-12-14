import { FacturacionService } from '../facturacion/facturacion.service';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, or, sql } from 'drizzle-orm';
import {
  ESTADO_PEDIDO_RAMO,
  ESTADO_PEDIDO_RAMO_ETIQUETA,
  TRANSICIONES_RAMO,
  cotizarRamo,
  etiquetaHorario,
  normalizarNombre,
  type CatalogoRamos,
  type ColorRamo,
  type EnvolturaRamoInput,
  type EstadoPedidoRamo,
  type EstiloRamoInput,
  type ExtraRamoInput,
  type FlorRamoInput,
  type PagoRamoInput,
  type PedidoRamo,
  type ReglasRamosInput,
} from '@erp/shared';
import { DB } from '../../db/db.module';
import type { Db, Exec, Tx } from '../../db/client';
import {
  clientes,
  insumos,
  ramoDistritos,
  ramoEnvolturaColores,
  ramoEnvolturas,
  ramoEstilos,
  ramoExtras,
  ramoFlorColores,
  ramoFlores,
  ramoPagos,
  ramoPedidoHistorial,
  ramoPedidos,
  ramoReglas,
  usuarios,
} from '../../db/schema';
import { KardexService } from '../inventario/kardex.service';
import { DisponibilidadService } from '../pedidos/disponibilidad.service';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** El mismo candado que la creación de pedidos: dos ventas no reservan lo mismo. */
const LOCK_RESERVA_STOCK = sql`select pg_advisory_xact_lock(hashtext('erp:reserva_stock'))`;

/** Fecha (AAAA-MM-DD) y minutos desde medianoche, en hora de Lima. */
export function ahoraLima(d = new Date()): { fecha: string; minutos: number } {
  const fecha = d.toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
  const [h, m] = d
    .toLocaleTimeString('en-GB', {
      timeZone: 'America/Lima',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
    .split(':')
    .map(Number);
  return { fecha, minutos: (h % 24) * 60 + m };
}

/** Errores del pedido público por campo (422). */
export class ErroresPedidoRamo extends Error {
  constructor(readonly errores: Record<string, string>) {
    super('Datos inválidos');
  }
}

/** La recepción de pedidos está cerrada en Reglas (409). */
export class RecepcionRamosCerrada extends Error {
  constructor() {
    super('Por ahora no estamos recibiendo pedidos de ramos personalizados');
  }
}

type FilaColor = typeof ramoFlorColores.$inferSelect;
type FilaColorEnvoltura = typeof ramoEnvolturaColores.$inferSelect;

const color = (c: FilaColor | FilaColorEnvoltura): ColorRamo => ({
  id: c.colorId,
  nombre: c.nombre,
  hex: c.hex,
  activo: c.activo,
  insumoId: c.insumoId,
  insumoCantidad: Number(c.insumoCantidad),
});

/**
 * Ramos personalizados ("Arma tu ramo" en Shopify).
 *
 * - Precio: lo calcula `cotizarRamo` (shared) con el catálogo del ERP; el
 *   total que manda la web solo se guarda como referencia.
 * - Stock: cada color de flor o envoltura y cada extra puede apuntar a un
 *   insumo. El pedido reserva ese consumo mientras está nuevo, confirmado,
 *   pagado o en preparación (`DisponibilidadService.reservadoRamos`) y lo
 *   descuenta del Kardex (consumo, referencia `ramo`) al pasar a en ruta o
 *   entregado. El catálogo público oculta los colores sin stock y el pedido
 *   se rechaza (422) si ya no alcanza.
 * - Pagos: `ramo_pagos` suma en la caja de quien cobró, en Cobros, en el
 *   Resumen de ventas y en el estado de resultados.
 */
@Injectable()
export class RamosService {
  /** Hora de Lima (se reemplaza en los tests). */
  ahora: () => { fecha: string; minutos: number } = () => ahoraLima();

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly kardex: KardexService,
    private readonly disponibilidad: DisponibilidadService,
    private readonly facturacion: FacturacionService,
  ) {}

  // ---------- Catálogo ----------

  async catalogo(exec: Exec = this.db) {
    const [
      flores,
      coloresF,
      envolturas,
      coloresE,
      extras,
      estilos,
      reglas,
      distritos,
    ] = await Promise.all([
      exec
        .select()
        .from(ramoFlores)
        .orderBy(asc(ramoFlores.orden), asc(ramoFlores.nombre)),
      exec
        .select()
        .from(ramoFlorColores)
        .orderBy(asc(ramoFlorColores.orden), asc(ramoFlorColores.nombre)),
      exec
        .select()
        .from(ramoEnvolturas)
        .orderBy(asc(ramoEnvolturas.orden), asc(ramoEnvolturas.nombre)),
      exec
        .select()
        .from(ramoEnvolturaColores)
        .orderBy(
          asc(ramoEnvolturaColores.orden),
          asc(ramoEnvolturaColores.nombre),
        ),
      exec
        .select()
        .from(ramoExtras)
        .orderBy(asc(ramoExtras.orden), asc(ramoExtras.nombre)),
      exec
        .select()
        .from(ramoEstilos)
        .orderBy(asc(ramoEstilos.orden), asc(ramoEstilos.nombre)),
      exec.select().from(ramoReglas).where(eq(ramoReglas.id, 1)),
      exec
        .select()
        .from(ramoDistritos)
        .orderBy(asc(ramoDistritos.orden), asc(ramoDistritos.nombre)),
    ]);
    const r = reglas[0];
    if (!r)
      throw new NotFoundException('Faltan las reglas de ramos personalizados');
    const catalogo: CatalogoRamos = {
      flores: flores.map((f) => ({
        id: f.id,
        nombre: f.nombre,
        precio: Number(f.precio),
        forma: f.forma,
        imagen: f.imagen,
        nota: f.nota,
        activo: f.activo,
        orden: f.orden,
        colores: coloresF.filter((c) => c.florId === f.id).map(color),
      })),
      envolturas: envolturas.map((e) => ({
        id: e.id,
        nombre: e.nombre,
        precio: Number(e.precio),
        tipo: e.tipo,
        imagen: e.imagen,
        activo: e.activo,
        orden: e.orden,
        colores: coloresE.filter((c) => c.envolturaId === e.id).map(color),
      })),
      extras: extras.map((x) => ({
        id: x.id,
        nombre: x.nombre,
        precio: Number(x.precio),
        icono: x.icono,
        imagen: x.imagen,
        activo: x.activo,
        orden: x.orden,
        insumoId: x.insumoId,
        insumoCantidad: Number(x.insumoCantidad),
      })),
      reglas: {
        minTallos: r.minTallos,
        maxTallos: r.maxTallos,
        precioBase: Number(r.precioBase),
        anticipacionHoras: r.anticipacionHoras,
        horaCorte: r.horaCorte,
        horarios: r.horarios,
        fechasBloqueadas: r.fechasBloqueadas,
        recepcionAbierta: r.recepcionAbierta,
        distritos: distritos.map((d) => ({
          nombre: d.nombre,
          costo: Number(d.costo),
          activo: d.activo,
        })),
      },
    };
    return { catalogo, estilos };
  }

  /**
   * Catálogo con el stock del momento: un color o extra con insumo y sin
   * disponible para al menos una unidad se marca inactivo, y una flor o
   * envoltura sin ningún color disponible también.
   */
  private async catalogoConStock(exec: Exec = this.db) {
    const [{ catalogo, estilos }, disponible] = await Promise.all([
      this.catalogo(exec),
      this.disponibilidad.disponibleDe(exec),
    ]);
    const hay = (insumoId: string | null, cantidad: number) =>
      !insumoId || disponible(insumoId) >= cantidad;
    const conStock = (cs: ColorRamo[]) =>
      cs.map((c) => ({
        ...c,
        activo: c.activo && hay(c.insumoId, c.insumoCantidad),
      }));
    for (const f of catalogo.flores) {
      f.colores = conStock(f.colores);
      if (f.colores.length && !f.colores.some((c) => c.activo))
        f.activo = false;
    }
    for (const e of catalogo.envolturas) {
      e.colores = conStock(e.colores);
      if (e.colores.length && !e.colores.some((c) => c.activo))
        e.activo = false;
    }
    for (const x of catalogo.extras)
      x.activo = x.activo && hay(x.insumoId, x.insumoCantidad);
    return { catalogo, estilos, disponible };
  }

  /** GET público: solo lo activo y con stock, con el formato acordado con la web. */
  async catalogoPublico() {
    const { catalogo, estilos } = await this.catalogoConStock();
    const colores = (cs: ColorRamo[]) =>
      cs
        .filter((c) => c.activo)
        .map((c) => ({ id: c.id, nombre: c.nombre, hex: c.hex }));
    const flores = catalogo.flores.filter((f) => f.activo);
    const envolturas = catalogo.envolturas.filter((e) => e.activo);
    const extras = catalogo.extras.filter((x) => x.activo);

    // Un estilo se muestra solo si hoy se puede armar tal cual.
    const estilosDisponibles = estilos.filter((s) => {
      if (!s.activo) return false;
      const ok = cotizarRamo(
        {
          cliente: { nombre: 'x', telefono: '900000000' },
          recibe: null,
          flores: s.receta.flores.map((f) => ({
            florId: f.flor_id,
            color: f.color,
            cantidad: f.cantidad,
          })),
          envoltura: s.receta.envoltura,
          extras: s.receta.extras,
          entrega: {
            fecha: '2999-01-01',
            horario: catalogo.reglas.horarios[0]?.nombre ?? '',
            distrito:
              catalogo.reglas.distritos.find((d) => d.activo)?.nombre ?? '',
            direccion: 'x',
          },
          dedicatoria: null,
          totalEstimado: null,
          origen: null,
          pagina: null,
        },
        { ...catalogo, reglas: { ...catalogo.reglas, fechasBloqueadas: [] } },
        { fecha: '2999-01-01', minutos: 0 },
      );
      // Solo importan los errores del ramo, no los de la entrega de prueba.
      return (
        ok.ok || Object.keys(ok.errores).every((k) => k.startsWith('entrega.'))
      );
    });

    const r = catalogo.reglas;
    return {
      flores: flores.map((f) => ({
        id: f.id,
        nombre: f.nombre,
        precio: f.precio,
        forma: f.forma,
        imagen: f.imagen,
        nota: f.nota,
        activo: true,
        colores: colores(f.colores),
      })),
      envolturas: envolturas.map((e) => ({
        id: e.id,
        nombre: e.nombre,
        precio: e.precio,
        tipo: e.tipo,
        imagen: e.imagen,
        activo: true,
        colores: colores(e.colores),
      })),
      extras: extras.map((x) => ({
        id: x.id,
        nombre: x.nombre,
        precio: x.precio,
        icono: x.icono,
        imagen: x.imagen,
        activo: true,
      })),
      estilos: estilosDisponibles.map((s) => ({
        nombre: s.nombre,
        descripcion: s.descripcion,
        imagen: s.imagen,
        flores: s.receta.flores,
        envoltura: s.receta.envoltura,
        extras: s.receta.extras,
      })),
      reglas: {
        min_tallos: r.minTallos,
        max_tallos: r.maxTallos,
        precio_base: r.precioBase,
        moneda: 'PEN',
        anticipacion_horas: r.anticipacionHoras,
        hora_corte: r.horaCorte,
        horarios: r.horarios.map((h) => ({
          ...h,
          etiqueta: etiquetaHorario(h),
        })),
        distritos: r.distritos
          .filter((d) => d.activo)
          .map((d) => ({ nombre: d.nombre, costo: d.costo })),
        fechas_bloqueadas: r.fechasBloqueadas,
        recepcion_abierta: r.recepcionAbierta,
      },
    };
  }

  // ---------- Pedido público ----------

  async crearPedido(datos: PedidoRamo, original: unknown) {
    return this.db.transaction(async (tx) => {
      await tx.execute(LOCK_RESERVA_STOCK);
      const { catalogo, disponible } = await this.catalogoConStock(tx);
      if (!catalogo.reglas.recepcionAbierta) throw new RecepcionRamosCerrada();

      // Con el stock del momento: lo agotado sale como "no disponible hoy".
      const c = cotizarRamo(datos, catalogo, this.ahora());
      if (!c.ok) throw new ErroresPedidoRamo(c.errores);
      const cot = c.cotizacion;

      // Lo que pide de más sobre lo disponible (p. ej. 30 rosas con 20 en stock).
      const faltas = this.faltantes(datos, catalogo, disponible);
      if (Object.keys(faltas).length) throw new ErroresPedidoRamo(faltas);

      const clienteId = await this.clientePorTelefono(
        tx,
        datos.cliente.nombre,
        datos.cliente.telefono,
      );

      // Doble envío del mismo formulario: devuelve el pedido de hace un momento.
      const [reciente] = await tx
        .select()
        .from(ramoPedidos)
        .where(
          and(
            eq(ramoPedidos.clienteId, clienteId),
            eq(ramoPedidos.estado, 'nuevo'),
            eq(ramoPedidos.fechaEntrega, datos.entrega.fecha),
            eq(ramoPedidos.total, cot.total.toFixed(2)),
            gte(ramoPedidos.createdAt, new Date(Date.now() - 2 * 60_000)),
          ),
        )
        .orderBy(desc(ramoPedidos.createdAt))
        .limit(1);
      if (reciente)
        return {
          codigo: reciente.codigo,
          total: Number(reciente.total),
          nuevo: false,
        };

      const [p] = await tx
        .insert(ramoPedidos)
        .values({
          clienteId,
          clienteNombre: datos.cliente.nombre,
          clienteTelefono: datos.cliente.telefono,
          recibeNombre: datos.recibe?.nombre ?? null,
          recibeTelefono: datos.recibe?.telefono ?? null,
          fechaEntrega: datos.entrega.fecha,
          horario: cot.horario,
          distrito: cot.distrito,
          direccion: datos.entrega.direccion,
          dedicatoria: datos.dedicatoria,
          cotizacion: cot,
          tallos: cot.tallos,
          total: cot.total.toFixed(2),
          totalEstimado:
            datos.totalEstimado == null ? null : datos.totalEstimado.toFixed(2),
          origen: datos.origen,
          pagina: datos.pagina,
          datosOriginales: original as object,
        })
        .returning();
      await tx.insert(ramoPedidoHistorial).values({
        pedidoId: p.id,
        estadoAnterior: null,
        estadoNuevo: 'nuevo',
        nota: datos.origen
          ? `Llegó desde ${datos.origen}`
          : 'Llegó desde la web',
      });
      return { codigo: p.codigo, total: cot.total, nuevo: true };
    });
  }

  /** Por campo del body: lo que se pide de más sobre el disponible de cada insumo. */
  private faltantes(
    datos: PedidoRamo,
    catalogo: CatalogoRamos,
    disponible: (insumoId: string) => number,
  ): Record<string, string> {
    const usos: {
      campo: string;
      nombre: string;
      insumoId: string;
      cantidad: number;
      porUnidad: number;
    }[] = [];
    const buscar = (cs: ColorRamo[], t: string) =>
      cs.find(
        (c) =>
          normalizarNombre(c.id) === normalizarNombre(t) ||
          normalizarNombre(c.nombre) === normalizarNombre(t),
      );
    datos.flores.forEach((l, i) => {
      const f = catalogo.flores.find((x) => x.id === l.florId);
      const c = f && buscar(f.colores, l.color);
      if (f && c?.insumoId)
        usos.push({
          campo: `flores.${i}.cantidad`,
          nombre: `${f.nombre} ${c.nombre.toLowerCase()}`,
          insumoId: c.insumoId,
          cantidad: l.cantidad * c.insumoCantidad,
          porUnidad: c.insumoCantidad,
        });
    });
    if (datos.envoltura) {
      const e = catalogo.envolturas.find((x) => x.id === datos.envoltura!.id);
      const c = e && buscar(e.colores, datos.envoltura.color);
      if (e && c?.insumoId)
        usos.push({
          campo: 'envoltura.color',
          nombre: e.nombre,
          insumoId: c.insumoId,
          cantidad: c.insumoCantidad,
          porUnidad: c.insumoCantidad,
        });
    }
    datos.extras.forEach((id, i) => {
      const x = catalogo.extras.find((e) => e.id === id);
      if (x?.insumoId)
        usos.push({
          campo: `extras.${i}`,
          nombre: x.nombre,
          insumoId: x.insumoId,
          cantidad: x.insumoCantidad,
          porUnidad: x.insumoCantidad,
        });
    });
    const usado = new Map<string, number>();
    const errores: Record<string, string> = {};
    for (const u of usos) {
      const antes = usado.get(u.insumoId) ?? 0;
      usado.set(u.insumoId, antes + u.cantidad);
      const libre = disponible(u.insumoId) - antes;
      if (u.cantidad > libre + 1e-9) {
        const unidades = Math.max(0, Math.floor((libre + 1e-9) / u.porUnidad));
        errores[u.campo] =
          unidades > 0
            ? `${u.nombre}: solo nos quedan ${unidades} para hoy`
            : `${u.nombre}: no disponible hoy`;
      }
    }
    return errores;
  }

  /** Reutiliza el cliente con ese celular (los últimos 9 dígitos) o lo crea. */
  private async clientePorTelefono(
    tx: Tx,
    nombre: string,
    telefono: string,
  ): Promise<string> {
    const [existente] = await tx
      .select({ id: clientes.id })
      .from(clientes)
      .where(
        sql`right(regexp_replace(coalesce(${clientes.telefono}, ''), '[^0-9]', '', 'g'), 9) = ${telefono}`,
      )
      .orderBy(asc(clientes.createdAt))
      .limit(1);
    if (existente) return existente.id;
    const [nuevo] = await tx
      .insert(clientes)
      .values({ nombre, telefono })
      .returning({ id: clientes.id });
    return nuevo.id;
  }

  // ---------- Bandeja ----------

  async resumen() {
    const hoy = this.ahora().fecha;
    const [r] = await this.db
      .select({
        nuevos: sql<number>`count(*) filter (where ${ramoPedidos.estado} = 'nuevo')::int`,
        paraHoy: sql<number>`count(*) filter (where ${ramoPedidos.fechaEntrega} = ${hoy} and ${ramoPedidos.estado} not in ('entregado', 'cancelado'))::int`,
        ultimoAt: sql<string | null>`max(${ramoPedidos.createdAt})`,
      })
      .from(ramoPedidos);
    return { nuevos: r.nuevos, paraHoy: r.paraHoy, ultimoAt: r.ultimoAt };
  }

  async listar(filtro: {
    estado?: string;
    q?: string;
    desde?: string;
    hasta?: string;
  }) {
    const condiciones = [];
    if (
      filtro.estado &&
      (ESTADO_PEDIDO_RAMO as readonly string[]).includes(filtro.estado)
    )
      condiciones.push(
        eq(ramoPedidos.estado, filtro.estado as EstadoPedidoRamo),
      );
    if (filtro.desde && /^\d{4}-\d{2}-\d{2}$/.test(filtro.desde))
      condiciones.push(sql`${ramoPedidos.fechaEntrega} >= ${filtro.desde}`);
    if (filtro.hasta && /^\d{4}-\d{2}-\d{2}$/.test(filtro.hasta))
      condiciones.push(sql`${ramoPedidos.fechaEntrega} <= ${filtro.hasta}`);
    const q = filtro.q?.trim();
    if (q) {
      const patron = `%${q}%`;
      const digitos = q.replace(/\D/g, '');
      condiciones.push(
        or(
          sql`${ramoPedidos.codigo} ilike ${patron}`,
          sql`${ramoPedidos.clienteNombre} ilike ${patron}`,
          sql`coalesce(${ramoPedidos.recibeNombre}, '') ilike ${patron}`,
          ...(digitos.length >= 3
            ? [sql`${ramoPedidos.clienteTelefono} like ${`%${digitos}%`}`]
            : []),
        )!,
      );
    }
    const filas = await this.db
      .select({
        id: ramoPedidos.id,
        codigo: ramoPedidos.codigo,
        estado: ramoPedidos.estado,
        cliente: ramoPedidos.clienteNombre,
        telefono: ramoPedidos.clienteTelefono,
        recibe: ramoPedidos.recibeNombre,
        fechaEntrega: ramoPedidos.fechaEntrega,
        horario: ramoPedidos.horario,
        distrito: ramoPedidos.distrito,
        tallos: ramoPedidos.tallos,
        total: ramoPedidos.total,
        totalPagado: ramoPedidos.totalPagado,
        createdAt: ramoPedidos.createdAt,
      })
      .from(ramoPedidos)
      .where(condiciones.length ? and(...condiciones) : undefined)
      .orderBy(desc(ramoPedidos.createdAt))
      .limit(500);
    const conteo = await this.db
      .select({ estado: ramoPedidos.estado, n: sql<number>`count(*)::int` })
      .from(ramoPedidos)
      .groupBy(ramoPedidos.estado);
    return {
      pedidos: filas.map((f) => ({
        ...f,
        total: Number(f.total),
        totalPagado: Number(f.totalPagado),
        saldo: r2(Number(f.total) - Number(f.totalPagado)),
      })),
      porEstado: Object.fromEntries(
        conteo.map((c) => [c.estado, c.n]),
      ) as Partial<Record<EstadoPedidoRamo, number>>,
    };
  }

  async detalle(id: string) {
    const [p] = await this.db
      .select()
      .from(ramoPedidos)
      .where(eq(ramoPedidos.id, id));
    if (!p) throw new NotFoundException('Pedido de ramo no encontrado');
    const [pagos, historial] = await Promise.all([
      this.db
        .select({
          id: ramoPagos.id,
          monto: ramoPagos.monto,
          metodo: ramoPagos.metodo,
          referencia: ramoPagos.referencia,
          pagadoAt: ramoPagos.pagadoAt,
          registradoPor: usuarios.nombre,
        })
        .from(ramoPagos)
        .leftJoin(usuarios, eq(usuarios.id, ramoPagos.registradoPor))
        .where(eq(ramoPagos.pedidoId, id))
        .orderBy(asc(ramoPagos.pagadoAt)),
      this.db
        .select({
          id: ramoPedidoHistorial.id,
          estadoAnterior: ramoPedidoHistorial.estadoAnterior,
          estadoNuevo: ramoPedidoHistorial.estadoNuevo,
          nota: ramoPedidoHistorial.nota,
          usuario: usuarios.nombre,
          createdAt: ramoPedidoHistorial.createdAt,
        })
        .from(ramoPedidoHistorial)
        .leftJoin(usuarios, eq(usuarios.id, ramoPedidoHistorial.usuarioId))
        .where(eq(ramoPedidoHistorial.pedidoId, id))
        .orderBy(asc(ramoPedidoHistorial.createdAt)),
    ]);
    const insumosUsados = p.cotizacion.consumo.length
      ? await this.db
          .select({
            id: insumos.id,
            nombre: insumos.nombre,
            unidad: insumos.unidadBase,
          })
          .from(insumos)
          .where(
            inArray(
              insumos.id,
              p.cotizacion.consumo.map((c) => c.insumoId),
            ),
          )
      : [];
    const nombreInsumo = new Map(insumosUsados.map((i) => [i.id, i]));
    return {
      ...p,
      total: Number(p.total),
      totalPagado: Number(p.totalPagado),
      totalEstimado: p.totalEstimado == null ? null : Number(p.totalEstimado),
      saldo: r2(Number(p.total) - Number(p.totalPagado)),
      siguientes: TRANSICIONES_RAMO[p.estado],
      consumo: p.cotizacion.consumo.map((c) => ({
        ...c,
        insumo: nombreInsumo.get(c.insumoId)?.nombre ?? 'Insumo borrado',
        unidad: nombreInsumo.get(c.insumoId)?.unidad ?? null,
      })),
      pagos: pagos.map((x) => ({ ...x, monto: Number(x.monto) })),
      historial,
    };
  }

  private async bloquear(tx: Tx, id: string) {
    const [p] = await tx
      .select()
      .from(ramoPedidos)
      .where(eq(ramoPedidos.id, id))
      .for('update');
    if (!p) throw new NotFoundException('Pedido de ramo no encontrado');
    return p;
  }

  async cambiarEstado(
    id: string,
    estado: EstadoPedidoRamo,
    nota: string | undefined,
    usuarioId: string,
  ) {
    const r = await this.db.transaction(async (tx) => {
      const p = await this.bloquear(tx, id);
      if (p.estado === estado) return { aviso: null };
      if (!TRANSICIONES_RAMO[p.estado].includes(estado))
        throw new ConflictException(
          estado === 'pagado'
            ? 'Para marcarlo pagado, registra el pago'
            : `No se puede pasar de ${ESTADO_PEDIDO_RAMO_ETIQUETA[p.estado].toLowerCase()} a ${ESTADO_PEDIDO_RAMO_ETIQUETA[estado].toLowerCase()}`,
        );
      let aviso: string | null = null;
      let stockDescontadoAt = p.stockDescontadoAt;
      // Sale de la tienda: descuenta lo que reservaba.
      if (
        (estado === 'en_ruta' || estado === 'entregado') &&
        !p.stockDescontadoAt
      ) {
        const consumo = p.cotizacion.consumo;
        if (consumo.length) {
          await this.kardex.registrarSalidas(
            tx,
            consumo.map((c) => ({
              insumoId: c.insumoId,
              tipo: 'consumo' as const,
              salida: c.cantidad,
              referenciaTipo: 'ramo',
              referenciaId: p.id,
              nota: `Ramo ${p.codigo}`,
              usuarioId,
            })),
          );
        } else
          aviso =
            'No descontó stock: ningún color ni extra de este ramo tiene insumo asignado';
        stockDescontadoAt = new Date();
      }
      await tx
        .update(ramoPedidos)
        .set({ estado, stockDescontadoAt, updatedAt: new Date() })
        .where(eq(ramoPedidos.id, id));
      await tx.insert(ramoPedidoHistorial).values({
        pedidoId: id,
        estadoAnterior: p.estado,
        estadoNuevo: estado,
        nota: nota || null,
        usuarioId,
      });
      return { aviso };
    });
    if (estado === 'cancelado')
      await this.facturacion.alCancelar('ramo', id, nota ?? null);
    return { ...(await this.detalle(id)), aviso: r.aviso };
  }

  async registrarPago(id: string, input: PagoRamoInput, usuarioId: string) {
    await this.db.transaction(async (tx) => {
      const p = await this.bloquear(tx, id);
      if (p.estado === 'cancelado')
        throw new ConflictException('El pedido está cancelado');
      const saldo = r2(Number(p.total) - Number(p.totalPagado));
      if (saldo <= 0) throw new ConflictException('El pedido ya está pagado');
      const monto = r2(input.monto ?? saldo);
      if (monto > saldo)
        throw new BadRequestException(
          `El monto pasa el saldo (S/ ${saldo.toFixed(2)})`,
        );
      await tx.insert(ramoPagos).values({
        pedidoId: id,
        monto: monto.toFixed(2),
        metodo: input.metodo,
        referencia: input.referencia || null,
        registradoPor: usuarioId,
      });
      const pagado = r2(Number(p.totalPagado) + monto);
      const pasaAPagado =
        pagado >= Number(p.total) &&
        (p.estado === 'nuevo' || p.estado === 'confirmado');
      await tx
        .update(ramoPedidos)
        .set({
          totalPagado: pagado.toFixed(2),
          ...(pasaAPagado ? { estado: 'pagado' as const } : {}),
          updatedAt: new Date(),
        })
        .where(eq(ramoPedidos.id, id));
      if (pasaAPagado)
        await tx.insert(ramoPedidoHistorial).values({
          pedidoId: id,
          estadoAnterior: p.estado,
          estadoNuevo: 'pagado',
          nota: `Pago de S/ ${monto.toFixed(2)} (${input.metodo})`,
          usuarioId,
        });
    });
    return this.detalle(id);
  }

  async guardarNotas(id: string, notas: string) {
    const r = await this.db
      .update(ramoPedidos)
      .set({ notas: notas || null, updatedAt: new Date() })
      .where(eq(ramoPedidos.id, id))
      .returning({ id: ramoPedidos.id });
    if (!r.length) throw new NotFoundException('Pedido de ramo no encontrado');
    return this.detalle(id);
  }

  // ---------- Mantenimiento del catálogo (admin) ----------

  /** Catálogo completo para el panel, con el insumo de cada color y su disponible. */
  async catalogoAdmin() {
    const [{ catalogo, estilos }, lista, disponible] = await Promise.all([
      this.catalogo(),
      this.db
        .select({
          id: insumos.id,
          nombre: insumos.nombre,
          codigo: insumos.codigo,
          unidad: insumos.unidadBase,
        })
        .from(insumos)
        .where(eq(insumos.activo, true))
        .orderBy(asc(insumos.nombre)),
      this.disponibilidad.disponibleDe(),
    ]);
    return {
      ...catalogo,
      estilos: estilos.map((s) => ({ ...s, ...s.receta })),
      insumos: lista.map((i) => ({ ...i, disponible: disponible(i.id) })),
    };
  }

  async guardarFlor(input: FlorRamoInput) {
    await this.db.transaction(async (tx) => {
      const valores = {
        nombre: input.nombre,
        precio: input.precio.toFixed(2),
        forma: input.forma,
        imagen: input.imagen,
        nota: input.nota,
        activo: input.activo,
        orden: input.orden,
        updatedAt: new Date(),
      };
      await tx
        .insert(ramoFlores)
        .values({ id: input.id, ...valores })
        .onConflictDoUpdate({ target: ramoFlores.id, set: valores });
      await tx
        .delete(ramoFlorColores)
        .where(eq(ramoFlorColores.florId, input.id));
      if (input.colores.length)
        await tx.insert(ramoFlorColores).values(
          input.colores.map((c, i) => ({
            florId: input.id,
            colorId: c.id,
            nombre: c.nombre,
            hex: c.hex.toLowerCase(),
            activo: c.activo,
            insumoId: c.insumoId,
            insumoCantidad: String(c.insumoCantidad),
            orden: i + 1,
          })),
        );
    });
    return this.catalogoAdmin();
  }

  async guardarEnvoltura(input: EnvolturaRamoInput) {
    await this.db.transaction(async (tx) => {
      const valores = {
        nombre: input.nombre,
        precio: input.precio.toFixed(2),
        tipo: input.tipo,
        imagen: input.imagen,
        activo: input.activo,
        orden: input.orden,
        updatedAt: new Date(),
      };
      await tx
        .insert(ramoEnvolturas)
        .values({ id: input.id, ...valores })
        .onConflictDoUpdate({ target: ramoEnvolturas.id, set: valores });
      await tx
        .delete(ramoEnvolturaColores)
        .where(eq(ramoEnvolturaColores.envolturaId, input.id));
      if (input.colores.length)
        await tx.insert(ramoEnvolturaColores).values(
          input.colores.map((c, i) => ({
            envolturaId: input.id,
            colorId: c.id,
            nombre: c.nombre,
            hex: c.hex.toLowerCase(),
            activo: c.activo,
            insumoId: c.insumoId,
            insumoCantidad: String(c.insumoCantidad),
            orden: i + 1,
          })),
        );
    });
    return this.catalogoAdmin();
  }

  async guardarExtra(input: ExtraRamoInput) {
    const valores = {
      nombre: input.nombre,
      precio: input.precio.toFixed(2),
      icono: input.icono,
      imagen: input.imagen,
      activo: input.activo,
      orden: input.orden,
      insumoId: input.insumoId,
      insumoCantidad: String(input.insumoCantidad),
      updatedAt: new Date(),
    };
    await this.db
      .insert(ramoExtras)
      .values({ id: input.id, ...valores })
      .onConflictDoUpdate({ target: ramoExtras.id, set: valores });
    return this.catalogoAdmin();
  }

  /** Borra un ítem del catálogo. Los pedidos ya hechos guardan su copia. */
  async eliminar(tipo: 'flor' | 'envoltura' | 'extra', id: string) {
    const tabla =
      tipo === 'flor'
        ? ramoFlores
        : tipo === 'envoltura'
          ? ramoEnvolturas
          : ramoExtras;
    const r = await this.db
      .delete(tabla)
      .where(eq(tabla.id, id))
      .returning({ id: tabla.id });
    if (!r.length) throw new NotFoundException('No existe en el catálogo');
    return this.catalogoAdmin();
  }

  private async validarEstilo(input: EstiloRamoInput) {
    const { catalogo } = await this.catalogo();
    const faltan: string[] = [];
    for (const f of input.flores)
      if (!catalogo.flores.some((x) => x.id === f.flor_id))
        faltan.push(f.flor_id);
    if (
      input.envoltura &&
      !catalogo.envolturas.some((x) => x.id === input.envoltura!.id)
    )
      faltan.push(input.envoltura.id);
    for (const x of input.extras)
      if (!catalogo.extras.some((e) => e.id === x)) faltan.push(x);
    if (faltan.length)
      throw new BadRequestException(
        `No existen en el catálogo: ${faltan.join(', ')}`,
      );
  }

  async guardarEstilo(id: string | null, input: EstiloRamoInput) {
    await this.validarEstilo(input);
    const valores = {
      nombre: input.nombre,
      descripcion: input.descripcion,
      receta: {
        flores: input.flores,
        envoltura: input.envoltura,
        extras: input.extras,
      },
      imagen: input.imagen,
      activo: input.activo,
      orden: input.orden,
      updatedAt: new Date(),
    };
    if (id) {
      const r = await this.db
        .update(ramoEstilos)
        .set(valores)
        .where(eq(ramoEstilos.id, id))
        .returning({ id: ramoEstilos.id });
      if (!r.length) throw new NotFoundException('Estilo no encontrado');
    } else await this.db.insert(ramoEstilos).values(valores);
    return this.catalogoAdmin();
  }

  async eliminarEstilo(id: string) {
    const r = await this.db
      .delete(ramoEstilos)
      .where(eq(ramoEstilos.id, id))
      .returning({ id: ramoEstilos.id });
    if (!r.length) throw new NotFoundException('Estilo no encontrado');
    return this.catalogoAdmin();
  }

  async guardarReglas(input: ReglasRamosInput) {
    await this.db.transaction(async (tx) => {
      await tx
        .update(ramoReglas)
        .set({
          minTallos: input.minTallos,
          maxTallos: input.maxTallos,
          precioBase: input.precioBase.toFixed(2),
          anticipacionHoras: input.anticipacionHoras,
          horaCorte: input.horaCorte,
          horarios: input.horarios,
          fechasBloqueadas: [...new Set(input.fechasBloqueadas)].sort(),
          recepcionAbierta: input.recepcionAbierta,
          updatedAt: new Date(),
        })
        .where(eq(ramoReglas.id, 1));
      await tx.delete(ramoDistritos);
      if (input.distritos.length)
        await tx.insert(ramoDistritos).values(
          input.distritos.map((d, i) => ({
            nombre: d.nombre,
            costo: d.costo.toFixed(2),
            activo: d.activo,
            orden: i + 1,
          })),
        );
    });
    return this.catalogoAdmin();
  }
}
