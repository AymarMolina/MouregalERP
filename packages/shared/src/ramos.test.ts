import { describe, expect, it } from "vitest";
import {
  buscarHorario,
  codigoPedidoRamo,
  cotizarRamo,
  etiquetaHorario,
  reglasRamosSchema,
  validarPedidoRamo,
  type CatalogoRamos,
  type PedidoRamo,
} from "./ramos";

const INSUMO_ROSA_ROJA = "11111111-1111-4111-8111-111111111111";
const INSUMO_PAPEL_NEGRO = "22222222-2222-4222-8222-222222222222";
const INSUMO_PELUCHE = "33333333-3333-4333-8333-333333333333";

const color = (id: string, nombre: string, insumoId: string | null = null, activo = true) => ({
  id,
  nombre,
  hex: "#000000",
  activo,
  insumoId,
  insumoCantidad: 1,
});

const catalogo: CatalogoRamos = {
  flores: [
    {
      id: "rosa",
      nombre: "Rosa",
      precio: 8,
      forma: "rosa",
      imagen: null,
      nota: "Precio por tallo",
      activo: true,
      orden: 1,
      colores: [color("rojo", "Rojo", INSUMO_ROSA_ROJA), color("blanco", "Blanco", null, false)],
    },
    { id: "paniculata", nombre: "Paniculata", precio: 4, forma: "paniculata", imagen: null, nota: null, activo: true, orden: 2, colores: [] },
    { id: "lirio", nombre: "Lirio", precio: 15, forma: "lirio", imagen: null, nota: null, activo: false, orden: 3, colores: [] },
  ],
  envolturas: [
    {
      id: "papel",
      nombre: "Papel coreano",
      precio: 15,
      tipo: "papel",
      imagen: null,
      activo: true,
      orden: 1,
      colores: [{ ...color("negro", "Negro", INSUMO_PAPEL_NEGRO), insumoCantidad: 2 }],
    },
  ],
  extras: [
    { id: "peluche", nombre: "Peluche", precio: 35, icono: "peluche", imagen: null, activo: true, orden: 1, insumoId: INSUMO_PELUCHE, insumoCantidad: 1 },
    { id: "tarjeta", nombre: "Tarjeta", precio: 5, icono: "tarjeta", imagen: null, activo: true, orden: 2, insumoId: null, insumoCantidad: 1 },
  ],
  reglas: {
    minTallos: 6,
    maxTallos: 100,
    precioBase: 20,
    anticipacionHoras: 2,
    horaCorte: 20,
    horarios: [
      { nombre: "Temprano", inicio: 8, fin: 10 },
      { nombre: "Tarde", inicio: 14, fin: 16 },
      { nombre: "Última entrega", inicio: 20, fin: 22 },
    ],
    fechasBloqueadas: ["2026-12-25"],
    recepcionAbierta: true,
    distritos: [
      { nombre: "Miraflores", costo: 0, activo: true },
      { nombre: "Surco", costo: 10, activo: true },
      { nombre: "Callao", costo: 20, activo: false },
    ],
  },
};

const body = (cambios: Record<string, unknown> = {}) => ({
  cliente: { nombre: "Rosa Díaz", telefono: "+51 955 111 222" },
  recibe: { nombre: "", telefono: "" },
  flores: [
    { flor_id: "rosa", color: "Rojo", cantidad: 12 },
    { flor_id: "paniculata", color: "", cantidad: 3 },
  ],
  envoltura: { id: "papel", color: "Negro" },
  extras: ["peluche", "tarjeta"],
  entrega: { fecha: "2026-12-10", horario: "Tarde (2 pm – 4 pm)", distrito: "miraflores", direccion: "Av. Larco 123" },
  dedicatoria: "Feliz aniversario",
  total_estimado: 1,
  origen: "shopify",
  pagina: "https://mouregal.com/pages/arma-tu-ramo",
  website: "",
  ...cambios,
});

const datos = (cambios: Record<string, unknown> = {}): PedidoRamo => {
  const v = validarPedidoRamo(body(cambios));
  if (!v.ok || v.honeypot) throw new Error(JSON.stringify(v));
  return v.datos;
};

const MANANA_9AM = { fecha: "2026-12-09", minutos: 9 * 60 };

describe("ramos: validación del pedido", () => {
  it("acepta el pedido de la web y normaliza el teléfono", () => {
    const d = datos();
    expect(d.cliente.telefono).toBe("955111222");
    expect(d.recibe).toBeNull();
    expect(d.flores[0]).toEqual({ florId: "rosa", color: "Rojo", cantidad: 12 });
    expect(d.totalEstimado).toBe(1);
  });

  it("errores con claves con punto, como el body", () => {
    const v = validarPedidoRamo(
      body({
        cliente: { nombre: "A", telefono: "12345" },
        recibe: { nombre: "Carmen", telefono: "123" },
        flores: [],
        entrega: { fecha: "10/12/2026", horario: "", distrito: "Miraflores", direccion: "" },
      }),
    );
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.errores).toMatchObject({
      "cliente.nombre": expect.stringContaining("mínimo 3"),
      "cliente.telefono": "El teléfono debe tener 9 dígitos y empezar con 9",
      flores: "Elige al menos una flor",
      "entrega.fecha": "Fecha en formato AAAA-MM-DD",
      "entrega.horario": "Falta el horario",
      "entrega.direccion": expect.stringContaining("mínimo 5"),
      "recibe.telefono": expect.stringContaining("quien recibe"),
    });
  });

  it("honeypot lleno: lo marca sin validar nada más", () => {
    expect(validarPedidoRamo({ website: "http://spam" })).toEqual({ ok: true, honeypot: true, datos: null });
  });

  it("quien recibe con nombre y teléfono", () => {
    const d = datos({ recibe: { nombre: "Carmen Díaz", telefono: "944 333 222" } });
    expect(d.recibe).toEqual({ nombre: "Carmen Díaz", telefono: "944333222" });
  });
});

describe("ramos: cotización en el servidor", () => {
  it("recalcula el total sin mirar total_estimado y suma el consumo por insumo", () => {
    const r = cotizarRamo(datos(), catalogo, MANANA_9AM);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const c = r.cotizacion;
    // 20 base + 12×8 + 3×4 + 15 papel + 35 + 5 + 0 envío
    expect(c.subtotalFlores).toBe(108);
    expect(c.total).toBe(183);
    expect(c.tallos).toBe(15);
    expect(c.distrito).toBe("Miraflores");
    expect(c.horario).toBe("Tarde (2 pm – 4 pm)");
    expect(c.consumo).toEqual([
      { insumoId: INSUMO_ROSA_ROJA, cantidad: 12 },
      { insumoId: INSUMO_PAPEL_NEGRO, cantidad: 2 },
      { insumoId: INSUMO_PELUCHE, cantidad: 1 },
    ]);
  });

  it("suma el costo del distrito y junta líneas repetidas", () => {
    const r = cotizarRamo(
      datos({
        flores: [
          { flor_id: "rosa", color: "rojo", cantidad: 6 },
          { flor_id: "rosa", color: "Rojo", cantidad: 6 },
        ],
        extras: [],
        envoltura: null,
        entrega: { fecha: "2026-12-10", horario: "Tarde", distrito: "Surco", direccion: "Calle 1 123" },
      }),
      catalogo,
      MANANA_9AM,
    );
    if (!r.ok) throw new Error(JSON.stringify(r.errores));
    expect(r.cotizacion.flores).toHaveLength(1);
    expect(r.cotizacion.flores[0].cantidad).toBe(12);
    expect(r.cotizacion.total).toBe(20 + 96 + 10);
  });

  it("rechaza flores, colores y extras inexistentes o inactivos", () => {
    const r = cotizarRamo(
      datos({
        flores: [
          { flor_id: "rosa", color: "Blanco", cantidad: 6 },
          { flor_id: "lirio", color: "", cantidad: 2 },
          { flor_id: "orquidea", color: "", cantidad: 1 },
          { flor_id: "rosa", color: "Verde", cantidad: 1 },
          { flor_id: "rosa", color: "", cantidad: 1 },
        ],
        envoltura: { id: "papel", color: "Dorado" },
        extras: ["vino"],
      }),
      catalogo,
      MANANA_9AM,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errores).toEqual({
      "flores.0.color": "Rosa blanco: no disponible hoy",
      "flores.1.flor_id": "Lirio: no disponible hoy",
      "flores.2.flor_id": "Esa flor no existe",
      "flores.3.color": "Rosa: no tenemos el color Verde",
      "flores.4.color": "Elige el color de rosa",
      "envoltura.color": "Papel coreano: no tenemos el color Dorado",
      "extras.0": "Ese extra no existe",
    });
  });

  it("tallos fuera del mínimo y máximo", () => {
    const pocos = cotizarRamo(datos({ flores: [{ flor_id: "rosa", color: "Rojo", cantidad: 5 }] }), catalogo, MANANA_9AM);
    expect(!pocos.ok && pocos.errores.flores).toBe("El ramo lleva mínimo 6 tallos (tiene 5)");
    const muchos = cotizarRamo(datos({ flores: [{ flor_id: "rosa", color: "Rojo", cantidad: 101 }] }), catalogo, MANANA_9AM);
    expect(!muchos.ok && muchos.errores.flores).toBe("El ramo lleva máximo 100 tallos (tiene 101)");
  });

  it("fecha pasada, bloqueada y distrito fuera de cobertura (o inactivo)", () => {
    const entrega = (fecha: string, distrito = "Miraflores") => ({ fecha, horario: "Tarde", distrito, direccion: "Av. Larco 123" });
    const pasada = cotizarRamo(datos({ entrega: entrega("2026-12-08") }), catalogo, MANANA_9AM);
    expect(!pasada.ok && pasada.errores["entrega.fecha"]).toBe("La fecha de entrega ya pasó");
    const navidad = cotizarRamo(datos({ entrega: entrega("2026-12-25") }), catalogo, MANANA_9AM);
    expect(!navidad.ok && navidad.errores["entrega.fecha"]).toBe("Ese día no hacemos entregas, elige otra fecha");
    const callao = cotizarRamo(datos({ entrega: entrega("2026-12-10", "Callao") }), catalogo, MANANA_9AM);
    expect(!callao.ok && callao.errores["entrega.distrito"]).toContain("no llegamos a Callao");
  });

  it("mismo día: anticipación de 2 h hasta el inicio del horario y corte a las 8 pm", () => {
    const hoy = (horario: string) =>
      datos({ entrega: { fecha: "2026-12-09", horario, distrito: "Miraflores", direccion: "Av. Larco 123" } });
    // 11:59 → Tarde (2 pm) sí; 12:01 → ya no.
    expect(cotizarRamo(hoy("Tarde"), catalogo, { fecha: "2026-12-09", minutos: 11 * 60 + 59 }).ok).toBe(true);
    const tarde = cotizarRamo(hoy("Tarde"), catalogo, { fecha: "2026-12-09", minutos: 12 * 60 + 1 });
    expect(!tarde.ok && tarde.errores["entrega.horario"]).toContain("2 horas");
    const temprano = cotizarRamo(hoy("Temprano"), catalogo, MANANA_9AM);
    expect(!temprano.ok && temprano.errores["entrega.horario"]).toContain("más tarde");
    const corte = cotizarRamo(hoy("Última entrega"), catalogo, { fecha: "2026-12-09", minutos: 20 * 60 });
    expect(!corte.ok && corte.errores["entrega.fecha"]).toBe("Para hoy recibimos pedidos hasta las 8 pm, elige otra fecha");
  });
});

describe("ramos: horarios y código", () => {
  it("etiqueta y búsqueda por nombre o etiqueta", () => {
    const hs = catalogo.reglas.horarios;
    expect(etiquetaHorario(hs[0])).toBe("Temprano (8 am – 10 am)");
    expect(etiquetaHorario({ nombre: "Mediodía", inicio: 12, fin: 14 })).toBe("Mediodía (12 pm – 2 pm)");
    expect(buscarHorario(hs, "tarde (2 pm - 4 pm)")?.nombre).toBe("Tarde");
    expect(buscarHorario(hs, "ULTIMA ENTREGA")?.nombre).toBe("Última entrega");
    expect(buscarHorario(hs, "Noche")).toBeNull();
  });

  it("código RAM-000123", () => {
    expect(codigoPedidoRamo(123)).toBe("RAM-000123");
  });

  it("reglas: máximo de tallos menor que el mínimo y horario al revés", () => {
    const r = reglasRamosSchema.safeParse({
      ...catalogo.reglas,
      maxTallos: 3,
      horarios: [{ nombre: "Mal", inicio: 10, fin: 8 }],
    });
    expect(r.success).toBe(false);
    if (r.success) return;
    const rutas = r.error.issues.map((i) => i.path.join("."));
    expect(rutas).toContain("horarios.0.fin");
  });
});
