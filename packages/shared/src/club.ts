import { z } from "zod";
import { METODO_PAGO } from "./enums";

/**
 * Club de suscripción de flores: un pago mensual da 2 entregas en sábado.
 * - Grupo A: 1.er y 3.er sábado del mes. Grupo B: 2.º y 4.º.
 * - El 5.º sábado (cuando lo hay) no tiene entrega.
 */

export const GRUPO_CLUB = ["A", "B"] as const;
export type GrupoClub = (typeof GRUPO_CLUB)[number];

export const ESTADO_SUSCRIPCION = ["pendiente_pago", "activa", "pausada", "cancelada", "vencida"] as const;
export type EstadoSuscripcion = (typeof ESTADO_SUSCRIPCION)[number];

export const ESTADO_ENTREGA_CLUB = ["programada", "entregada", "reprogramada", "cancelada"] as const;
export type EstadoEntregaClub = (typeof ESTADO_ENTREGA_CLUB)[number];

export const MODO_ENTREGA_CLUB = ["persona", "recepcion"] as const;
export type ModoEntregaClub = (typeof MODO_ENTREGA_CLUB)[number];

export const GRUPO_CLUB_ETIQUETA: Record<GrupoClub, string> = {
  A: "1.er y 3.er sábado",
  B: "2.º y 4.º sábado",
};

/** Días antes del fin del periodo en que una suscripción aparece "por renovar". */
export const DIAS_AVISO_RENOVACION = 5;

/** El club tiene un solo plan; su precio sale de la configuración. */
export const PLAN_CLUB_ID = "club-mensual";
export const PLAN_CLUB = {
  nombre: "Club de flores Mouregal",
  descripcion: "2 arreglos de flores frescas al mes, entregados en sábado.",
  frecuencia: "mensual",
  entregasPorMes: 2,
  incluye: [
    "2 arreglos de flores al mes (cada 15 días, en sábado)",
    "Kit de bienvenida en la primera entrega",
    "Carnet de socio con tu nombre",
    "Envío incluido en distritos cercanos a Miraflores",
  ],
} as const;

const PERIODO_RE = /^(\d{4})-(\d{2})$/;

/** Sábados (AAAA-MM-DD) de un mes, en orden. */
export function sabadosDelMes(periodo: string): string[] {
  const m = PERIODO_RE.exec(periodo);
  if (!m) throw new Error(`Periodo inválido: ${periodo}`);
  const anio = Number(m[1]);
  const mes = Number(m[2]);
  const primero = new Date(Date.UTC(anio, mes - 1, 1));
  const primerSabado = 1 + ((6 - primero.getUTCDay() + 7) % 7);
  const dias = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  const out: string[] = [];
  for (let d = primerSabado; d <= dias; d += 7) out.push(`${periodo}-${String(d).padStart(2, "0")}`);
  return out;
}

/** Las 2 fechas de entrega del grupo en el mes (el 5.º sábado nunca entra). */
export function fechasEntregaClub(periodo: string, grupo: GrupoClub): [string, string] {
  const s = sabadosDelMes(periodo);
  return grupo === "A" ? [s[0], s[2]] : [s[1], s[3]];
}

export function siguientePeriodo(periodo: string): string {
  const [a, m] = periodo.split("-").map(Number);
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`;
}

/** Último día del mes (AAAA-MM-DD). */
export function finDePeriodo(periodo: string): string {
  const [a, m] = periodo.split("-").map(Number);
  return `${periodo}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, "0")}`;
}

/**
 * Mes que cubre el primer pago hecho el día `hoy` (AAAA-MM-DD): el mes actual
 * si todavía le quedan sus 2 sábados (posteriores a hoy); si no, el siguiente.
 */
export function periodoInicial(hoy: string, grupo: GrupoClub): string {
  const actual = hoy.slice(0, 7);
  const [s1] = fechasEntregaClub(actual, grupo);
  return s1 > hoy ? actual : siguientePeriodo(actual);
}

/**
 * Mes que cubre un pago nuevo: el siguiente al último pagado, pero nunca uno
 * que ya no se pueda entregar (si la suscripción estuvo vencida, arranca de nuevo).
 */
export function periodoDelPago(hoy: string, grupo: GrupoClub, ultimoPagado: string | null): string {
  const inicial = periodoInicial(hoy, grupo);
  if (!ultimoPagado) return inicial;
  const siguiente = siguientePeriodo(ultimoPagado);
  return siguiente > inicial ? siguiente : inicial;
}

/** "CLB-000123" */
export function codigoSuscripcion(numero: number): string {
  return `CLB-${String(numero).padStart(6, "0")}`;
}

/** "Miraflores", "miraflóres " → "miraflores" (para comparar distritos). */
export function normalizarNombre(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Texto libre de un formulario público: sin caracteres de control ni < >, espacios simples. */
export function limpiarTexto(s: string): string {
  return s
    .replace(/[\u0000-\u001F\u007F<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** "987 654 321", "+51 987654321" → "987654321". */
export function normalizarCelular(s: string): string {
  const d = s.replace(/\D/g, "");
  return d.length === 11 && d.startsWith("51") ? d.slice(2) : d;
}

// ---------- Inscripción pública ----------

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

const modo = z.enum(MODO_ENTREGA_CLUB, {
  errorMap: () => ({ message: "Elige si recibe en persona o en recepción" }),
});

const entrega = z.object({
  direccion: texto(5, 200, "la dirección"),
  distrito: texto(2, 60, "el distrito"),
  modo: modo.default("persona"),
});

export const inscripcionClubSchema = z
  .object({
    nombre: texto(3, 120, "el nombre"),
    telefono: celular("teléfono"),
    recibe_el_cliente: z.boolean({
      required_error: "Indica si las flores las recibe el mismo cliente",
      invalid_type_error: "Indica si las flores las recibe el mismo cliente",
    }),
    destinatario: z
      .object({
        nombre: z.string().optional().nullable(),
        telefono: z.string().optional().nullable(),
      })
      .optional()
      .nullable(),
    entrega_1: entrega,
    entrega_2: z
      .object({
        misma_direccion: z.boolean().default(true),
        direccion: z.string().optional().nullable(),
        distrito: z.string().optional().nullable(),
        modo: z.string().optional().nullable(),
      })
      .default({ misma_direccion: true }),
    mascotas: z.boolean().default(false),
    nombre_carnet: texto(1, 30, "el nombre del carnet"),
    grupo_preferido: z
      .enum(GRUPO_CLUB, { errorMap: () => ({ message: "El grupo debe ser A o B" }) })
      .nullable()
      .optional(),
    acepta_terminos: z.literal(true, {
      errorMap: () => ({ message: "Debes aceptar los términos y condiciones" }),
    }),
    plan_id: z
      .literal(PLAN_CLUB_ID, { errorMap: () => ({ message: "El plan elegido no existe" }) })
      .optional()
      .nullable(),
    origen: z.string().max(40).optional().nullable(),
    pagina: z.string().max(500).optional().nullable(),
    website: z.string().optional().nullable(),
  });

interface CuerpoCruzado {
  recibe_el_cliente?: unknown;
  destinatario?: { nombre?: unknown; telefono?: unknown } | null;
  entrega_2?: { misma_direccion?: unknown; direccion?: unknown; distrito?: unknown; modo?: unknown } | null;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * Reglas entre campos (destinatario si no recibe el cliente; 2.ª dirección si
 * no es la misma). Van aparte del esquema para que se informen junto con los
 * demás errores: zod no corre un refine si otro campo ya falló.
 */
function erroresCruzados(v: CuerpoCruzado): Record<string, string> {
  const errores: Record<string, string> = {};
  if (v.recibe_el_cliente === false) {
    const n = limpiarTexto(str(v.destinatario?.nombre));
    if (n.length < 3 || n.length > 120)
      errores["destinatario.nombre"] = n ? "Nombre de quien recibe: entre 3 y 120 caracteres" : "Falta el nombre de quien recibe";
    const t = normalizarCelular(str(v.destinatario?.telefono));
    if (!/^9\d{8}$/.test(t))
      errores["destinatario.telefono"] = t
        ? "El teléfono de quien recibe debe tener 9 dígitos y empezar con 9"
        : "Falta el teléfono de quien recibe";
  }
  if (v.entrega_2 && v.entrega_2.misma_direccion === false) {
    const r = entrega.safeParse({
      direccion: v.entrega_2.direccion ?? undefined,
      distrito: v.entrega_2.distrito ?? undefined,
      modo: v.entrega_2.modo || undefined,
    });
    if (!r.success) for (const i of r.error.issues) errores[["entrega_2", ...i.path].join(".")] ??= i.message;
  }
  return errores;
}

export type InscripcionClubBody = z.input<typeof inscripcionClubSchema>;

export interface DireccionClub {
  direccion: string;
  distrito: string;
  modo: ModoEntregaClub;
}

/** Inscripción ya validada y limpia, lista para guardar. */
export interface InscripcionClub {
  nombre: string;
  telefono: string;
  recibeElCliente: boolean;
  destinatario: { nombre: string; telefono: string } | null;
  entregas: [DireccionClub, DireccionClub | null];
  mascotas: boolean;
  nombreCarnet: string;
  grupoPreferido: GrupoClub | null;
  origen: string | null;
  pagina: string | null;
}

export type ResultadoInscripcion =
  | { ok: true; honeypot: boolean; datos: InscripcionClub }
  | { ok: false; errores: Record<string, string> };

/**
 * Valida el body público. Los errores van por campo ("entrega_1.distrito")
 * con un mensaje en español; solo el primero de cada campo.
 */
export function validarInscripcionClub(body: unknown): ResultadoInscripcion {
  if (body && typeof body === "object" && typeof (body as { website?: unknown }).website === "string") {
    if ((body as { website: string }).website.trim() !== "") return { ok: true, honeypot: true, datos: null as never };
  }
  const cuerpo = body && typeof body === "object" ? body : {};
  const r = inscripcionClubSchema.safeParse(cuerpo);
  const errores: Record<string, string> = {};
  if (!r.success)
    for (const i of r.error.issues) {
      const campo = i.path.join(".") || "datos";
      errores[campo] ??= i.message;
    }
  Object.assign(errores, erroresCruzados(cuerpo as CuerpoCruzado));
  if (!r.success || Object.keys(errores).length) return { ok: false, errores };
  const v = r.data;
  const e2 = v.entrega_2.misma_direccion
    ? null
    : {
        direccion: limpiarTexto(v.entrega_2.direccion ?? ""),
        distrito: limpiarTexto(v.entrega_2.distrito ?? ""),
        modo: (v.entrega_2.modo as ModoEntregaClub) || "persona",
      };
  return {
    ok: true,
    honeypot: false,
    datos: {
      nombre: v.nombre,
      telefono: v.telefono,
      recibeElCliente: v.recibe_el_cliente,
      destinatario: v.recibe_el_cliente
        ? null
        : {
            nombre: limpiarTexto(v.destinatario?.nombre ?? ""),
            telefono: normalizarCelular(v.destinatario?.telefono ?? ""),
          },
      entregas: [v.entrega_1, e2],
      mascotas: v.mascotas,
      nombreCarnet: v.nombre_carnet,
      grupoPreferido: v.grupo_preferido ?? null,
      origen: v.origen ? limpiarTexto(v.origen).slice(0, 40) : null,
      pagina: v.pagina ? limpiarTexto(v.pagina).slice(0, 500) : null,
    },
  };
}

// ---------- Panel ----------

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha en formato AAAA-MM-DD");

export const pagoClubSchema = z.object({
  metodo: z.enum(METODO_PAGO).refine((m) => m !== "link" && m !== "shopify", {
    message: "Elige cómo pagó: Yape, Plin, transferencia, efectivo o tarjeta",
  }),
  /** Sin indicar: precio mensual + recargo de la suscripción. */
  monto: z.coerce.number().positive("El monto debe ser mayor que 0").max(100_000).optional(),
  referencia: z.string().trim().max(200).optional(),
});
export type PagoClubInput = z.infer<typeof pagoClubSchema>;

const direccionPanel = z.object({
  direccion: z.string().trim().min(5, "Dirección: mínimo 5 caracteres").max(200),
  distrito: z.string().trim().min(2, "Falta el distrito").max(60),
  modo: z.enum(MODO_ENTREGA_CLUB),
});

export const editarSuscripcionSchema = z.object({
  grupo: z.enum(GRUPO_CLUB).optional(),
  precioMensual: z.coerce.number().positive().max(100_000).optional(),
  recargoEnvio: z.coerce.number().min(0).max(10_000).optional(),
  nombreCarnet: z.string().trim().min(1, "Falta el nombre del carnet").max(30).optional(),
  mascotas: z.boolean().optional(),
  recibeElCliente: z.boolean().optional(),
  destinatarioNombre: z.string().trim().max(120).nullable().optional(),
  destinatarioTelefono: z
    .string()
    .trim()
    .transform(normalizarCelular)
    .pipe(z.string().regex(/^(9\d{8})?$/, "El teléfono debe tener 9 dígitos y empezar con 9"))
    .nullable()
    .optional(),
  notas: z.string().trim().max(1000).nullable().optional(),
  direccion1: direccionPanel.optional(),
  /** null: la 2.ª entrega va a la misma dirección que la 1.ª. */
  direccion2: direccionPanel.nullable().optional(),
});
export type EditarSuscripcionInput = z.infer<typeof editarSuscripcionSchema>;

export const cambioEstadoClubSchema = z.object({
  motivo: z.string().trim().max(300).optional(),
});

export const actualizarEntregaClubSchema = z.object({
  estado: z.enum(ESTADO_ENTREGA_CLUB).optional(),
  /** Nueva fecha: deja la entrega como "reprogramada". */
  fecha: fecha.optional(),
  notas: z.string().trim().max(500).nullable().optional(),
});
export type ActualizarEntregaClubInput = z.infer<typeof actualizarEntregaClubSchema>;

export const configuracionClubSchema = z.object({
  precioMensual: z.coerce.number().positive("El precio debe ser mayor que 0").max(100_000),
  horarioEntrega: z.string().trim().min(3, "Falta el horario").max(60),
  inscripcionesAbiertas: z.boolean(),
  /** Talla de producto cuya receta descuenta stock en cada entrega. */
  productoTallaId: z.string().uuid().nullable(),
  distritos: z
    .array(
      z.object({
        nombre: z.string().trim().min(2, "Falta el nombre del distrito").max(60),
        recargo: z.coerce.number().min(0, "El recargo no puede ser negativo").max(10_000),
      }),
    )
    .min(1, "Agrega al menos un distrito")
    .max(80)
    .refine((ds) => new Set(ds.map((d) => normalizarNombre(d.nombre))).size === ds.length, {
      message: "Hay distritos repetidos",
    }),
});
export type ConfiguracionClubInput = z.infer<typeof configuracionClubSchema>;
