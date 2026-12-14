import { HttpClient, HttpParams } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type {
  ClienteComprobante,
  ConfigFacturacionInput,
  EmitirComprobanteInput,
  EstadoComprobante,
  OrigenComprobante,
  TipoComprobante,
} from "@erp/shared";
import { environment } from "../../../environments/environment";

export interface Comprobante {
  id: string;
  tipo: TipoComprobante;
  serie: string;
  numero: number;
  numeroCompleto: string;
  estado: EstadoComprobante;
  origen: OrigenComprobante;
  pedidoId: string | null;
  ramoPedidoId: string | null;
  suscripcionPagoId: string | null;
  modificaId: string | null;
  motivo: string | null;
  cliente: { tipoDoc: string; numero: string; denominacion: string; email: string | null };
  totalGravada: number;
  totalIgv: number;
  total: number;
  enlace: string | null;
  enlacePdf: string | null;
  enlaceXml: string | null;
  enlaceCdr: string | null;
  aceptadaSunat: boolean;
  sunatDescripcion: string | null;
  errores: string | null;
  intentos: number;
  createdAt: string;
  updatedAt: string;
  /** Solo en la lista: código del pedido, ramo o pago del club. */
  referencia?: string | null;
}

export interface ConfigFacturacion extends ConfigFacturacionInput {
  modo: "demo" | "produccion";
  configurado: boolean;
  igv: number;
  moneda: string;
}

/** Facturación electrónica (Nubefact): configuración y comprobantes. */
@Injectable({ providedIn: "root" })
export class FacturacionService {
  private readonly http = inject(HttpClient);
  private readonly base = environment.apiUrl;

  configuracion() {
    return firstValueFrom(this.http.get<ConfigFacturacion>(`${this.base}/facturacion/config`));
  }

  guardarConfiguracion(input: ConfigFacturacionInput) {
    return firstValueFrom(this.http.put<ConfigFacturacion>(`${this.base}/facturacion/config`, input));
  }

  listar(filtro: { desde?: string; hasta?: string; tipo?: string; estado?: string }) {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(filtro)) if (v) params = params.set(k, v);
    return firstValueFrom(this.http.get<Comprobante[]>(`${this.base}/comprobantes`, { params }));
  }

  deVenta(origen: OrigenComprobante, id: string) {
    return firstValueFrom(
      this.http.get<{ comprobantes: Comprobante[]; cliente: { denominacion: string; email: string } }>(
        `${this.base}/comprobantes/venta/${origen}/${id}`,
      ),
    );
  }

  emitir(origen: OrigenComprobante, id: string, input: EmitirComprobanteInput) {
    return firstValueFrom(this.http.post<Comprobante>(`${this.base}/comprobantes/venta/${origen}/${id}`, input));
  }

  reintentar(id: string, cliente?: ClienteComprobante) {
    return firstValueFrom(this.http.post<Comprobante>(`${this.base}/comprobantes/${id}/reintentar`, cliente ? { cliente } : {}));
  }

  consultar(id: string) {
    return firstValueFrom(this.http.post<Comprobante>(`${this.base}/comprobantes/${id}/consultar`, {}));
  }

  notaCredito(id: string, motivo: string) {
    return firstValueFrom(this.http.post<Comprobante>(`${this.base}/comprobantes/${id}/nota-credito`, { motivo }));
  }
}

/** Clase de la etiqueta de estado. */
export function claseEstadoComprobante(estado: EstadoComprobante): string {
  return {
    aceptado: "badge-success",
    enviado: "badge-info",
    pendiente: "badge-warn",
    error: "bg-[#FBE4E2] text-[#9B1C15]",
    rechazado: "bg-[#FBE4E2] text-[#9B1C15]",
    anulado: "badge-neutral",
  }[estado];
}

/** Texto para mandar el comprobante por WhatsApp o correo. */
export function textoComprobante(c: Comprobante): string {
  const nombre = c.tipo === "factura" ? "factura" : c.tipo === "boleta" ? "boleta" : "nota de crédito";
  return `Hola, te enviamos tu ${nombre} electrónica ${c.numeroCompleto} de Florería Mouregal por S/ ${c.total.toFixed(2)}: ${c.enlacePdf ?? c.enlace ?? ""}`;
}
