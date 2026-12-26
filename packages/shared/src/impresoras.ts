import { z } from "zod";

/**
 * Impresoras de la tienda (Recepción, Producción…). Cada una se registra con
 * su nombre y lo que imprime; el equipo que la tiene conectada toma sus
 * trabajos de la cola del servidor.
 */

/** comanda: lo que hay que armar. ticket: la venta con precios y pagos. */
export const DOCUMENTO_IMPRESORA = ["comanda", "ticket"] as const;
export type DocumentoImpresora = (typeof DOCUMENTO_IMPRESORA)[number];

export const ETIQUETA_DOCUMENTO: Record<DocumentoImpresora, string> = {
  comanda: "Comanda (para armar)",
  ticket: "Ticket de venta (con precios)",
};

/** Roles que ven, conectan y usan las impresoras. Registrarlas es solo del admin. */
export const ROLES_IMPRESORA = ["admin", "vendedora", "produccion", "recepcion"] as const;

const base = z.object({
  nombre: z.string().trim().min(2, "Escribe el nombre de la impresora").max(40, "El nombre es muy largo (máximo 40)"),
  documento: z.enum(DOCUMENTO_IMPRESORA),
  ancho: z.union([z.literal(58), z.literal(80)]),
  copias: z.number().int().min(1).max(3),
  /** Imprime sola cada venta nueva. */
  automatica: z.boolean(),
  sinTildes: z.boolean(),
});

export const impresoraInputSchema = base.extend({
  documento: base.shape.documento.default("comanda"),
  ancho: base.shape.ancho.default(80),
  copias: base.shape.copias.default(1),
  automatica: base.shape.automatica.default(true),
  sinTildes: base.shape.sinTildes.default(false),
});
export type ImpresoraInput = z.infer<typeof impresoraInputSchema>;

export const impresoraCambiosSchema = base.extend({ activo: z.boolean() }).partial();
export type ImpresoraCambios = z.infer<typeof impresoraCambiosSchema>;

export const tomarTrabajosSchema = z.object({
  impresoraIds: z.array(z.string().uuid()).min(1).max(10),
  /** Quién y desde qué equipo, para mostrarlo en la pantalla de impresoras. */
  equipo: z.string().trim().max(80).default(""),
});
export type TomarTrabajosInput = z.infer<typeof tomarTrabajosSchema>;

export const resultadoTrabajoSchema = z.object({
  ok: z.boolean(),
  error: z.string().trim().max(300).optional(),
});

export const imprimirPedidoSchema = z.object({
  impresoraIds: z.array(z.string().uuid()).min(1).max(10),
});
