import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  etiquetaMotivoReclamo,
  type PedidoEntrada,
  type ReclamoInput,
  type RehacerReclamoInput,
} from '@erp/shared';
import { DB } from '../../db/db.module';
import type { Db } from '../../db/client';
import {
  clientes,
  pedidoHistorialEstado,
  pedidoItemCambios,
  pedidoItemExtras,
  pedidoItems,
  pedidos,
  productoTallas,
  reclamos,
  usuarios,
} from '../../db/schema';
import { PedidosService, type Actor } from '../pedidos/pedidos.service';

/**
 * Reclamos del cliente (demora, arreglo mal hecho, flor equivocada…). Se
 * registran sobre el pedido y se resuelven rehaciendo el arreglo —un pedido
 * de reposición sin costo que pasa por Producción y descuenta stock— o
 * cerrándolos con una nota (p. ej. se le devolvió el envío).
 */
@Injectable()
export class ReclamosService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly pedidosService: PedidosService,
  ) {}

  async listar(filtro: { estado?: string; pedidoId?: string }) {
    const reposicion = alias(pedidos, 'reposicion');
    const registro = alias(usuarios, 'registro');
    const condiciones = [];
    if (filtro.estado) condiciones.push(eq(reclamos.estado, filtro.estado));
    if (filtro.pedidoId)
      condiciones.push(eq(reclamos.pedidoId, filtro.pedidoId));
    const filas = await this.db
      .select({
        id: reclamos.id,
        pedidoId: reclamos.pedidoId,
        codigo: pedidos.codigo,
        cliente: clientes.nombre,
        telefono: clientes.telefono,
        motivo: reclamos.motivo,
        descripcion: reclamos.descripcion,
        estado: reclamos.estado,
        resolucion: reclamos.resolucion,
        pedidoReposicionId: reclamos.pedidoReposicionId,
        codigoReposicion: reposicion.codigo,
        estadoReposicion: reposicion.estado,
        registradoPor: registro.nombre,
        createdAt: reclamos.createdAt,
        resueltoAt: reclamos.resueltoAt,
      })
      .from(reclamos)
      .innerJoin(pedidos, eq(pedidos.id, reclamos.pedidoId))
      .leftJoin(clientes, eq(clientes.id, pedidos.clienteId))
      .leftJoin(reposicion, eq(reposicion.id, reclamos.pedidoReposicionId))
      .leftJoin(registro, eq(registro.id, reclamos.registradoPor))
      .where(condiciones.length ? and(...condiciones) : undefined)
      .orderBy(desc(reclamos.createdAt))
      .limit(500);
    return filas.map((f) => ({
      ...f,
      motivoEtiqueta: etiquetaMotivoReclamo(f.motivo),
    }));
  }

  async abiertos(): Promise<{ abiertos: number }> {
    const filas = await this.db
      .select({ id: reclamos.id })
      .from(reclamos)
      .where(eq(reclamos.estado, 'abierto'));
    return { abiertos: filas.length };
  }

  async registrar(pedidoId: string, input: ReclamoInput, usuarioId: string) {
    return this.db.transaction(async (tx) => {
      const [p] = await tx
        .select({ id: pedidos.id, estado: pedidos.estado })
        .from(pedidos)
        .where(eq(pedidos.id, pedidoId))
        .for('update')
        .limit(1);
      if (!p) throw new NotFoundException('Pedido no encontrado');
      const [creado] = await tx
        .insert(reclamos)
        .values({
          pedidoId,
          motivo: input.motivo,
          descripcion: input.descripcion,
          registradoPor: usuarioId,
        })
        .returning();
      await tx.insert(pedidoHistorialEstado).values({
        pedidoId,
        estadoAnterior: p.estado,
        estadoNuevo: p.estado,
        usuarioId,
        nota: `Reclamo: ${etiquetaMotivoReclamo(input.motivo)} — ${input.descripcion}`,
      });
      return creado;
    });
  }

  /**
   * Rehace el pedido reclamado: mismo arreglo (producto, talla, flor, papel,
   * extras y adicionales), mismo destino y cliente, sin costo. Reserva stock
   * (409 si falta) y entra a Producción como pendiente.
   */
  async rehacer(reclamoId: string, input: RehacerReclamoInput, actor: Actor) {
    const reclamo = await this.reclamoAbierto(reclamoId);
    const original = await this.pedidosService.findOne(reclamo.pedidoId);
    const items = await this.itemsParaRehacer(reclamo.pedidoId);
    const esDelivery = original.tipoEntrega === 'delivery';
    const nota = [
      `Reposición por reclamo de ${original.codigo}: ${etiquetaMotivoReclamo(reclamo.motivo)}`,
      input.nota,
    ]
      .filter(Boolean)
      .join(' · ');
    const entrada: PedidoEntrada = {
      canal: 'vendedora',
      tipoEntrega: original.tipoEntrega,
      cliente: { id: original.clienteId },
      items,
      fechaEntrega: input.fechaEntrega,
      horaEntrega: input.horaEntrega.slice(0, 5),
      ...(esDelivery
        ? {
            distritoId: original.distritoId ?? undefined,
            direccion: original.direccion ?? undefined,
            referencia: original.referencia ?? undefined,
            telefonoReceptor: original.telefonoReceptor ?? undefined,
            nombreReceptor: original.nombreReceptor ?? undefined,
          }
        : {}),
      dedicatoria: original.dedicatoria ?? undefined,
      anonimo: original.anonimo,
      pagos: [],
    };
    const nuevo = await this.pedidosService.crear(entrada, actor, {
      reposicionDe: original.codigo,
      // En la misma transacción: si otra persona ya lo resolvió, el pedido
      // de reposición no llega a crearse (ni reserva flores).
      enTx: async (tx, nuevo) => {
        const [tomado] = await tx
          .update(reclamos)
          .set({
            estado: 'rehecho',
            pedidoReposicionId: nuevo.id,
            resolucion: nota,
            resueltoPor: actor.sub,
            resueltoAt: new Date(),
          })
          .where(
            and(eq(reclamos.id, reclamoId), eq(reclamos.estado, 'abierto')),
          )
          .returning({ id: reclamos.id });
        if (!tomado)
          throw new BadRequestException('El reclamo ya fue resuelto');
        await tx.insert(pedidoHistorialEstado).values([
          {
            pedidoId: nuevo.id,
            estadoAnterior: 'pendiente',
            estadoNuevo: 'pendiente',
            usuarioId: actor.sub,
            nota,
          },
          {
            pedidoId: original.id,
            estadoAnterior: original.estado,
            estadoNuevo: original.estado,
            usuarioId: actor.sub,
            nota: `Se rehízo sin costo: ${nuevo.codigo}`,
          },
        ]);
      },
    });
    return { reclamoId, pedido: { id: nuevo.id, codigo: nuevo.codigo } };
  }

  async cerrar(reclamoId: string, resolucion: string, usuarioId: string) {
    await this.reclamoAbierto(reclamoId);
    const [r] = await this.db
      .update(reclamos)
      .set({
        estado: 'cerrado',
        resolucion,
        resueltoPor: usuarioId,
        resueltoAt: new Date(),
      })
      .where(and(eq(reclamos.id, reclamoId), eq(reclamos.estado, 'abierto')))
      .returning();
    if (!r) throw new BadRequestException('El reclamo ya fue resuelto');
    return r;
  }

  private async reclamoAbierto(id: string) {
    const [r] = await this.db
      .select()
      .from(reclamos)
      .where(eq(reclamos.id, id))
      .limit(1);
    if (!r) throw new NotFoundException('Reclamo no encontrado');
    if (r.estado !== 'abierto')
      throw new BadRequestException('El reclamo ya fue resuelto');
    return r;
  }

  /** Los ítems del pedido original como entrada para crear uno igual. */
  private async itemsParaRehacer(pedidoId: string) {
    const filas = await this.db
      .select({
        id: pedidoItems.id,
        cantidad: pedidoItems.cantidad,
        florId: pedidoItems.florId,
        papelId: pedidoItems.papelId,
        productoId: productoTallas.productoId,
        talla: productoTallas.talla,
      })
      .from(pedidoItems)
      .innerJoin(
        productoTallas,
        eq(productoTallas.id, pedidoItems.productoTallaId),
      )
      .where(eq(pedidoItems.pedidoId, pedidoId));
    if (!filas.length)
      throw new BadRequestException('El pedido no tiene arreglos para rehacer');
    const ids = filas.map((f) => f.id);
    const [extrasFilas, adicionales] = await Promise.all([
      this.db
        .select({
          pedidoItemId: pedidoItemExtras.pedidoItemId,
          extraId: pedidoItemExtras.extraId,
        })
        .from(pedidoItemExtras)
        .where(inArray(pedidoItemExtras.pedidoItemId, ids)),
      // Sin regla = adicional ("+ Peluche", "3 Girasol"); los cambios con regla
      // salen solos al elegir la misma flor y papel.
      this.db
        .select()
        .from(pedidoItemCambios)
        .where(
          and(
            inArray(pedidoItemCambios.pedidoItemId, ids),
            isNull(pedidoItemCambios.reglaId),
          ),
        ),
    ]);
    return filas.map((f) => ({
      productoId: f.productoId,
      talla: f.talla,
      cantidad: f.cantidad,
      florId: f.florId,
      papelId: f.papelId,
      extraIds: extrasFilas
        .filter((e) => e.pedidoItemId === f.id)
        .map((e) => e.extraId),
      adicionales: adicionales
        .filter((a) => a.pedidoItemId === f.id && Number(a.ajuste) > 0)
        .map((a) => ({
          descripcion: a.descripcion.slice(0, 80),
          precio: Number(a.ajuste),
          insumoId: a.insumoId ?? undefined,
          cantidad: a.cantidad == null ? undefined : Number(a.cantidad),
        })),
    }));
  }
}
