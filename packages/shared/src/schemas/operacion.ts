import { z } from "zod";
import { CATEGORIA_GASTO, ESTADO_OC, FORMATO_IDENTIDAD, METODO_PAGO, TIPO_IDENTIDAD, TIPO_PAGO, type TipoIdentidad } from "../enums";

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha en formato AAAA-MM-DD");
const positivo = z.coerce.number().finite().positive();

// ---------- Pagos (5.11) ----------

const parteManual = z.object({
  metodo: z.enum(METODO_PAGO).refine((m) => m !== "link" && m !== "shopify", {
    message: "Los pagos por link o Shopify se confirman, no se registran a mano",
  }),
  monto: positivo,
  referenciaExterna: z.string().trim().max(200).optional(),
});
/** Opcional: si no llega, el API lo deduce (adelanto si aún no se pagó nada, si no saldo). */
const tipoManual = z.enum(TIPO_PAGO).optional();

/**
 * Registro manual de un pago ya cobrado (Yape, Plin, efectivo, transferencia...).
 * Un método (`metodo` + `monto`) o varios a la vez (`partes`: 10 en efectivo y 20 por Yape).
 */
export const pagoManualInputSchema = z.union([
  parteManual.extend({ tipo: tipoManual }),
  z.object({ tipo: tipoManual, partes: z.array(parteManual).min(1).max(5) }),
]);
export type PagoManualInput = z.infer<typeof pagoManualInputSchema>;

export const confirmarPagoInputSchema = z.object({
  referenciaExterna: z.string().trim().max(200).optional(),
});
export type ConfirmarPagoInput = z.infer<typeof confirmarPagoInputSchema>;

// ---------- Compras (5.9, 5.10) ----------

const proveedorBase = z.object({
  nombre: z.string().trim().min(1),
  tipoIdentidad: z.enum(TIPO_IDENTIDAD),
  numIdentidad: z.string().trim().min(1),
  telefono: z.string().trim().optional(),
  activo: z.boolean().optional(),
});

/** El número se valida contra el formato del tipo (si llegan los dos). */
const validarIdentidad = (
  p: { tipoIdentidad?: TipoIdentidad; numIdentidad?: string },
  ctx: z.RefinementCtx,
) => {
  if (!p.tipoIdentidad || p.numIdentidad === undefined) return;
  const f = FORMATO_IDENTIDAD[p.tipoIdentidad];
  if (!f.regex.test(p.numIdentidad)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["numIdentidad"], message: f.mensaje });
  }
};

export const proveedorInputSchema = proveedorBase.superRefine(validarIdentidad);
/** Edición parcial: si cambia el número o el tipo, deben venir los dos. */
export const proveedorUpdateSchema = proveedorBase
  .partial()
  .refine((p) => (p.tipoIdentidad === undefined) === (p.numIdentidad === undefined), {
    message: "Envía el tipo y el número de identidad juntos",
    path: ["numIdentidad"],
  })
  .superRefine(validarIdentidad);
export type ProveedorInput = z.infer<typeof proveedorInputSchema>;

export const ordenCompraLineaInputSchema = z.object({
  insumoId: z.string().uuid(),
  paquetes: positivo,
  unidadesPorPaquete: positivo,
  /** Costo total de la línea (todos los paquetes). */
  costoTotal: z.coerce.number().finite().nonnegative(),
});
export type OrdenCompraLineaInput = z.infer<typeof ordenCompraLineaInputSchema>;

export const ordenCompraInputSchema = z.object({
  proveedorId: z.string().uuid(),
  fecha: fecha.optional(),
  nota: z.string().trim().optional(),
  lineas: z.array(ordenCompraLineaInputSchema).min(1),
});
export type OrdenCompraInput = z.infer<typeof ordenCompraInputSchema>;

export const ordenCompraUpdateSchema = z.object({
  estado: z.enum(ESTADO_OC).optional(),
  nota: z.string().trim().optional(),
  /** Solo se pueden reemplazar las líneas mientras la orden está en borrador. */
  lineas: z.array(ordenCompraLineaInputSchema).min(1).optional(),
});
export type OrdenCompraUpdate = z.infer<typeof ordenCompraUpdateSchema>;

export const recepcionInputSchema = z.object({
  lineas: z
    .array(
      z.object({
        lineaId: z.string().uuid(),
        paquetes: positivo,
        unidadesPorPaquete: positivo,
        costoTotal: z.coerce.number().finite().nonnegative(),
      }),
    )
    .min(1),
  nota: z.string().trim().optional(),
});
export type RecepcionInput = z.infer<typeof recepcionInputSchema>;

// ---------- Reportes ----------

export const rangoFechasSchema = z
  .object({ desde: fecha, hasta: fecha })
  .refine((r) => r.desde <= r.hasta, { message: "'desde' debe ser anterior o igual a 'hasta'" });
export type RangoFechas = z.infer<typeof rangoFechasSchema>;

/**
 * Gasto operativo (luz, agua, sueldos…). Llega como multipart junto a la foto
 * opcional del comprobante, así que los números vienen como texto.
 */
export const gastoInputSchema = z.object({
  categoria: z.enum(CATEGORIA_GASTO),
  monto: z.coerce.number().positive("El monto debe ser mayor que 0").max(1_000_000),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida"),
  /** Mes al que corresponde (AAAA-MM): el recibo de luz de octubre se paga en noviembre. */
  periodo: z.string().regex(/^\d{4}-\d{2}$/, "Mes inválido"),
  descripcion: z.string().trim().max(300).optional(),
  /** A quién se le pagó (la persona en sueldos, la empresa en servicios). */
  beneficiario: z.string().trim().max(120).optional(),
  metodo: z.string().trim().max(40).optional(),
});
export type GastoInput = z.infer<typeof gastoInputSchema>;
