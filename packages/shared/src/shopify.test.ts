import { describe, expect, it } from "vitest";
import {
  normalizarNombreProducto,
  skuErp,
  tallaDeVariante,
  buscarDistrito,
  extraerDatosEntrega,
  dedicatoriaConRemitente,
  esRecojoEnTienda,
  gidShopify,
  horaInicioDeHorario,
  idNumericoShopify,
  normalizarTelefonoPe,
  parsearFechaEntrega,
  skusCandidatos,
  unidadesArmables,
  calcularTarifasEnvio,
  esPerecible,
  NOMBRE_TARIFA_SHALOM,
  TIPOS_PERECIBLES_DEFECTO,
  type ConfigTarifas,
  type DestinoTarifa,
  type ItemTarifa,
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

describe("tarifas de envío del checkout", () => {
  const distritos = [
    { nombre: "Miraflores", tarifaMoto: 15 },
    { nombre: "San Isidro", tarifaMoto: 12 },
    { nombre: "San Juan de Lurigancho", tarifaMoto: 25 },
    { nombre: "Lima", tarifaMoto: 10 },
  ];
  const config: ConfigTarifas = {
    tiposPerecibles: TIPOS_PERECIBLES_DEFECTO,
    envioGratisDesde: 220,
    tarifaShalom: 5,
    tarifaFueraCobertura: false,
  };
  const ramo = { name: "Ramo Sol - M", price: 8990, quantity: 1, product_id: 1 };
  const peluche = { name: "Osito Peluche Crema (22 cm)", price: 4500, quantity: 1, product_id: 2 };
  const tipos: Record<string, string> = { "1": "Ramo", "2": "Peluche" };
  const tipo = (id: string | null) => (id ? (tipos[id] ?? null) : null);
  const pedir = (destination: DestinoTarifa, items: ItemTarifa[], c = config) =>
    calcularTarifasEnvio({ rate: { destination, items, currency: "PEN" } }, distritos, c, tipo);

  it("Lima: la propiedad Distrito manda y cobra la tarifa Moto", () => {
    const r = pedir({ country: "PE", province: "LIM", city: "Lima", address1: "Av. Arequipa 100, San Isidro" }, [
      { ...ramo, properties: { Distrito: "Miraflores" } },
    ]);
    expect(r.destino.fuente).toBe("propiedad");
    expect(r.tarifas).toEqual([
      { service_name: "Delivery en Lima – Miraflores", service_code: "MOUREGAL_LIMA", total_price: "1500", currency: "PEN" },
    ]);
  });

  it("Lima sin propiedad: busca en la dirección y no confunde la ciudad Lima", () => {
    const r = pedir({ country: "PE", province: "Lima", city: "Lima", address1: "Calle Los Pinos 123, San Isidro" }, [ramo]);
    expect(r.destino.distrito?.nombre).toBe("San Isidro");
    expect(r.destino.fuente).toBe("direccion1");
    expect(r.tarifas[0].total_price).toBe("1200");
    const sjl = pedir({ province: "LMA", city: "Lima", address1: "Av. Próceres 5 san juan de lurigancho" }, [ramo]);
    expect(sjl.destino.distrito?.nombre).toBe("San Juan de Lurigancho");
    const cercado = pedir({ province: "LIM", city: "Lima", address1: "Jr. Ucayali 200" }, [ramo]);
    expect(cercado.destino.distrito?.nombre).toBe("Lima");
  });

  it("envío gratis desde S/ 220", () => {
    const r = pedir({ province: "LIM", city: "Miraflores" }, [{ ...ramo, price: 11000, quantity: 2 }]);
    expect(r.subtotal).toBe(220);
    expect(r.tarifas[0].total_price).toBe("0");
    const sinGratis = pedir({ province: "LIM", city: "Miraflores" }, [{ ...ramo, price: 11000, quantity: 2 }], {
      ...config,
      envioGratisDesde: null,
    });
    expect(sinGratis.tarifas[0].total_price).toBe("1500");
  });

  it("Lima fuera del tarifario: sin tarifa, o la de WhatsApp si está activa", () => {
    const d = { province: "LIM", city: "Lima", address1: "Km 40 Panamericana Sur" };
    const items = [{ ...ramo, properties: { Distrito: "Punta Hermosa" } }];
    expect(pedir(d, items).tarifas).toEqual([]);
    expect(pedir(d, items).motivo).toContain("Punta Hermosa");
    const con = pedir(d, items, { ...config, tarifaFueraCobertura: true });
    expect(con.tarifas[0]).toMatchObject({ service_code: "MOUREGAL_FUERA_COBERTURA", total_price: "0" });
  });

  it("provincia: sin tarifas con perecibles; Shalom S/ 5 si todo es no perecible", () => {
    const d = { country: "PE", province: "Arequipa", city: "Arequipa", address1: "Calle Mercaderes 1" };
    const conRamo = pedir(d, [ramo, peluche]);
    expect(conRamo.tarifas).toEqual([]);
    expect(conRamo.perecibles).toEqual(["Ramo Sol - M"]);
    const soloPeluche = pedir(d, [peluche]);
    expect(soloPeluche.tarifas).toEqual([
      expect.objectContaining({ service_code: "MOUREGAL_SHALOM", total_price: "500", service_name: NOMBRE_TARIFA_SHALOM }),
    ]);
  });

  it("la propiedad 'Provincia (agencia Shalom)' cuenta como provincia aunque la dirección diga Lima", () => {
    const r = pedir({ province: "LIM", city: "Lima" }, [{ ...peluche, properties: { Distrito: "Provincia (agencia Shalom)" } }]);
    expect(r.destino.zona).toBe("provincia");
    expect(r.tarifas[0].service_code).toBe("MOUREGAL_SHALOM");
  });

  it("perecible: por tipo de producto o, si no se conoce, por el nombre", () => {
    expect(esPerecible("Box de Lirios", "Box de regalo", TIPOS_PERECIBLES_DEFECTO)).toBe(true);
    expect(esPerecible("Ramo de peluches", "Peluche", TIPOS_PERECIBLES_DEFECTO)).toBe(false);
    expect(esPerecible("Ramo Buchón de 30 Rosas", null, TIPOS_PERECIBLES_DEFECTO)).toBe(true);
    expect(esPerecible("Vino / Licor Pequeño", null, TIPOS_PERECIBLES_DEFECTO)).toBe(false);
  });

  it("fuera del Perú o sin distrito ni región: sin tarifas", () => {
    expect(pedir({ country: "CL", province: "RM", city: "Santiago" }, [peluche]).tarifas).toEqual([]);
    expect(pedir({ country: "PE", city: "Ciudad X" }, [peluche]).destino.zona).toBe("desconocido");
  });
});

describe("tema en vivo, remitente y recojo en tienda", () => {
  it("toma la fecha ISO cuando la legible no trae año, y lee «Para» y «De»", () => {
    const d = extraerDatosEntrega([
      {
        properties: [
          { name: "Fecha de entrega", value: "jueves 24 de diciembre" },
          { name: "_fecha_iso", value: "2026-12-24" },
          { name: "Horario de entrega", value: "Tarde (2 pm – 4 pm)" },
          { name: "Para", value: "Carmen" },
          { name: "De", value: "Juan" },
        ],
      },
    ]);
    expect(d).toMatchObject({ fecha: "2026-12-24", horario: "Tarde (2 pm – 4 pm)", recibe: "Carmen", de: "Juan" });
  });

  it("si la fecha legible sí se entiende, la usa", () => {
    expect(extraerDatosEntrega([{ properties: [{ name: "Fecha de entrega", value: "2026-12-24" }] }]).fecha).toBe(
      "2026-12-24",
    );
  });

  it("agrega quién envía al final de la dedicatoria, sin repetirlo", () => {
    expect(dedicatoriaConRemitente("Feliz Navidad, mamá", "Juan")).toBe("Feliz Navidad, mamá — De: Juan");
    expect(dedicatoriaConRemitente(null, "Juan")).toBe("De: Juan");
    expect(dedicatoriaConRemitente("Te quiero", null)).toBe("Te quiero");
    expect(dedicatoriaConRemitente("Te quiero. De Juan", "Juan")).toBe("Te quiero. De Juan");
    expect(dedicatoriaConRemitente("", "")).toBeNull();
  });

  it("reconoce el recojo en tienda pero no la agencia Shalom", () => {
    expect(esRecojoEnTienda("Recojo en tienda")).toBe(true);
    expect(esRecojoEnTienda("Recoger en tienda")).toBe(true);
    expect(esRecojoEnTienda("Pickup")).toBe(true);
    expect(esRecojoEnTienda("Recojo en agencia Shalom")).toBe(false);
    expect(esRecojoEnTienda("Delivery en Lima – Miraflores")).toBe(false);
    expect(esRecojoEnTienda(null)).toBe(false);
    const d = extraerDatosEntrega([], [{ name: "Tipo de entrega", value: "Recojo en tienda" }]);
    expect(d.tipoEntrega).toBe("Recojo en tienda");
  });
});
