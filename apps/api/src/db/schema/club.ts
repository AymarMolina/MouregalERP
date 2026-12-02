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
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  ESTADO_ENTREGA_CLUB,
  ESTADO_SUSCRIPCION,
  GRUPO_CLUB,
  MODO_ENTREGA_CLUB,
} from '@erp/shared';
import { clientes } from './clientes';
import { metodoPagoEnum } from './enums';
import { productoTallas } from './productos';
import { usuarios } from './usuarios';

/**
 * Club de suscripción de flores: un pago mensual da 2 entregas en sábado
 * (grupo A: 1.º y 3.º sábado; grupo B: 2.º y 4.º). Las inscripciones llegan
 * desde la tienda Shopify (`POST /api/public/club/inscripciones`) como
 * "pendiente de pago" y el equipo las activa al registrar el pago.
 */
export const estadoSuscripcionEnum = pgEnum(
  'estado_suscripcion',
  ESTADO_SUSCRIPCION,
);
export const estadoEntregaClubEnum = pgEnum(
  'estado_entrega_club',
  ESTADO_ENTREGA_CLUB,
);
export const grupoClubEnum = pgEnum('grupo_club', GRUPO_CLUB);
export const modoEntregaClubEnum = pgEnum(
  'modo_entrega_club',
  MODO_ENTREGA_CLUB,
);

/** Una sola fila (id = 1): lo que el ERP cobra y muestra en la web. */
export const clubConfiguracion = pgTable('club_configuracion', {
  id: integer('id').primaryKey().default(1),
  precioMensual: numeric('precio_mensual', {
    precision: 12,
    scale: 2,
  }).notNull(),
  horarioEntrega: text('horario_entrega').notNull(),
  inscripcionesAbiertas: boolean('inscripciones_abiertas')
    .notNull()
    .default(true),
  /** Talla de producto cuya receta descuenta stock en cada entrega del club. */
  productoTallaId: uuid('producto_talla_id').references(
    () => productoTallas.id,
  ),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Distritos que cubre el club y su recargo mensual (0 = envío incluido). */
export const clubDistritos = pgTable('club_distritos', {
  id: uuid('id').defaultRandom().primaryKey(),
  nombre: text('nombre').notNull().unique(),
  recargo: numeric('recargo', { precision: 12, scale: 2 })
    .notNull()
    .default('0'),
  activo: boolean('activo').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const suscripciones = pgTable(
  'suscripciones',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    numero: serial('numero').notNull().unique(),
    /** CLB-000123: se le muestra al cliente y va en el mensaje de WhatsApp. */
    codigo: text('codigo')
      .notNull()
      .generatedAlwaysAs(sql`'CLB-' || lpad(numero::text, 6, '0')`),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    estado: estadoSuscripcionEnum('estado').notNull().default('pendiente_pago'),
    grupo: grupoClubEnum('grupo').notNull(),
    precioMensual: numeric('precio_mensual', {
      precision: 12,
      scale: 2,
    }).notNull(),
    recargoEnvio: numeric('recargo_envio', { precision: 12, scale: 2 })
      .notNull()
      .default('0'),
    nombreCarnet: text('nombre_carnet').notNull(),
    mascotas: boolean('mascotas').notNull().default(false),
    recibeElCliente: boolean('recibe_el_cliente').notNull().default(true),
    destinatarioNombre: text('destinatario_nombre'),
    destinatarioTelefono: text('destinatario_telefono'),
    /** Primer sábado de entrega pagado. */
    fechaInicio: date('fecha_inicio'),
    /** Último día del último mes pagado. */
    fechaFinPeriodo: date('fecha_fin_periodo'),
    kitBienvenidaEntregado: boolean('kit_bienvenida_entregado')
      .notNull()
      .default(false),
    notas: text('notas'),
    origen: text('origen'),
    pagina: text('pagina'),
    /** El body tal como llegó del formulario público. */
    datosOriginales: jsonb('datos_originales'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('suscripciones_codigo_idx').on(t.codigo),
    index('suscripciones_estado_idx').on(t.estado),
    index('suscripciones_cliente_idx').on(t.clienteId),
  ],
);

export const suscripcionDirecciones = pgTable(
  'suscripcion_direcciones',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    suscripcionId: uuid('suscripcion_id')
      .notNull()
      .references(() => suscripciones.id),
    /** 1 = primera entrega del mes, 2 = segunda. */
    numeroEntrega: integer('numero_entrega').notNull(),
    direccion: text('direccion').notNull(),
    distrito: text('distrito').notNull(),
    modo: modoEntregaClubEnum('modo').notNull().default('persona'),
  },
  (t) => [
    uniqueIndex('suscripcion_direcciones_numero_idx').on(
      t.suscripcionId,
      t.numeroEntrega,
    ),
  ],
);

export const suscripcionPagos = pgTable(
  'suscripcion_pagos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    suscripcionId: uuid('suscripcion_id')
      .notNull()
      .references(() => suscripciones.id),
    /** Mes que cubre (AAAA-MM). */
    periodo: text('periodo').notNull(),
    monto: numeric('monto', { precision: 12, scale: 2 }).notNull(),
    metodo: metodoPagoEnum('metodo').notNull(),
    referencia: text('referencia'),
    pagadoAt: timestamp('pagado_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Quién cobró: suma en su caja como los pagos de pedidos. */
    registradoPor: uuid('registrado_por').references(() => usuarios.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('suscripcion_pagos_periodo_idx').on(t.suscripcionId, t.periodo),
    index('suscripcion_pagos_pagado_idx').on(t.pagadoAt),
  ],
);

export const suscripcionEntregas = pgTable(
  'suscripcion_entregas',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    suscripcionId: uuid('suscripcion_id')
      .notNull()
      .references(() => suscripciones.id),
    pagoId: uuid('pago_id').references(() => suscripcionPagos.id),
    fecha: date('fecha').notNull(),
    numeroEntrega: integer('numero_entrega').notNull(),
    direccionId: uuid('direccion_id').references(
      () => suscripcionDirecciones.id,
    ),
    incluyeKitBienvenida: boolean('incluye_kit_bienvenida')
      .notNull()
      .default(false),
    estado: estadoEntregaClubEnum('estado').notNull().default('programada'),
    notas: text('notas'),
    entregadaAt: timestamp('entregada_at', { withTimezone: true }),
    entregadaPor: uuid('entregada_por').references(() => usuarios.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('suscripcion_entregas_fecha_idx').on(t.fecha),
    uniqueIndex('suscripcion_entregas_pago_numero_idx').on(
      t.pagoId,
      t.numeroEntrega,
    ),
  ],
);
