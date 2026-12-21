import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { environment } from "../../../environments/environment";

/** Pausa abierta de un pedido que sigue en armado. */
export interface PausaActiva {
  pedidoId: string;
  motivo: string;
  pausadoAt: string;
  /** Nombre de quien lo pausó. */
  pausadoPor: string | null;
}

/** Consulta a Producción del pedido («¿Algo especial?»), para la comanda. */
export interface ObservacionPedido {
  id: string;
  descripcion: string;
  estado: "abierta" | "aprobada" | "rechazada";
  respuesta: string | null;
  createdAt: string;
}

/**
 * Pausas en Producción: dejar un pedido en armado a un lado para tomar otro
 * más urgente. El pedido sigue en «en armado»; la pausa es solo una marca.
 */
@Injectable({ providedIn: "root" })
export class PausasService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/pedidos`;

  activas(): Promise<PausaActiva[]> {
    return firstValueFrom(this.http.get<PausaActiva[]>(`${this.base}/pausas/activas`));
  }

  pausar(pedidoId: string, motivo: string): Promise<unknown> {
    return firstValueFrom(this.http.post(`${this.base}/${pedidoId}/pausa`, { motivo }));
  }

  reanudar(pedidoId: string): Promise<unknown> {
    return firstValueFrom(this.http.post(`${this.base}/${pedidoId}/reanudar`, {}));
  }

  /** Consultas del pedido con su respuesta (casilla «Observaciones» de la comanda). */
  observaciones(pedidoId: string): Promise<ObservacionPedido[]> {
    return firstValueFrom(this.http.get<ObservacionPedido[]>(`${this.base}/${pedidoId}/observaciones`));
  }
}
