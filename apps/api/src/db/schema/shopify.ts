import { ESTADO_PEDIDO_SHOPIFY, TIPOS_PERECIBLES_DEFECTO } from '@erp/shared';
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { pedidos } from './pedidos';
import { productoTallas } from './productos';

export const estadoPedidoShopifyEnum = pgEnum(
  'estado_pedido_shopify',
  ESTADO_PEDIDO_SHOPIFY,
);

/** Una variante de Shopify ↔ una talla de producto del ERP (unión por SKU). */
export const shopifyVinculos = pgTable('shopify_vinculos', {
  id: uuid('id').defaultRandom().primaryKey(),
  productoTallaId: uuid('producto_talla_id')
    .notNull()
    .unique()
    .references(() => productoTallas.id),
  /** gid://shopify/Product/… */
  shopifyProductId: text('shopify_product_id').notNull(),
  /** gid://shopify/ProductVariant/… */
  shopifyVariantId: text('shopify_variant_id').notNull().unique(),
  /** gid://shopify/InventoryItem/… (para publicar el stock). */
  inventoryItemId: text('inventory_item_id'),
  sku: text('sku'),
  /** "Producto · Variante" como se ve en Shopify. */
  titulo: text('titulo').notNull(),
  /** Última cantidad publicada en Shopify (null: aún no). */
  ultimoStock: integer('ultimo_stock'),
  /** Precio del ERP la última vez que se publicó (o al vincular). */
  ultimoPrecioErp: numeric('ultimo_precio_erp', { precision: 12, scale: 2 }),
  sincronizadoAt: timestamp('sincronizado_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Ajustes de la integración (una sola fila, id 1). */
export const shopifyConfig = pgTable('shopify_config', {
  id: integer('id').primaryKey().default(1),
  sincronizarStock: boolean('sincronizar_stock').notNull().default(false),
  sincronizarPrecios: boolean('sincronizar_precios').notNull().default(false),
  topeStock: integer('tope_stock').notNull().default(20),
  /** Envío calculado en el checkout: tipos de producto que no van a provincia. */
  tiposPerecibles: jsonb('tipos_perecibles')
    .$type<string[]>()
    .notNull()
    .default(TIPOS_PERECIBLES_DEFECTO),
  /** Envío gratis en Lima desde este subtotal (null: nunca). */
  envioGratisDesde: numeric('envio_gratis_desde', {
    precision: 12,
    scale: 2,
  }).default('220'),
  tarifaShalom: numeric('tarifa_shalom', { precision: 12, scale: 2 })
    .notNull()
    .default('5'),
  /** Lima fuera del tarifario: tarifa "coordina por WhatsApp" (true) o ninguna. */
  tarifaFueraCobertura: boolean('tarifa_fuera_cobertura')
    .notNull()
    .default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Pedido recibido de Shopify. Si todo calza (SKU, fecha, distrito) crea el
 * pedido del ERP (`pedido_id`); si no, queda "requiere_revision" hasta que el
 * admin vincule el SKU o complete los datos y lo reintente.
 */
export const shopifyPedidos = pgTable(
  'shopify_pedidos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    shopifyOrderId: text('shopify_order_id').notNull().unique(),
    /** "#1001" */
    nombre: text('nombre').notNull(),
    estado: estadoPedidoShopifyEnum('estado').notNull(),
    pedidoId: uuid('pedido_id').references(() => pedidos.id),
    clienteNombre: text('cliente_nombre').notNull(),
    telefono: text('telefono'),
    email: text('email'),
    total: numeric('total', { precision: 12, scale: 2 }).notNull(),
    moneda: text('moneda').notNull().default('PEN'),
    /** financial_status de Shopify: pending, paid, partially_paid, refunded… */
    estadoPago: text('estado_pago'),
    /** Ya se registró el pago de Shopify en el pedido del ERP. */
    pagoRegistrado: boolean('pago_registrado').notNull().default(false),
    lineas: jsonb('lineas').notNull(),
    entrega: jsonb('entrega').notNull(),
    /** Por qué requiere revisión o avisos (stock insuficiente…). */
    motivos: jsonb('motivos').notNull().default([]),
    payload: jsonb('payload').notNull(),
    canceladoAt: timestamp('cancelado_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('shopify_pedidos_estado_idx').on(t.estado)],
);

/** Registro de lo que se envió a Shopify (y de lo que llegó), con su respuesta. */
export const shopifySyncLog = pgTable(
  'shopify_sync_log',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** inventario | precio | pedido | productos */
    tipo: text('tipo').notNull(),
    descripcion: text('descripcion').notNull(),
    /** Id del vínculo, del pedido de Shopify o del webhook (para reintentar). */
    referencia: text('referencia'),
    solicitud: jsonb('solicitud'),
    respuesta: jsonb('respuesta'),
    ok: boolean('ok').notNull(),
    error: text('error'),
    reintentadoAt: timestamp('reintentado_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('shopify_sync_log_fecha_idx').on(t.createdAt)],
);
