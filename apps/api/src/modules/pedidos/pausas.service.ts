import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { DB } from '../../db/db.module';
import type { Db } from '../../db/client';
import {
  consultasProduccion,
  pedidoHistorialEstado,
  pedidoPausas,
  pedidos,
  usuarios,
} from '../../db/schema';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Pausas en Producción: un pedido en armado se deja a un lado para tomar otro
 * más urgente. El pedido sigue en `en_armado` (su stock sigue reservado); la
 * pausa solo es una marca con motivo, y queda en el historial del pedido.
 */
@Injectable()
export class PausasService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Bloquea la fila del pedido hasta el fin de la transacción. */
  private async bloquearPedido(tx: Tx, id: string) {
    const [pedido] = await tx
      .select({ id: pedidos.id, estado: pedidos.estado })
      .from(pedidos)
      .where(eq(pedidos.id, id))
      .for('update')
      .limit(1);
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    return pedido;
  }

  private async pausaActiva(tx: Tx, pedidoId: string) {
    const [pausa] = await tx
      .select()
      .from(pedidoPausas)
      .where(
        and(
          eq(pedidoPausas.pedidoId, pedidoId),
          isNull(pedidoPausas.reanudadoAt),
        ),
      )
      .limit(1);
    return pausa ?? null;
  }

  pausar(pedidoId: string, motivo: string, usuarioId: string) {
    return this.db.transaction(async (tx) => {
      const pedido = await this.bloquearPedido(tx, pedidoId);
      if (pedido.estado !== 'en_armado')
        throw new ConflictException(
          'Solo se puede pausar un pedido que está en armado',
        );
      if (await this.pausaActiva(tx, pedidoId))
        throw new ConflictException('El pedido ya está en pausa');
      const [pausa] = await tx
        .insert(pedidoPausas)
        .values({ pedidoId, motivo, pausadoPor: usuarioId })
        .returning();
      await tx.insert(pedidoHistorialEstado).values({
        pedidoId,
        estadoAnterior: 'en_armado',
        estadoNuevo: 'en_armado',
        usuarioId,
        nota: `Pausado: ${motivo}`,
      });
      return pausa;
    });
  }

  reanudar(pedidoId: string, usuarioId: string) {
    return this.db.transaction(async (tx) => {
      const pedido = await this.bloquearPedido(tx, pedidoId);
      const pausa = await this.pausaActiva(tx, pedidoId);
      if (!pausa) throw new ConflictException('El pedido no está en pausa');
      const [cerrada] = await tx
        .update(pedidoPausas)
        .set({ reanudadoAt: new Date(), reanudadoPor: usuarioId })
        .where(eq(pedidoPausas.id, pausa.id))
        .returning();
      await tx.insert(pedidoHistorialEstado).values({
        pedidoId,
        estadoAnterior: pedido.estado,
        estadoNuevo: pedido.estado,
        usuarioId,
        nota: 'Reanudado',
      });
      return cerrada;
    });
  }

  /** Pausas abiertas de pedidos que siguen en armado (las demás ya no importan). */
  activas() {
    return this.db
      .select({
        pedidoId: pedidoPausas.pedidoId,
        motivo: pedidoPausas.motivo,
        pausadoAt: pedidoPausas.pausadoAt,
        pausadoPor: usuarios.nombre,
      })
      .from(pedidoPausas)
      .innerJoin(pedidos, eq(pedidos.id, pedidoPausas.pedidoId))
      .leftJoin(usuarios, eq(usuarios.id, pedidoPausas.pausadoPor))
      .where(
        and(isNull(pedidoPausas.reanudadoAt), eq(pedidos.estado, 'en_armado')),
      )
      .orderBy(asc(pedidoPausas.pausadoAt));
  }

  /**
   * Consultas a Producción del pedido («¿Algo especial?») con su respuesta,
   * para la casilla «Observaciones» de la comanda.
   */
  async observaciones(pedidoId: string) {
    const [existe] = await this.db
      .select({ id: pedidos.id })
      .from(pedidos)
      .where(eq(pedidos.id, pedidoId))
      .limit(1);
    if (!existe) throw new NotFoundException('Pedido no encontrado');
    return this.db
      .select({
        id: consultasProduccion.id,
        descripcion: consultasProduccion.descripcion,
        estado: consultasProduccion.estado,
        respuesta: consultasProduccion.respuesta,
        createdAt: consultasProduccion.createdAt,
      })
      .from(consultasProduccion)
      .where(eq(consultasProduccion.pedidoId, pedidoId))
      .orderBy(desc(consultasProduccion.createdAt));
  }
}
