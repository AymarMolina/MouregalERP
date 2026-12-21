import { HttpClient } from "@angular/common/http";
import { Injectable, inject, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type { EstadoPedido, EstadoReclamo, MotivoReclamo } from "@erp/shared";
import { environment } from "../../../environments/environment";

export interface Reclamo {
  id: string;
  pedidoId: string;
  codigo: string;
  cliente: string | null;
  telefono: string | null;
  motivo: MotivoReclamo;
  motivoEtiqueta: string;
  descripcion: string;
  estado: EstadoReclamo;
  resolucion: string | null;
  pedidoReposicionId: string | null;
  codigoReposicion: string | null;
  estadoReposicion: EstadoPedido | null;
  registradoPor: string | null;
  createdAt: string;
  resueltoAt: string | null;
}

export const ETIQUETA_ESTADO_RECLAMO: Record<EstadoReclamo, string> = {
  abierto: "Abierto",
  rehecho: "Rehecho",
  cerrado: "Cerrado",
};

export const CLASE_ESTADO_RECLAMO: Record<EstadoReclamo, string> = {
  abierto: "bg-saldo-bg text-saldo-fuerte",
  rehecho: "bg-brand-soft text-brand",
  cerrado: "badge-neutral",
};

/** Quién registra y resuelve reclamos (Producción solo los ve). */
export const ROLES_RECLAMO = ["admin", "vendedora", "recepcion"] as const;

@Injectable({ providedIn: "root" })
export class ReclamosService {
  private readonly http = inject(HttpClient);
  private readonly api = environment.apiUrl;

  /** Reclamos abiertos (aviso en el menú). */
  readonly abiertosActual = signal(0);

  listar(filtro: { estado?: EstadoReclamo; pedido?: string } = {}): Promise<Reclamo[]> {
    const params: Record<string, string> = {};
    if (filtro.estado) params["estado"] = filtro.estado;
    if (filtro.pedido) params["pedido"] = filtro.pedido;
    return firstValueFrom(this.http.get<Reclamo[]>(`${this.api}/reclamos`, { params }));
  }

  async abiertos(): Promise<number> {
    const r = await firstValueFrom(this.http.get<{ abiertos: number }>(`${this.api}/reclamos/abiertos`));
    this.abiertosActual.set(r.abiertos);
    return r.abiertos;
  }

  registrar(pedidoId: string, input: { motivo: MotivoReclamo; descripcion: string }): Promise<unknown> {
    return firstValueFrom(this.http.post(`${this.api}/pedidos/${pedidoId}/reclamos`, input));
  }

  rehacer(id: string, input: { fechaEntrega: string; horaEntrega: string; nota?: string }): Promise<{ pedido: { id: string; codigo: string } }> {
    return firstValueFrom(this.http.post<{ pedido: { id: string; codigo: string } }>(`${this.api}/reclamos/${id}/rehacer`, input));
  }

  cerrar(id: string, resolucion: string): Promise<unknown> {
    return firstValueFrom(this.http.post(`${this.api}/reclamos/${id}/cerrar`, { resolucion }));
  }

  /** Refresca el contador del menú sin molestar si falla. */
  refrescar(): void {
    void this.abiertos().catch(() => undefined);
  }
}
