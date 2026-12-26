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
import { sumarRecetas } from '@erp/shared';
import type {
  ImpresoraCambios,
  ImpresoraInput,
  TomarTrabajosInput,
} from '@erp/shared';
import { DB } from '../../db/db.module';
import type { Db } from '../../db/client';
import {
  impresionTrabajos,
  impresoras,
  insumos,
  pedidoItems,
  pedidos,
} from '../../db/schema';
import { DisponibilidadService } from '../pedidos/disponibilidad.service';

/** Una venta vieja ya no sale sola: si la impresora estuvo apagada días, no suelta todo. */
const HORAS_AUTOMATICO = 24;
/** Si el equipo tomó el trabajo y no confirmó, otro lo puede tomar. */
const MINUTOS_TOMADO = 2;
const INTENTOS_MAX = 5;
const LOTE = 10;

@Injectable()
export class ImpresorasService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly disponibilidad: DisponibilidadService,
  ) {}

  listar() {
    return this.db
      .select({
        id: impresoras.id,
        nombre: impresoras.nombre,
        documentos: impresoras.documentos,
        categorias: impresoras.categorias,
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
      despues.documentos.some((d) => !antes.documentos.includes(d));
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
    const trabajos = await this.db.transaction(async (tx) => {
      // Lo que quedó en espera y ya no hace falta: se canceló o ya salió.
      await tx.execute(sql`
        delete from impresion_trabajos t using pedidos p
        where ${inArray(sql`t.impresora_id`, impresoraIds)}
          and p.id = t.pedido_id and t.automatico and t.estado = 'pendiente'
          and (p.estado = 'cancelado'
            or (t.documento = 'despacho' and p.estado <> 'listo'))`);
      await tx.execute(sql`
        insert into impresion_trabajos (impresora_id, pedido_id, documento, automatico)
        select impresoras.id, pedidos.id, d.documento, true
        from impresoras
        cross join unnest(impresoras.documentos) as d(documento)
        cross join lateral (select greatest(impresoras.desde,
          now() - ${HORAS_AUTOMATICO} * interval '1 hour') as desde) v
        join pedidos on case
          when d.documento = 'despacho' then pedidos.estado = 'listo' and exists (
            select 1 from pedido_historial_estado h
            where h.pedido_id = pedidos.id and h.estado_nuevo = 'listo'
              and h.created_at >= v.desde)
          when d.documento = 'ticket' then pedidos.estado <> 'cancelado'
            and pedidos.created_at >= v.desde
          else pedidos.estado in ('pendiente', 'en_armado')
            and pedidos.created_at >= v.desde end
        where ${inArray(impresoras.id, impresoraIds)}
          and impresoras.activo and impresoras.automatica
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
          fechaEntrega: pedidos.fechaEntrega,
          horaEntrega: pedidos.horaEntrega,
          documento: impresionTrabajos.documento,
          categorias: impresoras.categorias,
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

    // La lista de Almacén se arma aquí: sale de la receta, igual que el stock.
    const almacen = trabajos.filter((t) => t.documento === 'almacen');
    if (!almacen.length) return trabajos.map((t) => ({ ...t, insumos: [] }));
    const porPedido = await this.insumosDe(almacen.map((t) => t.pedidoId));
    const listos = trabajos.map((t) => ({
      ...t,
      insumos:
        t.documento === 'almacen'
          ? (porPedido.get(t.pedidoId) ?? []).filter((i) =>
              t.categorias.includes(i.categoria),
            )
          : [],
    }));
    const vacio = (t: (typeof listos)[number]) =>
      t.documento === 'almacen' && !t.insumos.length;
    const vacios = listos.filter(vacio).map((t) => t.id);
    if (vacios.length)
      await this.db
        .update(impresionTrabajos)
        .set({ estado: 'vacio' })
        .where(inArray(impresionTrabajos.id, vacios));
    return listos.filter((t) => !vacio(t));
  }

  /** Insumos de cada pedido (receta, cambios, extras y adicionales), sumados. */
  private async insumosDe(pedidoIds: string[]) {
    const items = await this.db
      .select()
      .from(pedidoItems)
      .where(inArray(pedidoItems.pedidoId, pedidoIds));
    const recetas = await this.disponibilidad.recetasDeItems(this.db, items);
    const ids = [...recetas.values()].flat().map((l) => l.insumoId);
    const info = new Map(
      ids.length
        ? (
            await this.db
              .select({
                id: insumos.id,
                nombre: insumos.nombre,
                categoria: insumos.categoria,
                unidad: insumos.unidadBase,
              })
              .from(insumos)
              .where(inArray(insumos.id, [...new Set(ids)]))
          ).map((i) => [i.id, i])
        : [],
    );
    return new Map(
      pedidoIds.map((id) => [
        id,
        sumarRecetas(
          items
            .filter((i) => i.pedidoId === id)
            .map((i) => recetas.get(i.id) ?? []),
        ).flatMap((l) => {
          const i = info.get(l.insumoId);
          return i
            ? [
                {
                  nombre: i.nombre,
                  categoria: i.categoria as string,
                  unidad: i.unidad as string,
                  cantidad: l.cantidad,
                },
              ]
            : [];
        }),
      ]),
    );
  }

  async resultado(id: string, ok: boolean, error?: string) {
    const [t] = await this.db
      .select({
        intentos: impresionTrabajos.intentos,
        pedidoId: impresionTrabajos.pedidoId,
        documento: impresionTrabajos.documento,
      })
      .from(impresionTrabajos)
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
        .select()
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
    const lleva = activas.some((i) => i.documentos.includes('almacen'))
      ? ((await this.insumosDe([pedidoId])).get(pedidoId) ?? [])
      : [];
    const trabajos = activas.flatMap((i) =>
      i.documentos
        .filter(
          (d) =>
            d !== 'almacen' ||
            lleva.some((l) => i.categorias.includes(l.categoria)),
        )
        .map((documento) => ({
          impresoraId: i.id,
          pedidoId,
          documento,
          automatico: false,
          pedidoPor: usuarioId,
        })),
    );
    if (!trabajos.length)
      throw new BadRequestException('Este pedido no lleva nada de Almacén');
    await this.db.insert(impresionTrabajos).values(trabajos);
    return { impresoras: activas.map((i) => i.nombre) };
  }

  /** Últimas impresiones, para ver qué salió y qué falló. */
  recientes() {
    return this.db
      .select({
        id: impresionTrabajos.id,
        impresora: impresoras.nombre,
        documento: impresionTrabajos.documento,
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
      .where(ne(impresionTrabajos.estado, 'vacio'))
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
