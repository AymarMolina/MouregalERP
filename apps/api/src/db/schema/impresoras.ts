import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { pedidos } from './pedidos';
import { usuarios } from './usuarios';

/** Impresoras de la tienda, con su nombre y lo que imprime cada una. */
export const impresoras = pgTable('impresoras', {
  id: uuid('id').defaultRandom().primaryKey(),
  nombre: text('nombre').notNull(),
  /** Sin uso desde 0023 (ahora `documentos`); queda para poder volver atrás. */
  documento: text('documento').notNull().default('comanda'),
  /** Papeles que saca: ver DOCUMENTO_IMPRESORA en shared. */
  documentos: text('documentos')
    .array()
    .notNull()
    .default(sql`'{comanda}'::text[]`),
  /** Categorías de insumo que salen en la lista de Almacén. */
  categorias: text('categorias')
    .array()
    .notNull()
    .default(sql`'{accesorio,peluche}'::text[]`),
  /** Ancho del papel en mm: 58 u 80. */
  ancho: integer('ancho').notNull().default(80),
  copias: integer('copias').notNull().default(1),
  automatica: boolean('automatica').notNull().default(true),
  sinTildes: boolean('sin_tildes').notNull().default(false),
  activo: boolean('activo').notNull().default(true),
  /** Solo imprime sola lo vendido desde aquí (al encenderla no suelta lo viejo). */
  desde: timestamp('desde', { withTimezone: true }).notNull().defaultNow(),
  /** Último equipo que la tuvo conectada y cuándo. */
  equipo: text('equipo'),
  vistaAt: timestamp('vista_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Cola de impresión: un trabajo por papel, pedido e impresora.
 * estado: pendiente | tomado | impreso | error | vacio (Almacén no saca nada).
 */
export const impresionTrabajos = pgTable(
  'impresion_trabajos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    impresoraId: uuid('impresora_id')
      .notNull()
      .references(() => impresoras.id),
    pedidoId: uuid('pedido_id')
      .notNull()
      .references(() => pedidos.id),
    documento: text('documento').notNull().default('comanda'),
    /** true: salió sola por la venta. false: la pidió una persona (reimpresión). */
    automatico: boolean('automatico').notNull(),
    estado: text('estado').notNull().default('pendiente'),
    intentos: integer('intentos').notNull().default(0),
    error: text('error'),
    pedidoPor: uuid('pedido_por').references(() => usuarios.id),
    tomadoAt: timestamp('tomado_at', { withTimezone: true }),
    impresoAt: timestamp('impreso_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Una venta sale sola una sola vez por papel e impresora, aunque pregunten dos equipos.
    uniqueIndex('impresion_trabajos_automatico_idx')
      .on(t.impresoraId, t.pedidoId, t.documento)
      .where(sql`${t.automatico}`),
    index('impresion_trabajos_cola_idx').on(t.impresoraId, t.estado),
    index('impresion_trabajos_pedido_idx').on(t.pedidoId),
  ],
);
