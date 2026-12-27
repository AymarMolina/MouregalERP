import { describe, expect, it } from "vitest";
import { escPos, imagenDesdeRgba, partirEnLineas, textoImprimible, ticketEnTexto } from "./escpos";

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

describe("imagen", () => {
  it("pasa a blanco y negro: 1 bit por punto, lo transparente en blanco", () => {
    const rgba = new Uint8ClampedArray(16 * 2 * 4).fill(255);
    const negro = (x: number, y: number) => rgba.set([0, 0, 0, 255], (y * 16 + x) * 4);
    negro(0, 0);
    negro(15, 0);
    negro(9, 1);
    rgba.set([0, 0, 0, 0], (16 + 1) * 4);
    expect([...imagenDesdeRgba(rgba, 16, 2).bits]).toEqual([0x80, 0x01, 0x00, 0x40]);
    expect(() => imagenDesdeRgba(rgba, 10, 2)).toThrow();
  });
  it("va en franjas de 128 filas", () => {
    const b = escPos([], { ancho: 80, logo: { ancho: 240, alto: 300, bits: new Uint8Array(30 * 300) } });
    const franja = (n: number) => [...b.slice(10 + (8 + 30 * 128) * n, 18 + (8 + 30 * 128) * n)];
    expect(franja(0)).toEqual([0x1d, 0x76, 0x30, 0, 30, 0, 128, 0]);
    expect(franja(2)).toEqual([0x1d, 0x76, 0x30, 0, 30, 0, 44, 0]);
  });
});

describe("casillas", () => {
  const filas = [
    [{ titulo: "Pedido", centro: true, lineas: [{ texto: "DI-0004", ancho: 3 as const, alto: 3 as const }] }],
    [
      { titulo: "Entrega", lineas: [{ texto: "19:00", ancho: 2 as const, alto: 2 as const }] },
      { titulo: "Cobrar", invertido: true, lineas: [{ texto: "S/ 12,189.00", ancho: 2 as const, alto: 2 as const }] },
    ],
  ];
  it("todos los renglones ocupan el ancho exacto del papel", () => {
    for (const [ancho, columnas] of [[58, 32], [80, 48]] as const) {
      const b = escPos([{ tipo: "casillas", filas }], { ancho });
      // Suma el ancho de cada letra según el tamaño vigente (GS !).
      const largos: number[] = [];
      let n = 0, x = 1;
      for (let i = 10; i < b.length - 10; i++) {
        if (b[i] === 0x1b && b[i + 1] === 0x32) i += 1;
        else if (b[i] === 0x1b) i += 2;
        else if (b[i] === 0x1d) { if (b[i + 1] === 0x21) x = (b[i + 2] >> 4) + 1; i += 2; }
        else if (b[i] === 0x0a) { largos.push(n); n = 0; }
        else n += x;
      }
      expect(new Set(largos)).toEqual(new Set([columnas]));
    }
  });
  it("une los bordes donde la fila se parte en dos", () => {
    const l = ticketEnTexto([{ tipo: "casillas", filas }], { ancho: 58 });
    expect(l[0]).toBe("┌" + "─".repeat(30) + "┐");
    expect(l.find((x) => x.startsWith("├"))).toBe("├" + "─".repeat(14) + "┬" + "─".repeat(15) + "┤");
    expect(l.at(-1)).toBe("└" + "─".repeat(14) + "┴" + "─".repeat(15) + "┘");
  });
});

describe("logo", () => {
  it("va arriba del texto en cada copia", () => {
    const logo = { ancho: 576, alto: 10, bits: new Uint8Array(720) };
    const sin = escPos([{ tipo: "raya" }], { ancho: 80 });
    const b = escPos([{ tipo: "raya" }], { ancho: 80, logo, copias: 2 });
    expect([...b.slice(10, 18)]).toEqual([0x1d, 0x76, 0x30, 0, 72, 0, 10, 0]);
    expect(b.length).toBe((sin.length + 3 + 728) * 2);
  });
});
