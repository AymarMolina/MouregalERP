import { Injectable, inject } from "@angular/core";
import { AvisosService } from "../../core/avisos/avisos.service";
import { mensajeError } from "../../core/http/errores";
import { EVIDENCIAS_MAX, EvidenciasPagoService, type PagoConEvidencias } from "../../core/pagos/evidencias.service";
import type { ParteCobroUi } from "./cobro.component";

/** Lado mayor y calidad JPEG de la foto comprimida (~150–300 KB). */
const LADO_MAX = 1600;
const CALIDAD = 0.82;

/** Reduce la captura en el navegador. Si no se puede (formato raro), se sube tal cual. */
export async function comprimirFoto(archivo: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(archivo, { imageOrientation: "from-image" });
    const escala = Math.min(1, LADO_MAX / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * escala);
    canvas.height = Math.round(bmp.height * escala);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    return await new Promise<Blob>((ok, mal) =>
      canvas.toBlob((b) => (b ? ok(b) : mal(new Error("No se pudo procesar la foto"))), "image/jpeg", CALIDAD),
    );
  } catch {
    return archivo;
  }
}

/** Partes del cobro listas para el JSON del API (sin la foto). */
export function partesParaApi(partes: ParteCobroUi[]): { metodo: ParteCobroUi["metodo"]; monto: number; referencia?: string }[] {
  return partes.map((p) => ({ metodo: p.metodo, monto: p.monto, referencia: p.referencia }));
}

/**
 * Sube las fotos del cobro a los pagos recién creados. Quien usa `app-cobro`
 * la llama después de crear o cobrar: lee `GET /pedidos/:id/pagos` y empareja
 * cada parte con foto por método + monto (+ n.° de operación). Si algo falla,
 * avisa, pero la venta ya quedó hecha.
 */
@Injectable({ providedIn: "root" })
export class FotosCobroService {
  private readonly api = inject(EvidenciasPagoService);
  private readonly avisos = inject(AvisosService);

  /**
   * Pago de deuda: una parte (un Yape) puede cubrir varios pedidos; su foto va
   * a cada pago que salió de ella.
   */
  async subirFotosDePagos(pagos: { id: string; parte: number }[], partes: ParteCobroUi[]): Promise<void> {
    const envios = await Promise.all(
      partes.map(async (parte, i) => {
        if (!parte.foto) return [];
        const foto = await comprimirFoto(parte.foto);
        return Promise.allSettled(pagos.filter((p) => p.parte === i).map((p) => this.api.subir(p.id, foto)));
      }),
    );
    const fallo = envios.flat().find((r) => r.status === "rejected");
    if (fallo?.status === "rejected") {
      this.avisos.error(
        "No se subió la foto del pago",
        `${mensajeError(fallo.reason, "No se pudo subir la foto.")} El pago sí quedó registrado; agrégala desde el pedido.`,
      );
    }
  }

  /**
   * @param excluir ids de pagos que ya existían antes del cobro (para no
   *   confundirlos con los nuevos del mismo método y monto).
   * @returns cuántas fotos se subieron.
   */
  async subirFotosDeCobro(pedidoId: string, partes: ParteCobroUi[], excluir: string[] = []): Promise<number> {
    const conFoto = partes.filter((p) => p.foto);
    if (!conFoto.length) return 0;
    let pagos: PagoConEvidencias[];
    try {
      pagos = await this.api.pagosDelPedido(pedidoId);
    } catch (err) {
      this.avisos.error("No se subieron las fotos del pago", `${mensajeError(err, "No se pudieron leer los pagos.")} La venta sí quedó registrada; agrégalas desde Pagos.`);
      return 0;
    }
    const usados = new Set(excluir);
    // Los más nuevos primero: el cobro recién hecho es lo último que se creó.
    const candidatos = pagos
      .filter((p) => p.estado === "pagado" && !usados.has(p.id))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    let subidas = 0;
    let fallidas = 0;
    let ultimoError = "";
    for (const parte of conFoto) {
      const igual = (p: PagoConEvidencias) =>
        !usados.has(p.id) &&
        p.metodo === parte.metodo &&
        Math.abs(Number(p.monto) - parte.monto) < 0.005 &&
        p.evidencias.length < EVIDENCIAS_MAX;
      const pago =
        candidatos.find((p) => igual(p) && (!parte.referencia || p.referenciaExterna === parte.referencia)) ??
        candidatos.find(igual);
      if (!pago) {
        fallidas++;
        ultimoError = "No se encontró el pago al que va la foto.";
        continue;
      }
      usados.add(pago.id);
      try {
        await this.api.subir(pago.id, await comprimirFoto(parte.foto!));
        subidas++;
      } catch (err) {
        fallidas++;
        ultimoError = mensajeError(err, "No se pudo subir la foto.");
      }
    }
    if (fallidas) {
      this.avisos.error(
        fallidas === 1 ? "No se subió una foto del pago" : `No se subieron ${fallidas} fotos del pago`,
        `${ultimoError} La venta sí quedó registrada; agrégala desde Pagos.`,
      );
    }
    return subidas;
  }
}
