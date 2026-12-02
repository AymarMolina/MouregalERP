import { describe, expect, it } from "vitest";
import {
  codigoSuscripcion,
  fechasEntregaClub,
  finDePeriodo,
  periodoDelPago,
  periodoInicial,
  sabadosDelMes,
  validarInscripcionClub,
} from "./club";

describe("sábados del club", () => {
  it("diciembre 2026: 4 sábados, A = 1.º y 3.º, B = 2.º y 4.º", () => {
    expect(sabadosDelMes("2026-12")).toEqual(["2026-12-05", "2026-12-12", "2026-12-19", "2026-12-26"]);
    expect(fechasEntregaClub("2026-12", "A")).toEqual(["2026-12-05", "2026-12-19"]);
    expect(fechasEntregaClub("2026-12", "B")).toEqual(["2026-12-12", "2026-12-26"]);
  });

  it("mes con 5 sábados: el 5.º no tiene entrega", () => {
    expect(sabadosDelMes("2027-01")).toEqual(["2027-01-02", "2027-01-09", "2027-01-16", "2027-01-23", "2027-01-30"]);
    expect(fechasEntregaClub("2027-01", "A")).toEqual(["2027-01-02", "2027-01-16"]);
    expect(fechasEntregaClub("2027-01", "B")).toEqual(["2027-01-09", "2027-01-23"]);
    // Agosto 2026 empieza en sábado.
    expect(fechasEntregaClub("2026-08", "A")).toEqual(["2026-08-01", "2026-08-15"]);
    expect(fechasEntregaClub("2026-08", "B")).toEqual(["2026-08-08", "2026-08-22"]);
    expect([...fechasEntregaClub("2026-08", "A"), ...fechasEntregaClub("2026-08", "B")]).not.toContain("2026-08-29");
  });

  it("febrero de año bisiesto y no bisiesto", () => {
    expect(sabadosDelMes("2028-02")).toEqual(["2028-02-05", "2028-02-12", "2028-02-19", "2028-02-26"]);
    expect(finDePeriodo("2028-02")).toBe("2028-02-29");
    expect(finDePeriodo("2027-02")).toBe("2027-02-28");
  });

  it("primer pago: el mes actual solo si le quedan sus 2 sábados", () => {
    expect(periodoInicial("2026-12-02", "A")).toBe("2026-12");
    expect(periodoInicial("2026-12-02", "B")).toBe("2026-12");
    // Pagar el mismo sábado de la 1.ª entrega ya no alcanza: pasa al mes siguiente.
    expect(periodoInicial("2026-12-05", "A")).toBe("2027-01");
    expect(periodoInicial("2026-12-05", "B")).toBe("2026-12");
    expect(periodoInicial("2026-12-20", "B")).toBe("2027-01");
    expect(periodoInicial("2026-12-28", "A")).toBe("2027-01");
  });

  it("renovación: el mes siguiente al último pagado, o reinicia si estuvo vencida", () => {
    expect(periodoDelPago("2026-12-27", "A", "2026-12")).toBe("2027-01");
    // Renueva adelantado: igual es el mes siguiente al pagado.
    expect(periodoDelPago("2026-12-02", "A", "2026-12")).toBe("2027-01");
    // Vencida desde septiembre: no se cobran meses pasados.
    expect(periodoDelPago("2026-12-02", "B", "2026-09")).toBe("2026-12");
  });

  it("código", () => {
    expect(codigoSuscripcion(123)).toBe("CLB-000123");
  });
});

describe("validarInscripcionClub", () => {
  const base = () => ({
    nombre: "  Ana   Pérez ",
    telefono: "987 654 321",
    recibe_el_cliente: true,
    entrega_1: { direccion: "Av. Larco 123, dpto 501", distrito: "Miraflores", modo: "persona" },
    entrega_2: { misma_direccion: true, direccion: "", distrito: "", modo: "persona" },
    mascotas: false,
    nombre_carnet: "Ana",
    grupo_preferido: null,
    acepta_terminos: true,
    origen: "shopify",
    pagina: "https://mouregal.com/pages/club",
    website: "",
  });

  it("acepta el body de ejemplo y lo limpia", () => {
    const r = validarInscripcionClub(base());
    expect(r.ok && !r.honeypot).toBe(true);
    if (!r.ok || r.honeypot) return;
    expect(r.datos.nombre).toBe("Ana Pérez");
    expect(r.datos.telefono).toBe("987654321");
    expect(r.datos.entregas[1]).toBeNull();
    expect(r.datos.destinatario).toBeNull();
  });

  it("regalo: acepta a quien recibe y valida plan_id", () => {
    const r = validarInscripcionClub({
      ...base(),
      recibe_el_cliente: false,
      destinatario: { nombre: "María López", telefono: "+51 912 345 678" },
      plan_id: "club-mensual",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.datos.destinatario).toEqual({ nombre: "María López", telefono: "912345678" });
    const malo = validarInscripcionClub({ ...base(), plan_id: "semanal" });
    expect(malo.ok).toBe(false);
    if (malo.ok) return;
    expect(malo.errores.plan_id).toBe("El plan elegido no existe");
  });

  it("acepta +51 y quita etiquetas HTML", () => {
    const r = validarInscripcionClub({ ...base(), telefono: "+51 987654321", nombre_carnet: "<b>Ana</b>" });
    expect(r.ok).toBe(true);
    if (r.ok && !r.honeypot) {
      expect(r.datos.telefono).toBe("987654321");
      expect(r.datos.nombreCarnet).toBe("b Ana /b");
    }
  });

  it("honeypot con texto: se marca y no se valida", () => {
    const r = validarInscripcionClub({ website: "http://spam" });
    expect(r).toMatchObject({ ok: true, honeypot: true });
  });

  it("errores por campo en español", () => {
    const r = validarInscripcionClub({
      ...base(),
      nombre: "Al",
      telefono: "812345678",
      recibe_el_cliente: false,
      destinatario: { nombre: "", telefono: "123" },
      entrega_2: { misma_direccion: false, direccion: "", distrito: "", modo: "otro" },
      nombre_carnet: "x".repeat(31),
      grupo_preferido: "C",
      acepta_terminos: false,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errores).sort()).toEqual(
      [
        "acepta_terminos",
        "destinatario.nombre",
        "destinatario.telefono",
        "entrega_2.direccion",
        "entrega_2.distrito",
        "entrega_2.modo",
        "grupo_preferido",
        "nombre",
        "nombre_carnet",
        "telefono",
      ].sort(),
    );
    expect(r.errores.telefono).toBe("El teléfono debe tener 9 dígitos y empezar con 9");
    expect(r.errores.acepta_terminos).toBe("Debes aceptar los términos y condiciones");
  });

  it("body vacío o no objeto: pide los requeridos", () => {
    const r = validarInscripcionClub(null);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errores.nombre).toBe("Falta el nombre");
      expect(r.errores["entrega_1"]).toBeDefined();
    }
  });
});
