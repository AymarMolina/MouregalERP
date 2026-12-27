import { PUNTOS_PAPEL, imagenDesdeRgba, type AnchoPapel, type ImagenTicket } from "@erp/shared";
import { LOGO_ANCHO_MM, LOGO_TICKET } from "../comanda/logo-ticket";

/** Margen lateral del diseño en pantalla. En el papel no va: la impresora ya deja el suyo. */
const MARGEN_MM = 3;
const ESPERA_MS = 10_000;

/**
 * Dibuja un ticket HTML (p. ej. `htmlComanda`) como imagen en blanco y negro
 * del ancho del cabezal, para que en la térmica salga igual que en pantalla.
 *
 * El navegador lo dibuja dentro de un SVG. El HTML no puede depender de
 * archivos externos (fuentes, imágenes que no sean `data:`): ahí no se cargan.
 */
export async function imagenDeHtml(html: string, papel: AnchoPapel): Promise<ImagenTicket> {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const ajuste = doc.createElement("style");
  ajuste.textContent = `body{width:${papel - MARGEN_MM * 2}mm;padding:0}`;
  doc.head.append(ajuste);

  const { ancho, alto } = await medir(doc.documentElement.outerHTML);
  const puntos = PUNTOS_PAPEL[papel];
  const filas = Math.ceil((alto * puntos) / ancho);

  const xml = new XMLSerializer();
  const estilos = [...doc.querySelectorAll("style")].map((s) => xml.serializeToString(s)).join("");
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${puntos}" height="${filas}" viewBox="0 0 ${ancho} ${alto}">` +
    `<foreignObject width="${ancho}" height="${alto}">${estilos}${xml.serializeToString(doc.body)}</foreignObject></svg>`;
  // data: y no blob:, porque con blob: Chrome no deja leer el canvas.
  const img = await cargar(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);

  return aBlancoYNegro(img, puntos, filas, 0, puntos, filas);
}

/** El logo centrado en el ancho del papel, para los tickets que van en texto. */
export async function imagenLogo(papel: AnchoPapel): Promise<ImagenTicket> {
  const img = await cargar(LOGO_TICKET);
  const puntos = PUNTOS_PAPEL[papel];
  const ancho = LOGO_ANCHO_MM * 8;
  const alto = Math.round((ancho * img.naturalHeight) / img.naturalWidth);
  return aBlancoYNegro(img, puntos, alto + 16, (puntos - ancho) / 2, ancho, alto);
}

function aBlancoYNegro(img: HTMLImageElement, puntos: number, filas: number, x: number, ancho: number, alto: number): ImagenTicket {
  const canvas = document.createElement("canvas");
  canvas.width = puntos;
  canvas.height = filas;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("Sin canvas");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, puntos, filas);
  g.imageSmoothingQuality = "high";
  g.drawImage(img, x, 0, ancho, alto);
  return imagenDesdeRgba(g.getImageData(0, 0, puntos, filas).data, puntos, filas);
}

/** Tamaño del ticket en px, medido en un iframe fuera de la vista. */
function medir(html: string): Promise<{ ancho: number; alto: number }> {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = "position:fixed;left:-10000px;top:0;width:600px;height:10px;border:0;visibility:hidden;";
  document.body.appendChild(iframe);
  try {
    const d = iframe.contentDocument!;
    d.open();
    d.write(html);
    d.close();
    const r = d.body.getBoundingClientRect();
    if (!r.width || !r.height) throw new Error("No se pudo medir el ticket");
    return Promise.resolve({ ancho: r.width, alto: r.height });
  } catch (e) {
    return Promise.reject(e);
  } finally {
    iframe.remove();
  }
}

function cargar(src: string): Promise<HTMLImageElement> {
  return new Promise((si, no) => {
    const img = new Image();
    const t = setTimeout(() => no(new Error("El ticket tardó en dibujarse")), ESPERA_MS);
    img.onload = () => (clearTimeout(t), si(img));
    img.onerror = () => (clearTimeout(t), no(new Error("No se pudo dibujar el ticket")));
    img.src = src;
  });
}
