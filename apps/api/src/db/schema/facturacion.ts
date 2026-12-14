import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  ESTADO_COMPROBANTE,
  ORIGEN_COMPROBANTE,
  TIPO_COMPROBANTE,
} from '@erp/shared';
import { usuarios } from './usuarios';
import { pedidos } from './pedidos';
import { suscripcionPagos } from './club';
import { ramoPedidos } from './ramos';

export const tipoComprobanteEnum = pgEnum('tipo_comprobante', TIPO_COMPROBANTE);
export const estadoComprobanteEnum = pgEnum(
  'estado_comprobante',
  ESTADO_COMPROBANTE,
);
export const origenComprobanteEnum = pgEnum(
  'origen_comprobante',
  ORIGEN_COMPROBANTE,
);

const dinero = (nombre: string) => numeric(nombre, { precision: 12, scale: 2 });

/** Una sola fila (id 1). El modo (demo/producción) sale de NUBEFACT_MODO. */
export const facturacionConfig = pgTable('facturacion_config', {
  id: integer('id').primaryKey().default(1),
  serieBoleta: text('serie_boleta').notNull().default('BBB1'),
  serieFactura: text('serie_factura').notNull().default('FFF1'),
  rucEmisor: text('ruc_emisor'),
  enviarSunat: boolean('enviar_sunat').notNull().default(true),
  enviarEmail: boolean('enviar_email').notNull().default(false),
  /** A4 | TICKET */
  formatoPdf: text('formato_pdf').notNull().default('TICKET'),
  /** Emitir solo al pagarse un pedido de Shopify. */
  emitirShopify: boolean('emitir_shopify').notNull().default(true),
  /** Nota de crédito automática al cancelar un pedido con comprobante. */
  notaCreditoAlCancelar: boolean('nota_credito_al_cancelar')
    .notNull()
    .default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Próximo número por tipo y serie. Se bloquea la fila (FOR UPDATE) al
 * reservar, así dos emisiones nunca toman el mismo número. Las notas de
 * crédito usan la serie del comprobante que modifican, con su propio número.
 */
export const comprobanteCorrelativos = pgTable(
  'comprobante_correlativos',
  {
    tipo: tipoComprobanteEnum('tipo').notNull(),
    serie: text('serie').notNull(),
    siguiente: integer('siguiente').notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.tipo, t.serie] })],
);

export const comprobantes = pgTable(
  'comprobantes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tipo: tipoComprobanteEnum('tipo').notNull(),
    serie: text('serie').notNull(),
    numero: integer('numero').notNull(),
    estado: estadoComprobanteEnum('estado').notNull().default('pendiente'),
    origen: origenComprobanteEnum('origen').notNull(),
    pedidoId: uuid('pedido_id').references(() => pedidos.id),
    suscripcionPagoId: uuid('suscripcion_pago_id').references(
      () => suscripcionPagos.id,
    ),
    ramoPedidoId: uuid('ramo_pedido_id').references(() => ramoPedidos.id),
    /** En una nota de crédito: el comprobante que modifica. */
    modificaId: uuid('modifica_id'),
    motivo: text('motivo'),
    /** Código del cliente para Nubefact: "-", 1 (DNI), 6 (RUC)… */
    clienteTipoDoc: text('cliente_tipo_doc').notNull(),
    clienteNumeroDoc: text('cliente_numero_doc').notNull(),
    clienteDenominacion: text('cliente_denominacion').notNull(),
    clienteDireccion: text('cliente_direccion'),
    clienteEmail: text('cliente_email'),
    totalGravada: dinero('total_gravada').notNull(),
    totalIgv: dinero('total_igv').notNull(),
    total: dinero('total').notNull(),
    /** Lo que se envió a Nubefact (sin el token). Se reenvía igual al reintentar. */
    solicitud: jsonb('solicitud').notNull(),
    /** Última respuesta de Nubefact, sin los archivos en base64. */
    respuesta: jsonb('respuesta'),
    enlace: text('enlace'),
    enlacePdf: text('enlace_pdf'),
    enlaceXml: text('enlace_xml'),
    enlaceCdr: text('enlace_cdr'),
    aceptadaSunat: boolean('aceptada_sunat').notNull().default(false),
    sunatDescripcion: text('sunat_descripcion'),
    codigoHash: text('codigo_hash'),
    cadenaQr: text('cadena_qr'),
    errores: text('errores'),
    intentos: integer('intentos').notNull().default(0),
    emitidoPor: uuid('emitido_por').references(() => usuarios.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('comprobantes_numero_idx').on(t.tipo, t.serie, t.numero),
    index('comprobantes_created_idx').on(t.createdAt),
    index('comprobantes_pedido_idx').on(t.pedidoId),
    // Un solo comprobante vigente por venta (el anulado deja emitir otro).
    uniqueIndex('comprobantes_pedido_vigente_idx')
      .on(t.pedidoId)
      .where(sql`tipo <> 'nota_credito' AND estado <> 'anulado'`),
    uniqueIndex('comprobantes_club_vigente_idx')
      .on(t.suscripcionPagoId)
      .where(sql`tipo <> 'nota_credito' AND estado <> 'anulado'`),
    uniqueIndex('comprobantes_ramo_vigente_idx')
      .on(t.ramoPedidoId)
      .where(sql`tipo <> 'nota_credito' AND estado <> 'anulado'`),
  ],
);
