import {
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  numeric,
  pgTable,
  serial,
  text,
  time,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  canalEnum,
  estadoConsultaEnum,
  estadoPedidoEnum,
  tipoEntregaEnum,
  vehiculoEnum,
} from './enums';
import { clientes } from './clientes';
import { distritos } from './logistica';
import { extras, productoTallas, reglasCambio } from './productos';
import { insumos } from './insumos';
import { usuarios } from './usuarios';

export const pedidos = pgTable(
  'pedidos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    numero: serial('numero').notNull().unique(),
    /** Código visible: mes de creación (hora de Lima) + correlativo del mes, p. ej. NO-0001. */
    codigo: text('codigo').notNull(),
    canal: canalEnum('canal').notNull(),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    estado: estadoPedidoEnum('estado').notNull().default('pendiente'),
    fechaEntrega: date('fecha_entrega').notNull(),
    horaEntrega: time('hora_entrega').notNull(),
    /** delivery o recojo (en tienda). En recojo no hay distrito, dirección, receptor ni vehículo. */
    tipoEntrega: tipoEntregaEnum('tipo_entrega').notNull().default('delivery'),
    distritoId: uuid('distrito_id').references(() => distritos.id),
    direccion: text('direccion'),
    referencia: text('referencia'),
    /** Link de Google Maps tal como lo pegó la vendedora, y sus coordenadas resueltas. */
    ubicacionUrl: text('ubicacion_url'),
    ubicacionLat: doublePrecision('ubicacion_lat'),
    ubicacionLng: doublePrecision('ubicacion_lng'),
    telefonoReceptor: text('telefono_receptor'),
    nombreReceptor: text('nombre_receptor'),
    dedicatoria: text('dedicatoria'),
    // Envío anónimo: el destinatario no debe saber quién lo envía (tarjeta sin
    // firma; la comanda pegada al ramo no muestra al cliente).
    anonimo: boolean('anonimo').notNull().default(false),
    vehiculo: vehiculoEnum('vehiculo'),
    subtotalProductos: numeric('subtotal_productos', {
      precision: 12,
      scale: 2,
    }).notNull(),
    costoEnvio: numeric('costo_envio', { precision: 12, scale: 2 }).notNull(),
    /** Descuento en soles sobre los productos; total = productos − descuento + envío. */
    descuento: numeric('descuento', { precision: 12, scale: 2 })
      .notNull()
      .default('0'),
    motivoDescuento: text('motivo_descuento'),
    total: numeric('total', { precision: 12, scale: 2 }).notNull(),
    // Caché de pagos con estado 'pagado'.
    totalPagado: numeric('total_pagado', { precision: 12, scale: 2 })
      .notNull()
      .default('0'),
    encargadaId: uuid('encargada_id').references(() => usuarios.id),
    repartidorId: uuid('repartidor_id').references(() => usuarios.id),
    shopifyOrderId: text('shopify_order_id').unique(),
    creadoPor: uuid('creado_por').references(() => usuarios.id),
    // Primera vez que se imprimió la comanda (etiqueta del ramo). La impresión
    // automática de Producción solo imprime los pedidos que aún no la tienen.
    comandaImpresaAt: timestamp('comanda_impresa_at', { withTimezone: true }),
    // Lo que de verdad se le pagó al taxi o motorizado (el cliente paga
    // `costo_envio`, la tarifa). Con foto de la evidencia (Yape, recibo, app).
    envioCostoReal: numeric('envio_costo_real', { precision: 12, scale: 2 }),
    envioTransportista: text('envio_transportista'),
    envioEvidencia: text('envio_evidencia'),
    envioEvidenciaMime: text('envio_evidencia_mime'),
    envioRegistradoPor: uuid('envio_registrado_por').references(
      () => usuarios.id,
    ),
    envioRegistradoAt: timestamp('envio_registrado_at', {
      withTimezone: true,
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('pedidos_fecha_hora_idx').on(t.fechaEntrega, t.horaEntrega),
    index('pedidos_estado_idx').on(t.estado),
    index('pedidos_cliente_idx').on(t.clienteId),
    index('pedidos_created_idx').on(t.createdAt),
  ],
);

export const pedidoItems = pgTable(
  'pedido_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pedidoId: uuid('pedido_id')
      .notNull()
      .references(() => pedidos.id),
    productoTallaId: uuid('producto_talla_id')
      .notNull()
      .references(() => productoTallas.id),
    cantidad: integer('cantidad').notNull().default(1),
    florId: uuid('flor_id')
      .notNull()
      .references(() => insumos.id),
    papelId: uuid('papel_id').references(() => insumos.id),
    precioUnitario: numeric('precio_unitario', {
      precision: 12,
      scale: 2,
    }).notNull(),
    subtotal: numeric('subtotal', { precision: 12, scale: 2 }).notNull(),
  },
  (t) => [index('pedido_items_pedido_idx').on(t.pedidoId)],
);

export const pedidoItemExtras = pgTable(
  'pedido_item_extras',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pedidoItemId: uuid('pedido_item_id')
      .notNull()
      .references(() => pedidoItems.id),
    extraId: uuid('extra_id')
      .notNull()
      .references(() => extras.id),
    precio: numeric('precio', { precision: 12, scale: 2 }).notNull(),
  },
  (t) => [index('pedido_item_extras_item_idx').on(t.pedidoItemId)],
);

// Foto de los ajustes al momento de vender: un cambio de precio futuro en
// reglas_cambio no debe alterar pedidos ya vendidos.
export const pedidoItemCambios = pgTable(
  'pedido_item_cambios',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pedidoItemId: uuid('pedido_item_id')
      .notNull()
      .references(() => pedidoItems.id),
    reglaId: uuid('regla_id').references(() => reglasCambio.id),
    descripcion: text('descripcion').notNull(),
    ajuste: numeric('ajuste', { precision: 12, scale: 2 }).notNull(),
    /** Adicional que sale del inventario: se reserva y se consume como la receta. */
    insumoId: uuid('insumo_id').references(() => insumos.id),
    /** Cantidad del insumo por unidad del ítem. */
    cantidad: numeric('cantidad', { precision: 12, scale: 3 }),
  },
  (t) => [index('pedido_item_cambios_item_idx').on(t.pedidoItemId)],
);

export const pedidoConsumos = pgTable(
  'pedido_consumos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pedidoItemId: uuid('pedido_item_id')
      .notNull()
      .references(() => pedidoItems.id),
    insumoId: uuid('insumo_id')
      .notNull()
      .references(() => insumos.id),
    cantidadReceta: numeric('cantidad_receta', {
      precision: 12,
      scale: 3,
    }).notNull(),
    cantidadUsada: numeric('cantidad_usada', {
      precision: 12,
      scale: 3,
    }).notNull(),
    confirmadoPor: uuid('confirmado_por')
      .notNull()
      .references(() => usuarios.id),
    confirmadoAt: timestamp('confirmado_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('pedido_consumos_item_idx').on(t.pedidoItemId)],
);

export const consultasProduccion = pgTable(
  'consultas_produccion',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pedidoId: uuid('pedido_id')
      .notNull()
      .references(() => pedidos.id),
    descripcion: text('descripcion').notNull(),
    estado: estadoConsultaEnum('estado').notNull().default('abierta'),
    respuesta: text('respuesta'),
    ajustePrecio: numeric('ajuste_precio', { precision: 12, scale: 2 }),
    creadaPor: uuid('creada_por')
      .notNull()
      .references(() => usuarios.id),
    resueltaPor: uuid('resuelta_por').references(() => usuarios.id),
    resueltaAt: timestamp('resuelta_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('consultas_produccion_pedido_idx').on(t.pedidoId)],
);

export const pedidoHistorialEstado = pgTable(
  'pedido_historial_estado',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pedidoId: uuid('pedido_id')
      .notNull()
      .references(() => pedidos.id),
    estadoAnterior: estadoPedidoEnum('estado_anterior'),
    estadoNuevo: estadoPedidoEnum('estado_nuevo').notNull(),
    usuarioId: uuid('usuario_id').references(() => usuarios.id),
    nota: text('nota'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('pedido_historial_pedido_idx').on(t.pedidoId)],
);

/** Fotos del arreglo terminado (1 a 3, obligatorias para pasar a en_camino). El archivo vive en FOTOS_DIR. */
export const pedidoFotos = pgTable(
  'pedido_fotos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pedidoId: uuid('pedido_id')
      .notNull()
      .references(() => pedidos.id),
    /** Nombre del archivo dentro de FOTOS_DIR, p. ej. `<id>.jpg`. */
    archivo: text('archivo').notNull(),
    tipoMime: text('tipo_mime').notNull(),
    subidaPor: uuid('subida_por').references(() => usuarios.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('pedido_fotos_pedido_idx').on(t.pedidoId)],
);
