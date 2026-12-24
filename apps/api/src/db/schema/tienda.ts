import {
  index,
  boolean,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { clientes } from './clientes';
import { pagos } from './pagos';
import { pedidos } from './pedidos';
import { usuarios } from './usuarios';

/**
 * Tienda (2026-12-21): foto del comprobante de un pago, pausas en Producción,
 * reclamos con reposición, crédito de clientes y compras de trabajadoras.
 * Todo en tablas nuevas: no altera las existentes.
 */

/** Foto del comprobante de un pago (captura del Yape, voucher). Archivo en FOTOS_DIR/pagos. */
export const pagoEvidencias = pgTable(
  'pago_evidencias',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pagoId: uuid('pago_id')
      .notNull()
      .references(() => pagos.id),
    archivo: text('archivo').notNull(),
    tipoMime: text('tipo_mime').notNull(),
    subidaPor: uuid('subida_por').references(() => usuarios.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('pago_evidencias_pago_idx').on(t.pagoId)],
);

/** Pausa de un pedido en armado para tomar otro más urgente. Activa = reanudada_at null. */
export const pedidoPausas = pgTable(
  'pedido_pausas',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pedidoId: uuid('pedido_id')
      .notNull()
      .references(() => pedidos.id),
    motivo: text('motivo').notNull(),
    pausadoPor: uuid('pausado_por').references(() => usuarios.id),
    pausadoAt: timestamp('pausado_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    reanudadoPor: uuid('reanudado_por').references(() => usuarios.id),
    reanudadoAt: timestamp('reanudado_at', { withTimezone: true }),
  },
  (t) => [index('pedido_pausas_pedido_idx').on(t.pedidoId)],
);

/**
 * Reclamo de un cliente (demora, flor mal hecha o mal puesta…). Se resuelve
 * rehaciendo el pedido (reposición sin costo) o se cierra solo registrado.
 * estado: abierto | rehecho | cerrado. motivo: ver MOTIVO_RECLAMO en shared.
 */
export const reclamos = pgTable(
  'reclamos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pedidoId: uuid('pedido_id')
      .notNull()
      .references(() => pedidos.id),
    motivo: text('motivo').notNull(),
    descripcion: text('descripcion').notNull(),
    estado: text('estado').notNull().default('abierto'),
    pedidoReposicionId: uuid('pedido_reposicion_id').references(
      () => pedidos.id,
    ),
    resolucion: text('resolucion'),
    registradoPor: uuid('registrado_por').references(() => usuarios.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    resueltoPor: uuid('resuelto_por').references(() => usuarios.id),
    resueltoAt: timestamp('resuelto_at', { withTimezone: true }),
  },
  (t) => [index('reclamos_pedido_idx').on(t.pedidoId)],
);

/** Clientes a los que Administración les permite comprar a crédito (fiado). */
export const clienteCredito = pgTable('cliente_credito', {
  clienteId: uuid('cliente_id')
    .primaryKey()
    .references(() => clientes.id),
  activo: boolean('activo').notNull().default(true),
  /** Tope de deuda en soles; null = sin tope. */
  limite: numeric('limite', { precision: 12, scale: 2 }),
  autorizadoPor: uuid('autorizado_por').references(() => usuarios.id),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Pedido que compró una trabajadora con su descuento. modalidad: pagado (pagó
 * en el momento) | deuda (queda a su nombre y lo paga después).
 */
export const pedidoTrabajadora = pgTable('pedido_trabajadora', {
  pedidoId: uuid('pedido_id')
    .primaryKey()
    .references(() => pedidos.id),
  usuarioId: uuid('usuario_id')
    .notNull()
    .references(() => usuarios.id),
  modalidad: text('modalidad').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});
