import type { AvisosService } from "../../core/avisos/avisos.service";
import type { DialogoService } from "../../core/dialogo/dialogo.service";
import { mensajeError } from "../../core/http/errores";
import type { Reclamo, ReclamosService } from "../../core/reclamos/reclamos.service";

/** Respuestas rápidas al cerrar un reclamo sin rehacer el arreglo. */
export const RESOLUCIONES_RAPIDAS = [
  "Se le devolvió el envío",
  "Se le dio un descuento en su próxima compra",
  "Cliente conforme tras la llamada",
  "Otro",
];

/** Fecha y hora de entrega por defecto de una reposición: dentro de 2 h, en Lima. */
export function entregaPorDefecto(): { fecha: string; hora: string } {
  const d = new Date(Date.now() + 2 * 3_600_000);
  const fecha = d.toLocaleDateString("en-CA", { timeZone: "America/Lima" });
  const hora = d.toLocaleTimeString("en-GB", { timeZone: "America/Lima", hour: "2-digit", minute: "2-digit", hour12: false });
  return { fecha, hora };
}

/** «Cerrar sin rehacer»: pide la resolución y cierra. Devuelve true si se cerró. */
export async function cerrarReclamoConDialogo(
  r: Reclamo,
  deps: { dialogo: DialogoService; api: ReclamosService; avisos: AvisosService },
): Promise<boolean> {
  const resolucion = await deps.dialogo.pedirTexto({
    titulo: `Cerrar el reclamo de ${r.codigo}`,
    detalle: `${r.motivoEtiqueta}: ${r.descripcion}`,
    aceptar: "Cerrar reclamo",
    campo: {
      etiqueta: "¿Cómo se resolvió?",
      opciones: RESOLUCIONES_RAPIDAS,
      placeholder: "Escribe cómo se resolvió",
    },
  });
  if (resolucion === null) return false;
  if (resolucion.trim().length < 3) {
    deps.avisos.error("Falta la resolución", "Anota cómo se resolvió el reclamo.");
    return false;
  }
  try {
    await deps.api.cerrar(r.id, resolucion.trim());
    deps.avisos.exito(`Reclamo de ${r.codigo} cerrado`, resolucion.trim());
    deps.api.refrescar();
    return true;
  } catch (err) {
    deps.avisos.error("No se cerró el reclamo", mensajeError(err, "Intenta de nuevo."));
    return false;
  }
}
