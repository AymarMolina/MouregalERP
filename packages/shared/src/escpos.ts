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
  | { tipo: "espacio" };

/** Letras por línea según el ancho del papel. */
export const COLUMNAS_PAPEL = { 58: 32, 80: 48 } as const;
export type AnchoPapel = keyof typeof COLUMNAS_PAPEL;

/** Letras que no son ASCII, en la página de códigos 850 (la que se elige al imprimir). */
const CP850: Record<string, number> = {
  á: 0xa0, é: 0x82, í: 0xa1, ó: 0xa2, ú: 0xa3, ñ: 0xa4, Ñ: 0xa5, ü: 0x81, Ü: 0x9a,
  Á: 0xb5, É: 0x90, Í: 0xd6, Ó: 0xe0, Ú: 0xe9, "¿": 0xa8, "¡": 0xad, "°": 0xf8,
  "×": 0x9e, "·": 0xfa, "«": 0xae, "»": 0xaf,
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
}

function armar(lineas: readonly LineaTicket[], o: OpcionesEscPos): Renglon[] {
  const columnas = COLUMNAS_PAPEL[o.ancho];
  const limpio = (t: string) => textoImprimible(t, o.sinTildes);
  return lineas.flatMap((l): Renglon[] => {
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

const ESC = 0x1b;
const GS = 0x1d;

/** Bytes listos para enviar: inicia, escribe, avanza el papel y corta. */
export function escPos(lineas: readonly LineaTicket[], o: OpcionesEscPos): Uint8Array {
  // ESC @ reinicia; FS . apaga el modo chino; ESC t 2 elige la página 850.
  const b: number[] = [ESC, 0x40, 0x1c, 0x2e, ESC, 0x74, 2];
  for (const r of armar(lineas, o)) {
    b.push(ESC, 0x61, r.centro ? 1 : 0);
    b.push(ESC, 0x45, r.negrita ? 1 : 0);
    b.push(GS, 0x21, r.grande ? 0x11 : 0);
    b.push(GS, 0x42, r.invertido ? 1 : 0);
    for (const c of r.texto) b.push(CP850[c] ?? c.charCodeAt(0));
    b.push(0x0a);
  }
  // Avanza 4 líneas y corta (la que no tiene cuchilla lo ignora).
  b.push(GS, 0x42, 0, ESC, 0x64, 4, GS, 0x56, 1);
  const una = Uint8Array.from(b);
  const copias = Math.max(1, Math.floor(o.copias ?? 1));
  const todo = new Uint8Array(una.length * copias);
  for (let i = 0; i < copias; i++) todo.set(una, i * una.length);
  return todo;
}
