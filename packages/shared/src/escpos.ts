/**
 * Impresoras térmicas (ESC/POS): convierte líneas de texto en los bytes que
 * entiende una ticketera de 58 u 80 mm. Sin dependencias ni navegador, para
 * poder probarlo.
 */

export type LineaTicket =
  | {
      tipo: "texto";
      texto: string;
      negrita?: boolean;
      /** Doble de alto y de ancho (entra la mitad de letras por línea). */
      grande?: boolean;
      centro?: boolean;
      /** Letra blanca sobre negro. */
      invertido?: boolean;
    }
  | { tipo: "columnas"; izquierda: string; derecha: string; negrita?: boolean }
  | { tipo: "raya" }
  | { tipo: "espacio" }
  /** Tabla con bordes: cada fila lleva una o dos casillas. */
  | { tipo: "casillas"; filas: Casilla[][] };

export interface LineaCasilla {
  texto: string;
  negrita?: boolean;
  /** Veces el ancho y el alto de la letra. Si a ese ancho no entra en una línea, va a ancho normal. */
  ancho?: 1 | 2 | 3;
  alto?: 1 | 2 | 3;
}

export interface Casilla {
  titulo?: string;
  lineas: LineaCasilla[];
  centro?: boolean;
  /** Letra blanca sobre negro. */
  invertido?: boolean;
}

/** Letras por línea según el ancho del papel. */
export const COLUMNAS_PAPEL = { 58: 32, 80: 48 } as const;
export type AnchoPapel = keyof typeof COLUMNAS_PAPEL;

/** Letras que no son ASCII, en la página de códigos 850 (la que se elige al imprimir). */
const CP850: Record<string, number> = {
  á: 0xa0, é: 0x82, í: 0xa1, ó: 0xa2, ú: 0xa3, ñ: 0xa4, Ñ: 0xa5, ü: 0x81, Ü: 0x9a,
  Á: 0xb5, É: 0x90, Í: 0xd6, Ó: 0xe0, Ú: 0xe9, "¿": 0xa8, "¡": 0xad, "°": 0xf8,
  "×": 0x9e, "·": 0xfa, "«": 0xae, "»": 0xaf,
};

/** Bordes de las casillas: están en el mismo lugar en las páginas 437 y 850. */
const BORDES: Record<string, number> = {
  "─": 0xc4, "│": 0xb3, "┌": 0xda, "┐": 0xbf, "└": 0xc0, "┘": 0xd9,
  "├": 0xc3, "┤": 0xb4, "┬": 0xc2, "┴": 0xc1, "┼": 0xc5,
};

const PARECIDOS: Record<string, string> = {
  "“": '"', "”": '"', "‘": "'", "’": "'", "–": "-", "—": "-", "…": "...",
};
const SIN_TILDES: Record<string, string> = {
  "¿": "", "¡": "", "°": "", "×": "x", "·": "-", "«": '"', "»": '"',
};

/** Deja solo letras que la impresora puede escribir (los emojis se quitan). */
export function textoImprimible(texto: string, sinTildes = false): string {
  let r = "";
  for (const c of texto.normalize("NFC")) {
    const p = PARECIDOS[c] ?? c;
    if (/^[\x20-\x7e]+$/.test(p)) r += p;
    else if (/\s/.test(p)) r += " ";
    else if (!sinTildes && CP850[p] !== undefined) r += p;
    else if (SIN_TILDES[p] !== undefined) r += SIN_TILDES[p];
    else r += p.normalize("NFD").replace(/[^\x20-\x7e]/g, "");
  }
  return r;
}

/** Parte el texto en líneas de `columnas` letras sin cortar palabras (salvo las que no caben). */
export function partirEnLineas(texto: string, columnas: number): string[] {
  const lineas: string[] = [];
  let actual = "";
  for (let palabra of texto.split(/\s+/).filter(Boolean)) {
    if (actual && actual.length + 1 + palabra.length <= columnas) {
      actual += ` ${palabra}`;
      continue;
    }
    if (actual) lineas.push(actual);
    while (palabra.length > columnas) {
      lineas.push(palabra.slice(0, columnas));
      palabra = palabra.slice(columnas);
    }
    actual = palabra;
  }
  if (actual) lineas.push(actual);
  return lineas;
}

export interface OpcionesEscPos {
  ancho: AnchoPapel;
  /** Para impresoras que sacan símbolos raros en las tildes. */
  sinTildes?: boolean;
  copias?: number;
  /** Va arriba de todo y centrado, en cada copia. */
  logo?: ImagenTicket;
}

/** Las líneas ya armadas como texto plano (lo que se ve en el papel). */
export function ticketEnTexto(lineas: readonly LineaTicket[], o: OpcionesEscPos): string[] {
  return armar(lineas, o).map((l) => l.texto);
}

interface Renglon {
  texto: string;
  negrita?: boolean;
  grande?: boolean;
  centro?: boolean;
  invertido?: boolean;
  /** Renglón con partes de distinto tamaño (casillas); reemplaza lo anterior. */
  partes?: Parte[];
}

interface Parte {
  texto: string;
  ancho: number;
  alto: number;
  negrita?: boolean;
  invertido?: boolean;
}

function armarCasillas(filas: readonly Casilla[][], columnas: number, limpio: (t: string) => string): Renglon[] {
  // Columnas dentro de cada casilla, sin contar los bordes.
  const anchos = (n: number) => (n === 1 ? [columnas - 2] : [Math.floor((columnas - 3) / 2), Math.ceil((columnas - 3) / 2)]);
  const corte = anchos(2)[0];
  const borde = (izq: string, der: string, arriba: boolean, abajo: boolean): Renglon => {
    const medio = arriba && abajo ? "┼" : arriba ? "┴" : abajo ? "┬" : "─";
    const texto = izq + "─".repeat(corte) + medio + "─".repeat(columnas - 3 - corte) + der;
    return { texto, partes: [{ texto, ancho: 1, alto: 1 }] };
  };

  const r: Renglon[] = [];
  filas.forEach((fila, n) => {
    const doble = fila.length > 1;
    r.push(n === 0 ? borde("┌", "┐", false, doble) : borde("├", "┤", filas[n - 1].length > 1, doble));
    const cols = anchos(fila.length);
    const celdas = fila.map((c, i) => {
      const util = cols[i] - 2;
      const titulo: Parte[] = c.titulo ? partirEnLineas(limpio(c.titulo.toUpperCase()), util).map((texto) => ({ texto, ancho: 1, alto: 1 })) : [];
      const cuerpo = c.lineas.flatMap((l): Parte[] => {
        const texto = limpio(l.texto);
        const pedido = l.ancho ?? 1;
        const ancho = texto.length * pedido <= util ? pedido : 1;
        const partes = partirEnLineas(texto, util);
        return (partes.length ? partes : [""]).map((x) => ({ texto: x, ancho, alto: l.alto ?? 1, negrita: l.negrita }));
      });
      return [...titulo, ...cuerpo];
    });
    const altoFila = Math.max(...celdas.map((c) => c.length));
    for (let k = 0; k < altoFila; k++) {
      const alto = Math.max(...celdas.map((c) => c[k]?.alto ?? 1));
      const partes: Parte[] = [{ texto: "│", ancho: 1, alto }];
      celdas.forEach((c, i) => {
        const p = c[k] ?? { texto: "", ancho: 1, alto };
        const libre = cols[i] - p.texto.length * p.ancho;
        const antes = fila[i].centro ? Math.floor(libre / 2) : 1;
        const { invertido } = fila[i];
        partes.push({ texto: " ".repeat(antes), ancho: 1, alto, invertido }, { ...p, invertido }, { texto: " ".repeat(libre - antes), ancho: 1, alto, invertido }, { texto: "│", ancho: 1, alto });
      });
      r.push({ texto: partes.map((p) => p.texto).join(""), partes: partes.filter((p) => p.texto) });
    }
  });
  if (filas.length) r.push(borde("└", "┘", filas[filas.length - 1].length > 1, false));
  return r;
}

function armar(lineas: readonly LineaTicket[], o: OpcionesEscPos): Renglon[] {
  const columnas = COLUMNAS_PAPEL[o.ancho];
  const limpio = (t: string) => textoImprimible(t, o.sinTildes);
  return lineas.flatMap((l): Renglon[] => {
    if (l.tipo === "casillas") return armarCasillas(l.filas, columnas, limpio);
    if (l.tipo === "raya") return [{ texto: "-".repeat(columnas) }];
    if (l.tipo === "espacio") return [{ texto: "" }];
    if (l.tipo === "columnas") {
      const derecha = limpio(l.derecha);
      const izquierda = partirEnLineas(limpio(l.izquierda), Math.max(8, columnas - derecha.length - 1));
      const [primera = "", ...resto] = izquierda;
      return [
        { texto: primera.padEnd(columnas - derecha.length) + derecha, negrita: l.negrita },
        ...resto.map((texto) => ({ texto, negrita: l.negrita })),
      ];
    }
    const { negrita, grande, centro, invertido } = l;
    return partirEnLineas(limpio(l.texto), grande ? columnas / 2 : columnas).map((texto) => ({
      texto,
      negrita,
      grande,
      centro,
      invertido,
    }));
  });
}

/** Imagen en blanco y negro: 1 bit por punto, 1 = negro, cada fila en `ancho / 8` bytes. */
export interface ImagenTicket {
  /** En puntos, múltiplo de 8. */
  ancho: number;
  alto: number;
  bits: Uint8Array;
}

const ESC = 0x1b;
const GS = 0x1d;
/** La imagen va en franjas: las ticketeras de poca memoria no aceptan una sola muy alta. */
const FILAS_POR_FRANJA = 128;

/** Pasa píxeles RGBA (los de un canvas) a blanco y negro. Lo transparente queda blanco. */
export function imagenDesdeRgba(rgba: ArrayLike<number>, ancho: number, alto: number): ImagenTicket {
  if (ancho % 8) throw new Error("El ancho de la imagen debe ser múltiplo de 8");
  const fila = ancho / 8;
  const bits = new Uint8Array(fila * alto);
  for (let n = 0; n < ancho * alto; n++) {
    const i = n * 4;
    const alfa = rgba[i + 3] / 255;
    const luz = (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) * alfa + 255 * (1 - alfa);
    if (luz < 160) bits[Math.floor(n / ancho) * fila + ((n % ancho) >> 3)] |= 0x80 >> (n % 8);
  }
  return { ancho, alto, bits };
}

function franjas(img: ImagenTicket): Uint8Array[] {
  const fila = img.ancho / 8;
  const partes: Uint8Array[] = [];
  for (let y = 0; y < img.alto; y += FILAS_POR_FRANJA) {
    const filas = Math.min(FILAS_POR_FRANJA, img.alto - y);
    partes.push(Uint8Array.of(GS, 0x76, 0x30, 0, fila & 0xff, fila >> 8, filas & 0xff, filas >> 8));
    partes.push(img.bits.subarray(y * fila, (y + filas) * fila));
  }
  return partes;
}

function unir(partes: readonly Uint8Array[], copias: number): Uint8Array {
  const veces = Math.max(1, Math.floor(copias));
  const largo = partes.reduce((n, p) => n + p.length, 0);
  const todo = new Uint8Array(largo * veces);
  let en = 0;
  for (let c = 0; c < veces; c++)
    for (const p of partes) {
      todo.set(p, en);
      en += p.length;
    }
  return todo;
}

/** Bytes listos para enviar: inicia, escribe, avanza el papel y corta. */
export function escPos(lineas: readonly LineaTicket[], o: OpcionesEscPos): Uint8Array {
  // ESC @ reinicia; FS . apaga el modo chino; ESC t 2 elige la página 850.
  const inicio = [ESC, 0x40, 0x1c, 0x2e, ESC, 0x74, 2];
  const b: number[] = [];
  const escribir = (t: string) => {
    for (const c of t) b.push(BORDES[c] ?? CP850[c] ?? c.charCodeAt(0));
  };
  b.push(ESC, 0x61, 0);
  for (const r of armar(lineas, o)) {
    if (r.partes) {
      // Sin espacio entre renglones (24 puntos), para que los bordes queden unidos.
      b.push(ESC, 0x33, 24, ESC, 0x61, 0);
      for (const p of r.partes) {
        b.push(ESC, 0x45, p.negrita ? 1 : 0, GS, 0x21, ((p.ancho - 1) << 4) | (p.alto - 1), GS, 0x42, p.invertido ? 1 : 0);
        escribir(p.texto);
      }
      b.push(0x0a, ESC, 0x32);
      continue;
    }
    b.push(ESC, 0x61, r.centro ? 1 : 0);
    b.push(ESC, 0x45, r.negrita ? 1 : 0);
    b.push(GS, 0x21, r.grande ? 0x11 : 0);
    b.push(GS, 0x42, r.invertido ? 1 : 0);
    escribir(r.texto);
    b.push(0x0a);
  }
  // Avanza 4 líneas y corta (la que no tiene cuchilla lo ignora).
  b.push(GS, 0x42, 0, ESC, 0x64, 4, GS, 0x56, 1);
  return unir([Uint8Array.from(inicio), ...(o.logo ? [Uint8Array.of(ESC, 0x61, 1), ...franjas(o.logo)] : []), Uint8Array.from(b)], o.copias ?? 1);
}
