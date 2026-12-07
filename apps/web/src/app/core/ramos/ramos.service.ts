import { HttpClient } from "@angular/common/http";
import { Injectable, inject, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type {
  CotizacionRamo,
  EnvolturaRamoInput,
  EstadoPedidoRamo,
  EstiloRamoInput,
  ExtraRamoInput,
  FlorRamoInput,
  MetodoPago,
  ReglasRamosInput,
  CatalogoRamos,
} from "@erp/shared";
import { environment } from "../../../environments/environment";

export interface ResumenRamos {
  nuevos: number;
  paraHoy: number;
  ultimoAt: string | null;
}

export interface PedidoRamoFila {
  id: string;
  codigo: string;
  estado: EstadoPedidoRamo;
  cliente: string;
  telefono: string;
  recibe: string | null;
  fechaEntrega: string;
  horario: string;
  distrito: string;
  tallos: number;
  total: number;
  totalPagado: number;
  saldo: number;
  createdAt: string;
}

export interface PedidoRamoDetalle {
  id: string;
  codigo: string;
  estado: EstadoPedidoRamo;
  clienteId: string;
  clienteNombre: string;
  clienteTelefono: string;
  recibeNombre: string | null;
  recibeTelefono: string | null;
  fechaEntrega: string;
  horario: string;
  distrito: string;
  direccion: string;
  dedicatoria: string | null;
  cotizacion: CotizacionRamo;
  tallos: number;
  total: number;
  totalEstimado: number | null;
  totalPagado: number;
  saldo: number;
  stockDescontadoAt: string | null;
  notas: string | null;
  origen: string | null;
  pagina: string | null;
  createdAt: string;
  siguientes: EstadoPedidoRamo[];
  consumo: { insumoId: string; cantidad: number; insumo: string; unidad: string | null }[];
  pagos: { id: string; monto: number; metodo: MetodoPago; referencia: string | null; pagadoAt: string; registradoPor: string | null }[];
  historial: {
    id: string;
    estadoAnterior: EstadoPedidoRamo | null;
    estadoNuevo: EstadoPedidoRamo;
    nota: string | null;
    usuario: string | null;
    createdAt: string;
  }[];
  aviso?: string | null;
}

export interface InsumoParaRamo {
  id: string;
  nombre: string;
  codigo: string;
  unidad: string;
  disponible: number;
}

export interface EstiloRamo extends EstiloRamoInput {
  id: string;
}

export type CatalogoRamosAdmin = Omit<CatalogoRamos, "reglas"> & {
  reglas: CatalogoRamos["reglas"];
  estilos: EstiloRamo[];
  insumos: InsumoParaRamo[];
};

export const CLASE_ESTADO_RAMO: Record<EstadoPedidoRamo, string> = {
  nuevo: "badge-warn",
  confirmado: "badge-info",
  pagado: "badge-success",
  en_preparacion: "badge-info",
  en_ruta: "badge-info",
  entregado: "badge-success",
  cancelado: "badge-neutral",
};

/** Texto del botón para pasar a cada estado. */
export const ACCION_ESTADO_RAMO: Record<EstadoPedidoRamo, string> = {
  nuevo: "Nuevo",
  confirmado: "Confirmar pedido",
  pagado: "Marcar pagado",
  en_preparacion: "Empezar a preparar",
  en_ruta: "Salió a entregar",
  entregado: "Marcar entregado",
  cancelado: "Cancelar pedido",
};

/** Ramos personalizados ("Arma tu ramo" de la tienda). */
@Injectable({ providedIn: "root" })
export class RamosService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/ramos`;

  /** Último resumen (aviso del menú y de pedidos nuevos). */
  readonly resumenActual = signal<ResumenRamos | null>(null);

  async resumen(): Promise<ResumenRamos> {
    const r = await firstValueFrom(this.http.get<ResumenRamos>(`${this.base}/resumen`));
    this.resumenActual.set(r);
    return r;
  }

  listar(filtro: { estado?: string; q?: string; desde?: string; hasta?: string } = {}) {
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(filtro)) if (v) params[k] = v;
    return firstValueFrom(
      this.http.get<{ pedidos: PedidoRamoFila[]; porEstado: Partial<Record<EstadoPedidoRamo, number>> }>(`${this.base}/pedidos`, { params }),
    );
  }

  detalle(id: string): Promise<PedidoRamoDetalle> {
    return firstValueFrom(this.http.get<PedidoRamoDetalle>(`${this.base}/pedidos/${id}`));
  }

  cambiarEstado(id: string, estado: EstadoPedidoRamo, nota?: string): Promise<PedidoRamoDetalle> {
    return firstValueFrom(this.http.post<PedidoRamoDetalle>(`${this.base}/pedidos/${id}/estado`, { estado, nota }));
  }

  registrarPago(id: string, input: { metodo: MetodoPago; monto?: number; referencia?: string }): Promise<PedidoRamoDetalle> {
    return firstValueFrom(this.http.post<PedidoRamoDetalle>(`${this.base}/pedidos/${id}/pagos`, input));
  }

  guardarNotas(id: string, notas: string): Promise<PedidoRamoDetalle> {
    return firstValueFrom(this.http.patch<PedidoRamoDetalle>(`${this.base}/pedidos/${id}/notas`, { notas }));
  }

  catalogo(): Promise<CatalogoRamosAdmin> {
    return firstValueFrom(this.http.get<CatalogoRamosAdmin>(`${this.base}/catalogo`));
  }

  guardarFlor(f: FlorRamoInput) {
    return firstValueFrom(this.http.put<CatalogoRamosAdmin>(`${this.base}/flores`, f));
  }

  guardarEnvoltura(e: EnvolturaRamoInput) {
    return firstValueFrom(this.http.put<CatalogoRamosAdmin>(`${this.base}/envolturas`, e));
  }

  guardarExtra(x: ExtraRamoInput) {
    return firstValueFrom(this.http.put<CatalogoRamosAdmin>(`${this.base}/extras`, x));
  }

  eliminar(tipo: "flores" | "envolturas" | "extras", id: string) {
    return firstValueFrom(this.http.delete<CatalogoRamosAdmin>(`${this.base}/${tipo}/${id}`));
  }

  guardarEstilo(id: string | null, e: EstiloRamoInput) {
    return firstValueFrom(
      id
        ? this.http.put<CatalogoRamosAdmin>(`${this.base}/estilos/${id}`, e)
        : this.http.post<CatalogoRamosAdmin>(`${this.base}/estilos`, e),
    );
  }

  eliminarEstilo(id: string) {
    return firstValueFrom(this.http.delete<CatalogoRamosAdmin>(`${this.base}/estilos/${id}`));
  }

  guardarReglas(r: ReglasRamosInput) {
    return firstValueFrom(this.http.put<CatalogoRamosAdmin>(`${this.base}/reglas`, r));
  }
}

/** Enlace de WhatsApp al cliente con un saludo y el código del pedido. */
export function whatsappRamo(p: { clienteNombre: string; clienteTelefono: string; codigo: string }, texto?: string): string {
  const tel = p.clienteTelefono.replace(/\D/g, "").slice(-9);
  const msj = texto ?? `Hola ${p.clienteNombre.split(" ")[0]}, te escribimos de Mouregal por tu ramo personalizado ${p.codigo}.`;
  return `https://wa.me/51${tel}?text=${encodeURIComponent(msj)}`;
}
