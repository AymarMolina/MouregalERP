import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import {
  calcularDisponible,
  recetaEfectiva,
  type LineaCantidad,
  type RecetaLineaBase,
} from '@erp/shared';
import { DB } from '../../db/db.module';
import type { Db, Exec } from '../../db/client';
import {
  extras,
  insumos,
  pedidoItemCambios,
  pedidoItemExtras,
  pedidoItems,
  pedidos,
  productoTallas,
  productos,
  recetaLineas,
} from '../../db/schema';

/** Días hacia adelante en que las entregas del club reservan stock. */
export const DIAS_RESERVA_CLUB = 7;

export interface ItemParaReceta {
  id: string;
  productoTallaId: string;
  cantidad: number;
  florId: string;
  papelId: string | null;
}

/**
 * Sección 5.3 — disponible(insumo) = stock_actual - reservado, donde
 * reservado es la receta efectiva de todos los ítems en pedidos con
 * estado pendiente | en_armado.
 */
@Injectable()
export class DisponibilidadService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Receta efectiva (5.1) de ítems ya guardados, en lote: 3 consultas en
   * total sin importar cuántos ítems haya.
   */
  async recetasDeItems(
    exec: Exec,
    items: ItemParaReceta[],
  ): Promise<Map<string, LineaCantidad[]>> {
    const resultado = new Map<string, LineaCantidad[]>();
    if (!items.length) return resultado;

    const tallaIds = [...new Set(items.map((i) => i.productoTallaId))];
    // Las tres consultas son independientes: van en paralelo.
    const itemIds = items.map((i) => i.id);
    const [tallas, lineas, extrasDeItems, adicionales] = await Promise.all([
      exec
        .select({ id: productoTallas.id, usaPapel: productos.usaPapel })
        .from(productoTallas)
        .innerJoin(productos, eq(productoTallas.productoId, productos.id))
        .where(inArray(productoTallas.id, tallaIds)),
      exec
        .select()
        .from(recetaLineas)
        .where(inArray(recetaLineas.productoTallaId, tallaIds)),
      exec
        .select({
          pedidoItemId: pedidoItemExtras.pedidoItemId,
          insumoId: extras.insumoId,
        })
        .from(pedidoItemExtras)
        .innerJoin(extras, eq(pedidoItemExtras.extraId, extras.id))
        .where(inArray(pedidoItemExtras.pedidoItemId, itemIds)),
      // Adicionales que salen del inventario (pedido_item_cambios con insumo).
      exec
        .select({
          pedidoItemId: pedidoItemCambios.pedidoItemId,
          insumoId: pedidoItemCambios.insumoId,
          cantidad: pedidoItemCambios.cantidad,
        })
        .from(pedidoItemCambios)
        .where(
          and(
            inArray(pedidoItemCambios.pedidoItemId, itemIds),
            isNotNull(pedidoItemCambios.insumoId),
          ),
        ),
    ]);
    const adicionalesPorItem = new Map<string, LineaCantidad[]>();
    for (const a of adicionales) {
      const lista = adicionalesPorItem.get(a.pedidoItemId) ?? [];
      lista.push({ insumoId: a.insumoId!, cantidad: Number(a.cantidad ?? 1) });
      adicionalesPorItem.set(a.pedidoItemId, lista);
    }
    const usaPapelPorTalla = new Map(tallas.map((t) => [t.id, t.usaPapel]));
    const lineasPorTalla = new Map<string, RecetaLineaBase[]>();
    for (const l of lineas) {
      const lista = lineasPorTalla.get(l.productoTallaId) ?? [];
      lista.push({
        insumoId: l.insumoId,
        cantidad: Number(l.cantidad),
        rol: l.rol as RecetaLineaBase['rol'],
      });
      lineasPorTalla.set(l.productoTallaId, lista);
    }

    const extrasPorItem = new Map<string, string[]>();
    for (const e of extrasDeItems) {
      const lista = extrasPorItem.get(e.pedidoItemId) ?? [];
      lista.push(e.insumoId);
      extrasPorItem.set(e.pedidoItemId, lista);
    }

    for (const item of items) {
      resultado.set(
        item.id,
        recetaEfectiva({
          lineasBase: lineasPorTalla.get(item.productoTallaId) ?? [],
          florId: item.florId,
          usaPapel: usaPapelPorTalla.get(item.productoTallaId) ?? false,
          papelId: item.papelId,
          extraInsumoIds: extrasPorItem.get(item.id) ?? [],
          adicionalesInsumo: adicionalesPorItem.get(item.id) ?? [],
          cantidad: item.cantidad,
        }),
      );
    }
    return resultado;
  }

  async calcularReservados(exec: Exec = this.db): Promise<Map<string, number>> {
    const reservado = new Map<string, number>();

    const items = await exec
      .select({
        id: pedidoItems.id,
        productoTallaId: pedidoItems.productoTallaId,
        cantidad: pedidoItems.cantidad,
        florId: pedidoItems.florId,
        papelId: pedidoItems.papelId,
      })
      .from(pedidoItems)
      .innerJoin(pedidos, eq(pedidoItems.pedidoId, pedidos.id))
      .where(inArray(pedidos.estado, ['pendiente', 'en_armado']));

    const [recetas, club, ramos] = await Promise.all([
      this.recetasDeItems(exec, items),
      this.reservadoClub(exec),
      this.reservadoRamos(exec),
    ]);
    for (const receta of [...recetas.values(), club, ramos]) {
      for (const l of receta) {
        reservado.set(
          l.insumoId,
          (reservado.get(l.insumoId) ?? 0) + l.cantidad,
        );
      }
    }
    return reservado;
  }

  /**
   * Club de suscripción: las entregas pendientes de suscripciones activas de
   * hoy a DIAS_RESERVA_CLUB días (hora de Lima) reservan la receta del club.
   * Las más lejanas no, para no frenar las ventas de hoy con flores que se
   * comprarán para ese sábado.
   */
  async reservadoClub(exec: Exec = this.db): Promise<LineaCantidad[]> {
    const r = await exec.execute<{ insumo_id: string; cantidad: string }>(sql`
      select rl.insumo_id, sum(rl.cantidad * e.n) as cantidad
      from (
        select count(*) as n from suscripcion_entregas se
        join suscripciones s on s.id = se.suscripcion_id
        where s.estado = 'activa'
          and se.estado in ('programada', 'reprogramada')
          and se.fecha between (now() at time zone 'America/Lima')::date
            and (now() at time zone 'America/Lima')::date + ${DIAS_RESERVA_CLUB}::int
      ) e
      cross join club_configuracion c
      join producto_tallas pt on pt.id = c.producto_talla_id
      join productos p on p.id = pt.producto_id
      join receta_lineas rl on rl.producto_talla_id = pt.id
      where c.id = 1 and e.n > 0 and (rl.rol <> 'papel' or p.usa_papel)
      group by rl.insumo_id`);
    const filas = Array.isArray(r)
      ? (r as { insumo_id: string; cantidad: string }[])
      : ((r as { rows?: { insumo_id: string; cantidad: string }[] }).rows ??
        []);
    return filas.map((f) => ({
      insumoId: f.insumo_id,
      cantidad: Number(f.cantidad),
    }));
  }

  /**
   * Ramos personalizados ("Arma tu ramo"): cada pedido que aún no descontó
   * stock (nuevo, confirmado, pagado o en preparación) reserva lo que guardó
   * en `cotizacion.consumo` al entrar.
   */
  async reservadoRamos(exec: Exec = this.db): Promise<LineaCantidad[]> {
    const r = await exec.execute<{ insumo_id: string; cantidad: string }>(sql`
      select c->>'insumoId' as insumo_id, sum((c->>'cantidad')::numeric) as cantidad
      from ramo_pedidos p,
        jsonb_array_elements(p.cotizacion->'consumo') c
      where p.estado in ('nuevo', 'confirmado', 'pagado', 'en_preparacion')
        and p.stock_descontado_at is null
      group by 1`);
    const filas = Array.isArray(r)
      ? (r as { insumo_id: string; cantidad: string }[])
      : ((r as { rows?: { insumo_id: string; cantidad: string }[] }).rows ??
        []);
    return filas.map((f) => ({
      insumoId: f.insumo_id,
      cantidad: Number(f.cantidad),
    }));
  }

  /** Devuelve una función disponible(insumoId) = stock_actual - reservado. */
  async disponibleDe(
    exec: Exec = this.db,
  ): Promise<(insumoId: string) => number> {
    const [reservados, stock] = await Promise.all([
      this.calcularReservados(exec),
      exec
        .select({ id: insumos.id, stockActual: insumos.stockActual })
        .from(insumos),
    ]);
    const stockPorId = new Map(stock.map((i) => [i.id, Number(i.stockActual)]));
    return (insumoId: string) =>
      calcularDisponible(
        stockPorId.get(insumoId) ?? 0,
        reservados.get(insumoId) ?? 0,
      );
  }
}
