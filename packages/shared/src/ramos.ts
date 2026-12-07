import { z } from "zod";
import { limpiarTexto, normalizarCelular, normalizarNombre } from "./club";
import { METODO_PAGO } from "./enums";

/**
 * Ramos personalizados ("Arma tu ramo" en la tienda Shopify): la web lee el
 * catálogo público y envía el pedido; el ERP valida todo y recalcula el precio
 * (nunca confía en el total que manda la web).
 */

export const FORMA_FLOR = [
  "rosa",
  "girasol",
  "tulipan",
  "lirio",
  "gerbera",
  "hortensia",
  "peonia",
  "clavel",
  "paniculata",
  "follaje",
] as const;
export type FormaFlor = (typeof FORMA_FLOR)[number];

export const TIPO_ENVOLTURA = ["papel", "caja", "sombrerera", "canasta"] as const;
export type TipoEnvoltura = (typeof TIPO_ENVOLTURA)[number];

export const ICONO_EXTRA = ["peluche", "globo", "chocolate", "luces", "tarjeta", "mariposa", "vino", "otro"] as const;
export type IconoExtra = (typeof ICONO_EXTRA)[number];

export const ESTADO_PEDIDO_RAMO = [
  "nuevo",
  "confirmado",
  "pagado",
  "en_preparacion",
  "en_ruta",
  "entregado",
  "cancelado",
] as const;
export type EstadoPedidoRamo = (typeof ESTADO_PEDIDO_RAMO)[number];

export const ESTADO_PEDIDO_RAMO_ETIQUETA: Record<EstadoPedidoRamo, string> = {
  nuevo: "Nuevo",
  confirmado: "Confirmado",
  pagado: "Pagado",
  en_preparacion: "En preparación",
  en_ruta: "En ruta",
  entregado: "Entregado",
  cancelado: "Cancelado",
};

/**
 * Cambios de estado a mano. "Pagado" no está: se llega registrando el pago
 * (cuando ya no queda saldo y el pedido estaba nuevo o confirmado).
 */
export const TRANSICIONES_RAMO: Record<EstadoPedidoRamo, EstadoPedidoRamo[]> = {
  nuevo: ["confirmado", "cancelado"],
  confirmado: ["en_preparacion", "cancelado"],
  pagado: ["en_preparacion", "cancelado"],
  en_preparacion: ["en_ruta", "entregado", "cancelado"],
  en_ruta: ["entregado", "cancelado"],
  entregado: [],
  cancelado: [],
};

/** Estados que reservan stock (aún no se descontó). */
export const ESTADOS_RAMO_RESERVAN: EstadoPedidoRamo[] = ["nuevo", "confirmado", "pagado", "en_preparacion"];

export function codigoPedidoRamo(numero: number): string {
  return `RAM-${String(numero).padStart(6, "0")}`;
}

// ---------- Horarios ----------

export interface HorarioRamo {
  nombre: string;
  /** Hora de inicio (0–23), en hora de Lima. */
  inicio: number;
  /** Hora de fin (1–24). */
  fin: number;
}

function horaCorta(h: number): string {
  const h24 = ((h % 24) + 24) % 24;
  const sufijo = h24 < 12 ? "am" : "pm";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12} ${sufijo}`;
}

/** "Tarde (2 pm – 4 pm)": así lo muestra la web y así puede volver en el pedido. */
export function etiquetaHorario(h: HorarioRamo): string {
  return `${h.nombre} (${horaCorta(h.inicio)} – ${horaCorta(h.fin)})`;
}

/** Busca el horario por su nombre ("Tarde") o por su etiqueta completa. */
export function buscarHorario(horarios: HorarioRamo[], texto: string): HorarioRamo | null {
  const t = normalizarNombre(texto).replace(/[–—-]/g, "-");
  return (
    horarios.find((h) => {
      const n = normalizarNombre(h.nombre);
      const e = normalizarNombre(etiquetaHorario(h)).replace(/[–—-]/g, "-");
      return t === n || t === e || t.startsWith(`${n} (`);
    }) ?? null
  );
}

// ---------- Catálogo ----------

export interface ColorRamo {
  id: string;
  nombre: string;
  hex: string;
  activo: boolean;
  /** Insumo del inventario que se reserva y descuenta (null: no toca stock). */
  insumoId: string | null;
  /** Cuánto insumo usa: por tallo en flores, por ramo en envolturas. */
  insumoCantidad: number;
}

export interface FlorRamo {
  id: string;
  nombre: string;
  precio: number;
  forma: FormaFlor;
  imagen: string | null;
  nota: string | null;
  activo: boolean;
  orden: number;
  colores: ColorRamo[];
}

export interface EnvolturaRamo {
  id: string;
  nombre: string;
  precio: number;
  tipo: TipoEnvoltura;
  imagen: string | null;
  activo: boolean;
  orden: number;
  colores: ColorRamo[];
}

export interface ExtraRamo {
  id: string;
  nombre: string;
  precio: number;
  icono: IconoExtra;
  imagen: string | null;
  activo: boolean;
  orden: number;
  insumoId: string | null;
  insumoCantidad: number;
}

export interface DistritoRamo {
  nombre: string;
  costo: number;
  activo: boolean;
}

export interface ReglasRamos {
  minTallos: number;
  maxTallos: number;
  precioBase: number;
  anticipacionHoras: number;
  /** Hora (0–24) desde la que ya no se reciben pedidos para el mismo día. */
  horaCorte: number;
  horarios: HorarioRamo[];
  fechasBloqueadas: string[];
  recepcionAbierta: boolean;
  distritos: DistritoRamo[];
}

export interface CatalogoRamos {
  flores: FlorRamo[];
  envolturas: EnvolturaRamo[];
  extras: ExtraRamo[];
  reglas: ReglasRamos;
}

// ---------- Pedido público ----------

const texto = (min: number, max: number, nombre: string) =>
  z
    .string({ required_error: `Falta ${nombre}`, invalid_type_error: `Falta ${nombre}` })
    .transform(limpiarTexto)
    .pipe(
      z
        .string()
        .min(min, min <= 1 ? `Falta ${nombre}` : `${nombre[0].toUpperCase()}${nombre.slice(1)}: mínimo ${min} caracteres`)
        .max(max, `${nombre[0].toUpperCase()}${nombre.slice(1)}: máximo ${max} caracteres`),
    );

const celular = (nombre: string) =>
  z
    .string({ required_error: `Falta ${nombre}`, invalid_type_error: `Falta ${nombre}` })
    .transform(normalizarCelular)
    .pipe(z.string().regex(/^9\d{8}$/, `El ${nombre} debe tener 9 dígitos y empezar con 9`));

const textoOpcional = (max: number) =>
  z
    .string()
    .nullish()
    .transform((v) => (v ? limpiarTexto(v).slice(0, max) : ""));

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export const pedidoRamoSchema = z.object({
  cliente: z.object(
    {
      nombre: texto(3, 120, "tu nombre"),
      telefono: celular("teléfono"),
    },
    { required_error: "Faltan tus datos", invalid_type_error: "Faltan tus datos" },
  ),
  recibe: z
    .object({
      nombre: textoOpcional(120),
      telefono: textoOpcional(20),
    })
    .nullish(),
  flores: z
    .array(
      z.object({
        flor_id: z.string({ required_error: "Falta la flor", invalid_type_error: "Falta la flor" }).trim().min(1, "Falta la flor").max(40),
        color: textoOpcional(40),
        cantidad: z.coerce
          .number({ invalid_type_error: "La cantidad debe ser un número" })
          .int("La cantidad debe ser un número entero")
          .min(1, "La cantidad mínima es 1")
          .max(500, "Cantidad demasiado grande"),
      }),
      { required_error: "Elige al menos una flor", invalid_type_error: "Elige al menos una flor" },
    )
    .min(1, "Elige al menos una flor")
    .max(30, "Demasiadas líneas de flores"),
  envoltura: z
    .object({
      id: z.string({ required_error: "Falta la envoltura" }).trim().min(1, "Falta la envoltura").max(40),
      color: textoOpcional(40),
    })
    .nullish(),
  extras: z.array(z.string().trim().min(1).max(40)).max(20, "Demasiados extras").nullish(),
  entrega: z.object(
    {
      fecha: z.string({ required_error: "Falta la fecha de entrega" }).regex(FECHA, "Fecha en formato AAAA-MM-DD"),
      horario: texto(1, 60, "el horario"),
      distrito: texto(2, 60, "el distrito"),
      direccion: texto(5, 200, "la dirección"),
    },
    { required_error: "Faltan los datos de entrega", invalid_type_error: "Faltan los datos de entrega" },
  ),
  dedicatoria: textoOpcional(500),
  total_estimado: z.coerce.number().nonnegative().max(1_000_000).nullish(),
  origen: textoOpcional(40),
  pagina: textoOpcional(500),
  website: z.string().nullish(),
});

export interface PedidoRamo {
  cliente: { nombre: string; telefono: string };
  /** null: recibe el mismo cliente. */
  recibe: { nombre: string; telefono: string | null } | null;
  flores: { florId: string; color: string; cantidad: number }[];
  envoltura: { id: string; color: string } | null;
  extras: string[];
  entrega: { fecha: string; horario: string; distrito: string; direccion: string };
  dedicatoria: string | null;
  totalEstimado: number | null;
  origen: string | null;
  pagina: string | null;
}

export type ResultadoValidacionRamo =
  | { ok: true; honeypot: true; datos: null }
  | { ok: true; honeypot: false; datos: PedidoRamo }
  | { ok: false; errores: Record<string, string> };

/** Valida la forma del pedido (sin catálogo). Las claves de error usan punto, como el body. */
export function validarPedidoRamo(body: unknown): ResultadoValidacionRamo {
  const cuerpo = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (typeof cuerpo.website === "string" && cuerpo.website.trim() !== "") return { ok: true, honeypot: true, datos: null };

  const r = pedidoRamoSchema.safeParse(cuerpo);
  const errores: Record<string, string> = {};
  if (!r.success)
    for (const i of r.error.issues) {
      const campo = i.path.join(".") || "datos";
      errores[campo] ??= i.message;
    }

  // Quien recibe: si escriben su nombre, el teléfono es opcional pero debe ser válido.
  // Se revisa sobre el body crudo para mostrarlo junto con los demás errores.
  const crudo = (cuerpo.recibe && typeof cuerpo.recibe === "object" ? cuerpo.recibe : {}) as Record<string, unknown>;
  const nombreRecibe = typeof crudo.nombre === "string" ? limpiarTexto(crudo.nombre) : "";
  const telefonoRecibe = typeof crudo.telefono === "string" ? limpiarTexto(crudo.telefono) : "";
  let telRecibe: string | null = null;
  if (telefonoRecibe) {
    telRecibe = normalizarCelular(telefonoRecibe);
    if (!/^9\d{8}$/.test(telRecibe))
      errores["recibe.telefono"] = "El teléfono de quien recibe debe tener 9 dígitos y empezar con 9";
  }
  if (nombreRecibe && nombreRecibe.length < 3) errores["recibe.nombre"] = "El nombre de quien recibe: mínimo 3 caracteres";

  if (!r.success || Object.keys(errores).length) return { ok: false, errores };
  const v = r.data;
  return {
    ok: true,
    honeypot: false,
    datos: {
      cliente: v.cliente,
      recibe: v.recibe?.nombre ? { nombre: v.recibe.nombre, telefono: telRecibe } : null,
      flores: v.flores.map((f) => ({ florId: f.flor_id, color: f.color, cantidad: f.cantidad })),
      envoltura: v.envoltura ? { id: v.envoltura.id, color: v.envoltura.color } : null,
      extras: v.extras ?? [],
      entrega: v.entrega,
      dedicatoria: v.dedicatoria || null,
      totalEstimado: v.total_estimado ?? null,
      origen: v.origen || null,
      pagina: v.pagina || null,
    },
  };
}

// ---------- Cotización (precio del servidor) ----------

export interface LineaFlorCotizada {
  florId: string;
  flor: string;
  colorId: string | null;
  color: string | null;
  cantidad: number;
  precioUnitario: number;
  subtotal: number;
}

export interface CotizacionRamo {
  flores: LineaFlorCotizada[];
  envoltura: { id: string; nombre: string; colorId: string | null; color: string | null; precio: number } | null;
  extras: { id: string; nombre: string; precio: number }[];
  tallos: number;
  precioBase: number;
  subtotalFlores: number;
  precioEnvoltura: number;
  subtotalExtras: number;
  costoEnvio: number;
  total: number;
  /** Nombre del distrito como está en la lista de cobertura. */
  distrito: string;
  /** Etiqueta completa del horario, p. ej. "Tarde (2 pm – 4 pm)". */
  horario: string;
  /** Insumos a reservar y descontar (sumados por insumo). */
  consumo: { insumoId: string; cantidad: number }[];
}

export type ResultadoCotizacionRamo =
  | { ok: true; cotizacion: CotizacionRamo }
  | { ok: false; errores: Record<string, string> };

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

function buscarColor(colores: ColorRamo[], texto: string): ColorRamo | null {
  const t = normalizarNombre(texto);
  return colores.find((c) => normalizarNombre(c.id) === t || normalizarNombre(c.nombre) === t) ?? null;
}

function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Días hacia adelante en que se aceptan pedidos. */
export const DIAS_MAX_PEDIDO_RAMO = 90;

/**
 * Valida el pedido contra el catálogo y las reglas, y calcula el precio:
 * precio base + flores × precio + envoltura + extras + costo del distrito.
 *
 * `ahora`: fecha (AAAA-MM-DD) y minutos desde medianoche, en hora de Lima.
 * Para el mismo día: antes de la hora de corte y con la anticipación mínima
 * hasta el inicio del horario.
 */
export function cotizarRamo(
  pedido: PedidoRamo,
  catalogo: CatalogoRamos,
  ahora: { fecha: string; minutos: number },
): ResultadoCotizacionRamo {
  const errores: Record<string, string> = {};
  const reglas = catalogo.reglas;
  const consumo = new Map<string, number>();
  const usar = (insumoId: string | null, cantidad: number) => {
    if (insumoId && cantidad > 0) consumo.set(insumoId, r3((consumo.get(insumoId) ?? 0) + cantidad));
  };

  // Flores (las líneas repetidas de la misma flor y color se suman).
  const flores: LineaFlorCotizada[] = [];
  pedido.flores.forEach((l, i) => {
    const flor = catalogo.flores.find((f) => f.id === l.florId);
    if (!flor || !flor.activo) {
      errores[`flores.${i}.flor_id`] = flor ? `${flor.nombre}: no disponible hoy` : "Esa flor no existe";
      return;
    }
    let color: ColorRamo | null = null;
    if (flor.colores.length) {
      if (!l.color) {
        errores[`flores.${i}.color`] = `Elige el color de ${flor.nombre.toLowerCase()}`;
        return;
      }
      color = buscarColor(flor.colores, l.color);
      if (!color) {
        errores[`flores.${i}.color`] = `${flor.nombre}: no tenemos el color ${l.color}`;
        return;
      }
      if (!color.activo) {
        errores[`flores.${i}.color`] = `${flor.nombre} ${color.nombre.toLowerCase()}: no disponible hoy`;
        return;
      }
    }
    const previa = flores.find((x) => x.florId === flor.id && x.colorId === (color?.id ?? null));
    if (previa) {
      previa.cantidad += l.cantidad;
      previa.subtotal = r2(previa.cantidad * previa.precioUnitario);
    } else
      flores.push({
        florId: flor.id,
        flor: flor.nombre,
        colorId: color?.id ?? null,
        color: color?.nombre ?? null,
        cantidad: l.cantidad,
        precioUnitario: flor.precio,
        subtotal: r2(l.cantidad * flor.precio),
      });
    if (color) usar(color.insumoId, l.cantidad * color.insumoCantidad);
  });

  const tallos = pedido.flores.reduce((a, l) => a + l.cantidad, 0);
  if (!Object.keys(errores).some((k) => k.startsWith("flores."))) {
    if (tallos < reglas.minTallos) errores["flores"] = `El ramo lleva mínimo ${reglas.minTallos} tallos (tiene ${tallos})`;
    else if (tallos > reglas.maxTallos) errores["flores"] = `El ramo lleva máximo ${reglas.maxTallos} tallos (tiene ${tallos})`;
  }

  // Envoltura.
  let envoltura: CotizacionRamo["envoltura"] = null;
  if (pedido.envoltura) {
    const e = catalogo.envolturas.find((x) => x.id === pedido.envoltura!.id);
    if (!e || !e.activo) errores["envoltura.id"] = e ? `${e.nombre}: no disponible hoy` : "Esa envoltura no existe";
    else {
      let color: ColorRamo | null = null;
      if (e.colores.length) {
        if (!pedido.envoltura.color) errores["envoltura.color"] = `Elige el color de ${e.nombre.toLowerCase()}`;
        else {
          color = buscarColor(e.colores, pedido.envoltura.color);
          if (!color) errores["envoltura.color"] = `${e.nombre}: no tenemos el color ${pedido.envoltura.color}`;
          else if (!color.activo) errores["envoltura.color"] = `${e.nombre} ${color.nombre.toLowerCase()}: no disponible hoy`;
        }
      }
      if (!errores["envoltura.color"]) {
        envoltura = { id: e.id, nombre: e.nombre, colorId: color?.id ?? null, color: color?.nombre ?? null, precio: e.precio };
        if (color) usar(color.insumoId, color.insumoCantidad);
      }
    }
  }

  // Extras (uno por cada vez que aparece el id).
  const extras: CotizacionRamo["extras"] = [];
  pedido.extras.forEach((id, i) => {
    const x = catalogo.extras.find((e) => e.id === id);
    if (!x || !x.activo) {
      errores[`extras.${i}`] = x ? `${x.nombre}: no disponible hoy` : "Ese extra no existe";
      return;
    }
    extras.push({ id: x.id, nombre: x.nombre, precio: x.precio });
    usar(x.insumoId, x.insumoCantidad);
  });

  // Entrega.
  // (La recepción cerrada la responde el API con 409, antes de cotizar.)
  const { fecha } = pedido.entrega;
  if (fecha < ahora.fecha) errores["entrega.fecha"] = "La fecha de entrega ya pasó";
  else if (fecha > sumarDias(ahora.fecha, DIAS_MAX_PEDIDO_RAMO))
    errores["entrega.fecha"] = `Recibimos pedidos hasta ${DIAS_MAX_PEDIDO_RAMO} días antes`;
  else if (reglas.fechasBloqueadas.includes(fecha)) errores["entrega.fecha"] = "Ese día no hacemos entregas, elige otra fecha";

  const horario = buscarHorario(reglas.horarios, pedido.entrega.horario);
  if (!horario) errores["entrega.horario"] = "Elige un horario de la lista";
  else if (fecha === ahora.fecha && !errores["entrega.fecha"]) {
    if (ahora.minutos >= reglas.horaCorte * 60)
      errores["entrega.fecha"] = `Para hoy recibimos pedidos hasta las ${horaCorta(reglas.horaCorte)}, elige otra fecha`;
    else if (horario.inicio * 60 < ahora.minutos + reglas.anticipacionHoras * 60)
      errores["entrega.horario"] =
        `Necesitamos ${reglas.anticipacionHoras} ${reglas.anticipacionHoras === 1 ? "hora" : "horas"} para preparar tu ramo, elige un horario más tarde`;
  }

  const distrito = reglas.distritos.find((d) => d.activo && normalizarNombre(d.nombre) === normalizarNombre(pedido.entrega.distrito));
  if (!distrito)
    errores["entrega.distrito"] = `Por ahora no llegamos a ${pedido.entrega.distrito}. Escríbenos por WhatsApp y lo vemos.`;

  if (Object.keys(errores).length) return { ok: false, errores };

  const subtotalFlores = r2(flores.reduce((a, f) => a + f.subtotal, 0));
  const precioEnvoltura = envoltura?.precio ?? 0;
  const subtotalExtras = r2(extras.reduce((a, x) => a + x.precio, 0));
  const costoEnvio = distrito!.costo;
  return {
    ok: true,
    cotizacion: {
      flores,
      envoltura,
      extras,
      tallos,
      precioBase: reglas.precioBase,
      subtotalFlores,
      precioEnvoltura,
      subtotalExtras,
      costoEnvio,
      total: r2(reglas.precioBase + subtotalFlores + precioEnvoltura + subtotalExtras + costoEnvio),
      distrito: distrito!.nombre,
      horario: etiquetaHorario(horario!),
      consumo: [...consumo].map(([insumoId, cantidad]) => ({ insumoId, cantidad })),
    },
  };
}

// ---------- Panel ----------

const ID_CATALOGO = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "El id va en minúsculas, sin espacios ni tildes (ej. rosa, papel-kraft)");
const precio = z.coerce.number().min(0, "El precio no puede ser negativo").max(100_000);
const imagen = z
  .string()
  .trim()
  .max(1000)
  .nullish()
  .transform((v) => v || null)
  .refine((v) => !v || /^https?:\/\//.test(v), "La imagen debe ser una URL que empiece con https://");
const insumoCantidad = z.coerce.number().positive("La cantidad de insumo debe ser mayor que 0").max(10_000).default(1);

export const colorRamoSchema = z.object({
  id: ID_CATALOGO,
  nombre: z.string().trim().min(1, "Falta el nombre del color").max(40),
  hex: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, "Color en formato #RRGGBB"),
  activo: z.boolean().default(true),
  insumoId: z.string().uuid().nullish().transform((v) => v ?? null),
  insumoCantidad,
});
export type ColorRamoInput = z.infer<typeof colorRamoSchema>;

const coloresUnicos = <T extends { id: string }>(cs: T[]) => new Set(cs.map((c) => c.id)).size === cs.length;

export const florRamoSchema = z.object({
  id: ID_CATALOGO,
  nombre: z.string().trim().min(2, "Falta el nombre").max(60),
  precio,
  forma: z.enum(FORMA_FLOR),
  imagen,
  nota: z
    .string()
    .trim()
    .max(120)
    .nullish()
    .transform((v) => v || null),
  activo: z.boolean().default(true),
  orden: z.coerce.number().int().min(0).max(10_000).default(0),
  colores: z.array(colorRamoSchema).max(40).refine(coloresUnicos, "Hay dos colores con el mismo id").default([]),
});
export type FlorRamoInput = z.infer<typeof florRamoSchema>;

export const envolturaRamoSchema = z.object({
  id: ID_CATALOGO,
  nombre: z.string().trim().min(2, "Falta el nombre").max(60),
  precio,
  tipo: z.enum(TIPO_ENVOLTURA),
  imagen,
  activo: z.boolean().default(true),
  orden: z.coerce.number().int().min(0).max(10_000).default(0),
  colores: z.array(colorRamoSchema).max(40).refine(coloresUnicos, "Hay dos colores con el mismo id").default([]),
});
export type EnvolturaRamoInput = z.infer<typeof envolturaRamoSchema>;

export const extraRamoSchema = z.object({
  id: ID_CATALOGO,
  nombre: z.string().trim().min(2, "Falta el nombre").max(60),
  precio,
  icono: z.enum(ICONO_EXTRA),
  imagen,
  activo: z.boolean().default(true),
  orden: z.coerce.number().int().min(0).max(10_000).default(0),
  insumoId: z.string().uuid().nullish().transform((v) => v ?? null),
  insumoCantidad,
});
export type ExtraRamoInput = z.infer<typeof extraRamoSchema>;

export const estiloRamoSchema = z.object({
  nombre: z.string().trim().min(2, "Falta el nombre").max(60),
  descripcion: z.string().trim().max(200).default(""),
  flores: z
    .array(
      z.object({
        flor_id: ID_CATALOGO,
        color: z.string().trim().max(40).default(""),
        cantidad: z.coerce.number().int().min(1).max(500),
      }),
    )
    .min(1, "El estilo lleva al menos una flor")
    .max(30),
  envoltura: z.object({ id: ID_CATALOGO, color: z.string().trim().max(40).default("") }).nullable().default(null),
  extras: z.array(ID_CATALOGO).max(20).default([]),
  imagen,
  activo: z.boolean().default(true),
  orden: z.coerce.number().int().min(0).max(10_000).default(0),
});
export type EstiloRamoInput = z.infer<typeof estiloRamoSchema>;

const horarioSchema = z
  .object({
    nombre: z.string().trim().min(2, "Falta el nombre del horario").max(40),
    inicio: z.coerce.number().int().min(0).max(23),
    fin: z.coerce.number().int().min(1).max(24),
  })
  .refine((h) => h.fin > h.inicio, { message: "La hora de fin debe ser mayor que la de inicio", path: ["fin"] });

export const reglasRamosSchema = z
  .object({
    minTallos: z.coerce.number().int().min(1).max(500),
    maxTallos: z.coerce.number().int().min(1).max(1000),
    precioBase: precio,
    anticipacionHoras: z.coerce.number().int().min(0).max(72),
    horaCorte: z.coerce.number().int().min(0).max(24),
    horarios: z
      .array(horarioSchema)
      .min(1, "Agrega al menos un horario")
      .max(20)
      .refine((hs) => new Set(hs.map((h) => normalizarNombre(h.nombre))).size === hs.length, "Hay dos horarios con el mismo nombre"),
    fechasBloqueadas: z.array(z.string().regex(FECHA, "Fecha en formato AAAA-MM-DD")).max(400).default([]),
    recepcionAbierta: z.boolean(),
    distritos: z
      .array(
        z.object({
          nombre: z.string().trim().min(2, "Falta el nombre del distrito").max(60),
          costo: precio,
          activo: z.boolean().default(true),
        }),
      )
      .max(100)
      .refine((ds) => new Set(ds.map((d) => normalizarNombre(d.nombre))).size === ds.length, "Hay dos distritos con el mismo nombre"),
  })
  .refine((r) => r.maxTallos >= r.minTallos, { message: "El máximo de tallos debe ser mayor o igual al mínimo", path: ["maxTallos"] });
export type ReglasRamosInput = z.infer<typeof reglasRamosSchema>;

export const cambioEstadoRamoSchema = z.object({
  estado: z.enum(ESTADO_PEDIDO_RAMO),
  nota: z.string().trim().max(300).optional(),
});
export type CambioEstadoRamoInput = z.infer<typeof cambioEstadoRamoSchema>;

export const pagoRamoSchema = z.object({
  metodo: z.enum(METODO_PAGO).refine((m) => m !== "link" && m !== "shopify", {
    message: "Elige cómo pagó: Yape, Plin, transferencia, efectivo o tarjeta",
  }),
  /** Sin indicar: todo el saldo. */
  monto: z.coerce.number().positive("El monto debe ser mayor que 0").max(1_000_000).optional(),
  referencia: z.string().trim().max(200).optional(),
});
export type PagoRamoInput = z.infer<typeof pagoRamoSchema>;

export const notaRamoSchema = z.object({ notas: z.string().trim().max(1000) });
