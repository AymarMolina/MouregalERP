import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  ESTADO_PEDIDO_RAMO,
  FORMA_FLOR,
  ICONO_EXTRA,
  TIPO_ENVOLTURA,
  type CotizacionRamo,
  type HorarioRamo,
} from '@erp/shared';
import { clientes } from './clientes';
import { metodoPagoEnum } from './enums';
import { insumos } from './insumos';
import { usuarios } from './usuarios';

/**
 * Ramos personalizados ("Arma tu ramo" en Shopify). El catálogo usa ids de
 * texto (rosa, papel, peluche…) porque la web los tiene escritos tal cual.
 * Cada color o extra puede apuntar a un insumo: así el pedido reserva y
 * descuenta stock como cualquier venta.
 */
export const formaFlorEnum = pgEnum('forma_flor_ramo', FORMA_FLOR);
export const tipoEnvolturaEnum = pgEnum('tipo_envoltura_ramo', TIPO_ENVOLTURA);
export const iconoExtraEnum = pgEnum('icono_extra_ramo', ICONO_EXTRA);
export const estadoPedidoRamoEnum = pgEnum(
  'estado_pedido_ramo',
  ESTADO_PEDIDO_RAMO,
);

const dinero = (nombre: string) => numeric(nombre, { precision: 12, scale: 2 });
const creado = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const actualizado = () =>
  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

export const ramoFlores = pgTable('ramo_flores', {
  id: text('id').primaryKey(),
  nombre: text('nombre').notNull(),
  /** Precio por tallo. */
  precio: dinero('precio').notNull(),
  forma: formaFlorEnum('forma').notNull(),
  imagen: text('imagen'),
  nota: text('nota'),
  activo: boolean('activo').notNull().default(true),
  orden: integer('orden').notNull().default(0),
  createdAt: creado(),
  updatedAt: actualizado(),
});

export const ramoFlorColores = pgTable(
  'ramo_flor_colores',
  {
    florId: text('flor_id')
      .notNull()
      .references(() => ramoFlores.id, { onDelete: 'cascade' }),
    colorId: text('color_id').notNull(),
    nombre: text('nombre').notNull(),
    hex: text('hex').notNull(),
    activo: boolean('activo').notNull().default(true),
    /** Insumo que se reserva y descuenta (null: no toca stock). */
    insumoId: uuid('insumo_id').references(() => insumos.id),
    /** Insumo por tallo. */
    insumoCantidad: numeric('insumo_cantidad', { precision: 12, scale: 3 })
      .notNull()
      .default('1'),
    orden: integer('orden').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.florId, t.colorId] })],
);

export const ramoEnvolturas = pgTable('ramo_envolturas', {
  id: text('id').primaryKey(),
  nombre: text('nombre').notNull(),
  precio: dinero('precio').notNull(),
  tipo: tipoEnvolturaEnum('tipo').notNull(),
  imagen: text('imagen'),
  activo: boolean('activo').notNull().default(true),
  orden: integer('orden').notNull().default(0),
  createdAt: creado(),
  updatedAt: actualizado(),
});

export const ramoEnvolturaColores = pgTable(
  'ramo_envoltura_colores',
  {
    envolturaId: text('envoltura_id')
      .notNull()
      .references(() => ramoEnvolturas.id, { onDelete: 'cascade' }),
    colorId: text('color_id').notNull(),
    nombre: text('nombre').notNull(),
    hex: text('hex').notNull(),
    activo: boolean('activo').notNull().default(true),
    insumoId: uuid('insumo_id').references(() => insumos.id),
    /** Insumo por ramo (p. ej. 2 hojas de papel). */
    insumoCantidad: numeric('insumo_cantidad', { precision: 12, scale: 3 })
      .notNull()
      .default('1'),
    orden: integer('orden').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.envolturaId, t.colorId] })],
);

export const ramoExtras = pgTable('ramo_extras', {
  id: text('id').primaryKey(),
  nombre: text('nombre').notNull(),
  precio: dinero('precio').notNull(),
  icono: iconoExtraEnum('icono').notNull(),
  imagen: text('imagen'),
  activo: boolean('activo').notNull().default(true),
  orden: integer('orden').notNull().default(0),
  insumoId: uuid('insumo_id').references(() => insumos.id),
  insumoCantidad: numeric('insumo_cantidad', { precision: 12, scale: 3 })
    .notNull()
    .default('1'),
  createdAt: creado(),
  updatedAt: actualizado(),
});

/** Receta de un estilo sugerido, con los mismos ids y colores que el pedido. */
export interface RecetaEstiloRamo {
  flores: { flor_id: string; color: string; cantidad: number }[];
  envoltura: { id: string; color: string } | null;
  extras: string[];
}

export const ramoEstilos = pgTable('ramo_estilos', {
  id: uuid('id').defaultRandom().primaryKey(),
  nombre: text('nombre').notNull(),
  descripcion: text('descripcion').notNull().default(''),
  receta: jsonb('receta').$type<RecetaEstiloRamo>().notNull(),
  imagen: text('imagen'),
  activo: boolean('activo').notNull().default(true),
  orden: integer('orden').notNull().default(0),
  createdAt: creado(),
  updatedAt: actualizado(),
});

/** Una sola fila (id = 1). */
export const ramoReglas = pgTable('ramo_reglas', {
  id: integer('id').primaryKey().default(1),
  minTallos: integer('min_tallos').notNull(),
  maxTallos: integer('max_tallos').notNull(),
  precioBase: dinero('precio_base').notNull(),
  anticipacionHoras: integer('anticipacion_horas').notNull(),
  horaCorte: integer('hora_corte').notNull(),
  horarios: jsonb('horarios').$type<HorarioRamo[]>().notNull(),
  fechasBloqueadas: jsonb('fechas_bloqueadas').$type<string[]>().notNull(),
  /** Cerrada: el POST público responde 409. */
  recepcionAbierta: boolean('recepcion_abierta').notNull().default(false),
  updatedAt: actualizado(),
});

export const ramoDistritos = pgTable('ramo_distritos', {
  id: uuid('id').defaultRandom().primaryKey(),
  nombre: text('nombre').notNull().unique(),
  costo: dinero('costo').notNull().default('0'),
  activo: boolean('activo').notNull().default(true),
  orden: integer('orden').notNull().default(0),
});

export const ramoPedidos = pgTable(
  'ramo_pedidos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    numero: serial('numero').notNull().unique(),
    /** RAM-000123: se le muestra al cliente. */
    codigo: text('codigo')
      .notNull()
      .generatedAlwaysAs(sql`'RAM-' || lpad(numero::text, 6, '0')`),
    estado: estadoPedidoRamoEnum('estado').notNull().default('nuevo'),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    clienteNombre: text('cliente_nombre').notNull(),
    clienteTelefono: text('cliente_telefono').notNull(),
    recibeNombre: text('recibe_nombre'),
    recibeTelefono: text('recibe_telefono'),
    fechaEntrega: date('fecha_entrega').notNull(),
    horario: text('horario').notNull(),
    distrito: text('distrito').notNull(),
    direccion: text('direccion').notNull(),
    dedicatoria: text('dedicatoria'),
    /** Cotización del servidor al recibir el pedido (flores, envoltura, extras, consumo). */
    cotizacion: jsonb('cotizacion').$type<CotizacionRamo>().notNull(),
    tallos: integer('tallos').notNull(),
    total: dinero('total').notNull(),
    /** Lo que calculó la web: solo como referencia. */
    totalEstimado: dinero('total_estimado'),
    totalPagado: dinero('total_pagado').notNull().default('0'),
    /** Cuándo se descontó el stock (al pasar a en ruta o entregado). */
    stockDescontadoAt: timestamp('stock_descontado_at', { withTimezone: true }),
    notas: text('notas'),
    origen: text('origen'),
    pagina: text('pagina'),
    datosOriginales: jsonb('datos_originales'),
    createdAt: creado(),
    updatedAt: actualizado(),
  },
  (t) => [
    uniqueIndex('ramo_pedidos_codigo_idx').on(t.codigo),
    index('ramo_pedidos_estado_idx').on(t.estado),
    index('ramo_pedidos_fecha_idx').on(t.fechaEntrega),
    index('ramo_pedidos_cliente_idx').on(t.clienteId),
  ],
);

export const ramoPagos = pgTable(
  'ramo_pagos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pedidoId: uuid('pedido_id')
      .notNull()
      .references(() => ramoPedidos.id),
    monto: dinero('monto').notNull(),
    metodo: metodoPagoEnum('metodo').notNull(),
    referencia: text('referencia'),
    pagadoAt: timestamp('pagado_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Quién cobró: suma en su caja como los pagos de pedidos. */
    registradoPor: uuid('registrado_por').references(() => usuarios.id),
    createdAt: creado(),
  },
  (t) => [
    index('ramo_pagos_pedido_idx').on(t.pedidoId),
    index('ramo_pagos_pagado_idx').on(t.pagadoAt),
  ],
);

export const ramoPedidoHistorial = pgTable(
  'ramo_pedido_historial',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pedidoId: uuid('pedido_id')
      .notNull()
      .references(() => ramoPedidos.id),
    estadoAnterior: estadoPedidoRamoEnum('estado_anterior'),
    estadoNuevo: estadoPedidoRamoEnum('estado_nuevo').notNull(),
    nota: text('nota'),
    usuarioId: uuid('usuario_id').references(() => usuarios.id),
    createdAt: creado(),
  },
  (t) => [index('ramo_pedido_historial_pedido_idx').on(t.pedidoId)],
);
