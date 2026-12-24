import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import {
  repartirPagoDeuda,
  type CreditoClienteInput,
  type PagoDeudaInput,
} from '@erp/shared';
import { DB } from '../../db/db.module';
import type { Db } from '../../db/client';
import {
  clienteCredito,
  clientes,
  pagos,
  pedidoHistorialEstado,
  pedidoTrabajadora,
  pedidos,
  usuarios,
} from '../../db/schema';
import { PagosService } from '../pagos/pagos.service';

/** Día en Lima (AAAA-MM-DD): de noche, en UTC ya es el día siguiente. */
const diaLima = (d: Date) =>
  d.toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Crédito de clientes (fiado) y pago de deudas. Administración marca quién
 * puede comprar sin pagar (con límite opcional); la deuda es el saldo de sus
 * pedidos. Un pago de deuda se reparte de la deuda más antigua a la más nueva.
 */
@Injectable()
export class CreditoService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly pagosService: PagosService,
  ) {}

  async credito(clienteId: string) {
    const [c] = await this.db
      .select()
      .from(clienteCredito)
      .where(eq(clienteCredito.clienteId, clienteId))
      .limit(1);
    return {
      activo: !!c?.activo,
      limite: c?.limite == null ? null : Number(c.limite),
      deuda: await this.deudaTotal(clienteId),
    };
  }

  async fijarCredito(
    clienteId: string,
    input: CreditoClienteInput,
    usuarioId: string,
  ) {
    const [cliente] = await this.db
      .select({ id: clientes.id })
      .from(clientes)
      .where(eq(clientes.id, clienteId))
      .limit(1);
    if (!cliente) throw new NotFoundException('Cliente no encontrado');
    const valores = {
      activo: input.activo,
      limite: input.limite === null ? null : String(input.limite),
      autorizadoPor: usuarioId,
      updatedAt: new Date(),
    };
    await this.db
      .insert(clienteCredito)
      .values({ clienteId, ...valores })
      .onConflictDoUpdate({ target: clienteCredito.clienteId, set: valores });
    return this.credito(clienteId);
  }

  private async deudaTotal(clienteId: string) {
    const [r] = await this.db
      .select({
        deuda: sql<string>`coalesce(sum(${pedidos.total} - ${pedidos.totalPagado}), 0)`,
      })
      .from(pedidos)
      .where(
        and(
          eq(pedidos.clienteId, clienteId),
          ne(pedidos.estado, 'cancelado'),
          sql`${pedidos.total} > ${pedidos.totalPagado}`,
        ),
      );
    return r2(Number(r?.deuda ?? 0));
  }

  /**
   * Quiénes deben: clientes con crédito o compras de trabajadoras que tienen
   * saldo, con cada pedido. `todos` incluye también a los demás clientes con
   * saldo (p. ej. un adelanto por link que aún no pagan).
   */
  async deudas(todos = false) {
    const filas = await this.db
      .select({
        clienteId: pedidos.clienteId,
        cliente: clientes.nombre,
        telefono: clientes.telefono,
        pedidoId: pedidos.id,
        codigo: pedidos.codigo,
        estado: pedidos.estado,
        fecha: pedidos.createdAt,
        total: pedidos.total,
        totalPagado: pedidos.totalPagado,
        credito: clienteCredito.activo,
        limite: clienteCredito.limite,
        trabajadora: usuarios.nombre,
        modalidad: pedidoTrabajadora.modalidad,
      })
      .from(pedidos)
      .innerJoin(clientes, eq(clientes.id, pedidos.clienteId))
      .leftJoin(clienteCredito, eq(clienteCredito.clienteId, clientes.id))
      .leftJoin(pedidoTrabajadora, eq(pedidoTrabajadora.pedidoId, pedidos.id))
      .leftJoin(usuarios, eq(usuarios.id, pedidoTrabajadora.usuarioId))
      .where(
        and(
          ne(pedidos.estado, 'cancelado'),
          sql`${pedidos.total} > ${pedidos.totalPagado}`,
        ),
      )
      .orderBy(asc(pedidos.createdAt));

    const porCliente = new Map<
      string,
      {
        clienteId: string;
        cliente: string;
        telefono: string | null;
        credito: boolean;
        limite: number | null;
        trabajadora: string | null;
        deuda: number;
        desde: string;
        pedidos: {
          id: string;
          codigo: string;
          estado: string;
          fecha: string;
          total: number;
          saldo: number;
        }[];
      }
    >();
    for (const f of filas) {
      const esCredito = !!f.credito || f.modalidad === 'deuda';
      if (!todos && !esCredito) continue;
      const saldo = r2(Number(f.total) - Number(f.totalPagado));
      let c = porCliente.get(f.clienteId);
      if (!c) {
        c = {
          clienteId: f.clienteId,
          cliente: f.cliente,
          telefono: f.telefono,
          credito: !!f.credito,
          limite: f.limite == null ? null : Number(f.limite),
          trabajadora: f.modalidad === 'deuda' ? f.trabajadora : null,
          deuda: 0,
          desde: diaLima(f.fecha),
          pedidos: [],
        };
        porCliente.set(f.clienteId, c);
      }
      if (f.modalidad === 'deuda' && !c.trabajadora)
        c.trabajadora = f.trabajadora;
      c.deuda = r2(c.deuda + saldo);
      c.pedidos.push({
        id: f.pedidoId,
        codigo: f.codigo,
        estado: f.estado,
        fecha: diaLima(f.fecha),
        total: Number(f.total),
        saldo,
      });
    }
    return [...porCliente.values()].sort((a, b) => b.deuda - a.deuda);
  }

  /**
   * Pago de deuda: se reparte entre los pedidos con saldo del cliente, del más
   * antiguo al más nuevo. Cada parte queda como un pago "saldo" pagado a nombre
   * de quien cobró (el efectivo entra a su caja). No puede pasar la deuda.
   */
  async pagarDeuda(
    clienteId: string,
    input: PagoDeudaInput,
    usuarioId: string,
  ) {
    const { tocados, ...resultado } = await this.db.transaction(async (tx) => {
      const conSaldo = await tx
        .select()
        .from(pedidos)
        .where(
          and(
            eq(pedidos.clienteId, clienteId),
            ne(pedidos.estado, 'cancelado'),
            sql`${pedidos.total} > ${pedidos.totalPagado}`,
          ),
        )
        .orderBy(asc(pedidos.createdAt))
        .for('update');
      if (!conSaldo.length)
        throw new BadRequestException('El cliente no tiene deuda');
      const deudas = conSaldo.map((p) => ({
        pedidoId: p.id,
        saldo: r2(Number(p.total) - Number(p.totalPagado)),
      }));
      const deudaTotal = r2(deudas.reduce((a, d) => a + d.saldo, 0));
      const { asignaciones, sobrante } = repartirPagoDeuda(
        deudas,
        input.partes,
      );
      if (sobrante > 0.001)
        throw new BadRequestException(
          `El pago pasa la deuda: debe S/ ${deudaTotal.toFixed(2)} y se cobran S/ ${r2(deudaTotal + sobrante).toFixed(2)}`,
        );
      const ahora = new Date();
      const creados = await tx
        .insert(pagos)
        .values(
          asignaciones.map((a) => ({
            pedidoId: a.pedidoId,
            tipo: 'saldo' as const,
            metodo: a.metodo,
            monto: String(a.monto),
            estado: 'pagado' as const,
            referenciaExterna: a.referencia,
            registradoPor: usuarioId,
            pagadoAt: ahora,
          })),
        )
        .returning({ id: pagos.id });
      const tocados = [...new Set(asignaciones.map((a) => a.pedidoId))];
      const codigos = new Map(conSaldo.map((p) => [p.id, p]));
      for (const id of tocados) {
        const pagado = await this.pagosService.recalcularTotalPagado(tx, id);
        const p = codigos.get(id)!;
        const monto = r2(
          asignaciones
            .filter((a) => a.pedidoId === id)
            .reduce((x, a) => x + a.monto, 0),
        );
        // Si quedó sin saldo, los links pendientes ya no aplican.
        if (pagado + 0.001 >= Number(p.total)) {
          await tx
            .update(pagos)
            .set({ estado: 'anulado' })
            .where(and(eq(pagos.pedidoId, id), eq(pagos.estado, 'pendiente')));
        }
        await tx.insert(pedidoHistorialEstado).values({
          pedidoId: id,
          estadoAnterior: p.estado,
          estadoNuevo: p.estado,
          usuarioId,
          nota: `Pago de deuda: S/ ${monto.toFixed(2)}`,
        });
      }
      const cobrado = r2(asignaciones.reduce((a, x) => a + x.monto, 0));
      return {
        cobrado,
        deudaAntes: deudaTotal,
        deudaQueda: r2(deudaTotal - cobrado),
        pedidos: tocados.map((id) => codigos.get(id)!.codigo),
        // Qué pagos salieron de cada parte del cobro: la web les sube la foto.
        pagos: creados.map((p, i) => ({
          id: p.id,
          parte: asignaciones[i].parte,
        })),
        tocados,
      };
    });
    // Como al cobrar desde Pagos: un pedido de Shopify pagado emite su boleta.
    for (const id of tocados) await this.pagosService.trasPagoShopify(id);
    return resultado;
  }
}
