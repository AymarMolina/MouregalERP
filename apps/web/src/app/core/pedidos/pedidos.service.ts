import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type { Coordenadas, CotizacionInput, CotizacionPedidoInput, PedidoEntrada } from "@erp/shared";
import { environment } from "../../../environments/environment";
import type { PausaActiva } from "./pausas.service";
import type {
  Consulta,
  DashboardHoy,
  HistorialEstado,
  PedidoDetalle,
  PedidoLista,
  ResultadoCotizacion,
  ResultadoCotizacionPedido,
} from "./pedidos.types";

@Injectable({ providedIn: "root" })
export class CotizacionesService {
  private readonly http = inject(HttpClient);

  cotizar(input: CotizacionInput): Promise<ResultadoCotizacion> {
    return firstValueFrom(this.http.post<ResultadoCotizacion>(`${environment.apiUrl}/cotizaciones`, input));
  }

  cotizarPedido(input: CotizacionPedidoInput): Promise<ResultadoCotizacionPedido> {
    return firstValueFrom(
      this.http.post<ResultadoCotizacionPedido>(`${environment.apiUrl}/cotizaciones/pedido`, input),
    );
  }
}

@Injectable({ providedIn: "root" })
export class PedidosService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/pedidos`;

  list(filtros: { fecha?: string; estado?: string; canal?: string; q?: string } = {}): Promise<PedidoDetalle[]> {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(filtros)) if (v) params.set(k, v);
    const qs = params.toString();
    return firstValueFrom(this.http.get<PedidoDetalle[]>(`${this.base}${qs ? `?${qs}` : ""}`));
  }

  /** Tablero de Producción completo (pendientes, en armado, listos y pausas) en una solicitud. */
  tableroProduccion(): Promise<{ pedidos: PedidoDetalle[]; pausas: PausaActiva[] }> {
    return firstValueFrom(this.http.get<{ pedidos: PedidoDetalle[]; pausas: PausaActiva[] }>(`${this.base}/tablero/produccion`));
  }

  /** "Todos los pedidos": filtros por rango de entrega, estado, canal, vendedora y texto. */
  listar(filtros: { desde?: string; hasta?: string; estado?: string; canal?: string; creadoPor?: string; q?: string } = {}): Promise<PedidoLista[]> {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(filtros)) if (v) params.set(k, v);
    const qs = params.toString();
    return firstValueFrom(this.http.get<PedidoLista[]>(`${this.base}${qs ? `?${qs}` : ""}`));
  }

  /** Venta rápida de mostrador: cobra todo, descuenta la receta y queda entregado. */
  ventaRapida(input: {
    items: { productoId: string; talla: string; cantidad: number; florId: string; papelId?: string | null; extraIds: string[] }[];
    pagos: { metodo: string; monto: number; referencia?: string }[];
    cliente?: { id?: string; nombre?: string; telefono?: string };
    /** Fiado: exige `cliente.id` de un cliente con crédito activo. */
    aCredito?: boolean;
    /** Compra de una trabajadora: el API aplica el 10 % de descuento. */
    trabajadora?: { usuarioId: string; modalidad: "pagado" | "deuda" };
  }): Promise<PedidoDetalle> {
    return firstValueFrom(this.http.post<PedidoDetalle>(`${this.base}/venta-rapida`, input));
  }

  get(id: string): Promise<PedidoDetalle> {
    return firstValueFrom(this.http.get<PedidoDetalle>(`${this.base}/${id}`));
  }

  /** Marca la comanda como impresa. `primeraVez` es false si otra computadora ya la marcó. */
  marcarComandaImpresa(id: string): Promise<{ primeraVez: boolean }> {
    return firstValueFrom(this.http.post<{ primeraVez: boolean }>(`${this.base}/${id}/comanda-impresa`, {}));
  }

  /** Costo real del envío con la foto de la evidencia (sin foto: solo corrige el monto). */
  registrarCostoEnvio(id: string, monto: number, transportista: string, evidencia: Blob | null): Promise<{ envioCostoReal: string; envioTransportista: string | null; tieneEvidencia: boolean }> {
    const form = new FormData();
    form.append("monto", String(monto));
    if (transportista.trim()) form.append("transportista", transportista.trim());
    if (evidencia) form.append("evidencia", evidencia, "evidencia.jpg");
    return firstValueFrom(this.http.post<{ envioCostoReal: string; envioTransportista: string | null; tieneEvidencia: boolean }>(`${this.base}/${id}/costo-envio`, form));
  }

  /** Foto de la evidencia del envío (con el token, por eso como Blob). */
  evidenciaEnvio(id: string): Promise<Blob> {
    return firstValueFrom(this.http.get(`${this.base}/${id}/costo-envio/evidencia`, { responseType: "blob" }));
  }

  historial(id: string): Promise<HistorialEstado[]> {
    return firstValueFrom(this.http.get<HistorialEstado[]>(`${this.base}/${id}/historial`));
  }

  /** Resuelve un link de Google Maps (también los cortos) a coordenadas. */
  ubicacion(url: string): Promise<Coordenadas> {
    return firstValueFrom(this.http.get<Coordenadas>(`${this.base}/ubicacion`, { params: { url } }));
  }

  crear(input: PedidoEntrada): Promise<PedidoDetalle> {
    return firstValueFrom(this.http.post<PedidoDetalle>(this.base, input));
  }

  asignar(id: string, input: { encargadaId?: string | null; repartidorId?: string | null }): Promise<PedidoDetalle> {
    return firstValueFrom(this.http.patch<PedidoDetalle>(`${this.base}/${id}/asignar`, input));
  }

  transicion(id: string, a: string, nota?: string): Promise<PedidoDetalle> {
    return firstValueFrom(this.http.post<PedidoDetalle>(`${this.base}/${id}/transicion`, { a, nota }));
  }

  confirmarConsumo(id: string, lineas: { insumoId: string; cantidadUsada: number; merma?: number }[]): Promise<PedidoDetalle> {
    return firstValueFrom(this.http.post<PedidoDetalle>(`${this.base}/${id}/consumo`, { lineas }));
  }

  listarFotos(id: string): Promise<{ id: string; tipoMime: string; createdAt: string }[]> {
    return firstValueFrom(this.http.get<{ id: string; tipoMime: string; createdAt: string }[]>(`${this.base}/${id}/fotos`));
  }

  fotoBlob(id: string, fotoId: string): Promise<Blob> {
    return firstValueFrom(this.http.get(`${this.base}/${id}/fotos/${fotoId}`, { responseType: "blob" }));
  }

  subirFoto(id: string, foto: Blob): Promise<unknown> {
    const datos = new FormData();
    datos.append("foto", foto, "arreglo.jpg");
    return firstValueFrom(this.http.post(`${this.base}/${id}/fotos`, datos));
  }

  eliminarFoto(id: string, fotoId: string): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${this.base}/${id}/fotos/${fotoId}`));
  }

  recetaEfectiva(id: string): Promise<{ insumoId: string; nombre: string; unidadBase: string; cantidad: number; stock: number }[]> {
    return firstValueFrom(
      this.http.get<{ insumoId: string; nombre: string; unidadBase: string; cantidad: number; stock: number }[]>(`${this.base}/${id}/receta-efectiva`),
    );
  }
}

export interface Usuario {
  id: string;
  nombre: string;
  rol: string;
  activo: boolean;
}

@Injectable({ providedIn: "root" })
export class UsuariosService {
  private readonly http = inject(HttpClient);

  list(rol?: string): Promise<Usuario[]> {
    const qs = rol ? `?rol=${rol}` : "";
    return firstValueFrom(this.http.get<Usuario[]>(`${environment.apiUrl}/usuarios${qs}`));
  }
}

@Injectable({ providedIn: "root" })
export class ConsultasService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/consultas`;

  list(estado?: string): Promise<Consulta[]> {
    const qs = estado ? `?estado=${estado}` : "";
    return firstValueFrom(this.http.get<Consulta[]>(`${this.base}${qs}`));
  }

  resolver(id: string, input: { estado: "aprobada" | "rechazada"; respuesta: string; ajustePrecio?: number }) {
    return firstValueFrom(this.http.post<Consulta>(`${this.base}/${id}/resolver`, input));
  }
}

@Injectable({ providedIn: "root" })
export class DashboardService {
  private readonly http = inject(HttpClient);

  hoy(): Promise<DashboardHoy> {
    return firstValueFrom(this.http.get<DashboardHoy>(`${environment.apiUrl}/dashboard/hoy`));
  }
}
