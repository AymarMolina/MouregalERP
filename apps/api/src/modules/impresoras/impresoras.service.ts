import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import type {
  ImpresoraCambios,
  ImpresoraInput,
  TomarTrabajosInput,
} from '@erp/shared';
import { DB } from '../../db/db.module';
import type { Db } from '../../db/client';
import { impresionTrabajos, impresoras, pedidos } from '../../db/schema';

/** Una venta vieja ya no sale sola: si la impresora estuvo apagada días, no suelta todo. */
const HORAS_AUTOMATICO = 24;
/** Si el equipo tomó el trabajo y no confirmó, otro lo puede tomar. */
const MINUTOS_TOMADO = 2;
const INTENTOS_MAX = 5;
const LOTE = 10;

@Injectable()
export class ImpresorasService {
  constructor(@Inject(DB) private readonly db: Db) {}

  listar() {
    return this.db
      .select({
        id: impresoras.id,
        nombre: impresoras.nombre,
        documento: impresoras.documento,
        ancho: impresoras.ancho,
        copias: impresoras.copias,
        automatica: impresoras.automatica,
        sinTildes: impresoras.sinTildes,
        activo: impresoras.activo,
        equipo: impresoras.equipo,
        enLinea: sql<boolean>`coalesce(${impresoras.vistaAt} > now() - interval '2 minutes', false)`,
        pendientes: sql<number>`(select count(*)::int from impresion_trabajos t where t.impresora_id = impresoras.id and t.estado in ('pendiente', 'tomado'))`,
      })
      .from(impresoras)
      .orderBy(desc(impresoras.activo), asc(impresoras.createdAt));
  }

  async crear(input: ImpresoraInput) {
    await this.nombreLibre(input.nombre);
    const [fila] = await this.db.insert(impresoras).values(input).returning();
    return fila;
  }

  async cambiar(id: string, cambios: ImpresoraCambios) {
    const [antes] = await this.db
      .select()
      .from(impresoras)
      .where(eq(impresoras.id, id));
    if (!antes) throw new NotFoundException('Impresora no encontrada');
    if (!Object.keys(cambios).length) return antes;
    if (cambios.nombre) await this.nombreLibre(cambios.nombre, id);
    const despues = { ...antes, ...cambios };
    // Al volver a encenderla (o cambiar lo que imprime) empieza desde ahora.
    const reinicia =
      (despues.activo && !antes.activo) ||
      (despues.automatica && !antes.automatica) ||
      despues.documento !== antes.documento;
    const [fila] = await this.db
      .update(impresoras)
      .set({ ...cambios, ...(reinicia ? { desde: new Date() } : {}) })
      .where(eq(impresoras.id, id))
      .returning();
    return fila;
  }

  private async nombreLibre(nombre: string, menos?: string) {
    const [otra] = await this.db
      .select({ id: impresoras.id })
      .from(impresoras)
      .where(
        and(
          sql`lower(${impresoras.nombre}) = lower(${nombre})`,
          eq(impresoras.activo, true),
          menos ? ne(impresoras.id, menos) : undefined,
        ),
      );
    if (otra)
      throw new BadRequestException('Ya hay una impresora con ese nombre');
  }

  /**
   * Lo que debe imprimir ahora este equipo. Pone en cola las ventas nuevas de
   * cualquier canal (tienda, WhatsApp, Shopify, reposiciones) y toma los
   * trabajos con SKIP LOCKED: dos equipos nunca toman el mismo.
   */
  async tomar({ impresoraIds, equipo }: TomarTrabajosInput) {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`
        insert into impresion_trabajos (impresora_id, pedido_id, automatico)
        select impresoras.id, pedidos.id, true
        from impresoras
        join pedidos on pedidos.created_at >= greatest(
          impresoras.desde, now() - ${HORAS_AUTOMATICO} * interval '1 hour')
        where ${inArray(impresoras.id, impresoraIds)}
          and impresoras.activo and impresoras.automatica
          and case when impresoras.documento = 'comanda'
            then pedidos.estado in ('pendiente', 'en_armado')
            else pedidos.estado <> 'cancelado' end
        on conflict do nothing`);

      const cola = await tx
        .select({ id: impresionTrabajos.id })
        .from(impresionTrabajos)
        .innerJoin(impresoras, eq(impresoras.id, impresionTrabajos.impresoraId))
        .innerJoin(pedidos, eq(pedidos.id, impresionTrabajos.pedidoId))
        .where(
          and(
            inArray(impresionTrabajos.impresoraId, impresoraIds),
            eq(impresoras.activo, true),
            // Se canceló antes de imprimirse: ya no hace falta.
            or(
              ne(pedidos.estado, 'cancelado'),
              eq(impresionTrabajos.automatico, false),
            ),
            or(
              eq(impresionTrabajos.estado, 'pendiente'),
              and(
                eq(impresionTrabajos.estado, 'tomado'),
                lt(
                  impresionTrabajos.tomadoAt,
                  sql`now() - ${MINUTOS_TOMADO} * interval '1 minute'`,
                ),
              ),
            ),
          ),
        )
        .orderBy(asc(impresionTrabajos.createdAt))
        .limit(LOTE)
        .for('update', { of: impresionTrabajos, skipLocked: true });

      // «En línea»: se anota como mucho una vez por minuto.
      await tx
        .update(impresoras)
        .set({ vistaAt: sql`now()`, equipo: equipo || null })
        .where(
          and(
            inArray(impresoras.id, impresoraIds),
            or(
              isNull(impresoras.vistaAt),
              lt(impresoras.vistaAt, sql`now() - interval '1 minute'`),
              sql`${impresoras.equipo} is distinct from ${equipo || null}`,
            ),
          ),
        );

      if (!cola.length) return [];
      const ids = cola.map((c) => c.id);
      await tx
        .update(impresionTrabajos)
        .set({
          estado: 'tomado',
          tomadoAt: sql`now()`,
          intentos: sql`${impresionTrabajos.intentos} + 1`,
        })
        .where(inArray(impresionTrabajos.id, ids));
      return tx
        .select({
          id: impresionTrabajos.id,
          impresoraId: impresionTrabajos.impresoraId,
          pedidoId: impresionTrabajos.pedidoId,
          codigo: pedidos.codigo,
          documento: impresoras.documento,
          ancho: impresoras.ancho,
          copias: impresoras.copias,
          sinTildes: impresoras.sinTildes,
        })
        .from(impresionTrabajos)
        .innerJoin(impresoras, eq(impresoras.id, impresionTrabajos.impresoraId))
        .innerJoin(pedidos, eq(pedidos.id, impresionTrabajos.pedidoId))
        .where(inArray(impresionTrabajos.id, ids))
        .orderBy(asc(impresionTrabajos.createdAt));
    });
  }

  async resultado(id: string, ok: boolean, error?: string) {
    const [t] = await this.db
      .select({
        intentos: impresionTrabajos.intentos,
        pedidoId: impresionTrabajos.pedidoId,
        documento: impresoras.documento,
      })
      .from(impresionTrabajos)
      .innerJoin(impresoras, eq(impresoras.id, impresionTrabajos.impresoraId))
      .where(eq(impresionTrabajos.id, id));
    if (!t) throw new NotFoundException('Trabajo de impresión no encontrado');
    const estado = ok
      ? 'impreso'
      : t.intentos >= INTENTOS_MAX
        ? 'error'
        : 'pendiente';
    await this.db
      .update(impresionTrabajos)
      .set({
        estado,
        error: ok ? null : error || 'No se pudo imprimir',
        impresoAt: ok ? new Date() : null,
      })
      .where(
        // Un aviso de fallo que llega tarde no deshace uno ya impreso.
        and(
          eq(impresionTrabajos.id, id),
          ok ? undefined : ne(impresionTrabajos.estado, 'impreso'),
        ),
      );
    // La impresión automática anterior (por navegador) mira esta marca.
    if (ok && t.documento === 'comanda')
      await this.db
        .update(pedidos)
        .set({ comandaImpresaAt: new Date() })
        .where(
          and(eq(pedidos.id, t.pedidoId), isNull(pedidos.comandaImpresaAt)),
        );
    return { estado };
  }

  /** Envía un pedido a las impresoras elegidas (reimpresión), estén donde estén. */
  async imprimirPedido(
    pedidoId: string,
    impresoraIds: string[],
    usuarioId: string,
  ) {
    const [[pedido], activas] = await Promise.all([
      this.db
        .select({ id: pedidos.id })
        .from(pedidos)
        .where(eq(pedidos.id, pedidoId)),
      this.db
        .select({ id: impresoras.id, nombre: impresoras.nombre })
        .from(impresoras)
        .where(
          and(
            inArray(impresoras.id, impresoraIds),
            eq(impresoras.activo, true),
          ),
        ),
    ]);
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    if (!activas.length)
      throw new BadRequestException('Esa impresora ya no está activa');
    await this.db.insert(impresionTrabajos).values(
      activas.map((i) => ({
        impresoraId: i.id,
        pedidoId,
        automatico: false,
        pedidoPor: usuarioId,
      })),
    );
    return { impresoras: activas.map((i) => i.nombre) };
  }

  /** Últimas impresiones, para ver qué salió y qué falló. */
  recientes() {
    return this.db
      .select({
        id: impresionTrabajos.id,
        impresora: impresoras.nombre,
        pedidoId: impresionTrabajos.pedidoId,
        codigo: pedidos.codigo,
        estado: impresionTrabajos.estado,
        error: impresionTrabajos.error,
        createdAt: impresionTrabajos.createdAt,
        impresoAt: impresionTrabajos.impresoAt,
      })
      .from(impresionTrabajos)
      .innerJoin(impresoras, eq(impresoras.id, impresionTrabajos.impresoraId))
      .innerJoin(pedidos, eq(pedidos.id, impresionTrabajos.pedidoId))
      .orderBy(desc(impresionTrabajos.createdAt))
      .limit(30);
  }

  async reintentar(id: string) {
    const [t] = await this.db
      .update(impresionTrabajos)
      .set({ estado: 'pendiente', intentos: 0, error: null })
      .where(
        and(
          eq(impresionTrabajos.id, id),
          eq(impresionTrabajos.estado, 'error'),
        ),
      )
      .returning({ id: impresionTrabajos.id });
    if (!t) throw new BadRequestException('Esa impresión no está en error');
    return { ok: true };
  }
}
