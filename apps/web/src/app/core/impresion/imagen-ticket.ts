import { imagenDesdeRgba, type ImagenTicket } from "@erp/shared";
import { LOGO_TICKET } from "../comanda/logo-ticket";

/** Puntos de ancho (28 mm). Es lo único del ticket que va como imagen: más grande tarda más. */
const ANCHO = 224;
const ESPERA_MS = 5_000;

let logo: Promise<ImagenTicket> | null = null;

/** El logo en blanco y negro para la ticketera. Se dibuja una sola vez. */
export function imagenLogo(): Promise<ImagenTicket> {
  logo ??= dibujar().catch((e) => {
    logo = null;
    throw e;
  });
  return logo;
}

async function dibujar(): Promise<ImagenTicket> {
  const img = await cargar(LOGO_TICKET);
  const alto = Math.round((ANCHO * img.naturalHeight) / img.naturalWidth);
  const canvas = document.createElement("canvas");
  canvas.width = ANCHO;
  canvas.height = alto + 8;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("Sin canvas");
  g.imageSmoothingQuality = "high";
  g.drawImage(img, 0, 0, ANCHO, alto);
  return imagenDesdeRgba(g.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
}

function cargar(src: string): Promise<HTMLImageElement> {
  return new Promise((si, no) => {
    const img = new Image();
    const t = setTimeout(() => no(new Error("El logo tardó en cargar")), ESPERA_MS);
    img.onload = () => (clearTimeout(t), si(img));
    img.onerror = () => (clearTimeout(t), no(new Error("No se pudo cargar el logo")));
    img.src = src;
  });
}
