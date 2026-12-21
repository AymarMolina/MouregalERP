import { and, eq, ne, sql } from 'drizzle-orm';
import type { Exec } from '../../db/client';
import { clienteCredito, pedidoTrabajadora, pedidos } from '../../db/schema';

/**
 * Crédito (fiado): clientes que Administración autoriza y compras de
 * trabajadoras que quedan como deuda suya. Un pedido "a crédito" puede
 * despacharse y entregarse con saldo; ese saldo es la deuda.
 */

/** Crédito del cliente, o null si nunca se le dio. */
export async function creditoDeCliente(exec: Exec, clienteId: string) {
  const [c] = await exec
    .select()
    .from(clienteCredito)
    .where(eq(clienteCredito.clienteId, clienteId))
    .limit(1);
  return c
    ? { activo: c.activo, limite: c.limite === null ? null : Number(c.limite) }
    : null;
}

/** Lo que el cliente debe hoy: saldo de sus pedidos no cancelados. */
export async function deudaDeCliente(
  exec: Exec,
  clienteId: string,
  exceptoPedidoId?: string,
): Promise<number> {
  const condiciones = [
    eq(pedidos.clienteId, clienteId),
    ne(pedidos.estado, 'cancelado'),
    sql`${pedidos.total} > ${pedidos.totalPagado}`,
  ];
  if (exceptoPedidoId) condiciones.push(ne(pedidos.id, exceptoPedidoId));
  const [r] = await exec
    .select({
      deuda: sql<string>`coalesce(sum(${pedidos.total} - ${pedidos.totalPagado}), 0)`,
    })
    .from(pedidos)
    .where(and(...condiciones));
  return Number(r?.deuda ?? 0);
}

/**
 * ¿El pedido puede salir y entregarse con saldo? Sí si es una compra de
 * trabajadora como deuda o si el cliente tiene crédito activo.
 */
export async function pedidoACredito(
  exec: Exec,
  pedido: { id: string; clienteId: string },
): Promise<boolean> {
  const [t] = await exec
    .select({ modalidad: pedidoTrabajadora.modalidad })
    .from(pedidoTrabajadora)
    .where(eq(pedidoTrabajadora.pedidoId, pedido.id))
    .limit(1);
  if (t?.modalidad === 'deuda') return true;
  const c = await creditoDeCliente(exec, pedido.clienteId);
  return !!c?.activo;
}
