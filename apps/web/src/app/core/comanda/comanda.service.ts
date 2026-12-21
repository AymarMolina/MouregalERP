import { Injectable, inject, signal } from "@angular/core";
import { AvisosService } from "../avisos/avisos.service";
import { mensajeError } from "../http/errores";
import { PausasService, type ObservacionPedido } from "../pedidos/pausas.service";
import { PedidosService } from "../pedidos/pedidos.service";
import type { Pedido, PedidoDetalle } from "../pedidos/pedidos.types";
import { imprimirComanda } from "./comanda";

const CLAVE_AUTO = "mouregal.comanda.auto";
const CLAVE_COPIAS = "mouregal.comanda.copias";

/** Copias que puede sacar la impresión automática de cada comanda nueva. */
export const OPCIONES_COPIAS = [1, 2] as const;
export type CopiasComanda = (typeof OPCIONES_COPIAS)[number];

/** Lo que necesita la comanda: el detalle del pedido y sus observaciones. */
export interface DatosParaComanda {
  detalle: PedidoDetalle;
  observaciones: ObservacionPedido[];
}

/**
 * Imprime comandas y lleva la impresión automática de esta computadora.
 *
 * La impresión automática se guarda en el navegador (cada computadora decide
 * si imprime) y solo toma los pedidos creados después de encenderla, para no
 * soltar de golpe todas las comandas viejas. El servidor marca cada comanda
 * impresa, así que dos computadoras con el modo automático no la repiten.
 */
@Injectable({ providedIn: "root" })
export class ComandaService {
  private readonly pedidos = inject(PedidosService);
  private readonly avisos = inject(AvisosService);
  private readonly pausas = inject(PausasService);

  /** Desde cuándo imprime solo esta computadora (ISO), o null si está apagado. */
  readonly autoDesde = signal<string | null>(leerAuto());
  /** Copias de cada comanda nueva en la impresión automática (por computadora). */
  readonly copias = signal<CopiasComanda>(leerCopias());
  private readonly enCurso = new Set<string>();

  cambiarCopias(copias: number): void {
    const valor: CopiasComanda = copias === 2 ? 2 : 1;
    this.copias.set(valor);
    try {
      localStorage.setItem(CLAVE_COPIAS, String(valor));
    } catch {
      /* sin almacenamiento: vale solo para esta sesión */
    }
  }

  activarAuto(activo: boolean): void {
    const valor = activo ? new Date().toISOString() : null;
    this.autoDesde.set(valor);
    try {
      if (valor) localStorage.setItem(CLAVE_AUTO, valor);
      else localStorage.removeItem(CLAVE_AUTO);
    } catch {
      /* sin almacenamiento: vale solo para esta sesión */
    }
  }

  /** Botón "Imprimir comanda": imprime siempre (también reimpresiones) y la marca. */
  async imprimir(pedido: Pedido | PedidoDetalle): Promise<void> {
    try {
      const { detalle, observaciones } = await this.paraComanda(pedido);
      await imprimirComanda(detalle, observaciones);
      void this.pedidos.marcarComandaImpresa(pedido.id).catch(() => undefined);
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo imprimir la comanda"));
    }
  }

  /**
   * Impresión automática: de los pedidos dados, imprime los que aún no tienen
   * comanda y se crearon después de encender el modo, con las copias elegidas
   * (encoladas, una detrás de otra). Devuelve los códigos impresos.
   */
  async imprimirNuevos(pedidos: readonly Pedido[]): Promise<string[]> {
    const desde = this.autoDesde();
    if (!desde) return [];
    const impresos: string[] = [];
    const nuevos = pedidos
      .filter((p) => !p.comandaImpresaAt && p.createdAt >= desde && !this.enCurso.has(p.id))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const p of nuevos) {
      this.enCurso.add(p.id);
      try {
        // Reclamar primero: si otra computadora ya la imprimió, no se repite.
        const { primeraVez } = await this.pedidos.marcarComandaImpresa(p.id);
        if (!primeraVez) continue;
        const { detalle, observaciones } = await this.paraComanda(p);
        await imprimirComanda(detalle, observaciones, this.copias());
        impresos.push(p.codigo);
      } catch (err) {
        this.avisos.error(`No se pudo imprimir la comanda de ${p.codigo}`, mensajeError(err, ""));
      } finally {
        this.enCurso.delete(p.id);
      }
    }
    return impresos;
  }

  /** La comanda necesita los ítems y el cliente: si no vienen, trae el detalle. */
  async conDetalle(p: Pedido | PedidoDetalle): Promise<PedidoDetalle> {
    const d = p as PedidoDetalle;
    if (d.items?.length && d.cliente !== undefined) return d;
    return this.pedidos.get(p.id);
  }

  /**
   * Detalle y observaciones del pedido. Si las observaciones no llegan (sin red,
   * o un rol que no las ve), la comanda sale igual, sin esa casilla.
   */
  async paraComanda(p: Pedido | PedidoDetalle): Promise<DatosParaComanda> {
    const [detalle, observaciones] = await Promise.all([
      this.conDetalle(p),
      this.pausas.observaciones(p.id).catch(() => [] as ObservacionPedido[]),
    ]);
    return { detalle, observaciones };
  }
}

function leerCopias(): CopiasComanda {
  try {
    return localStorage.getItem(CLAVE_COPIAS) === "2" ? 2 : 1;
  } catch {
    return 1;
  }
}

function leerAuto(): string | null {
  try {
    return localStorage.getItem(CLAVE_AUTO);
  } catch {
    return null;
  }
}
