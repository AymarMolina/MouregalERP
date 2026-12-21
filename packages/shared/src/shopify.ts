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
  // "_fecha_iso": el tema en vivo manda la fecha legible ("jueves 24 de diciembre") y aparte la ISO.
  fecha: ["fecha iso", "fecha de entrega", "fecha entrega", "fecha", "dia de entrega", "delivery date", "fecha de envio"],
  horario: ["horario", "horario de entrega", "hora de entrega", "hora", "rango horario", "delivery time"],
  dedicatoria: ["dedicatoria", "mensaje", "mensaje de la tarjeta", "texto de la tarjeta", "tarjeta"],
  recibe: ["quien recibe", "recibe", "nombre de quien recibe", "destinatario", "nombre del destinatario", "para"],
  /** Quién envía ("De"): va al final de la dedicatoria. */
  de: ["de", "de parte de", "remitente", "quien envia"],
  telefonoRecibe: [
    "telefono de quien recibe",
    "telefono quien recibe",
    "telefono recibe",
    "celular de quien recibe",
    "telefono del destinatario",
    "celular del destinatario",
  ],
  distrito: ["distrito", "distrito de entrega"],
  /** "Tipo de entrega = Recojo en tienda" (atributo del carrito). */
  tipoEntrega: ["tipo de entrega", "metodo de entrega", "modalidad de entrega"],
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
    const valores = fuentes
      .filter((p) => claves.includes(normalizarClave(p.name)))
      .map((p) => (p.value === null || p.value === undefined ? "" : String(p.value).trim()))
      .filter(Boolean);
    // La fecha: gana la primera que se entienda (la legible puede venir sin año).
    const elegido = dato === "fecha" ? (valores.find((v) => parsearFechaEntrega(v)) ?? valores[0]) : valores[0];
    if (elegido) r[dato] = elegido;
  }
  return r;
}

/** Dedicatoria con quién envía al final: "Feliz Navidad — De: Juan". */
export function dedicatoriaConRemitente(
  dedicatoria: string | null | undefined,
  de: string | null | undefined,
): string | null {
  const d = dedicatoria?.trim() || "";
  const r = de?.trim() || "";
  if (!r) return d || null;
  if (normalizarClave(d).includes(normalizarClave(`de ${r}`))) return d;
  return d ? `${d} — De: ${r}` : `De: ${r}`;
}

/** "Recojo en tienda", "Recoger en tienda", "Retiro en tienda", "Pickup": el cliente pasa a recoger. */
export function esRecojoEnTienda(texto: string | null | undefined): boolean {
  const t = normalizarClave(texto ?? "");
  if (!t || esTextoProvincia(t)) return false;
  return /\b(recojo|recoger|recoge|retiro|retirar|pickup|pick up)\b/.test(t);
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
  // Envío calculado en el checkout (opcionales: si no vienen, no se tocan).
  tiposPerecibles: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
  envioGratisDesde: z.coerce.number().min(0).max(100000).nullable().optional(),
  tarifaShalom: z.coerce.number().min(0).max(10000).optional(),
  tarifaFueraCobertura: z.boolean().optional(),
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

// ---------- Envío calculado en el checkout (Carrier Service) ----------

/** Tipos de producto de Shopify que no viajan a provincia (se marchitan). */
export const TIPOS_PERECIBLES_DEFECTO = ["Ramo", "Buchón", "Arreglo", "Box de regalo"];

/** Códigos de las tarifas que devuelve el ERP (`service_code`). */
export const CODIGO_TARIFA = {
  lima: "MOUREGAL_LIMA",
  shalom: "MOUREGAL_SHALOM",
  fuera: "MOUREGAL_FUERA_COBERTURA",
} as const;

export const NOMBRE_TARIFA_SHALOM = "Agencia Shalom – flete se paga en destino";
export const NOMBRE_TARIFA_FUERA = "Fuera de cobertura – coordina por WhatsApp";

export interface ConfigTarifas {
  tiposPerecibles: string[];
  /** Soles; null = sin envío gratis. */
  envioGratisDesde: number | null;
  tarifaShalom: number;
  /** Lima fuera del tarifario: true = tarifa "coordina por WhatsApp" (S/ 0); false = sin tarifa. */
  tarifaFueraCobertura: boolean;
}

/** Lo que Shopify manda al callback del Carrier Service (`rate`). */
export interface DestinoTarifa {
  country?: string | null;
  province?: string | null;
  city?: string | null;
  address1?: string | null;
  address2?: string | null;
  postal_code?: string | null;
}

export interface ItemTarifa {
  name?: string | null;
  sku?: string | null;
  quantity?: number | null;
  /** Céntimos. */
  price?: number | string | null;
  properties?: Record<string, unknown> | PropiedadShopify[] | null;
  product_id?: number | string | null;
  variant_id?: number | string | null;
}

export interface SolicitudTarifa {
  rate?: {
    destination?: DestinoTarifa | null;
    items?: ItemTarifa[] | null;
    currency?: string | null;
  } | null;
}

export interface TarifaShopify {
  service_name: string;
  service_code: string;
  /** Céntimos, como texto. */
  total_price: string;
  currency: string;
  description?: string;
}

/** Las propiedades llegan como objeto en el Carrier Service y como lista en los pedidos. */
export function propiedadesComoLista(p: ItemTarifa["properties"]): PropiedadShopify[] {
  if (!p) return [];
  if (Array.isArray(p)) return p;
  return Object.entries(p).map(([name, value]) => ({
    name,
    value: value === null || value === undefined ? null : typeof value === "number" ? value : String(value),
  }));
}

/** "Provincia (agencia Shalom)" o similar: el cliente eligió envío por agencia. */
export function esTextoProvincia(texto: string | null | undefined): boolean {
  const t = normalizarClave(texto ?? "");
  return /\bprovincia\b/.test(t) || /\bshalom\b/.test(t);
}

/** Departamento de Lima o Callao (nombre o código de Shopify: LIM, LMA, CAL). */
export function esProvinciaLimaCallao(province: string | null | undefined): boolean {
  const t = normalizarClave(province ?? "");
  if (!t) return false;
  if (["lim", "lma", "cal"].includes(t)) return true;
  return /\blima\b/.test(t) || /\bcallao\b/.test(t);
}

/** Nombres que también son la ciudad o la región: solo cuentan si nada más calza. */
const DISTRITOS_GENERICOS = ["lima", "callao", "cercado de lima", "lima cercado"];

/**
 * Distrito dentro de un texto libre ("Av. Larco 123, Miraflores"): primero por
 * partes separadas por coma o barra; si no, el nombre más largo contenido como
 * palabras completas (sin los genéricos, para no confundir "Av. Lima" con Lima).
 */
export function buscarDistritoEnTexto<T extends { nombre: string }>(texto: string | null | undefined, distritos: T[]): T | null {
  const exacto = buscarDistrito(texto, distritos);
  if (exacto) return exacto;
  const t = ` ${normalizarClave(texto ?? "")} `;
  if (!t.trim()) return null;
  let mejor: T | null = null;
  for (const d of distritos) {
    const n = normalizarClave(d.nombre);
    if (!n || DISTRITOS_GENERICOS.includes(n)) continue;
    if (t.includes(` ${n} `) && (!mejor || n.length > normalizarClave(mejor.nombre).length)) mejor = d;
  }
  return mejor;
}

export type ZonaEnvio = "lima" | "provincia" | "extranjero" | "desconocido";

export interface DestinoDetectado<T> {
  zona: ZonaEnvio;
  distrito: T | null;
  /** De dónde salió el distrito: propiedad, ciudad, direccion2, direccion1. */
  fuente: "propiedad" | "ciudad" | "direccion2" | "direccion1" | null;
  /** Lo que dijo la propiedad "Distrito" del tema, tal cual. */
  propiedadDistrito: string | null;
}

/**
 * Zona y distrito del destino: la propiedad "Distrito" del tema manda; si no,
 * se busca en ciudad, dirección 2 y dirección 1. La provincia de Shopify decide
 * si es Lima/Callao o provincia.
 */
export function detectarDestino<T extends { nombre: string }>(
  destino: DestinoTarifa | null | undefined,
  items: ItemTarifa[],
  distritos: T[],
): DestinoDetectado<T> {
  const datos = extraerDatosEntrega(items.map((i) => ({ properties: propiedadesComoLista(i.properties) })));
  const prop = datos.distrito ?? null;
  const vacio = { distrito: null, fuente: null, propiedadDistrito: prop };
  if (prop && esTextoProvincia(prop)) return { zona: "provincia", ...vacio };
  const pais = (destino?.country ?? "").trim().toUpperCase();
  if (pais && pais !== "PE" && pais !== "PER" && normalizarClave(pais) !== "peru") return { zona: "extranjero", ...vacio };
  const provincia = destino?.province ?? "";
  if (provincia.trim() && !esProvinciaLimaCallao(provincia)) return { zona: "provincia", ...vacio };

  const ciudad = destino?.city ?? "";
  const ciudadGenerica = DISTRITOS_GENERICOS.includes(normalizarClave(ciudad));
  // Si el tema mandó el distrito, manda solo él (no se adivina por la dirección).
  const intentos: [DestinoDetectado<T>["fuente"], string | null | undefined][] = prop
    ? [["propiedad", prop]]
    : [
    ...(ciudadGenerica ? [] : ([["ciudad", ciudad]] as [DestinoDetectado<T>["fuente"], string][])),
    ["direccion2", destino?.address2],
    ["direccion1", destino?.address1],
    ...(ciudadGenerica ? ([["ciudad", ciudad]] as [DestinoDetectado<T>["fuente"], string][]) : []),
  ];
  for (const [fuente, texto] of intentos) {
    const d = fuente === "propiedad" || fuente === "ciudad" ? buscarDistrito(texto, distritos) : buscarDistritoEnTexto(texto, distritos);
    if (d) return { zona: "lima", distrito: d, fuente, propiedadDistrito: prop };
  }
  return { zona: provincia.trim() ? "lima" : "desconocido", ...vacio };
}

/**
 * ¿Se marchita? Si se conoce el tipo de producto de Shopify, manda la lista de
 * tipos perecibles; si no, se busca el tipo en el nombre del producto.
 */
export function esPerecible(nombre: string | null | undefined, tipoProducto: string | null | undefined, tipos: string[]): boolean {
  const lista = tipos.map(normalizarClave).filter(Boolean);
  const tipo = normalizarClave(tipoProducto ?? "");
  if (tipo) return lista.some((t) => tipo === t || ` ${tipo} `.includes(` ${t} `));
  const n = ` ${normalizarClave(nombre ?? "")} `;
  return lista.some((t) => n.includes(` ${t} `));
}

export interface ResultadoTarifas<T> {
  destino: DestinoDetectado<T>;
  /** Nombres de los productos perecibles del carrito. */
  perecibles: string[];
  /** Soles. */
  subtotal: number;
  tarifas: TarifaShopify[];
  /** Por qué no hay tarifas (si no hay). */
  motivo: string | null;
}

const aCentimos = (soles: number) => String(Math.round(soles * 100));

/** Tarifas de envío del checkout según el tarifario del ERP (columna Moto). */
export function calcularTarifasEnvio<T extends { nombre: string; tarifaMoto: number }>(
  solicitud: SolicitudTarifa,
  distritos: T[],
  config: ConfigTarifas,
  tipoDeProducto: (productId: string | null) => string | null = () => null,
): ResultadoTarifas<T> {
  const items = solicitud.rate?.items ?? [];
  const moneda = solicitud.rate?.currency || "PEN";
  const destino = detectarDestino(solicitud.rate?.destination, items, distritos);
  const perecibles = items
    .filter((i) => esPerecible(i.name, tipoDeProducto(idNumericoShopify(i.product_id)), config.tiposPerecibles))
    .map((i) => i.name || "Producto");
  const subtotal = Math.round(items.reduce((a, i) => a + Number(i.price ?? 0) * Math.max(1, Number(i.quantity ?? 1)), 0)) / 100;
  const r = (tarifas: TarifaShopify[], motivo: string | null): ResultadoTarifas<T> => ({ destino, perecibles, subtotal, tarifas, motivo });

  if (destino.zona === "extranjero") return r([], "Destino fuera del Perú");
  if (destino.zona === "provincia") {
    if (perecibles.length) return r([], `Provincia con productos perecibles: ${perecibles.join(", ")}`);
    return r(
      [
        {
          service_name: NOMBRE_TARIFA_SHALOM,
          service_code: CODIGO_TARIFA.shalom,
          total_price: aCentimos(config.tarifaShalom),
          currency: moneda,
          description: "Lo dejamos en la agencia Shalom; el flete se paga al recoger.",
        },
      ],
      null,
    );
  }
  if (destino.distrito) {
    const gratis = config.envioGratisDesde !== null && subtotal >= config.envioGratisDesde;
    const precio = gratis ? 0 : Number(destino.distrito.tarifaMoto);
    return r(
      [
        {
          service_name: `Delivery en Lima – ${destino.distrito.nombre}`,
          service_code: CODIGO_TARIFA.lima,
          total_price: aCentimos(precio),
          currency: moneda,
          ...(gratis ? { description: `Envío gratis desde S/ ${config.envioGratisDesde}` } : {}),
        },
      ],
      null,
    );
  }
  const motivo = destino.propiedadDistrito
    ? `Distrito fuera del tarifario: "${destino.propiedadDistrito}"`
    : "No se reconoce el distrito";
  if (destino.zona === "lima" && config.tarifaFueraCobertura)
    return r(
      [
        {
          service_name: NOMBRE_TARIFA_FUERA,
          service_code: CODIGO_TARIFA.fuera,
          total_price: "0",
          currency: moneda,
          description: "Te escribimos por WhatsApp para coordinar el envío.",
        },
      ],
      motivo,
    );
  return r([], motivo);
}

