import { FacturacionService } from '../facturacion/facturacion.service';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  ilike,
  inArray,
  isNull,
  or,
  sql,
} from 'drizzle-orm';
import {
  calcularEnvio,
  calcularSaldo,
  desglosarConsumo,
  esUnidadEntera,
  faltantes,
  repartirUsado,
  sumarRecetas,
  validarDespacho,
  validarEntrega,
  validarTransicion,
  validarDescuento,
  validarCredito,
  descuentoTrabajadora,
  DESCUENTO_TRABAJADORA_PCT,
  totalPedido,
  FOTOS_PEDIDO,
  type ConsumoInput,
  type DespacharInput,
  type EstadoPedido,
  type Canal,
  type LineaCantidad,
  type PedidoInput,
  type PedidoEntrada,
  pedidoInputSchema,
  pedidoItemInputSchema,
  type RolUsuario,
} from '@erp/shared';
import { DB } from '../../db/db.module';
import type { Db, Exec, Tx } from '../../db/client';
import { KardexService } from '../inventario/kardex.service';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { PagosService } from '../pagos/pagos.service';
import {
  clientes,
  consultasProduccion,
  distritos,
  extras,
  insumos,
  pagos,
  pedidoConsumos,
  pedidoHistorialEstado,
  pedidoItemCambios,
  pedidoItemExtras,
  pedidoItems,
  pedidos,
  productoTallas,
  productos,
  pedidoPausas,
  pedidoTrabajadora,
  usuarios,
} from '../../db/schema';
import { creditoDeCliente, deudaDeCliente, evaluarCredito } from './credito';
import { DisponibilidadService } from './disponibilidad.service';
import { UbicacionService } from './ubicacion.service';
import { FotosService } from './fotos.service';
import {
  ItemResolverService,
  type ItemResuelto,
  type ItemSolicitado,
} from './item-resolver.service';

export interface Actor {
  sub: string;
  rol: RolUsuario;
}

/** Pedido de Shopify ya traducido a datos del ERP (ver ShopifyPedidosService). */
export interface PedidoShopifyEntrada {
  shopifyOrderId: string;
  /** "#1001" */
  nombre: string;
  cliente: { nombre: string; telefono: string | null; email: string | null };
  fechaEntrega: string;
  horaEntrega: string;
  /** recojo = envío a provincia por agencia: sin distrito ni vehículo. */
  tipoEntrega?: 'delivery' | 'recojo';
  distritoId: string | null;
  direccion: string | null;
  referencia: string | null;
  /** Va al historial (p. ej. "Envío a provincia por Agencia Shalom: …"). */
  notaEntrega?: string | null;
  nombreReceptor: string | null;
  telefonoReceptor: string | null;
  dedicatoria: string | null;
  lineas: {
    productoId: string;
    talla: ItemSolicitado['talla'];
    cantidad: number;
    precioUnitario: number;
  }[];
  costoEnvio: number;
  descuento: number;
  total: number;
  /** Lo ya cobrado en Shopify. */
  pagado: number;
}

const MENSAJE_ESTADO: Record<EstadoPedido, string> = {
  pendiente: 'Recibimos tu pedido.',
  en_armado: 'Estamos armando tu pedido.',
  listo: 'Tu pedido está listo para salir.',
  en_camino: 'Tu pedido va en camino.',
  entregado: 'Tu pedido fue entregado. ¡Gracias!',
  cancelado: 'Tu pedido fue cancelado.',
};

/** Serializa la reserva de stock entre creaciones de pedido concurrentes (5.3). */
const MESES_CODIGO = [
  'EN',
  'FE',
  'MR',
  'AB',
  'MY',
  'JN',
  'JL',
  'AG',
  'SE',
  'OC',
  'NO',
  'DI',
];
const LOCK_RESERVA_STOCK = sql`select pg_advisory_xact_lock(hashtext('erp:reserva_stock'))`;

@Injectable()
export class PedidosService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly kardexService: KardexService,
    private readonly disponibilidad: DisponibilidadService,
    private readonly resolver: ItemResolverService,
    private readonly pagos: PagosService,
    private readonly config: ConfigService,
    private readonly notificaciones: NotificacionesService,
    private readonly ubicacion: UbicacionService,
    private readonly fotos: FotosService,
    private readonly facturacion: FacturacionService,
  ) {}

  async list(filtros: {
    fecha?: string;
    desde?: string;
    hasta?: string;
    estado?: EstadoPedido;
    estados?: EstadoPedido[];
    canal?: Canal;
    creadoPor?: string;
    q?: string;
  }) {
    const condiciones = [];
    if (filtros.fecha)
      condiciones.push(eq(pedidos.fechaEntrega, filtros.fecha));
    if (filtros.desde)
      condiciones.push(sql`${pedidos.fechaEntrega} >= ${filtros.desde}`);
    if (filtros.hasta)
      condiciones.push(sql`${pedidos.fechaEntrega} <= ${filtros.hasta}`);
    if (filtros.creadoPor)
      condiciones.push(eq(pedidos.creadoPor, filtros.creadoPor));
    if (filtros.estado) condiciones.push(eq(pedidos.estado, filtros.estado));
    if (filtros.estados)
      condiciones.push(inArray(pedidos.estado, filtros.estados));
    if (filtros.canal) condiciones.push(eq(pedidos.canal, filtros.canal));
    const q = filtros.q?.trim();
    if (q) {
      const patron = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
      const porTexto = or(
        ilike(pedidos.nombreReceptor, patron),
        ilike(pedidos.telefonoReceptor, patron),
        ilike(pedidos.direccion, patron),
        ilike(pedidos.codigo, patron),
        // En recojo no hay receptor: se busca también por el cliente.
        sql`exists (select 1 from clientes c where c.id = ${pedidos.clienteId} and (c.nombre ilike ${patron} or c.telefono ilike ${patron}))`,
      );
      const numero = Number(q.replace(/^#/, ''));
      condiciones.push(
        Number.isInteger(numero) && numero > 0
          ? or(porTexto, eq(pedidos.numero, numero))
          : porTexto,
      );
    }

    // Lista "Todos los pedidos": cada fila trae el cliente, el distrito, quién lo
    // vendió y un resumen de los arreglos, para no pedir el detalle uno por uno.
    return this.db
      .select({
        ...getTableColumns(pedidos),
        cliente: clientes.nombre,
        telefonoCliente: clientes.telefono,
        distrito: distritos.nombre,
        vendedora: usuarios.nombre,
        resumen: sql<
          string | null
        >`(select string_agg(${productos.nombre} || ' ' || ${productoTallas.talla}::text || case when ${pedidoItems.cantidad} > 1 then ' × ' || ${pedidoItems.cantidad} else '' end, ', ') from ${pedidoItems} join ${productoTallas} on ${productoTallas.id} = ${pedidoItems.productoTallaId} join ${productos} on ${productos.id} = ${productoTallas.productoId} where ${pedidoItems.pedidoId} = ${pedidos.id})`,
      })
      .from(pedidos)
      .leftJoin(clientes, eq(clientes.id, pedidos.clienteId))
      .leftJoin(distritos, eq(distritos.id, pedidos.distritoId))
      .leftJoin(usuarios, eq(usuarios.id, pedidos.creadoPor))
      .where(condiciones.length ? and(...condiciones) : undefined)
      .orderBy(desc(pedidos.createdAt))
      .limit(500 * (filtros.estados?.length ?? 1));
  }

  async findOne(id: string, exec: Exec = this.db) {
    // Con el cliente y el distrito: la comanda impresa los muestra.
    const [pedido] = await exec
      .select({
        ...getTableColumns(pedidos),
        cliente: clientes.nombre,
        telefonoCliente: clientes.telefono,
        distrito: distritos.nombre,
      })
      .from(pedidos)
      .leftJoin(clientes, eq(clientes.id, pedidos.clienteId))
      .leftJoin(distritos, eq(distritos.id, pedidos.distritoId))
      .where(eq(pedidos.id, id))
      .limit(1);
    if (!pedido) throw new NotFoundException('Pedido no encontrado');

    const filas = await exec
      .select({
        item: pedidoItems,
        producto: productos.nombre,
        talla: productoTallas.talla,
      })
      .from(pedidoItems)
      .innerJoin(
        productoTallas,
        eq(pedidoItems.productoTallaId, productoTallas.id),
      )
      .innerJoin(productos, eq(productoTallas.productoId, productos.id))
      .where(eq(pedidoItems.pedidoId, id));
    const itemIds = filas.map((f) => f.item.id);
    const [itemExtras, cambios, extrasNombres] = itemIds.length
      ? await Promise.all([
          exec
            .select()
            .from(pedidoItemExtras)
            .where(inArray(pedidoItemExtras.pedidoItemId, itemIds)),
          exec
            .select()
            .from(pedidoItemCambios)
            .where(inArray(pedidoItemCambios.pedidoItemId, itemIds)),
          exec
            .select({
              pedidoItemId: pedidoItemExtras.pedidoItemId,
              nombre: extras.nombre,
            })
            .from(pedidoItemExtras)
            .innerJoin(extras, eq(pedidoItemExtras.extraId, extras.id))
            .where(inArray(pedidoItemExtras.pedidoItemId, itemIds)),
        ])
      : [[], [], []];

    const insumoIds = [
      ...new Set(
        filas.flatMap((f) =>
          [f.item.florId, f.item.papelId].filter((x): x is string => !!x),
        ),
      ),
    ];
    const nombres = insumoIds.length
      ? await exec
          .select({ id: insumos.id, nombre: insumos.nombre })
          .from(insumos)
          .where(inArray(insumos.id, insumoIds))
      : [];
    const nombreInsumo = new Map(nombres.map((n) => [n.id, n.nombre]));

    // Cada ítem con lo que la comanda necesita mostrar.
    const items = filas.map((f) => ({
      ...f.item,
      producto: f.producto,
      talla: f.talla,
      flor: nombreInsumo.get(f.item.florId) ?? null,
      papel: f.item.papelId ? (nombreInsumo.get(f.item.papelId) ?? null) : null,
      extras: extrasNombres
        .filter((e) => e.pedidoItemId === f.item.id)
        .map((e) => e.nombre),
      cambios: cambios
        .filter((c) => c.pedidoItemId === f.item.id)
        .map((c) => ({ descripcion: c.descripcion, ajuste: c.ajuste })),
    }));

    return { ...pedido, items, itemExtras, cambios };
  }

  /**
   * Marca la comanda como impresa. `primeraVez` es true solo para quien la marca
   * primero (UPDATE … WHERE comanda_impresa_at IS NULL): así, si hay dos
   * computadoras con la impresión automática, solo una la imprime.
   */
  async marcarComandaImpresa(id: string): Promise<{ primeraVez: boolean }> {
    const [marcado] = await this.db
      .update(pedidos)
      .set({ comandaImpresaAt: new Date() })
      .where(and(eq(pedidos.id, id), isNull(pedidos.comandaImpresaAt)))
      .returning({ id: pedidos.id });
    if (marcado) return { primeraVez: true };
    const [existe] = await this.db
      .select({ id: pedidos.id })
      .from(pedidos)
      .where(eq(pedidos.id, id))
      .limit(1);
    if (!existe) throw new NotFoundException('Pedido no encontrado');
    return { primeraVez: false };
  }

  async historial(id: string) {
    await this.findOne(id);
    return this.db
      .select()
      .from(pedidoHistorialEstado)
      .where(eq(pedidoHistorialEstado.pedidoId, id))
      .orderBy(desc(pedidoHistorialEstado.createdAt));
  }

  async asignar(
    id: string,
    asignacion: { encargadaId?: string | null; repartidorId?: string | null },
  ) {
    await this.findOne(id);
    if (asignacion.encargadaId)
      await this.validarUsuarioConRol(
        asignacion.encargadaId,
        'produccion',
        'encargada',
      );
    if (asignacion.repartidorId)
      await this.validarUsuarioConRol(
        asignacion.repartidorId,
        'delivery',
        'repartidor',
      );

    const [actualizado] = await this.db
      .update(pedidos)
      .set({
        ...(asignacion.encargadaId !== undefined && {
          encargadaId: asignacion.encargadaId,
        }),
        ...(asignacion.repartidorId !== undefined && {
          repartidorId: asignacion.repartidorId,
        }),
        updatedAt: new Date(),
      })
      .where(eq(pedidos.id, id))
      .returning();
    return actualizado;
  }

  private async validarUsuarioConRol(
    usuarioId: string,
    rol: RolUsuario,
    etiqueta: string,
  ) {
    const [u] = await this.db
      .select()
      .from(usuarios)
      .where(eq(usuarios.id, usuarioId))
      .limit(1);
    if (!u || !u.activo || (u.rol !== rol && u.rol !== 'admin'))
      throw new BadRequestException(
        `El usuario elegido como ${etiqueta} no existe, está inactivo o no tiene rol ${rol}`,
      );
  }

  /** Bloquea la fila del pedido hasta el fin de la transacción. */
  private async bloquearPedido(tx: Tx, id: string) {
    const [pedido] = await tx
      .select()
      .from(pedidos)
      .where(eq(pedidos.id, id))
      .for('update')
      .limit(1);
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    return pedido;
  }

  /**
   * Sección 5.6 — transiciones de estado (en_armado → listo va por
   * confirmarConsumo). Todo se valida con el pedido bloqueado, así dos
   * usuarios no pueden mover el mismo pedido a la vez.
   */
  async transicion(
    id: string,
    destino: EstadoPedido,
    nota: string | undefined,
    actor: Actor,
  ) {
    await this.db.transaction((tx) =>
      this.aplicarTransicion(tx, id, destino, nota, actor),
    );
    // Con comprobante emitido: nota de crédito (nunca se borra).
    if (destino === 'cancelado')
      await this.facturacion.alCancelar('pedido', id, nota ?? null);
    return this.findOne(id);
  }

  /**
   * "Enviar link y despachar" (pantalla Delivery): si hay saldo y aún no
   * hay link, lo genera y envía; asigna el repartidor y pasa a en_camino,
   * todo en una sola transacción.
   */
  async despachar(id: string, input: DespacharInput, actor: Actor) {
    await this.db.transaction(async (tx) => {
      const pedido = await this.bloquearPedido(tx, id);
      if (pedido.estado !== 'listo')
        throw new BadRequestException(
          `Solo se despachan pedidos listos (está en "${pedido.estado}")`,
        );

      // Un repartidor se asigna a sí mismo; admin/vendedora pueden elegir uno.
      const repartidorId =
        actor.rol === 'delivery'
          ? actor.sub
          : (input.repartidorId ?? pedido.repartidorId);
      if (repartidorId && repartidorId !== pedido.repartidorId) {
        if (actor.rol !== 'delivery')
          await this.validarUsuarioConRol(
            repartidorId,
            'delivery',
            'repartidor',
          );
        await tx
          .update(pedidos)
          .set({ repartidorId, updatedAt: new Date() })
          .where(eq(pedidos.id, id));
      }

      const saldo = calcularSaldo(
        Number(pedido.total),
        Number(pedido.totalPagado),
      );
      if (
        saldo > 0 &&
        !(await evaluarCredito(tx, { ...pedido, saldo }, true)).aCredito &&
        !(await this.pagos.tieneLinkSaldo(tx, id))
      ) {
        await this.pagos.generarLinkSaldoEnTx(tx, pedido);
      }

      await this.aplicarTransicion(tx, id, 'en_camino', undefined, actor);
    });
    return this.findOne(id);
  }

  private async aplicarTransicion(
    tx: Tx,
    id: string,
    destino: EstadoPedido,
    nota: string | undefined,
    actor: Actor,
  ) {
    const pedido = await this.bloquearPedido(tx, id);

    const v = validarTransicion(
      actor.rol,
      pedido.estado,
      destino,
      pedido.tipoEntrega,
    );
    if (!v.ok) throw new BadRequestException(v.motivo);

    const notas: string[] = [];
    if (nota) notas.push(nota);

    if (destino === 'en_armado') {
      if (!pedido.encargadaId) {
        // Quien de producción empieza a armar sin elegir encargada, se la queda:
        // un paso menos en la mesa.
        if (actor.rol !== 'produccion') {
          throw new BadRequestException(
            'Asigna una encargada antes de pasar a en_armado',
          );
        }
        await tx
          .update(pedidos)
          .set({ encargadaId: actor.sub })
          .where(eq(pedidos.id, id));
        notas.push('Encargada: quien empezó a armar');
      }
      const [consultaAbierta] = await tx
        .select({ id: consultasProduccion.id })
        .from(consultasProduccion)
        .where(
          and(
            eq(consultasProduccion.pedidoId, id),
            eq(consultasProduccion.estado, 'abierta'),
          ),
        )
        .limit(1);
      if (consultaAbierta) {
        throw new BadRequestException(
          'El pedido tiene una consulta abierta; resuélvela antes de armar',
        );
      }
    }

    const saldo = calcularSaldo(
      Number(pedido.total),
      Number(pedido.totalPagado),
    );
    // Fiado (cliente con crédito o deuda de trabajadora): sale y se entrega con saldo.
    const credito: { aCredito: boolean; motivo?: string } =
      saldo > 0 && (destino === 'en_camino' || destino === 'entregado')
        ? await evaluarCredito(tx, { ...pedido, saldo }, true)
        : { aCredito: false };
    const aCredito = credito.aCredito;
    if (destino === 'en_camino') {
      if ((await this.fotos.contar(tx, id)) < FOTOS_PEDIDO.min) {
        throw new BadRequestException(
          'Producción debe subir al menos una foto del arreglo antes de despachar',
        );
      }
      const r = validarDespacho({
        saldo,
        linkSaldoGenerado:
          aCredito || (await this.pagos.tieneLinkSaldo(tx, id)),
      });
      if (!r.ok) throw new BadRequestException(r.motivo);
    }
    if (destino === 'entregado') {
      const r = validarEntrega({
        saldo,
        permitirConSaldo: aCredito || this.permitirEntregaConSaldo(),
      });
      if (!r.ok) throw new BadRequestException(credito.motivo ?? r.motivo);
      if (aCredito)
        notas.push(
          `Entregado a crédito: queda una deuda de S/ ${saldo.toFixed(2)}`,
        );
      else if (r.advertencia) notas.push(r.advertencia);
    }
    if (
      destino === 'cancelado' &&
      (pedido.estado === 'listo' || pedido.estado === 'en_camino')
    ) {
      notas.push(
        'Cancelado: los insumos ya consumidos se reportan como merma, no vuelven al stock',
      );
    }
    if (destino === 'cancelado') {
      // Los cobros pendientes de un pedido cancelado ya no aplican.
      await tx
        .update(pagos)
        .set({ estado: 'anulado' })
        .where(and(eq(pagos.pedidoId, id), eq(pagos.estado, 'pendiente')));
    }

    await tx
      .update(pedidos)
      .set({ estado: destino, updatedAt: new Date() })
      .where(eq(pedidos.id, id));
    await tx.insert(pedidoHistorialEstado).values({
      pedidoId: id,
      estadoAnterior: pedido.estado,
      estadoNuevo: destino,
      usuarioId: actor.sub,
      nota: notas.length ? notas.join(' · ') : undefined,
    });

    await this.notificarEstado(tx, pedido, destino);
  }

  private permitirEntregaConSaldo(): boolean {
    const v = this.config.get<string>('PERMITIR_ENTREGA_CON_SALDO');
    return v === 'true' || v === '1';
  }

  private async notificarEstado(
    exec: Exec,
    pedido: typeof pedidos.$inferSelect,
    estado: EstadoPedido,
  ) {
    const [cliente] = await exec
      .select({ telefono: clientes.telefono })
      .from(clientes)
      .where(eq(clientes.id, pedido.clienteId))
      .limit(1);
    this.notificaciones.notificarCliente({
      pedidoId: pedido.id,
      codigo: pedido.codigo,
      telefono: cliente?.telefono ?? null,
      evento: 'estado_cambiado',
      mensaje: MENSAJE_ESTADO[estado],
    });
  }

  /**
   * Siguiente código del mes en hora de Lima (NO-0001, NO-0002…). Se llama bajo
   * LOCK_RESERVA_STOCK, así dos pedidos simultáneos no sacan el mismo correlativo.
   */
  private async siguienteCodigo(tx: Tx): Promise<string> {
    const mesLima = sql`date_trunc('month', now() at time zone 'America/Lima')`;
    const [r] = await tx
      .select({
        mes: sql<number>`extract(month from now() at time zone 'America/Lima')::int`,
        ultimo: sql<number>`coalesce(max(split_part(${pedidos.codigo}, '-', 2)::int), 0)::int`,
      })
      .from(pedidos)
      .where(
        sql`date_trunc('month', ${pedidos.createdAt} at time zone 'America/Lima') = ${mesLima}`,
      );
    return `${MESES_CODIGO[r.mes - 1]}-${String(r.ultimo + 1).padStart(4, '0')}`;
  }

  /** Tablero de despacho: listos y en camino (todas las fechas) + entregados del día. */
  async tableroDelivery(fecha: string) {
    const filas = await this.db
      .select({
        id: pedidos.id,
        numero: pedidos.numero,
        codigo: pedidos.codigo,
        estado: pedidos.estado,
        fechaEntrega: pedidos.fechaEntrega,
        horaEntrega: pedidos.horaEntrega,
        direccion: pedidos.direccion,
        referencia: pedidos.referencia,
        ubicacionLat: pedidos.ubicacionLat,
        ubicacionLng: pedidos.ubicacionLng,
        nombreReceptor: pedidos.nombreReceptor,
        telefonoReceptor: pedidos.telefonoReceptor,
        anonimo: pedidos.anonimo,
        vehiculo: pedidos.vehiculo,
        total: pedidos.total,
        totalPagado: pedidos.totalPagado,
        repartidorId: pedidos.repartidorId,
        // Tarifa que pagó el cliente y lo que de verdad costó el envío.
        costoEnvio: pedidos.costoEnvio,
        envioCostoReal: pedidos.envioCostoReal,
        envioTransportista: pedidos.envioTransportista,
        tieneEvidencia: sql<boolean>`${pedidos.envioEvidencia} is not null`,
        distrito: distritos.nombre,
        clienteNombre: clientes.nombre,
        clienteTelefono: clientes.telefono,
        fotos: sql<number>`(select count(*)::int from pedido_fotos f where f.pedido_id = ${pedidos.id})`,
      })
      .from(pedidos)
      .innerJoin(distritos, eq(pedidos.distritoId, distritos.id))
      .innerJoin(clientes, eq(pedidos.clienteId, clientes.id))
      .where(
        and(
          eq(pedidos.tipoEntrega, 'delivery'),
          or(
            inArray(pedidos.estado, ['listo', 'en_camino']),
            and(
              eq(pedidos.estado, 'entregado'),
              eq(pedidos.fechaEntrega, fecha),
            ),
          ),
        ),
      )
      .orderBy(asc(pedidos.fechaEntrega), asc(pedidos.horaEntrega));

    const ids = filas.map((f) => f.id);
    const links = ids.length
      ? await this.db
          .select({
            pedidoId: pagos.pedidoId,
            linkUrl: pagos.linkUrl,
            estado: pagos.estado,
          })
          .from(pagos)
          .where(
            and(
              inArray(pagos.pedidoId, ids),
              eq(pagos.tipo, 'saldo'),
              inArray(pagos.estado, ['pendiente', 'pagado']),
            ),
          )
      : [];
    const repartidores = await this.db
      .select({ id: usuarios.id, nombre: usuarios.nombre })
      .from(usuarios)
      .where(and(eq(usuarios.rol, 'delivery'), eq(usuarios.activo, true)));
    const nombreRepartidor = new Map(repartidores.map((r) => [r.id, r.nombre]));
    // Fiados (cliente con crédito o deuda de trabajadora): se entregan con saldo.
    const conSaldo = filas.filter(
      (f) => calcularSaldo(Number(f.total), Number(f.totalPagado)) > 0,
    );
    const fiados = new Set(
      (
        await Promise.all(
          conSaldo.map(async (f) => {
            const [p] = await this.db
              .select({ id: pedidos.id, clienteId: pedidos.clienteId })
              .from(pedidos)
              .where(eq(pedidos.id, f.id))
              .limit(1);
            if (!p) return null;
            const saldo = calcularSaldo(Number(f.total), Number(f.totalPagado));
            const e = await evaluarCredito(this.db, { ...p, saldo });
            return e.aCredito ? p.id : null;
          }),
        )
      ).filter((x): x is string => !!x),
    );

    return {
      fecha,
      permitirEntregaConSaldo: this.permitirEntregaConSaldo(),
      repartidores,
      pedidos: filas.map((f) => {
        const link = links.find((l) => l.pedidoId === f.id);
        return {
          ...f,
          aCredito: fiados.has(f.id),
          saldo: calcularSaldo(Number(f.total), Number(f.totalPagado)),
          linkSaldo: link ? { url: link.linkUrl, estado: link.estado } : null,
          repartidor: f.repartidorId
            ? (nombreRepartidor.get(f.repartidorId) ?? null)
            : null,
        };
      }),
    };
  }

  /** Receta efectiva del pedido agregada por insumo, para la pantalla de confirmar consumo. */
  async recetaEfectivaDelPedido(id: string): Promise<
    {
      insumoId: string;
      nombre: string;
      unidadBase: string;
      cantidad: number;
      stock: number;
    }[]
  > {
    const pedido = await this.findOne(id);
    // En pendiente es solo de consulta: Producción ve qué va a usar y si hay en almacén.
    if (pedido.estado !== 'en_armado' && pedido.estado !== 'pendiente') {
      throw new BadRequestException(
        'La receta se consulta con el pedido pendiente o en armado',
      );
    }

    const recetas = await this.disponibilidad.recetasDeItems(
      this.db,
      pedido.items,
    );
    const total = sumarRecetas([...recetas.values()]);
    if (!total.length) return [];

    const insumosInfo = await this.db
      .select({
        id: insumos.id,
        nombre: insumos.nombre,
        unidadBase: insumos.unidadBase,
        stockActual: insumos.stockActual,
      })
      .from(insumos)
      .where(
        inArray(
          insumos.id,
          total.map((l) => l.insumoId),
        ),
      );
    const infoPorInsumo = new Map(insumosInfo.map((i) => [i.id, i]));

    return total.map((l) => ({
      insumoId: l.insumoId,
      nombre: infoPorInsumo.get(l.insumoId)?.nombre ?? '—',
      unidadBase: infoPorInsumo.get(l.insumoId)?.unidadBase ?? 'und',
      cantidad: l.cantidad,
      stock: Number(infoPorInsumo.get(l.insumoId)?.stockActual ?? 0),
    }));
  }

  /**
   * Sección 5.7 — confirmar consumo, en una sola transacción y con el pedido
   * bloqueado: si dos personas confirman a la vez, la segunda ve el pedido
   * ya en "listo" y falla, en vez de descontar el stock dos veces.
   * `lineas` viene agrupada por insumo a nivel de pedido; lo usado se reparte
   * entre los ítems según su participación en la receta efectiva.
   */
  async confirmarConsumo(id: string, input: ConsumoInput, usuarioId: string) {
    await this.db.transaction(async (tx) => {
      const pedido = await this.bloquearPedido(tx, id);
      if (pedido.estado !== 'en_armado') {
        throw new ConflictException(
          `Solo se puede confirmar consumo de un pedido en_armado (está en "${pedido.estado}")`,
        );
      }
      const [pausa] = await tx
        .select({ id: pedidoPausas.id })
        .from(pedidoPausas)
        .where(
          and(eq(pedidoPausas.pedidoId, id), isNull(pedidoPausas.reanudadoAt)),
        )
        .limit(1);
      if (pausa)
        throw new ConflictException(
          'El pedido está en pausa: reanúdalo antes de terminarlo',
        );

      const items = await tx
        .select()
        .from(pedidoItems)
        .where(eq(pedidoItems.pedidoId, id));
      if (!items.length)
        throw new BadRequestException('El pedido no tiene ítems');

      const recetaPorItem = await this.disponibilidad.recetasDeItems(tx, items);
      const totalPorInsumo = new Map(
        sumarRecetas([...recetaPorItem.values()]).map((l) => [
          l.insumoId,
          l.cantidad,
        ]),
      );

      const ajenos = input.lineas.filter(
        (l) => !totalPorInsumo.has(l.insumoId),
      );
      if (ajenos.length)
        throw new BadRequestException(
          'Hay líneas de consumo con insumos que no están en la receta del pedido',
        );

      const unidades = new Map(
        (
          await tx
            .select({ id: insumos.id, unidadBase: insumos.unidadBase })
            .from(insumos)
            .where(inArray(insumos.id, [...totalPorInsumo.keys()]))
        ).map((i) => [i.id, i.unidadBase]),
      );

      // Movimientos de Kardex y filas de consumo de todos los insumos, que se
      // escriben en lote (ver KardexService.registrarSalidas).
      const salidas: Parameters<KardexService['registrarSalidas']>[1] = [];
      const consumosPorInsumo = [...totalPorInsumo].map(
        ([insumoId, cantidadReceta]) => {
          const linea = input.lineas.find((l) => l.insumoId === insumoId);
          const cantidadUsada = linea ? linea.cantidadUsada : cantidadReceta;
          const { consumo, merma } = desglosarConsumo(
            cantidadReceta,
            cantidadUsada,
            linea?.merma,
          );

          // Sin costo: el Kardex valoriza al costo_promedio vigente con la fila bloqueada.
          const base = {
            insumoId,
            referenciaTipo: 'pedido',
            referenciaId: id,
            usuarioId,
          };
          salidas.push({ ...base, tipo: 'consumo', salida: consumo });
          if (merma > 0)
            salidas.push({
              ...base,
              tipo: 'merma',
              salida: merma,
              nota:
                linea?.merma !== undefined
                  ? `se perdieron ${merma} (usó ${cantidadUsada}, receta ${cantidadReceta})`
                  : `usó ${cantidadUsada} de ${cantidadReceta}`,
            });

          const partes = items
            .map((item) => ({
              id: item.id,
              cantidadReceta:
                (recetaPorItem.get(item.id) ?? []).find(
                  (l) => l.insumoId === insumoId,
                )?.cantidad ?? 0,
            }))
            .filter((p) => p.cantidadReceta > 0);
          const enteros = esUnidadEntera(unidades.get(insumoId) ?? '');
          return repartirUsado(partes, cantidadUsada, { enteros }).map(
            (parte) => ({
              pedidoItemId: parte.id,
              insumoId,
              cantidadReceta: String(
                partes.find((p) => p.id === parte.id)?.cantidadReceta ?? 0,
              ),
              cantidadUsada: String(parte.usado),
              confirmadoPor: usuarioId,
            }),
          );
        },
      );
      await this.kardexService.registrarSalidas(tx, salidas);
      const filasConsumo = consumosPorInsumo.flat();
      if (filasConsumo.length)
        await tx.insert(pedidoConsumos).values(filasConsumo);

      await tx
        .update(pedidos)
        .set({ estado: 'listo', updatedAt: new Date() })
        .where(eq(pedidos.id, id));
      await tx.insert(pedidoHistorialEstado).values({
        pedidoId: id,
        estadoAnterior: 'en_armado',
        estadoNuevo: 'listo',
        usuarioId,
        nota: 'Consumo confirmado',
      });
    });

    return this.findOne(id);
  }

  /**
   * Crea el pedido recalculando todo en el servidor. Dentro de la
   * transacción toma un lock de reserva de stock y verifica que la receta
   * efectiva de todos los ítems quepa en el disponible (5.3): dos ventas
   * simultáneas no pueden reservar el mismo stock.
   */
  /**
   * Venta rápida de mostrador (diseño Mouregal): el arreglo ya está en vitrina.
   * Pasa por `crear` (reserva y valida stock con lock) y por `confirmarConsumo`
   * (Kardex), así el stock queda al día; luego se cierra como entregado.
   * Si lo pagado no cubre el total, no se crea nada.
   */
  async ventaRapida(
    input: {
      items: PedidoEntrada['items'];
      pagos: NonNullable<PedidoEntrada['pagos']>;
      cliente: { id?: string; nombre?: string; telefono?: string };
      aCredito?: boolean;
      trabajadora?: PedidoEntrada['trabajadora'];
    },
    actor: Actor,
  ) {
    // Se cobra todo: se calcula el total antes de crear, para no dejar un pedido
    // con pagos registrados si el monto no alcanza. Fiado (cliente con crédito)
    // o deuda de trabajadora: lo que no se paga queda como deuda.
    const ctx = await this.resolver.cargarContexto(this.db);
    const resueltos = await Promise.all(
      input.items.map((i) =>
        this.resolver.resolver(this.db, ctx, pedidoItemInputSchema.parse(i)),
      ),
    );
    const subtotal = round2(resueltos.reduce((a, i) => a + i.subtotal, 0));
    const total = input.trabajadora
      ? round2(subtotal - descuentoTrabajadora(subtotal))
      : subtotal;
    const pagado = round2(input.pagos.reduce((a, p) => a + Number(p.monto), 0));
    const fiado = !!input.aCredito || input.trabajadora?.modalidad === 'deuda';
    if (input.aCredito && !input.cliente.id && !input.trabajadora)
      throw new BadRequestException(
        'Para fiar, elige al cliente con crédito de la lista',
      );
    if (!fiado && pagado + 0.001 < total)
      throw new BadRequestException(
        `En venta rápida se cobra todo: faltan S/ ${(total - pagado).toFixed(2)} (total S/ ${total.toFixed(2)})`,
      );
    if (pagado > total + 0.001)
      throw new BadRequestException(
        `Lo cobrado (S/ ${pagado.toFixed(2)}) supera el total (S/ ${total.toFixed(2)})`,
      );
    if (resueltos.some((i) => i.consultas.length))
      throw new BadRequestException(
        'Un arreglo de vitrina no lleva cambios que necesiten consulta a Producción',
      );
    const ahora = new Date();
    const fecha = ahora.toLocaleDateString('en-CA', {
      timeZone: 'America/Lima',
    });
    const hora = ahora.toLocaleTimeString('en-GB', {
      timeZone: 'America/Lima',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const creado = await this.crear(
      {
        canal: 'vendedora',
        tipoEntrega: 'recojo',
        cliente: {
          id: input.cliente.id,
          nombre: input.cliente.nombre || undefined,
          telefono: input.cliente.telefono || undefined,
        },
        items: input.items,
        fechaEntrega: fecha,
        horaEntrega: hora,
        pagos: input.pagos,
        aCredito: !!input.aCredito && !input.trabajadora,
        trabajadora: input.trabajadora,
      } as PedidoEntrada,
      actor,
    );
    // Armado "virtual": el arreglo ya existe (lo armó la tienda), se registra
    // su consumo según receta. La encargada es quien vende.
    await this.db
      .update(pedidos)
      .set({ encargadaId: actor.sub, updatedAt: new Date() })
      .where(eq(pedidos.id, creado.id));
    await this.transicion(
      creado.id,
      'en_armado',
      'Venta rápida: arreglo de vitrina',
      { sub: actor.sub, rol: 'admin' },
    );
    const receta = await this.recetaEfectivaDelPedido(creado.id);
    await this.confirmarConsumo(
      creado.id,
      {
        lineas: receta.map((l) => ({
          insumoId: l.insumoId,
          cantidadUsada: l.cantidad,
        })),
      },
      actor.sub,
    );
    await this.transicion(
      creado.id,
      'entregado',
      'Entregado en mostrador',
      actor,
    );
    return this.findOne(creado.id);
  }

  /**
   * La ficha de cliente de una trabajadora: la de su compra anterior, para que
   * todas sus deudas queden juntas; la primera vez se crea con su nombre.
   */
  private async clienteDeTrabajadora(
    tx: Tx,
    t: { id: string; nombre: string },
  ) {
    const [previo] = await tx
      .select({ cliente: clientes })
      .from(pedidoTrabajadora)
      .innerJoin(pedidos, eq(pedidos.id, pedidoTrabajadora.pedidoId))
      .innerJoin(clientes, eq(clientes.id, pedidos.clienteId))
      .where(eq(pedidoTrabajadora.usuarioId, t.id))
      .orderBy(desc(pedidoTrabajadora.createdAt))
      .limit(1);
    if (previo) return previo.cliente;
    const [creado] = await tx
      .insert(clientes)
      .values({ nombre: `${t.nombre} (trabajadora)` })
      .returning();
    return creado;
  }

  /** Trabajadora (usuario activo) que compra con su descuento. */
  private async trabajadoraActiva(tx: Tx, usuarioId: string) {
    const [u] = await tx
      .select({
        id: usuarios.id,
        nombre: usuarios.nombre,
        activo: usuarios.activo,
      })
      .from(usuarios)
      .where(eq(usuarios.id, usuarioId))
      .limit(1);
    if (!u || !u.activo)
      throw new BadRequestException('Trabajadora no encontrada o inactiva');
    return u;
  }

  /**
   * `opciones.reposicionDe`: código del pedido reclamado. Crea una reposición
   * sin costo (descuento = productos, envío 0, sin cobro), que igual reserva y
   * descuenta stock y pasa por Producción.
   * `opciones.enTx`: corre dentro de la misma transacción, con el pedido ya
   * creado; si lanza, no queda nada creado.
   */
  async crear(
    entrada: PedidoEntrada,
    actor: Actor,
    opciones: {
      reposicionDe?: string;
      enTx?: (tx: Tx, creado: { id: string; codigo: string }) => Promise<void>;
    } = {},
  ) {
    // Normaliza (valores por defecto y validaciones de delivery/recojo) aunque
    // llegue sin pasar por el controlador.
    const input = pedidoInputSchema.parse(entrada);
    const creadoPor = actor.sub;
    const esRecojo = input.tipoEntrega === 'recojo';
    // Fuera de la transacción: puede tardar (abre el link corto) y no toca la base.
    const ubicacion =
      !esRecojo && input.ubicacionUrl
        ? await this.ubicacion.resolver(input.ubicacionUrl)
        : null;
    const pedidoId = await this.db.transaction(async (tx) => {
      // Recojo en tienda: sin distrito ni envío. Lo independiente va en paralelo.
      const [filasDistrito, ctx] = await Promise.all([
        esRecojo
          ? Promise.resolve([] as (typeof distritos.$inferSelect)[])
          : tx
              .select()
              .from(distritos)
              .where(eq(distritos.id, input.distritoId!))
              .limit(1),
        this.resolver.cargarContexto(tx),
      ]);
      const distrito = filasDistrito[0] ?? null;
      if (!esRecojo && (!distrito || !distrito.activo))
        throw new NotFoundException('Distrito no encontrado o inactivo');

      const items: ItemResuelto[] = await Promise.all(
        input.items.map((itemInput) =>
          this.resolver.resolver(tx, ctx, itemInput),
        ),
      );

      await tx.execute(LOCK_RESERVA_STOCK);
      const disponibleDe = await this.disponibilidad.disponibleDe(tx);
      const necesario: LineaCantidad[] = sumarRecetas(
        items.map((i) => i.recetaEfectiva),
      );
      const faltan = faltantes(necesario, disponibleDe);
      if (faltan.length) {
        throw new ConflictException({
          message: `Stock insuficiente: ${faltan
            .map(
              (f) =>
                `${ctx.insumoPorId.get(f.insumoId)?.nombre ?? f.insumoId} (necesita ${f.necesario}, hay ${Math.max(0, f.disponible)})`,
            )
            .join(', ')}`,
          faltantes: faltan,
        });
      }

      const subtotalProductos = round2(
        items.reduce((acc, i) => acc + i.subtotal, 0),
      );
      // Carro si CUALQUIER ítem lo requiere (sección 5.5). En recojo no hay vehículo.
      const vehiculo = distrito
        ? items.some((i) => i.vehiculo === 'carro')
          ? 'carro'
          : 'moto'
        : null;
      const costoEnvio =
        distrito && vehiculo
          ? calcularEnvio(vehiculo, {
              tarifaMoto: Number(distrito.tarifaMoto),
              tarifaCarro: Number(distrito.tarifaCarro),
            })
          : 0;
      // Compra de trabajadora: 10 % fijo (lo pone el sistema, no la vendedora).
      const trabajadora = input.trabajadora
        ? await this.trabajadoraActiva(tx, input.trabajadora.usuarioId)
        : null;
      const reposicion = opciones.reposicionDe ?? null;
      const costoEnvioFinal = reposicion ? 0 : costoEnvio;
      let descuento = round2(input.descuento);
      let motivoDescuento = input.motivoDescuento;
      if (reposicion) {
        descuento = subtotalProductos;
        motivoDescuento = `Reposición sin costo por reclamo de ${reposicion}`;
      } else if (trabajadora) {
        descuento = descuentoTrabajadora(subtotalProductos);
        motivoDescuento = `Compra de trabajadora: ${trabajadora.nombre} (${DESCUENTO_TRABAJADORA_PCT} %)`;
      } else {
        const vDescuento = validarDescuento({
          descuento,
          subtotalProductos,
          rol: actor.rol,
        });
        if (!vDescuento.ok) throw new BadRequestException(vDescuento.motivo);
      }
      const total = totalPedido({
        subtotalProductos,
        descuento,
        costoEnvio: costoEnvioFinal,
      });

      const [cliente, codigo] = await Promise.all([
        trabajadora && !input.cliente.id && !input.cliente.nombre
          ? this.clienteDeTrabajadora(tx, trabajadora)
          : this.resolverCliente(tx, input.cliente),
        this.siguienteCodigo(tx),
      ]);

      const [creado] = await tx
        .insert(pedidos)
        .values({
          codigo,
          canal: input.canal,
          tipoEntrega: input.tipoEntrega,
          clienteId: cliente.id,
          estado: 'pendiente',
          fechaEntrega: input.fechaEntrega,
          horaEntrega: input.horaEntrega,
          distritoId: distrito?.id ?? null,
          direccion: esRecojo ? null : input.direccion,
          referencia: esRecojo ? null : input.referencia,
          ubicacionUrl: ubicacion ? input.ubicacionUrl : null,
          ubicacionLat: ubicacion?.lat ?? null,
          ubicacionLng: ubicacion?.lng ?? null,
          telefonoReceptor: esRecojo ? null : input.telefonoReceptor,
          nombreReceptor: esRecojo ? null : input.nombreReceptor,
          dedicatoria: input.dedicatoria,
          anonimo: input.anonimo,
          vehiculo,
          subtotalProductos: String(subtotalProductos),
          costoEnvio: String(costoEnvioFinal),
          descuento: String(descuento),
          motivoDescuento: descuento > 0 ? motivoDescuento : null,
          total: String(total),
          creadoPor,
        })
        .returning();

      for (const item of items) {
        const [pedidoItem] = await tx
          .insert(pedidoItems)
          .values({
            pedidoId: creado.id,
            productoTallaId: item.talla.id,
            cantidad: item.cantidad,
            florId: item.florId,
            papelId: item.papelId,
            precioUnitario: String(item.precioUnitario),
            subtotal: String(item.subtotal),
          })
          .returning();

        for (const extra of item.extras) {
          await tx.insert(pedidoItemExtras).values({
            pedidoItemId: pedidoItem.id,
            extraId: extra.id,
            precio: extra.precio,
          });
        }

        for (const ajuste of item.ajustes) {
          await tx.insert(pedidoItemCambios).values({
            pedidoItemId: pedidoItem.id,
            reglaId: ajuste.reglaId ?? null,
            descripcion: ajuste.descripcion,
            ajuste: String(ajuste.ajuste),
            insumoId: ajuste.insumoId ?? null,
            cantidad:
              ajuste.cantidad !== undefined ? String(ajuste.cantidad) : null,
          });
        }

        if (item.consultas.length) {
          await tx.insert(consultasProduccion).values({
            pedidoId: creado.id,
            descripcion: item.consultas.join(' · '),
            creadaPor: creadoPor,
          });
        }
      }

      await tx.insert(pedidoHistorialEstado).values({
        pedidoId: creado.id,
        estadoAnterior: null,
        estadoNuevo: 'pendiente',
        usuarioId: creadoPor,
        nota: [
          esRecojo ? 'Pedido creado · recoge en tienda' : 'Pedido creado',
          descuento > 0
            ? `Descuento S/ ${descuento.toFixed(2)}: ${motivoDescuento}`
            : null,
          trabajadora && input.trabajadora?.modalidad === 'deuda'
            ? `Queda como deuda de ${trabajadora.nombre}`
            : null,
          input.aCredito && !trabajadora ? 'Venta a crédito (fiado)' : null,
        ]
          .filter(Boolean)
          .join(' · '),
      });

      // Fiado, deuda de trabajadora o reposición: lo que no se paga ahora no
      // genera link; queda como saldo (deuda).
      const sinLink =
        !!reposicion ||
        input.aCredito ||
        input.trabajadora?.modalidad === 'deuda';
      // Lo ya cobrado (uno o varios métodos) manda; si no, el adelanto va por
      // link: en soles si llegó el monto, si no por porcentaje.
      const pagadoAhora = round2(
        input.pagos.reduce((acc, p) => acc + p.monto, 0),
      );
      const montoAdelanto =
        input.pagos.length || sinLink
          ? pagadoAhora
          : round2(
              input.montoAdelanto ?? total * (input.porcentajeAdelanto / 100),
            );
      if (montoAdelanto > total + 0.001)
        throw new BadRequestException(
          `Lo que paga ahora (S/ ${montoAdelanto.toFixed(2)}) supera el total del pedido (S/ ${total.toFixed(2)})`,
        );
      const saldoQueda = round2(total - pagadoAhora);
      if (input.aCredito && !trabajadora && saldoQueda > 0) {
        const credito = await creditoDeCliente(tx, cliente.id);
        const v = validarCredito({
          activo: !!credito?.activo,
          limite: credito?.limite ?? null,
          deudaActual: await deudaDeCliente(tx, cliente.id, creado.id),
          saldoNuevo: saldoQueda,
        });
        if (!v.ok) throw new BadRequestException(v.motivo);
      }
      if (trabajadora && input.trabajadora) {
        await tx.insert(pedidoTrabajadora).values({
          pedidoId: creado.id,
          usuarioId: trabajadora.id,
          modalidad: input.trabajadora.modalidad,
        });
      }
      if (input.pagos.length) {
        // Ya cobrado (efectivo, Yape, tarjeta…): se registra pagado, sin link.
        const ahora = new Date();
        await tx.insert(pagos).values(
          input.pagos.map((p) => ({
            pedidoId: creado.id,
            tipo: 'adelanto' as const,
            metodo: p.metodo,
            monto: String(p.monto),
            estado: 'pagado' as const,
            referenciaExterna: p.referencia,
            registradoPor: creadoPor,
            pagadoAt: ahora,
          })),
        );
        await this.pagos.recalcularTotalPagado(tx, creado.id);
      } else if (montoAdelanto > 0 && !sinLink) {
        const [adelanto] = await tx
          .insert(pagos)
          .values({
            pedidoId: creado.id,
            tipo: 'adelanto',
            metodo: 'link',
            monto: String(montoAdelanto),
            estado: 'pendiente',
          })
          .returning();
        await tx
          .update(pagos)
          .set({ linkUrl: this.pagos.urlLinkPago(adelanto.id) })
          .where(eq(pagos.id, adelanto.id));
      }
      await opciones.enTx?.(tx, creado);
      this.notificaciones.notificarCliente({
        pedidoId: creado.id,
        codigo: creado.codigo,
        telefono: cliente.telefono,
        evento: 'pedido_creado',
        mensaje: `Recibimos tu pedido por S/ ${total.toFixed(2)}.${montoAdelanto > 0 ? ` Adelanto: S/ ${montoAdelanto.toFixed(2)}.` : ''}`,
      });

      return creado.id;
    });

    return this.findOne(pedidoId);
  }

  /**
   * Pedido que llega pagado o por pagar desde la tienda Shopify (webhook).
   * Usa la misma receta, reserva y códigos que una venta del ERP, con dos
   * diferencias: los precios son los cobrados en Shopify, y **no** se rechaza
   * por falta de stock (ya se vendió): se crea igual y devuelve lo que falta
   * para que quede como aviso. Corre dentro de la transacción de quien llama.
   */
  async crearDesdeShopify(tx: Tx, e: PedidoShopifyEntrada) {
    const ctx = await this.resolver.cargarContexto(tx);
    const items: ItemResuelto[] = [];
    for (const l of e.lineas) {
      const item = await this.resolver.resolver(tx, ctx, {
        productoId: l.productoId,
        talla: l.talla,
        cantidad: l.cantidad,
        extraIds: [],
      });
      // Vale lo cobrado en Shopify, no la lista del ERP.
      item.precioUnitario = round2(l.precioUnitario);
      item.subtotal = round2(l.precioUnitario * l.cantidad);
      items.push(item);
    }

    await tx.execute(LOCK_RESERVA_STOCK);
    const disponibleDe = await this.disponibilidad.disponibleDe(tx);
    const faltan = faltantes(
      sumarRecetas(items.map((i) => i.recetaEfectiva)),
      disponibleDe,
    ).map(
      (f) =>
        `${ctx.insumoPorId.get(f.insumoId)?.nombre ?? f.insumoId} (necesita ${f.necesario}, hay ${Math.max(0, f.disponible)})`,
    );

    const subtotalProductos = round2(items.reduce((a, i) => a + i.subtotal, 0));
    const vehiculo = items.some((i) => i.vehiculo === 'carro')
      ? 'carro'
      : 'moto';
    const [cliente, codigo] = await Promise.all([
      this.resolverCliente(tx, {
        nombre: e.cliente.nombre,
        telefono: e.cliente.telefono ?? undefined,
        email: e.cliente.email ?? undefined,
      }),
      this.siguienteCodigo(tx),
    ]);

    const [creado] = await tx
      .insert(pedidos)
      .values({
        codigo,
        canal: 'shopify',
        tipoEntrega: e.tipoEntrega ?? 'delivery',
        clienteId: cliente.id,
        estado: 'pendiente',
        fechaEntrega: e.fechaEntrega,
        horaEntrega: e.horaEntrega,
        distritoId: e.distritoId,
        direccion: e.direccion,
        referencia: e.referencia,
        telefonoReceptor: e.telefonoReceptor,
        nombreReceptor: e.nombreReceptor,
        dedicatoria: e.dedicatoria,
        vehiculo: e.tipoEntrega === 'recojo' ? null : vehiculo,
        subtotalProductos: String(subtotalProductos),
        costoEnvio: String(round2(e.costoEnvio)),
        descuento: String(round2(e.descuento)),
        motivoDescuento:
          e.descuento > 0 ? 'Descuento aplicado en Shopify' : null,
        total: String(round2(e.total)),
        shopifyOrderId: e.shopifyOrderId,
      })
      .returning();

    for (const item of items) {
      await tx.insert(pedidoItems).values({
        pedidoId: creado.id,
        productoTallaId: item.talla.id,
        cantidad: item.cantidad,
        florId: item.florId,
        papelId: item.papelId,
        precioUnitario: String(item.precioUnitario),
        subtotal: String(item.subtotal),
      });
    }

    await tx.insert(pedidoHistorialEstado).values({
      pedidoId: creado.id,
      estadoAnterior: null,
      estadoNuevo: 'pendiente',
      usuarioId: null,
      nota: [
        `Pedido de Shopify ${e.nombre}`,
        e.notaEntrega ?? null,
        faltan.length ? `Stock insuficiente: ${faltan.join(', ')}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
    });

    if (e.pagado > 0)
      await this.registrarPagoShopifyEnTx(tx, creado.id, e.pagado, e.nombre);
    return { pedidoId: creado.id, codigo: creado.codigo, faltantes: faltan };
  }

  /** Registra lo cobrado en Shopify (hasta cubrir el total) y anula links pendientes. */
  async registrarPagoShopifyEnTx(
    tx: Tx,
    pedidoId: string,
    monto: number,
    referencia: string,
  ): Promise<number> {
    const pedido = await this.bloquearPedido(tx, pedidoId);
    const falta = round2(Number(pedido.total) - Number(pedido.totalPagado));
    const aRegistrar = round2(Math.min(monto, falta));
    if (aRegistrar <= 0) return 0;
    await tx.insert(pagos).values({
      pedidoId,
      tipo: Number(pedido.totalPagado) > 0 ? 'saldo' : 'adelanto',
      metodo: 'shopify',
      monto: String(aRegistrar),
      estado: 'pagado',
      referenciaExterna: referencia,
      pagadoAt: new Date(),
    });
    await tx
      .update(pagos)
      .set({ estado: 'anulado' })
      .where(and(eq(pagos.pedidoId, pedidoId), eq(pagos.estado, 'pendiente')));
    await this.pagos.recalcularTotalPagado(tx, pedidoId);
    return aRegistrar;
  }

  /**
   * Cancelación hecha en Shopify: el pedido pasa a cancelado y deja de
   * reservar. Si ya estaba armado, lo consumido queda como merma (igual que
   * una cancelación del admin). Entregado no se toca. Con reembolso, anula los
   * pagos de Shopify.
   */
  async cancelarDesdeShopify(
    tx: Tx,
    pedidoId: string,
    nota: string,
    reembolsado: boolean,
  ): Promise<'cancelado' | 'ya_cancelado' | 'entregado'> {
    const pedido = await this.bloquearPedido(tx, pedidoId);
    if (pedido.estado === 'entregado') return 'entregado';
    if (reembolsado) {
      await tx
        .update(pagos)
        .set({ estado: 'anulado' })
        .where(and(eq(pagos.pedidoId, pedidoId), eq(pagos.metodo, 'shopify')));
      await this.pagos.recalcularTotalPagado(tx, pedidoId);
    }
    if (pedido.estado === 'cancelado') return 'ya_cancelado';
    const notas = [nota];
    if (pedido.estado === 'listo' || pedido.estado === 'en_camino')
      notas.push(
        'Cancelado: los insumos ya consumidos se reportan como merma, no vuelven al stock',
      );
    await tx
      .update(pagos)
      .set({ estado: 'anulado' })
      .where(and(eq(pagos.pedidoId, pedidoId), eq(pagos.estado, 'pendiente')));
    await tx
      .update(pedidos)
      .set({ estado: 'cancelado', updatedAt: new Date() })
      .where(eq(pedidos.id, pedidoId));
    await tx.insert(pedidoHistorialEstado).values({
      pedidoId,
      estadoAnterior: pedido.estado,
      estadoNuevo: 'cancelado',
      usuarioId: null,
      nota: notas.join(' · '),
    });
    return 'cancelado';
  }

  private async resolverCliente(tx: Tx, cliente: PedidoInput['cliente']) {
    if (cliente.id) {
      const [elegido] = await tx
        .select()
        .from(clientes)
        .where(eq(clientes.id, cliente.id))
        .limit(1);
      if (!elegido) throw new NotFoundException('Cliente no encontrado');
      return elegido;
    }
    const nombre = cliente.nombre ?? 'Cliente de mostrador';
    if (cliente.telefono) {
      const [existente] = await tx
        .select()
        .from(clientes)
        .where(eq(clientes.telefono, cliente.telefono))
        .limit(1);
      if (existente) {
        // El teléfono reconoce al cliente; si la vendedora escribió otro nombre,
        // ese es el dato más nuevo y se guarda (antes se ignoraba en silencio).
        if (cliente.nombre && cliente.nombre !== existente.nombre) {
          const [actualizado] = await tx
            .update(clientes)
            .set({ nombre: cliente.nombre })
            .where(eq(clientes.id, existente.id))
            .returning();
          return actualizado;
        }
        return existente;
      }
    }
    const [creado] = await tx
      .insert(clientes)
      .values({
        nombre,
        telefono: cliente.telefono,
        email: cliente.email,
      })
      .returning();
    return creado;
  }
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
