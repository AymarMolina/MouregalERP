import { describe, expect, it } from "vitest";
import {
  normalizarNombreProducto,
  skuErp,
  tallaDeVariante,
  buscarDistrito,
  extraerDatosEntrega,
  gidShopify,
  horaInicioDeHorario,
  idNumericoShopify,
  normalizarTelefonoPe,
  parsearFechaEntrega,
  skusCandidatos,
  unidadesArmables,
} from "./shopify";

describe("shopify: datos de entrega", () => {
  it("lee las propiedades de línea con nombres variados y los atributos del carrito", () => {
    const d = extraerDatosEntrega(
      [
        { properties: [{ name: "Fecha de entrega", value: "24/12/2026" }, { name: "_Horario", value: "Tarde (2 pm – 4 pm)" }] },
        { properties: [{ name: "Dedicatoria:", value: "Te quiero" }, { name: "Quién recibe", value: "Ana" }] },
      ],
      [{ name: "Teléfono de quien recibe", value: "+51 912 345 678" }, { name: "Distrito", value: "Miraflores" }],
    );
    expect(d).toEqual({
      fecha: "24/12/2026",
      horario: "Tarde (2 pm – 4 pm)",
      dedicatoria: "Te quiero",
      recibe: "Ana",
      telefonoRecibe: "+51 912 345 678",
      distrito: "Miraflores",
    });
  });

  it("ignora valores vacíos y se queda con el primero que tenga valor", () => {
    const d = extraerDatosEntrega([{ properties: [{ name: "fecha", value: "" }] }, { properties: [{ name: "Fecha", value: "2026-12-24" }] }]);
    expect(d.fecha).toBe("2026-12-24");
  });

  it("parsea fechas en varios formatos", () => {
    expect(parsearFechaEntrega("2026-12-24")).toBe("2026-12-24");
    expect(parsearFechaEntrega("24/12/2026")).toBe("2026-12-24");
    expect(parsearFechaEntrega("4-1-2027")).toBe("2027-01-04");
    expect(parsearFechaEntrega("24 de diciembre de 2026")).toBe("2026-12-24");
    expect(parsearFechaEntrega("31/02/2026")).toBeNull();
    expect(parsearFechaEntrega("mañana")).toBeNull();
  });

  it("saca la hora de inicio del horario", () => {
    expect(horaInicioDeHorario("Tarde (2 pm – 4 pm)")).toBe("14:00");
    expect(horaInicioDeHorario("Media mañana (10 am – 12 pm)")).toBe("10:00");
    expect(horaInicioDeHorario("Última entrega (8 p. m. – 10 p. m.)")).toBe("20:00");
    expect(horaInicioDeHorario("10:30 - 12:00")).toBe("10:30");
    expect(horaInicioDeHorario("Por la tarde")).toBeNull();
  });

  it("busca el distrito sin tildes y con texto extra", () => {
    const ds = [{ nombre: "Jesús María" }, { nombre: "Miraflores" }];
    expect(buscarDistrito("jesus maria", ds)?.nombre).toBe("Jesús María");
    expect(buscarDistrito("Lima, Miraflores", ds)?.nombre).toBe("Miraflores");
    expect(buscarDistrito("Callao", ds)).toBeNull();
  });
});

describe("shopify: ids, teléfono y SKU", () => {
  it("convierte ids y gids", () => {
    expect(idNumericoShopify("gid://shopify/ProductVariant/123")).toBe("123");
    expect(idNumericoShopify(456)).toBe("456");
    expect(gidShopify("ProductVariant", 123)).toBe("gid://shopify/ProductVariant/123");
  });

  it("normaliza teléfonos peruanos", () => {
    expect(normalizarTelefonoPe("+51 987 654 321")).toBe("987654321");
    expect(normalizarTelefonoPe("987654321")).toBe("987654321");
    expect(normalizarTelefonoPe(null)).toBeNull();
  });

  it("arma los SKU candidatos desde la foto del catálogo", () => {
    expect(skusCandidatos({ imagenUrl: "/productos/catalogo/mou-001.webp", talla: "M", unicaTalla: true })).toEqual([
      "MOU-001-M",
      "MOU-001M",
      "MOU-001",
    ]);
    expect(skusCandidatos({ imagenUrl: "/productos/catalogo/mou-001.webp", talla: "L", unicaTalla: false })).toEqual(["MOU-001-L", "MOU-001L"]);
    expect(skusCandidatos({ imagenUrl: null, talla: "M", unicaTalla: true })).toEqual([]);
  });
});

describe("shopify: unidades armables", () => {
  const disp = (m: Record<string, number>) => (id: string) => m[id] ?? 0;
  it("toma el insumo que alcanza para menos y aplica el tope", () => {
    const receta = [
      { insumoId: "rosa", cantidad: 12 },
      { insumoId: "papel", cantidad: 2 },
    ];
    expect(unidadesArmables(receta, disp({ rosa: 50, papel: 100 }))).toBe(4);
    expect(unidadesArmables(receta, disp({ rosa: 5000, papel: 5000 }), 20)).toBe(20);
    expect(unidadesArmables(receta, disp({ rosa: 11, papel: 100 }))).toBe(0);
    expect(unidadesArmables(receta, disp({ rosa: -3, papel: 100 }))).toBe(0);
  });
  it("sin receta no se puede armar", () => {
    expect(unidadesArmables([], disp({}))).toBe(0);
  });
});

describe("vincular por nombre y SKU del ERP", () => {
  it("talla de la variante", () => {
    expect(tallaDeVariante("Default Title", ["M"])).toBe("M");
    expect(tallaDeVariante("Default Title", ["S"])).toBe("S");
    expect(tallaDeVariante("Default Title", ["S", "L"])).toBeNull();
    expect(tallaDeVariante("S", ["S", "M", "L"])).toBe("S");
    expect(tallaDeVariante(" grande ", ["S", "M", "L"])).toBe("L");
    expect(tallaDeVariante("30 rosas", ["M"])).toBeNull();
    expect(tallaDeVariante("L", ["M"])).toBeNull();
  });
  it("nombre normalizado y SKU", () => {
    expect(normalizarNombreProducto("  Ramo  Clásico de ROSAS ")).toBe(normalizarNombreProducto("ramo clasico de rosas"));
    expect(skuErp({ imagenUrl: "/productos/catalogo/mou-001.webp", talla: "M", unicaTalla: false })).toBe("MOU-001-M");
    expect(skuErp({ imagenUrl: "/productos/catalogo/mou-001.webp", talla: "M", unicaTalla: true })).toBe("MOU-001");
    expect(skuErp({ imagenUrl: null, talla: "M", unicaTalla: true })).toBeNull();
  });
});
