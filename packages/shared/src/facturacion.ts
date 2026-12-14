import { z } from "zod";

/**
 * Facturación electrónica (Nubefact, API JSON). Reglas puras: cálculo del IGV
 * con precios que ya lo incluyen, reglas del cliente (VARIOS, DNI desde
 * S/ 700, RUC para factura) y validación del RUC.
 */

export const TIPO_COMPROBANTE = ["boleta", "factura", "nota_credito"] as const;
export type TipoComprobante = (typeof TIPO_COMPROBANTE)[number];

/** Código de Nubefact `tipo_de_comprobante`. */
export const CODIGO_TIPO_COMPROBANTE: Record<TipoComprobante, 1 | 2 | 3> = { factura: 1, boleta: 2, nota_credito: 3 };

export const ETIQUETA_TIPO_COMPROBANTE: Record<TipoComprobante, string> = {
  boleta: "Boleta",
  factura: "Factura",
  nota_credito: "Nota de crédito",
};

/**
 * - pendiente: el número está reservado y aún no se envió (o falló la red).
 * - enviado: Nubefact lo recibió; SUNAT aún no lo confirma (las boletas van en el resumen diario).
 * - aceptado: SUNAT lo aceptó.
 * - rechazado: SUNAT lo rechazó (ver el mensaje).
 * - error: Nubefact no lo aceptó por un dato; se corrige y se reintenta con el mismo número.
 * - anulado: tiene una nota de crédito que lo anula.
 */
export const ESTADO_COMPROBANTE = ["pendiente", "enviado", "aceptado", "rechazado", "error", "anulado"] as const;
export type EstadoComprobante = (typeof ESTADO_COMPROBANTE)[number];

export const ETIQUETA_ESTADO_COMPROBANTE: Record<EstadoComprobante, string> = {
  pendiente: "Pendiente",
  enviado: "Enviado, falta SUNAT",
  aceptado: "Aceptado",
  rechazado: "Rechazado",
  error: "Con error",
  anulado: "Anulado",
};

/** De dónde sale el comprobante. */
export const ORIGEN_COMPROBANTE = ["pedido", "club_pago", "ramo"] as const;
export type OrigenComprobante = (typeof ORIGEN_COMPROBANTE)[number];

export const TIPO_DOC_CLIENTE = ["ninguno", "dni", "ruc", "ce", "pasaporte"] as const;
export type TipoDocCliente = (typeof TIPO_DOC_CLIENTE)[number];

/** Código de Nubefact `cliente_tipo_de_documento`. */
export const CODIGO_DOC_CLIENTE: Record<TipoDocCliente, string> = { ninguno: "-", dni: "1", ruc: "6", ce: "4", pasaporte: "7" };

export const ETIQUETA_DOC_CLIENTE: Record<TipoDocCliente, string> = {
  ninguno: "Sin documento",
  dni: "DNI",
  ruc: "RUC",
  ce: "Carné de extranjería",
  pasaporte: "Pasaporte",
};

/** SUNAT: una boleta de más de S/ 700 debe identificar al cliente. */
export const MONTO_BOLETA_CON_DOCUMENTO = 700;
export const PORCENTAJE_IGV = 18;
export const FORMATO_PDF = ["A4", "TICKET"] as const;
export type FormatoPdf = (typeof FORMATO_PDF)[number];

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const r10 = (n: number) => Math.round(n * 1e10) / 1e10;

// ---------- RUC ----------

/** RUC: 11 dígitos, prefijo 10, 15, 16, 17 o 20, y dígito verificador (módulo 11). */
export function esRucValido(ruc: string | null | undefined): boolean {
  if (!ruc || !/^(10|15|16|17|20)\d{9}$/.test(ruc)) return false;
  const factores = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = factores.reduce((acc, f, i) => acc + f * Number(ruc[i]), 0);
  const resto = 11 - (suma % 11);
  const dv = resto === 10 ? 0 : resto === 11 ? 1 : resto;
  return dv === Number(ruc[10]);
}

/** Primer RUC válido que aparezca en un texto (nota del pedido, atributos). */
export function detectarRuc(texto: string | null | undefined): string | null {
  for (const m of (texto ?? "").matchAll(/(?<!\d)((?:10|15|16|17|20)\d{9})(?!\d)/g)) {
    if (esRucValido(m[1])) return m[1];
  }
  return null;
}

// ---------- Cliente ----------

export const clienteComprobanteSchema = z.object({
  tipoDoc: z.enum(TIPO_DOC_CLIENTE).default("ninguno"),
  numero: z.string().trim().max(15).optional().default(""),
  denominacion: z.string().trim().max(100).optional().default(""),
  direccion: z.string().trim().max(100).optional().default(""),
  email: z.string().trim().email("El correo no es válido").max(250).optional().or(z.literal("")),
});
export type ClienteComprobante = z.input<typeof clienteComprobanteSchema>;

export interface ClienteNubefact {
  cliente_tipo_de_documento: string;
  cliente_numero_de_documento: string;
  cliente_denominacion: string;
  cliente_direccion: string;
  cliente_email: string;
}

/**
 * Reglas del cliente:
 * - Factura: solo con RUC válido, razón social y dirección.
 * - Boleta: sin documento va con el nombre que dé el cliente (o "VARIOS" si no
 *   da ninguno), salvo que el total pase de S/ 700:
 *   entonces se exige el documento (DNI, CE, pasaporte o RUC) y el nombre.
 */
export function clienteParaComprobante(
  tipo: "boleta" | "factura",
  entrada: ClienteComprobante,
  total: number,
): { ok: true; cliente: ClienteNubefact } | { ok: false; motivo: string } {
  const c = clienteComprobanteSchema.parse(entrada);
  const numero = c.numero.replace(/\s+/g, "");
  const email = c.email || "";
  if (tipo === "factura") {
    if (c.tipoDoc !== "ruc") return { ok: false, motivo: "La factura necesita el RUC del cliente" };
    if (!esRucValido(numero)) return { ok: false, motivo: `El RUC ${numero || "(vacío)"} no es válido` };
    if (!c.denominacion) return { ok: false, motivo: "Falta la razón social" };
    if (!c.direccion) return { ok: false, motivo: "Falta la dirección fiscal" };
    return { ok: true, cliente: cliente("ruc", numero, c.denominacion, c.direccion, email) };
  }
  if (c.tipoDoc === "ninguno" || !numero) {
    if (total > MONTO_BOLETA_CON_DOCUMENTO)
      return { ok: false, motivo: `Una boleta de más de S/ ${MONTO_BOLETA_CON_DOCUMENTO} necesita el DNI del cliente` };
    return { ok: true, cliente: cliente("ninguno", "-", c.denominacion || "VARIOS", c.direccion, email) };
  }
  if (c.tipoDoc === "dni" && !/^\d{8}$/.test(numero)) return { ok: false, motivo: "El DNI tiene 8 dígitos" };
  if (c.tipoDoc === "ruc" && !esRucValido(numero)) return { ok: false, motivo: `El RUC ${numero} no es válido` };
  if ((c.tipoDoc === "ce" || c.tipoDoc === "pasaporte") && !/^[A-Za-z0-9]{6,12}$/.test(numero))
    return { ok: false, motivo: "El número de documento no es válido" };
  if (!c.denominacion) return { ok: false, motivo: "Falta el nombre del cliente" };
  return { ok: true, cliente: cliente(c.tipoDoc, numero, c.denominacion, c.direccion, email) };
}

function cliente(tipo: TipoDocCliente, numero: string, denominacion: string, direccion: string, email: string): ClienteNubefact {
  return {
    cliente_tipo_de_documento: CODIGO_DOC_CLIENTE[tipo],
    cliente_numero_de_documento: numero,
    cliente_denominacion: denominacion.slice(0, 100),
    cliente_direccion: direccion.slice(0, 100),
    cliente_email: email,
  };
}

// ---------- Ítems y totales ----------

export interface LineaVenta {
  descripcion: string;
  codigo?: string | null;
  /** NIU producto, ZZ servicio (el delivery). */
  unidad: "NIU" | "ZZ";
  cantidad: number;
  /** Precio unitario con IGV, como lo cobra el ERP. */
  precioUnitario: number;
  /** Importe de la línea con IGV si no es exactamente precio × cantidad (subtotal guardado). */
  importe?: number;
  /** El descuento del pedido se reparte entre las líneas que lo admiten (no el envío). */
  admiteDescuento?: boolean;
}

export interface ItemNubefact {
  unidad_de_medida: string;
  codigo: string;
  descripcion: string;
  cantidad: number;
  valor_unitario: number;
  precio_unitario: number;
  descuento: number | "";
  subtotal: number;
  tipo_de_igv: 1;
  igv: number;
  total: number;
  anticipo_regularizacion: false;
}

export interface TotalesNubefact {
  total_gravada: number;
  total_igv: number;
  total_descuento: number | "";
  total: number;
}

/**
 * Arma los ítems con precios que ya incluyen el IGV (18 %), gravados:
 * - valor_unitario = precio / 1.18 (10 decimales);
 * - cada línea parte de su total con IGV ya redondeado: subtotal = total / 1.18
 *   a 2 decimales e igv = total − subtotal, así la suma cuadra al céntimo;
 * - el descuento (con IGV) se reparte entre las líneas que lo admiten,
 *   proporcional a su importe, y la última se lleva el resto; en cada línea
 *   va sin IGV en `descuento` (manual Nubefact: se aplica antes de impuestos);
 * - si se da `totalCobrado` y difiere por redondeo (hasta S/ 0.10), la
 *   diferencia se ajusta en la última línea. Más que eso es un error.
 */
export function armarItems(
  lineas: LineaVenta[],
  opciones: { descuento?: number; totalCobrado?: number } = {},
): { items: ItemNubefact[]; totales: TotalesNubefact } {
  if (!lineas.length) throw new Error("El comprobante no tiene líneas");
  const factor = 1 + PORCENTAJE_IGV / 100;
  const filas = lineas.map((l) => {
    const bruto = r2(l.importe ?? l.precioUnitario * l.cantidad);
    return { ...l, bruto, precioUnitario: l.cantidad > 0 ? r10(bruto / l.cantidad) : 0 };
  });
  if (filas.some((f) => f.cantidad <= 0 || f.precioUnitario < 0)) throw new Error("Hay una línea con cantidad o precio no válido");

  let descuento = r2(opciones.descuento ?? 0);
  if (opciones.totalCobrado !== undefined) {
    const dif = r2(opciones.totalCobrado - r2(filas.reduce((a, f) => a + f.bruto, 0) - descuento));
    if (Math.abs(dif) > 0.1)
      throw new Error(`Las líneas suman distinto del total cobrado (diferencia S/ ${dif.toFixed(2)})`);
    if (dif < 0) descuento = r2(descuento - dif);
    else if (dif > 0) {
      const ultima = filas[filas.length - 1];
      ultima.bruto = r2(ultima.bruto + dif);
      ultima.precioUnitario = r10(ultima.bruto / ultima.cantidad);
    }
  }

  // Reparto del descuento: proporcional, el resto a la última línea que lo admite.
  const conDescuento = filas.map((f, i) => ({ f, i })).filter(({ f }) => f.admiteDescuento !== false && f.bruto > 0);
  const baseDescuento = conDescuento.reduce((a, { f }) => a + f.bruto, 0);
  const descPorLinea = filas.map(() => 0);
  if (descuento > 0) {
    if (descuento > baseDescuento + 0.001) throw new Error("El descuento es mayor que lo vendido");
    let repartido = 0;
    conDescuento.forEach(({ f, i }, k) => {
      const d = k === conDescuento.length - 1 ? r2(descuento - repartido) : r2((descuento * f.bruto) / baseDescuento);
      descPorLinea[i] = d;
      repartido = r2(repartido + d);
    });
  }

  const items = filas.map((f, i): ItemNubefact => {
    const neto = r2(f.bruto - descPorLinea[i]);
    const subtotal = r2(neto / factor);
    const valorUnitario = r10(f.precioUnitario / factor);
    const descuentoSinIgv = descPorLinea[i] > 0 ? r2(r2(valorUnitario * f.cantidad) - subtotal) : 0;
    return {
      unidad_de_medida: f.unidad,
      codigo: (f.codigo ?? "").slice(0, 250),
      descripcion: f.descripcion.slice(0, 250),
      cantidad: f.cantidad,
      valor_unitario: valorUnitario,
      precio_unitario: f.precioUnitario,
      descuento: descuentoSinIgv > 0 ? descuentoSinIgv : "",
      subtotal,
      tipo_de_igv: 1,
      igv: r2(neto - subtotal),
      total: neto,
      anticipo_regularizacion: false,
    };
  });

  const totalDescuento = r2(items.reduce((a, it) => a + (it.descuento || 0), 0));
  return {
    items,
    totales: {
      total_gravada: r2(items.reduce((a, it) => a + it.subtotal, 0)),
      total_igv: r2(items.reduce((a, it) => a + it.igv, 0)),
      total_descuento: totalDescuento > 0 ? totalDescuento : "",
      total: r2(items.reduce((a, it) => a + it.total, 0)),
    },
  };
}

/** "21-05-2026" para Nubefact, con la fecha de Lima. */
export function fechaNubefact(fecha: Date = new Date()): string {
  const [a, m, d] = fecha.toLocaleDateString("en-CA", { timeZone: "America/Lima" }).split("-");
  return `${d}-${m}-${a}`;
}

// ---------- Entradas del API ----------

export const emitirComprobanteSchema = z.object({
  tipo: z.enum(["boleta", "factura"]).default("boleta"),
  cliente: clienteComprobanteSchema.default({}),
});
export type EmitirComprobanteInput = z.input<typeof emitirComprobanteSchema>;

export const notaCreditoSchema = z.object({
  motivo: z.string().trim().min(3, "Escribe el motivo").max(100),
});

const serie = (letra: "B" | "F") =>
  z
    .string()
    .trim()
    .toUpperCase()
    .regex(new RegExp(`^${letra}[A-Z0-9]{3}$`), `La serie tiene 4 caracteres y empieza con ${letra} (p. ej. ${letra}001)`);
const siguiente = z.coerce.number().int().min(1).max(99999999);

export const configFacturacionSchema = z.object({
  serieBoleta: serie("B"),
  serieFactura: serie("F"),
  siguienteBoleta: siguiente,
  siguienteFactura: siguiente,
  siguienteNotaBoleta: siguiente,
  siguienteNotaFactura: siguiente,
  rucEmisor: z.string().trim().max(11).optional().or(z.literal("")),
  enviarSunat: z.boolean(),
  enviarEmail: z.boolean(),
  formatoPdf: z.enum(FORMATO_PDF),
  emitirShopify: z.boolean(),
  notaCreditoAlCancelar: z.boolean(),
});
export type ConfigFacturacionInput = z.infer<typeof configFacturacionSchema>;
