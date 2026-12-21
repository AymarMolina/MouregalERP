import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { environment } from "../../../environments/environment";
import type { Pago } from "./operacion.types";

/** Foto del comprobante de un pago (captura del Yape, voucher). */
export interface EvidenciaPago {
  id: string;
  pagoId: string;
  tipoMime: string;
  createdAt: string;
}

/** Pago tal como lo trae `GET /pedidos/:id/pagos` (con sus fotos). */
export type PagoConEvidencias = Pago & { evidencias?: EvidenciaPago[] };

/** Reduce la foto en el navegador (respeta la orientación EXIF): ~150–300 KB. */
export async function comprimirFoto(archivo: File): Promise<Blob> {
  const bmp = await createImageBitmap(archivo, { imageOrientation: "from-image" });
  const escala = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * escala);
  canvas.height = Math.round(bmp.height * escala);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return new Promise((ok, mal) =>
    canvas.toBlob((b) => (b ? ok(b) : mal(new Error("No se pudo procesar la foto"))), "image/jpeg", 0.82),
  );
}

@Injectable({ providedIn: "root" })
export class EvidenciasPagoService {
  private readonly http = inject(HttpClient);
  private readonly api = environment.apiUrl;

  subir(pagoId: string, foto: Blob): Promise<EvidenciaPago> {
    const form = new FormData();
    form.append("foto", foto, "pago.jpg");
    return firstValueFrom(this.http.post<EvidenciaPago>(`${this.api}/pagos/${pagoId}/evidencias`, form));
  }

  /** La imagen (con el token, por eso como Blob). */
  ver(evidenciaId: string): Promise<Blob> {
    return firstValueFrom(this.http.get(`${this.api}/pagos/evidencias/${evidenciaId}`, { responseType: "blob" }));
  }
}
