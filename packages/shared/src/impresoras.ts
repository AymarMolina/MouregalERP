import { z } from "zod";
import { INSUMO_CATEGORIA, type InsumoCategoria } from "./enums";

/**
 * Impresoras de la tienda (Recepción, Producción…). Cada una se registra con
 * su nombre y lo que imprime; el equipo que la tiene conectada toma sus
 * trabajos de la cola del servidor.
 */

/**
 * Un papel por área. Una impresora puede sacar varios.
 * - comanda: el arreglo completo, para armarlo y pegarlo al ramo (al vender).
 * - almacen: solo los insumos de sus categorías, para sacarlos (al vender; si
 *   el pedido no lleva ninguno, no sale).
 * - despacho: dirección, vehículo y hora, para pedir el carro o la moto (cuando
 *   Producción lo deja listo).
 * - ticket: la venta con precios y pagos (al vender).
 */
export const DOCUMENTO_IMPRESORA = ["comanda", "almacen", "despacho", "ticket"] as const;
export type DocumentoImpresora = (typeof DOCUMENTO_IMPRESORA)[number];

export const ETIQUETA_DOCUMENTO: Record<DocumentoImpresora, string> = {
  comanda: "Comanda de Producción",
  almacen: "Lista de Almacén",
  despacho: "Hoja de despacho",
  ticket: "Ticket de venta",
};

export const DETALLE_DOCUMENTO: Record<DocumentoImpresora, string> = {
  comanda: "El arreglo completo, para armarlo. Sale al vender.",
  almacen: "Solo lo que hay que sacar para el pedido. Sale al vender, si lleva algo.",
  despacho: "Dirección, moto o carro y hora, para pedir el inDrive. Sale cuando el arreglo está listo.",
  ticket: "La venta con precios y pagos, para el cliente. Sale al vender.",
};

/** Lo que Almacén saca si no se elige otra cosa: chocolates, cajas, bolsas, peluches… */
export const CATEGORIAS_ALMACEN: InsumoCategoria[] = ["accesorio", "peluche"];

export const ETIQUETA_CATEGORIA_INSUMO: Record<InsumoCategoria, string> = {
  flor: "Flores",
  follaje: "Follaje",
  papel: "Papeles",
  accesorio: "Accesorios (chocolates, cajas, cintas…)",
  relleno: "Bases y rellenos",
  peluche: "Peluches",
};

/** Roles que ven, conectan y usan las impresoras. Registrarlas es solo del admin. */
export const ROLES_IMPRESORA = ["admin", "vendedora", "produccion", "recepcion", "almacen"] as const;

const base = z.object({
  nombre: z.string().trim().min(2, "Escribe el nombre de la impresora").max(40, "El nombre es muy largo (máximo 40)"),
  documentos: z.array(z.enum(DOCUMENTO_IMPRESORA)).min(1, "Elige al menos un papel").max(DOCUMENTO_IMPRESORA.length),
  /** Lo que sale en la lista de Almacén. */
  categorias: z.array(z.enum(INSUMO_CATEGORIA)).min(1, "Elige qué saca Almacén").max(INSUMO_CATEGORIA.length),
  ancho: z.union([z.literal(58), z.literal(80)]),
  copias: z.number().int().min(1).max(3),
  /** Imprime sola cada venta nueva. */
  automatica: z.boolean(),
  sinTildes: z.boolean(),
});

export const impresoraInputSchema = base.extend({
  documentos: base.shape.documentos.default(["comanda"]),
  categorias: base.shape.categorias.default(CATEGORIAS_ALMACEN),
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
