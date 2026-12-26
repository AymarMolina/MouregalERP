/**
 * Tablas que vacía `ventas:limpiar`, en orden: primero lo que apunta a otras.
 * Una tabla nueva ligada a pedidos, pagos o clientes va aquí
 * (`tienda.e2e.spec.ts` falla si falta).
 */
export const BORRAR = [
  'impresion_trabajos',
  'reclamos',
  'pago_evidencias',
  'pedido_pausas',
  'pedido_trabajadora',
  'comprobantes',
  'shopify_pedidos',
  'shopify_sync_log',
  'pedido_item_extras',
  'pedido_item_cambios',
  'pedido_consumos',
  'consultas_produccion',
  'pedido_historial_estado',
  'pedido_fotos',
  'pagos',
  'pedido_items',
  'pedidos',
  'caja_movimientos',
  'cajas',
  'ramo_pagos',
  'ramo_pedido_historial',
  'ramo_pedidos',
  'suscripcion_entregas',
  'suscripcion_pagos',
  'suscripcion_direcciones',
  'suscripciones',
  'cliente_fechas',
  'cliente_credito',
  'clientes',
  'gastos',
];
