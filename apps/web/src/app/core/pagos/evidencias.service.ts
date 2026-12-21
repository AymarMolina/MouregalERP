import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { environment } from "../../../environments/environment";
import type { Pago } from "../operacion/operacion.types";

/** Foto del comprobante de un pago (captura del Yape, voucher de tarjeta…). */
export interface EvidenciaPago {
  id: string;
  pagoId: string;
  tipoMime: string;
  createdAt: string;
}

/** Pago de un pedido con sus fotos (`GET /pedidos/:id/pagos`). */
export interface PagoConEvidencias extends Pago {
  evidencias: EvidenciaPago[];
}

/** Máximo de fotos por pago (lo mismo que valida el API). */
export const EVIDENCIAS_MAX = 3;

@Injectable({ providedIn: "root" })
export class EvidenciasPagoService {
  private readonly http = inject(HttpClient);
  private readonly api = environment.apiUrl;

  /** Pagos del pedido, cada uno con sus fotos. */
  pagosDelPedido(pedidoId: string): Promise<PagoConEvidencias[]> {
    return firstValueFrom(this.http.get<PagoConEvidencias[]>(`${this.api}/pedidos/${pedidoId}/pagos`));
  }

  /** Sube la foto del comprobante (JPG, PNG o WebP de hasta 5 MB). */
  subir(pagoId: string, foto: Blob): Promise<EvidenciaPago> {
    const datos = new FormData();
    datos.append("foto", foto, "comprobante.jpg");
    return firstValueFrom(this.http.post<EvidenciaPago>(`${this.api}/pagos/${pagoId}/evidencias`, datos));
  }

  /** La imagen necesita el token: se baja como Blob y se muestra con `URL.createObjectURL`. */
  imagen(evidenciaId: string): Promise<Blob> {
    return firstValueFrom(this.http.get(`${this.api}/pagos/evidencias/${evidenciaId}`, { responseType: "blob" }));
  }
}
