import { z } from "zod";

/**
 * Integración con la tienda Shopify (Fase 6): reglas puras.
 * Shopify es la vitrina; el ERP es la fuente de verdad de recetas, insumos,
 * stock y pedidos. La unión es por variante (SKU) ↔ talla de producto del ERP.
 */

export const ESTADO_PEDIDO_SHOPIFY = ["creado", "requiere_revision", "cancelado", "error"] as const;
export type EstadoPedidoShopify = (typeof ESTADO_PEDIDO_SHOPIFY)[number];

export const ESTADO_PEDIDO_SHOPIFY_ETIQUETA: Record<EstadoPedidoShopify, string> = {
  creado: "Creado en el ERP",
  requiere_revision: "Requiere revisión",
  cancelado: "Cancelado",
  error: "Error",
};

/** Webhooks que atiende el ERP (ruta `/api/webhooks/shopify/<ruta>`). */
export const WEBHOOKS_SHOPIFY = {
  "orders-create": "orders/create",
  "orders-paid": "orders/paid",
  "orders-cancelled": "orders/cancelled",
} as const;
export type RutaWebhookShopify = keyof typeof WEBHOOKS_SHOPIFY;

/** Unidades que se publican como máximo por variante (aunque alcance para más). */
export const TOPE_STOCK_SHOPIFY = 20;

// ---------- Utilidades ----------

/** Minúsculas, sin tildes ni signos: "Fecha de Entrega:" → "fecha de entrega". */
export function normalizarClave(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[_:.\-]+/g, " ")
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** gid://shopify/ProductVariant/123 o "123" → "123". */
export function idNumericoShopify(id: string | number | null | undefined): string | null {
  if (id === null || id === undefined || id === "") return null;
  const s = String(id);
  const m = s.match(/(\d+)$/);
  return m ? m[1] : null;
}

/** 123 → gid://shopify/<tipo>/123 (deja igual si ya es un gid). */
export function gidShopify(tipo: string, id: string | number): string {
  const s = String(id);
  return s.startsWith("gid://") ? s : `gid://shopify/${tipo}/${s}`;
}

/** Teléfono peruano a 9 dígitos ("+51 987 654 321" → "987654321"); null si no parece celular. */
export function normalizarTelefonoPe(tel: string | null | undefined): string | null {
  if (!tel) return null;
  let d = tel.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("51")) d = d.slice(2);
  if (d.length === 12 && d.startsWith("051")) d = d.slice(3);
  return d.length >= 7 ? d.slice(-9) : null;
}

// ---------- Datos de entrega en las propiedades de línea ----------

export interface PropiedadShopify {
  name: string;
  value: string | number | null;
}

/** Claves aceptadas (ya normalizadas) para cada dato que pone el tema. */
const CLAVES_ENTREGA = {
  fecha: ["fecha de entrega", "fecha entrega", "fecha", "dia de entrega", "delivery date", "fecha de envio"],
  horario: ["horario", "horario de entrega", "hora de entrega", "hora", "rango horario", "delivery time"],
  dedicatoria: ["dedicatoria", "mensaje", "mensaje de la tarjeta", "texto de la tarjeta", "tarjeta"],
  recibe: ["quien recibe", "recibe", "nombre de quien recibe", "destinatario", "nombre del destinatario"],
  telefonoRecibe: [
    "telefono de quien recibe",
    "telefono quien recibe",
    "telefono recibe",
    "celular de quien recibe",
    "telefono del destinatario",
    "celular del destinatario",
  ],
  distrito: ["distrito", "distrito de entrega"],
} as const;

export type DatoEntrega = keyof typeof CLAVES_ENTREGA;

export type DatosEntregaShopify = Partial<Record<DatoEntrega, string>>;

/**
 * Junta los datos de entrega de las propiedades de todas las líneas (gana la
 * primera que tenga valor) y, si faltan, de los atributos del carrito
 * (`note_attributes`). Las propiedades que empiezan con "_" también cuentan.
 */
export function extraerDatosEntrega(
  lineas: { properties?: PropiedadShopify[] | null }[],
  atributos: PropiedadShopify[] = [],
): DatosEntregaShopify {
  const fuentes = [...lineas.flatMap((l) => l.properties ?? []), ...atributos];
  const r: DatosEntregaShopify = {};
  for (const dato of Object.keys(CLAVES_ENTREGA) as DatoEntrega[]) {
    const claves: readonly string[] = CLAVES_ENTREGA[dato];
    for (const p of fuentes) {
      const valor = p.value === null || p.value === undefined ? "" : String(p.value).trim();
      if (!valor) continue;
      if (claves.includes(normalizarClave(p.name))) {
        r[dato] = valor;
        break;
      }
    }
  }
  return r;
}

const MESES: Record<string, number> = {
  enero: 1,
  febrero: 2,
  marzo: 3,
  abril: 4,
  mayo: 5,
  junio: 6,
  julio: 7,
  agosto: 8,
  septiembre: 9,
  setiembre: 9,
  octubre: 10,
  noviembre: 11,
  diciembre: 12,
};

function fechaValida(a: number, m: number, d: number): string | null {
  const f = new Date(Date.UTC(a, m - 1, d));
  if (f.getUTCFullYear() !== a || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return null;
  return `${a}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** "2026-12-24", "24/12/2026", "24-12-2026" o "24 de diciembre de 2026" → "2026-12-24". */
export function parsearFechaEntrega(texto: string | null | undefined): string | null {
  if (!texto) return null;
  const s = texto.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return fechaValida(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return fechaValida(+m[3], +m[2], +m[1]);
  m = normalizarClave(s).match(/(\d{1,2}) (?:de )?([a-z]+)(?: (?:de )?(\d{4}))?/);
  if (m && MESES[m[2]]) {
    const anio = m[3] ? +m[3] : null;
    if (anio) return fechaValida(anio, MESES[m[2]], +m[1]);
  }
  return null;
}

/**
 * Hora de inicio del horario: "Tarde (2 pm – 4 pm)" → "14:00",
 * "10:30 - 12:00" → "10:30", "9am" → "09:00". null si no hay hora.
 */
export function horaInicioDeHorario(texto: string | null | undefined): string | null {
  if (!texto) return null;
  const m = texto.toLowerCase().match(/(\d{1,2})(?::(\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?)?/);
  if (!m) return null;
  let h = +m[1];
  const min = m[2] ? +m[2] : 0;
  const sufijo = m[3]?.replace(/[\s.]/g, "");
  if (sufijo === "pm" && h < 12) h += 12;
  if (sufijo === "am" && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/** Busca el distrito por nombre (sin tildes ni mayúsculas); acepta "Miraflores, Lima". */
export function buscarDistrito<T extends { nombre: string }>(texto: string | null | undefined, distritos: T[]): T | null {
  if (!texto) return null;
  const partes = texto.split(/[,/]/).map(normalizarClave).filter(Boolean);
  for (const p of partes) {
    const d = distritos.find((x) => normalizarClave(x.nombre) === p);
    if (d) return d;
  }
  return null;
}

// ---------- SKU y disponibilidad ----------

/**
 * SKU que el ERP reconoce para una talla de producto. El catálogo importado
 * guarda el SKU en el nombre de la foto (`/productos/catalogo/mou-001.webp`):
 * se aceptan "MOU-001-M", "MOU-001M" y, si el producto tiene una sola talla,
 * "MOU-001". También el SKU guardado en el vínculo.
 */
export function skusCandidatos(p: { imagenUrl: string | null; talla: string; unicaTalla: boolean }): string[] {
  const m = p.imagenUrl?.match(/\/([A-Za-z0-9_-]+)\.[a-z0-9]+$/);
  if (!m) return [];
  const base = m[1].toUpperCase();
  const r = [`${base}-${p.talla}`, `${base}${p.talla}`];
  if (p.unicaTalla) r.push(base);
  return r;
}

export function normalizarSku(s: string | null | undefined): string {
  return (s ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

/**
 * Cuántas unidades se pueden armar con lo disponible (stock − reservado):
 * el mínimo por insumo de la receta, con tope. Sin receta: 0.
 */
export function unidadesArmables(
  receta: { insumoId: string; cantidad: number }[],
  disponible: (insumoId: string) => number,
  tope = TOPE_STOCK_SHOPIFY,
): number {
  const lineas = receta.filter((l) => l.cantidad > 0);
  if (!lineas.length) return 0;
  let min = Infinity;
  for (const l of lineas) min = Math.min(min, Math.floor((disponible(l.insumoId) + 1e-9) / l.cantidad));
  return Math.max(0, Math.min(tope, Number.isFinite(min) ? min : 0));
}

// ---------- Esquemas de la pantalla de administración ----------

export const configShopifySchema = z.object({
  sincronizarStock: z.boolean(),
  sincronizarPrecios: z.boolean(),
  topeStock: z.coerce.number().int().min(1).max(1000),
});
export type ConfigShopifyInput = z.infer<typeof configShopifySchema>;

export const vincularShopifySchema = z.object({
  productoTallaId: z.string().uuid(),
  variantId: z.string().min(1),
});
export type VincularShopifyInput = z.infer<typeof vincularShopifySchema>;

/** Datos que el admin completa al reintentar un pedido que llegó incompleto. */
export const reintentoPedidoShopifySchema = z.object({
  fechaEntrega: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  horario: z.string().trim().max(60).optional(),
  distritoId: z.string().uuid().optional(),
});
export type ReintentoPedidoShopifyInput = z.infer<typeof reintentoPedidoShopifySchema>;

// ---------- Vincular por nombre y SKU del ERP ----------

const TALLA_POR_PALABRA: Record<string, "S" | "M" | "L"> = {
  s: "S",
  small: "S",
  chico: "S",
  pequeno: "S",
  m: "M",
  medium: "M",
  mediano: "M",
  l: "L",
  large: "L",
  grande: "L",
};

/**
 * Talla del ERP para el título de una variante de Shopify: "Default Title" → M
 * (o la única talla del producto); "S", "M", "L" (o chico/mediano/grande) → esa.
 * Devuelve null si no se puede saber.
 */
export function tallaDeVariante(titulo: string | null | undefined, tallasDelProducto: string[]): string | null {
  const t = normalizarClave(titulo ?? "");
  if (!t || t === "default title") {
    if (tallasDelProducto.includes("M")) return "M";
    return tallasDelProducto.length === 1 ? tallasDelProducto[0] : null;
  }
  const talla = TALLA_POR_PALABRA[t];
  return talla && tallasDelProducto.includes(talla) ? talla : null;
}

/** Nombre de producto comparable: sin tildes, mayúsculas, signos ni espacios dobles. */
export function normalizarNombreProducto(s: string): string {
  return normalizarClave(s);
}

/** SKU del ERP que se escribe en Shopify: MOU-001-M, o MOU-001 si el producto tiene una sola talla. */
export function skuErp(p: { imagenUrl: string | null; talla: string; unicaTalla: boolean }): string | null {
  const m = p.imagenUrl?.match(/\/([A-Za-z0-9_-]+)\.[a-z0-9]+$/);
  if (!m) return null;
  const base = m[1].toUpperCase();
  return p.unicaTalla ? base : `${base}-${p.talla}`;
}

export const confirmarVinculosSchema = z.object({
  pares: z.array(vincularShopifySchema).min(1).max(1000),
});
export type ConfirmarVinculosInput = z.infer<typeof confirmarVinculosSchema>;

export const escribirSkusSchema = z.object({
  vinculoIds: z.array(z.string().uuid()).min(1).max(1000),
});
export type EscribirSkusInput = z.infer<typeof escribirSkusSchema>;

/** Por qué no se publica el stock de un producto vinculado. */
export const MOTIVO_SALTO_STOCK = ["sin_receta", "insumos_sin_cargar"] as const;
export type MotivoSaltoStock = (typeof MOTIVO_SALTO_STOCK)[number];
export const MOTIVO_SALTO_STOCK_ETIQUETA: Record<MotivoSaltoStock, string> = {
  sin_receta: "Sin receta",
  insumos_sin_cargar: "Insumos sin cargar",
};
