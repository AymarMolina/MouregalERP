import { HttpClient } from "@angular/common/http";
import { Injectable, inject, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type {
  ActualizarEntregaClubInput,
  ConfiguracionClubInput,
  EditarSuscripcionInput,
  EstadoEntregaClub,
  EstadoSuscripcion,
  GrupoClub,
  MetodoPago,
  ModoEntregaClub,
} from "@erp/shared";
import { environment } from "../../../environments/environment";

export interface ResumenClub {
  pendientesPago: number;
  activas: number;
  porRenovar: number;
  vencidas: number;
  grupos: Record<GrupoClub, number>;
}

export interface SuscripcionFila {
  id: string;
  codigo: string;
  estado: EstadoSuscripcion;
  grupo: GrupoClub;
  cliente: string;
  telefono: string | null;
  precioMensual: number;
  recargoEnvio: number;
  fechaFinPeriodo: string | null;
  distrito: string | null;
  proximaEntrega: string | null;
  porRenovar: boolean;
  createdAt: string;
}

export interface DireccionSuscripcion {
  id: string;
  numeroEntrega: number;
  direccion: string;
  distrito: string;
  modo: ModoEntregaClub;
}

export interface SuscripcionDetalle {
  id: string;
  codigo: string;
  estado: EstadoSuscripcion;
  grupo: GrupoClub;
  precioMensual: number;
  recargoEnvio: number;
  montoMensual: number;
  nombreCarnet: string;
  mascotas: boolean;
  recibeElCliente: boolean;
  destinatarioNombre: string | null;
  destinatarioTelefono: string | null;
  fechaInicio: string | null;
  fechaFinPeriodo: string | null;
  kitBienvenidaEntregado: boolean;
  notas: string | null;
  origen: string | null;
  pagina: string | null;
  createdAt: string;
  porRenovar: boolean;
  siguientePeriodo: string | null;
  cliente: { id: string; nombre: string; telefono: string | null };
  direcciones: DireccionSuscripcion[];
  pagos: { id: string; periodo: string; monto: number; metodo: MetodoPago; referencia: string | null; pagadoAt: string; registradoPor: string | null }[];
  entregas: {
    id: string;
    fecha: string;
    numeroEntrega: number;
    estado: EstadoEntregaClub;
    incluyeKitBienvenida: boolean;
    notas: string | null;
    entregadaAt: string | null;
    direccion: string | null;
    distrito: string | null;
  }[];
}

export interface EntregaDelDia {
  id: string;
  fecha: string;
  numeroEntrega: number;
  estado: EstadoEntregaClub;
  incluyeKitBienvenida: boolean;
  notas: string | null;
  entregadaAt: string | null;
  suscripcionId: string;
  codigo: string;
  grupo: GrupoClub;
  nombreCarnet: string;
  mascotas: boolean;
  cliente: string;
  recibe: string | null;
  telefonoRecibe: string | null;
  direccion: string | null;
  distrito: string | null;
  modo: ModoEntregaClub | null;
}

export interface ConfiguracionClub {
  precioMensual: number;
  horarioEntrega: string;
  inscripcionesAbiertas: boolean;
  productoTallaId: string | null;
  producto: string | null;
  distritos: { id: string; nombre: string; recargo: number }[];
}

export const ETIQUETA_ESTADO_SUSCRIPCION: Record<EstadoSuscripcion, string> = {
  pendiente_pago: "Pendiente de pago",
  activa: "Activa",
  pausada: "Pausada",
  cancelada: "Cancelada",
  vencida: "Vencida",
};

export const CLASE_ESTADO_SUSCRIPCION: Record<EstadoSuscripcion, string> = {
  pendiente_pago: "badge-warn",
  activa: "badge-success",
  pausada: "badge-neutral",
  cancelada: "badge-neutral",
  vencida: "badge-warn",
};

export const ETIQUETA_ESTADO_ENTREGA: Record<EstadoEntregaClub, string> = {
  programada: "Programada",
  entregada: "Entregada",
  reprogramada: "Reprogramada",
  cancelada: "Cancelada",
};

export const ETIQUETA_MODO: Record<ModoEntregaClub, string> = {
  persona: "En persona",
  recepcion: "En recepción",
};

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** "2026-12" → "diciembre 2026". */
export function nombreMesClub(periodo: string): string {
  const [a, m] = periodo.split("-").map(Number);
  return `${MESES[m - 1]} ${a}`;
}

/** "2026-12-05" → "sábado 5 de diciembre". */
export function sabadoLargo(fecha: string): string {
  const [, m, d] = fecha.split("-").map(Number);
  const dia = new Date(`${fecha}T12:00:00Z`).getUTCDay() === 6 ? "sábado" : "día";
  return `${dia} ${d} de ${MESES[m - 1]}`;
}

/** Panel del Club de suscripción. */
@Injectable({ providedIn: "root" })
export class ClubService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/club`;

  /** Último resumen (lo usa el aviso del menú). */
  readonly resumenActual = signal<ResumenClub | null>(null);

  async resumen(): Promise<ResumenClub> {
    const r = await firstValueFrom(this.http.get<ResumenClub>(`${this.base}/resumen`));
    this.resumenActual.set(r);
    return r;
  }

  listar(filtro: { estado?: string; grupo?: string; q?: string } = {}): Promise<SuscripcionFila[]> {
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(filtro)) if (v) params[k] = v;
    return firstValueFrom(this.http.get<SuscripcionFila[]>(`${this.base}/suscripciones`, { params }));
  }

  detalle(id: string): Promise<SuscripcionDetalle> {
    return firstValueFrom(this.http.get<SuscripcionDetalle>(`${this.base}/suscripciones/${id}`));
  }

  editar(id: string, input: EditarSuscripcionInput): Promise<SuscripcionDetalle> {
    return firstValueFrom(this.http.patch<SuscripcionDetalle>(`${this.base}/suscripciones/${id}`, input));
  }

  registrarPago(id: string, input: { metodo: MetodoPago; monto?: number; referencia?: string }) {
    return firstValueFrom(
      this.http.post<{ periodo: string; monto: number; fechas: string[]; codigo: string }>(`${this.base}/suscripciones/${id}/pagos`, input),
    );
  }

  cambiarEstado(id: string, accion: "pausar" | "reanudar" | "cancelar", motivo?: string): Promise<SuscripcionDetalle> {
    return firstValueFrom(this.http.post<SuscripcionDetalle>(`${this.base}/suscripciones/${id}/${accion}`, { motivo }));
  }

  entregas(fecha: string): Promise<EntregaDelDia[]> {
    return firstValueFrom(this.http.get<EntregaDelDia[]>(`${this.base}/entregas`, { params: { fecha } }));
  }

  actualizarEntrega(id: string, input: ActualizarEntregaClubInput) {
    return firstValueFrom(this.http.patch<{ id: string; estado: EstadoEntregaClub; aviso: string | null }>(`${this.base}/entregas/${id}`, input));
  }

  configuracion(): Promise<ConfiguracionClub> {
    return firstValueFrom(this.http.get<ConfiguracionClub>(`${this.base}/configuracion`));
  }

  guardarConfiguracion(input: ConfiguracionClubInput): Promise<ConfiguracionClub> {
    return firstValueFrom(this.http.put<ConfiguracionClub>(`${this.base}/configuracion`, input));
  }
}
