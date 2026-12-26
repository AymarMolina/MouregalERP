import { describe, expect, it } from "vitest";
import { escPos, partirEnLineas, textoImprimible, ticketEnTexto } from "./escpos";

describe("textoImprimible", () => {
  it("conserva tildes y ñ, cambia comillas tipográficas y quita emojis", () => {
    expect(textoImprimible("“Feliz cumpleaños” ¡mamá! 🌹 – 2 × S/ 5…")).toBe('"Feliz cumpleaños" ¡mamá!  - 2 × S/ 5...');
  });
  it("sin tildes deja solo ASCII", () => {
    const t = textoImprimible("Ñusta · ¿Mañana? ¡Sí! 2×", true);
    expect(t).toBe("Nusta - Manana? Si! 2x");
    expect(t).toMatch(/^[\x20-\x7e]*$/);
  });
});

describe("partirEnLineas", () => {
  it("no corta palabras y parte las que no caben", () => {
    expect(partirEnLineas("Ramo clásico de rosas rojas", 12)).toEqual(["Ramo clásico", "de rosas", "rojas"]);
    expect(partirEnLineas("ABCDEFGHIJ", 4)).toEqual(["ABCD", "EFGH", "IJ"]);
    expect(partirEnLineas("   ", 4)).toEqual([]);
  });
});

describe("ticketEnTexto", () => {
  it("ninguna línea pasa el ancho del papel", () => {
    for (const [ancho, max] of [[58, 32], [80, 48]] as const) {
      const lineas = ticketEnTexto(
        [
          { tipo: "raya" },
          { tipo: "columnas", izquierda: "1× Ramo clásico de rosas rojas con papel coreano y lazo", derecha: "S/ 1,189.00" },
          { tipo: "texto", texto: "Av. Primavera 100, departamento 302, frente al parque de la Amistad" },
        ],
        { ancho },
      );
      expect(Math.max(...lineas.map((l) => l.length))).toBe(max);
      expect(lineas[1].endsWith("S/ 1,189.00")).toBe(true);
    }
  });
  it("en letra grande entra la mitad", () => {
    const l = ticketEnTexto([{ tipo: "texto", texto: "RECOGE EN TIENDA HOY", grande: true }], { ancho: 58 });
    expect(l).toEqual(["RECOGE EN TIENDA", "HOY"]);
  });
});

describe("escPos", () => {
  it("inicia, usa la página 850 y corta", () => {
    const b = [...escPos([{ tipo: "texto", texto: "Ñandú" }], { ancho: 80 })];
    expect(b.slice(0, 7)).toEqual([0x1b, 0x40, 0x1c, 0x2e, 0x1b, 0x74, 2]);
    expect(b.join(",")).toContain([0xa5, 0x61, 0x6e, 0x64, 0xa3, 0x0a].join(","));
    expect(b.slice(-3)).toEqual([0x1d, 0x56, 1]);
  });
  it("repite el ticket completo por cada copia", () => {
    const una = escPos([{ tipo: "raya" }], { ancho: 80 });
    expect(escPos([{ tipo: "raya" }], { ancho: 80, copias: 2 }).length).toBe(una.length * 2);
  });
});
