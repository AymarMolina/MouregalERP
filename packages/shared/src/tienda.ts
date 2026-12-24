import { z } from "zod";
import { METODOS_COBRO_DIRECTO, type MetodoCobroDirecto } from "./enums";

/**
 * Tienda (2026-12-21): compras de trabajadoras, crédito de clientes (fiado),
 * pago de deudas y reclamos. Reglas puras: el API y la web las comparten.
 */

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Descuento de una trabajadora sobre los productos (no sobre el envío). */
export const DESCUENTO_TRABAJADORA_PCT = 10;

export const MODALIDAD_TRABAJADORA = ["pagado", "deuda"] as const;
export type ModalidadTrabajadora = (typeof MODALIDAD_TRABAJADORA)[number];

export const trabajadoraCompraSchema = z.object({
  usuarioId: z.string().uuid(),
  /** pagado: paga ahora con el descuento · deuda: queda a su nombre y paga después. */
  modalidad: z.enum(MODALIDAD_TRABAJADORA),
});
export type TrabajadoraCompra = z.infer<typeof trabajadoraCompraSchema>;

/** Descuento de trabajadora en soles. */
export function descuentoTrabajadora(subtotalProductos: number): number {
  return r2((subtotalProductos * DESCUENTO_TRABAJADORA_PCT) / 100);
}

/** Crédito de un cliente: lo marca Administración. Límite null = sin tope. */
export const creditoClienteSchema = z.object({
  activo: z.boolean(),
  limite: z.coerce.number().positive("El límite debe ser mayor que 0").max(100000).nullable().default(null),
});
export type CreditoClienteInput = z.infer<typeof creditoClienteSchema>;

/**
 * ¿Se puede dejar este saldo como deuda? Sin crédito activo, no. Con límite,
 * la deuda que ya tiene más este saldo no puede pasarlo.
 */
export function validarCredito(p: {
  activo: boolean;
  limite: number | null;
  deudaActual: number;
  saldoNuevo: number;
}): { ok: true } | { ok: false; motivo: string } {
  if (!p.activo) return { ok: false, motivo: "Este cliente no tiene crédito. Administración lo activa en Clientes." };
  if (p.limite !== null && r2(p.deudaActual + p.saldoNuevo) > p.limite + 0.001) {
    return {
      ok: false,
      motivo: `Supera el límite de crédito (S/ ${p.limite.toFixed(2)}): ya debe S/ ${p.deudaActual.toFixed(2)} y este pedido deja S/ ${p.saldoNuevo.toFixed(2)}.`,
    };
  }
  return { ok: true };
}

/** Una parte del pago de una deuda (como en el cobro: método, monto y n.° de operación). */
export const parteDeudaSchema = z.object({
  metodo: z.enum(METODOS_COBRO_DIRECTO),
  monto: z.coerce.number().positive("Cada monto debe ser mayor que 0"),
  referencia: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : undefined)),
});

export const pagoDeudaSchema = z.object({
  partes: z.array(parteDeudaSchema).min(1).max(5),
});
export type PagoDeudaInput = z.infer<typeof pagoDeudaSchema>;

export interface DeudaPedido {
  pedidoId: string;
  saldo: number;
}
export interface AsignacionDeuda {
  pedidoId: string;
  metodo: MetodoCobroDirecto;
  monto: number;
  referencia?: string;
  /** Posición de la parte del cobro de donde salió (para ligar su foto). */
  parte: number;
}

/**
 * Reparte un pago entre las deudas, de la más antigua a la más nueva (el orden
 * de `deudas`). Cada parte (efectivo, Yape…) se usa en orden y puede cubrir
 * varios pedidos; un pedido puede quedar pagado con varias partes. Lo que
 * sobra no se asigna (`sobrante`): el pago no puede pasar la deuda.
 */
export function repartirPagoDeuda(
  deudas: readonly DeudaPedido[],
  partes: readonly { metodo: MetodoCobroDirecto; monto: number; referencia?: string }[],
): { asignaciones: AsignacionDeuda[]; sobrante: number } {
  const pendientes = deudas.map((d) => ({ ...d, saldo: r2(d.saldo) })).filter((d) => d.saldo > 0);
  const asignaciones: AsignacionDeuda[] = [];
  let i = 0;
  let sobrante = 0;
  for (const [indice, parte] of partes.entries()) {
    let resto = r2(parte.monto);
    while (resto > 0 && i < pendientes.length) {
      const d = pendientes[i];
      const monto = r2(Math.min(resto, d.saldo));
      asignaciones.push({ pedidoId: d.pedidoId, metodo: parte.metodo, monto, referencia: parte.referencia, parte: indice });
      d.saldo = r2(d.saldo - monto);
      resto = r2(resto - monto);
      if (d.saldo <= 0) i++;
    }
    sobrante = r2(sobrante + resto);
  }
  return { asignaciones, sobrante };
}

export const MOTIVO_RECLAMO = [
  { valor: "demora", etiqueta: "Demora en la entrega" },
  { valor: "flor_mal_hecha", etiqueta: "Arreglo mal hecho" },
  { valor: "flor_mal_puesta", etiqueta: "Flor equivocada o mal puesta" },
  { valor: "danado", etiqueta: "Llegó dañado o marchito" },
  { valor: "otro", etiqueta: "Otro" },
] as const;
export type MotivoReclamo = (typeof MOTIVO_RECLAMO)[number]["valor"];
const MOTIVOS = MOTIVO_RECLAMO.map((m) => m.valor) as [MotivoReclamo, ...MotivoReclamo[]];

export const ESTADO_RECLAMO = ["abierto", "rehecho", "cerrado"] as const;
export type EstadoReclamo = (typeof ESTADO_RECLAMO)[number];

export function etiquetaMotivoReclamo(m: string): string {
  return MOTIVO_RECLAMO.find((x) => x.valor === m)?.etiqueta ?? m;
}

export const reclamoInputSchema = z.object({
  motivo: z.enum(MOTIVOS),
  descripcion: z.string().trim().min(3, "Cuenta qué pasó").max(1000),
});
export type ReclamoInput = z.infer<typeof reclamoInputSchema>;

/** Rehacer y reenviar: un pedido de reposición sin costo, para esta fecha y hora. */
export const rehacerReclamoSchema = z.object({
  fechaEntrega: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  horaEntrega: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  nota: z
    .string()
    .trim()
    .max(300)
    .optional()
    .transform((v) => (v ? v : undefined)),
});
export type RehacerReclamoInput = z.infer<typeof rehacerReclamoSchema>;

export const cerrarReclamoSchema = z.object({
  resolucion: z.string().trim().min(3, "Anota cómo se resolvió").max(500),
});
