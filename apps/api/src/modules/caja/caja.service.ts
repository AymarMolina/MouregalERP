import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gte, isNull, lt, lte } from 'drizzle-orm';
import { DB } from '../../db/db.module';
import type { Db } from '../../db/client';
import {
  cajaMovimientos,
  cajas,
  clientes,
  pagos,
  pedidos,
  ramoPagos,
  ramoPedidos,
  suscripcionPagos,
  suscripciones,
  usuarios,
} from '../../db/schema';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Métodos que siempre salen en el reporte, aunque estén en cero. */
const METODOS_REPORTE = [
  'efectivo',
  'yape',
  'plin',
  'tarjeta',
  'transferencia',
] as const;

/** Inicio del día AAAA-MM-DD en Lima (UTC-5 fijo, Perú no usa horario de verano). */
const inicioDiaLima = (dia: string) => new Date(`${dia}T00:00:00-05:00`);
const hoyLima = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
const diaMas = (dia: string, n: number) => {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Quién pide el historial o el reporte (del token). */
export interface Quien {
  sub: string;
  rol: string;
}

/**
 * Caja por vendedora. El efectivo esperado es:
 * fondo + cobros en efectivo de esa persona desde que abrió + ingresos − egresos.
 * Los cobros por otros métodos se muestran para el cuadre del día, pero no
 * cuentan en el efectivo.
 */
@Injectable()
export class CajaService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Caja abierta del usuario con su resumen, o null si no tiene una abierta. */
  async actual(usuarioId: string) {
    const [caja] = await this.db
      .select()
      .from(cajas)
      .where(and(eq(cajas.usuarioId, usuarioId), isNull(cajas.cerradaAt)))
      .limit(1);
    if (!caja) {
      const [ultima] = await this.db
        .select()
        .from(cajas)
        .where(eq(cajas.usuarioId, usuarioId))
        .orderBy(desc(cajas.abiertaAt))
        .limit(1);
      return { abierta: null, ultima: ultima ?? null };
    }
    return { abierta: await this.resumen(caja), ultima: null };
  }

  async abrir(usuarioId: string, fondo: number) {
    if (!(fondo >= 0))
      throw new BadRequestException('El fondo no puede ser negativo');
    const [abierta] = await this.db
      .select({ id: cajas.id })
      .from(cajas)
      .where(and(eq(cajas.usuarioId, usuarioId), isNull(cajas.cerradaAt)))
      .limit(1);
    if (abierta) throw new ConflictException('Ya tienes una caja abierta');
    await this.db.insert(cajas).values({ usuarioId, fondo: String(r2(fondo)) });
    return this.actual(usuarioId);
  }

  async movimiento(
    usuarioId: string,
    input: { tipo: 'egreso' | 'ingreso'; monto: number; motivo: string },
  ) {
    const caja = await this.cajaAbierta(usuarioId);
    const monto = r2(input.monto);
    if (!(monto > 0))
      throw new BadRequestException('El monto debe ser mayor que cero');
    if (!input.motivo.trim())
      throw new BadRequestException('Escribe el motivo');
    if (input.tipo === 'egreso') {
      const { efectivoEsperado } = await this.resumen(caja);
      if (monto > efectivoEsperado + 0.001)
        throw new BadRequestException(
          `En caja solo hay S/ ${efectivoEsperado.toFixed(2)} en efectivo`,
        );
    }
    await this.db.insert(cajaMovimientos).values({
      cajaId: caja.id,
      tipo: input.tipo,
      monto: String(monto),
      motivo: input.motivo.trim(),
    });
    return this.actual(usuarioId);
  }

  async cerrar(usuarioId: string, contado: number, nota?: string) {
    const caja = await this.cajaAbierta(usuarioId);
    if (!(contado >= 0))
      throw new BadRequestException('Escribe el efectivo contado');
    const { efectivoEsperado } = await this.resumen(caja);
    const diferencia = r2(contado - efectivoEsperado);
    if (Math.abs(diferencia) > 0.001 && !nota?.trim())
      throw new BadRequestException('La caja no cuadra: explica la diferencia');
    await this.db
      .update(cajas)
      .set({
        cerradaAt: new Date(),
        esperado: String(efectivoEsperado),
        contado: String(r2(contado)),
        nota: nota?.trim() || null,
      })
      .where(eq(cajas.id, caja.id));
    const [cerrada] = await this.db
      .select()
      .from(cajas)
      .where(eq(cajas.id, caja.id));
    return { cerrada, diferencia };
  }

  private async cajaAbierta(usuarioId: string) {
    const [caja] = await this.db
      .select()
      .from(cajas)
      .where(and(eq(cajas.usuarioId, usuarioId), isNull(cajas.cerradaAt)))
      .limit(1);
    if (!caja) throw new NotFoundException('No tienes una caja abierta');
    return caja;
  }

  /**
   * Cajas de un rango de días (por fecha de apertura, hora de Lima), abiertas
   * y cerradas, con sus cifras. El admin ve todas (o las de `usuarioId`); los
   * demás roles solo las suyas.
   */
  async historial(
    quien: Quien,
    filtro: { desde?: string; hasta?: string; usuarioId?: string },
  ) {
    const hasta = filtro.hasta ?? hoyLima();
    const desde = filtro.desde ?? diaMas(hasta, -30);
    if (desde > hasta)
      throw new BadRequestException('La fecha inicial va antes de la final');
    const usuarioId =
      quien.rol === 'admin' ? filtro.usuarioId || undefined : quien.sub;
    const filas = await this.db
      .select({ caja: cajas, usuarioNombre: usuarios.nombre })
      .from(cajas)
      .innerJoin(usuarios, eq(usuarios.id, cajas.usuarioId))
      .where(
        and(
          gte(cajas.abiertaAt, inicioDiaLima(desde)),
          lt(cajas.abiertaAt, inicioDiaLima(diaMas(hasta, 1))),
          usuarioId ? eq(cajas.usuarioId, usuarioId) : undefined,
        ),
      )
      .orderBy(desc(cajas.abiertaAt))
      .limit(500);
    const resumenes = await Promise.all(
      filas.map((f) => this.resumen(f.caja, f.caja.cerradaAt ?? undefined)),
    );
    return filas.map((f, i) =>
      this.cabecera(f.caja, f.usuarioNombre, resumenes[i]),
    );
  }

  /** Reporte completo de una caja: cabecera, cobros por método, detalle y movimientos. */
  async reporte(id: string, quien: Quien) {
    const [fila] = await this.db
      .select({ caja: cajas, usuarioNombre: usuarios.nombre })
      .from(cajas)
      .innerJoin(usuarios, eq(usuarios.id, cajas.usuarioId))
      .where(eq(cajas.id, id))
      .limit(1);
    if (!fila) throw new NotFoundException('Caja no encontrada');
    if (quien.rol !== 'admin' && fila.caja.usuarioId !== quien.sub)
      throw new ForbiddenException('Solo puedes ver tus propias cajas');
    const r = await this.resumen(fila.caja, fila.caja.cerradaAt ?? undefined);
    const metodos: string[] = [
      ...METODOS_REPORTE,
      ...Object.keys(r.porMetodo).filter(
        (m) => !(METODOS_REPORTE as readonly string[]).includes(m),
      ),
    ];
    const porMetodo = metodos.map((metodo) => {
      const delMetodo = r.cobros.filter((c) => c.metodo === metodo);
      return {
        metodo,
        monto: r2(delMetodo.reduce((a, c) => a + Number(c.monto), 0)),
        cantidad: delMetodo.length,
      };
    });
    return {
      ...this.cabecera(fila.caja, fila.usuarioNombre, r),
      porMetodo,
      cobros: r.cobros.map((c) => ({
        id: c.id,
        origen: c.origen,
        pagadoAt: c.pagadoAt,
        codigo: c.codigo,
        cliente: c.cliente,
        metodo: c.metodo,
        monto: Number(c.monto),
        referencia: c.referencia,
      })),
      movimientos: r.movimientos.map((m) => ({
        id: m.id,
        tipo: m.tipo,
        monto: Number(m.monto),
        motivo: m.motivo,
        createdAt: m.createdAt,
      })),
    };
  }

  /** Cifras de una caja para el historial y la cabecera del reporte. */
  private cabecera(
    caja: typeof cajas.$inferSelect,
    usuarioNombre: string,
    r: Awaited<ReturnType<CajaService['resumen']>>,
  ) {
    // Cerrada: el esperado es el que se guardó al cerrar. Abierta: el de ahora.
    const esperado =
      caja.esperado !== null ? Number(caja.esperado) : r.efectivoEsperado;
    const contado = caja.contado !== null ? Number(caja.contado) : null;
    return {
      id: caja.id,
      usuarioId: caja.usuarioId,
      usuarioNombre,
      abiertaAt: caja.abiertaAt,
      cerradaAt: caja.cerradaAt,
      abierta: caja.cerradaAt === null,
      fondo: Number(caja.fondo),
      efectivoCobrado: r.porMetodo['efectivo'] ?? 0,
      totalCobrado: r.totalCobrado,
      cantidadCobros: r.cobros.length,
      ingresos: r.ingresos,
      egresos: r.egresos,
      esperado,
      contado,
      diferencia: contado === null ? null : r2(contado - esperado),
      nota: caja.nota,
    };
  }

  /**
   * Cobros y movimientos de una caja: lo que cobró su dueña desde que la abrió
   * y, si se da `hasta` (la hora de cierre), solo hasta ese momento.
   */
  private async resumen(caja: typeof cajas.$inferSelect, hasta?: Date) {
    const [cobrosPedidos, cobrosClub, cobrosRamos, movimientos] =
      await Promise.all([
        this.db
          .select({
            id: pagos.id,
            metodo: pagos.metodo,
            monto: pagos.monto,
            pagadoAt: pagos.pagadoAt,
            codigo: pedidos.codigo,
            referencia: pagos.referenciaExterna,
            cliente: clientes.nombre,
          })
          .from(pagos)
          .innerJoin(pedidos, eq(pedidos.id, pagos.pedidoId))
          .leftJoin(clientes, eq(clientes.id, pedidos.clienteId))
          .where(
            and(
              eq(pagos.registradoPor, caja.usuarioId),
              eq(pagos.estado, 'pagado'),
              gte(pagos.pagadoAt, caja.abiertaAt),
              hasta ? lte(pagos.pagadoAt, hasta) : undefined,
            ),
          )
          .orderBy(desc(pagos.pagadoAt)),
        // Pagos del Club que cobró esta persona: cuentan igual que los de pedidos.
        this.db
          .select({
            id: suscripcionPagos.id,
            metodo: suscripcionPagos.metodo,
            monto: suscripcionPagos.monto,
            pagadoAt: suscripcionPagos.pagadoAt,
            codigo: suscripciones.codigo,
            referencia: suscripcionPagos.referencia,
            cliente: clientes.nombre,
          })
          .from(suscripcionPagos)
          .innerJoin(
            suscripciones,
            eq(suscripciones.id, suscripcionPagos.suscripcionId),
          )
          .leftJoin(clientes, eq(clientes.id, suscripciones.clienteId))
          .where(
            and(
              eq(suscripcionPagos.registradoPor, caja.usuarioId),
              gte(suscripcionPagos.pagadoAt, caja.abiertaAt),
              hasta ? lte(suscripcionPagos.pagadoAt, hasta) : undefined,
            ),
          ),
        // Pagos de ramos personalizados que cobró esta persona.
        this.db
          .select({
            id: ramoPagos.id,
            metodo: ramoPagos.metodo,
            monto: ramoPagos.monto,
            pagadoAt: ramoPagos.pagadoAt,
            codigo: ramoPedidos.codigo,
            referencia: ramoPagos.referencia,
            cliente: ramoPedidos.clienteNombre,
          })
          .from(ramoPagos)
          .innerJoin(ramoPedidos, eq(ramoPedidos.id, ramoPagos.pedidoId))
          .where(
            and(
              eq(ramoPagos.registradoPor, caja.usuarioId),
              gte(ramoPagos.pagadoAt, caja.abiertaAt),
              hasta ? lte(ramoPagos.pagadoAt, hasta) : undefined,
            ),
          ),
        this.db
          .select()
          .from(cajaMovimientos)
          .where(eq(cajaMovimientos.cajaId, caja.id))
          .orderBy(desc(cajaMovimientos.createdAt)),
      ]);
    const cobros = [
      ...cobrosPedidos.map((c) => ({ ...c, origen: 'pedido' as const })),
      ...cobrosClub.map((c) => ({ ...c, origen: 'club' as const })),
      ...cobrosRamos.map((c) => ({ ...c, origen: 'ramo' as const })),
    ].sort(
      (a, b) => (b.pagadoAt?.getTime() ?? 0) - (a.pagadoAt?.getTime() ?? 0),
    );
    const porMetodo: Record<string, number> = {};
    for (const c of cobros)
      porMetodo[c.metodo] = r2((porMetodo[c.metodo] ?? 0) + Number(c.monto));
    const ingresos = movimientos
      .filter((m) => m.tipo === 'ingreso')
      .reduce((a, m) => a + Number(m.monto), 0);
    const egresos = movimientos
      .filter((m) => m.tipo === 'egreso')
      .reduce((a, m) => a + Number(m.monto), 0);
    const efectivoEsperado = r2(
      Number(caja.fondo) + (porMetodo['efectivo'] ?? 0) + ingresos - egresos,
    );
    return {
      caja,
      porMetodo,
      totalCobrado: r2(Object.values(porMetodo).reduce((a, v) => a + v, 0)),
      ingresos: r2(ingresos),
      egresos: r2(egresos),
      efectivoEsperado,
      cobros,
      movimientos,
    };
  }
}
