import { createHmac } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../app.module';
import { HttpExceptionFilter } from '../common/filters/http-exception.filter';
import { DB } from '../db/db.module';
import * as schema from '../db/schema';
import {
  ShopifyClient,
  type CantidadShopify,
  type VarianteShopify,
} from '../modules/shopify/shopify.client';
import { ShopifySyncService } from '../modules/shopify/shopify-sync.service';
import { ShopifyPedidosService } from '../modules/shopify/shopify-pedidos.service';
import { NubefactClient } from '../modules/facturacion/nubefact.client';
import { NubefactFalso } from './nubefact-falso';
import { crearEntornoDePrueba, type EntornoDePrueba } from './db-test';

jest.setTimeout(120_000);

const PASSWORD = 'clave-de-prueba';
const SECRETO = 'secreto-de-prueba';
const PRODUCTO = 'gid://shopify/Product/9001';
const VARIANTE_S = 'gid://shopify/ProductVariant/7001';
const VARIANTE_SIN_ERP = 'gid://shopify/ProductVariant/7099';

/** Shopify falso: guarda lo que el ERP le envía. */
class ShopifyFalso {
  inventario: CantidadShopify[][] = [];
  precios: {
    productId: string;
    variantes: { id: string; precio: number }[];
  }[] = [];
  variantes: VarianteShopify[] = [
    {
      id: VARIANTE_S,
      sku: 'MOU-900-S',
      titulo: 'S',
      precio: 89,
      productId: PRODUCTO,
      productoTitulo: 'Ramo Clásico de Rosas',
      inventoryItemId: 'gid://shopify/InventoryItem/5001',
    },
    {
      id: VARIANTE_SIN_ERP,
      sku: 'NO-EXISTE',
      titulo: 'Única',
      precio: 50,
      productId: 'gid://shopify/Product/9099',
      productoTitulo: 'Producto sin ERP',
      inventoryItemId: 'gid://shopify/InventoryItem/5099',
    },
  ];
  configurado = () => true;
  locationId = () => 'gid://shopify/Location/1';
  estado = () => ({
    configurado: true,
    tienda: 'test.myshopify.com',
    version: '2026-10',
    ubicacion: 'gid://shopify/Location/1',
    webhooksConSecreto: true,
  });
  listarVariantes = async () => this.variantes;
  variante = async (id: string) =>
    this.variantes.find((v) => v.id === id) ?? null;
  fijarInventario = async (c: CantidadShopify[]) => {
    this.inventario.push(c);
    return { ok: true, solicitud: c, respuesta: {} };
  };
  actualizarPrecios = async (
    productId: string,
    variantes: { id: string; precio: number }[],
  ) => {
    this.precios.push({ productId, variantes });
    return { ok: true, solicitud: variantes, respuesta: {} };
  };
  webhooks: { id: string; topic: string; uri: string; format: string }[] = [
    {
      id: 'gid://shopify/WebhookSubscription/1',
      topic: 'ORDERS_CREATE',
      uri: 'https://erp.test/api/webhooks/shopify/orders-create',
      format: 'JSON',
    },
    {
      id: 'gid://shopify/WebhookSubscription/2',
      topic: 'ORDERS_CREATE',
      uri: 'https://viejo.test/hook',
      format: 'JSON',
    },
  ];
  listarWebhooks = async () => this.webhooks;
  skus: { productId: string; variantes: { id: string; sku: string }[] }[] = [];
  escribirSkus = async (
    productId: string,
    variantes: { id: string; sku: string }[],
  ) => {
    this.skus.push({ productId, variantes });
    return { ok: true, solicitud: variantes, respuesta: {} };
  };
  crearWebhook = async (topic: string, uri: string) => {
    const id = `gid://shopify/WebhookSubscription/${this.webhooks.length + 10}`;
    this.webhooks.push({ id, topic, uri, format: 'JSON' });
    return { ok: true, solicitud: { topic, uri }, respuesta: {} };
  };
  borrarWebhook = async (id: string) => {
    this.webhooks = this.webhooks.filter(
      (w) => w.id !== `gid://shopify/WebhookSubscription/${id}`,
    );
    return { ok: true, solicitud: { id }, respuesta: {} };
  };
  probarConexion = async () => ({
    token: true,
    tienda: 'Mouregal',
    dominio: 'test.myshopify.com',
    ubicacion: 'Tienda',
    ubicacionActiva: true,
    error: null,
  });
  tiposDeProducto = async () =>
    new Map([
      ['9001', 'Ramo'],
      ['9099', 'Peluche'],
    ]);
  carriers: {
    id: string;
    name: string;
    formattedName: string | null;
    callbackUrl: string | null;
    active: boolean;
    supportsServiceDiscovery: boolean;
  }[] = [];
  /** Si tiene texto, Shopify rechaza el servicio de envío con ese error. */
  errorCarrier = '';
  listarCarriers = async () => this.carriers;
  guardarCarrier = async (
    datos: { name: string; callbackUrl: string },
    existenteId?: string,
  ) => {
    if (this.errorCarrier)
      return {
        ok: false,
        solicitud: datos,
        respuesta: {},
        error: this.errorCarrier,
      };
    const nuevo = {
      id:
        existenteId ??
        `gid://shopify/DeliveryCarrierService/${this.carriers.length + 1}`,
      formattedName: datos.name,
      active: true,
      supportsServiceDiscovery: true,
      ...datos,
    };
    this.carriers = [...this.carriers.filter((c) => c.id !== nuevo.id), nuevo];
    return { ok: true, solicitud: datos, respuesta: {} };
  };
  /** Última cantidad enviada para un inventory item. */
  ultimo(item: string) {
    for (let i = this.inventario.length - 1; i >= 0; i--) {
      const c = this.inventario[i].find((x) => x.inventoryItemId === item);
      if (c) return c.cantidad;
    }
    return undefined;
  }
}

/** Pedido de Shopify como lo manda el webhook (orders/create). */
const orden = (cambios: Record<string, unknown> = {}) => ({
  id: 820982911946154500,
  name: '#1001',
  email: 'ana@example.com',
  currency: 'PEN',
  total_price: '193.00',
  total_discounts: '10.00',
  financial_status: 'paid',
  customer: { first_name: 'Ana', last_name: 'Pérez', phone: '+51987654321' },
  shipping_address: {
    name: 'Ana Pérez',
    address1: 'Av. Larco 123',
    address2: 'Dpto 401',
    city: 'Miraflores',
    phone: '+51987654321',
  },
  total_shipping_price_set: { shop_money: { amount: '14.00' } },
  line_items: [
    {
      title: 'Ramo Clásico de Rosas',
      variant_title: 'S',
      sku: 'MOU-900-S',
      variant_id: 7001,
      quantity: 2,
      price: '94.50',
      properties: [
        { name: 'Fecha de entrega', value: '2026-12-24' },
        { name: 'Horario', value: 'Tarde (2 pm – 4 pm)' },
        { name: 'Dedicatoria', value: 'Feliz Navidad, mamá' },
        { name: 'Quién recibe', value: 'Carmen Pérez' },
        { name: 'Teléfono de quien recibe', value: '944 333 222' },
      ],
    },
  ],
  ...cambios,
});

/** Integración Shopify: webhooks firmados, pedidos, stock y precios. */
describe('Shopify (e2e)', () => {
  let e: EntornoDePrueba;
  let app: INestApplication;
  let falso: ShopifyFalso;
  let nube: NubefactFalso;
  const tokens: Record<string, string> = {};

  beforeEach(async () => {
    process.env.DATABASE_URL = 'postgres://no-se-usa';
    process.env.JWT_SECRET = 'test-access';
    process.env.JWT_REFRESH_SECRET = 'test-refresh';
    process.env.SHOPIFY_API_SECRET = SECRETO;
    e = await crearEntornoDePrueba();
    await e.db
      .update(schema.usuarios)
      .set({ passwordHash: await bcrypt.hash(PASSWORD, 4) });
    falso = new ShopifyFalso();
    nube = new NubefactFalso();
    const m = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DB)
      .useValue(e.db)
      .overrideProvider(ShopifyClient)
      .useValue(falso)
      .overrideProvider(NubefactClient)
      .useValue(nube)
      .compile();
    app = m.createNestApplication({ logger: ['error'], rawBody: true });
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    // En los tests se sincroniza a mano (sin la espera de 5 s).
    app.get(ShopifySyncService).solicitar = () => undefined;
    for (const rol of ['admin', 'vendedora']) {
      const r = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: `${rol}@test.pe`, password: PASSWORD })
        .expect(200);
      tokens[rol] = r.body.accessToken;
    }
  });

  afterEach(async () => {
    await app?.close();
    await e?.cerrar();
    delete process.env.SHOPIFY_API_SECRET;
  });

  const http = () => request(app.getHttpServer());
  const admin = {
    get: (u: string) => http().get(u).auth(tokens.admin, { type: 'bearer' }),
    post: (u: string, b: object = {}) =>
      http().post(u).auth(tokens.admin, { type: 'bearer' }).send(b),
    put: (u: string, b: object) =>
      http().put(u).auth(tokens.admin, { type: 'bearer' }).send(b),
  };

  function webhook(ruta: string, cuerpo: object, secreto = SECRETO) {
    const crudo = JSON.stringify(cuerpo);
    const firma = createHmac('sha256', secreto).update(crudo).digest('base64');
    return http()
      .post(`/api/webhooks/shopify/${ruta}`)
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Hmac-Sha256', firma)
      .send(crudo);
  }

  /** Espera a que el webhook se procese en segundo plano. */
  async function esperarWebhooks() {
    for (let i = 0; i < 100; i++) {
      const pendientes = await e.db
        .select()
        .from(schema.integracionesLog)
        .where(eq(schema.integracionesLog.procesado, false));
      if (!pendientes.length || pendientes.every((p) => p.error)) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('El webhook no se procesó');
  }

  async function tallaS() {
    const productoId = await e.productoId('ramo-clasico-de-rosas');
    const [t] = await e.db
      .select()
      .from(schema.productoTallas)
      .where(
        and(
          eq(schema.productoTallas.productoId, productoId),
          eq(schema.productoTallas.talla, 'S'),
        ),
      );
    return t;
  }

  async function vincularS() {
    const t = await tallaS();
    await admin
      .put('/api/shopify/vinculos', {
        productoTallaId: t.id,
        variantId: VARIANTE_S,
      })
      .expect(200);
    return t;
  }

  const shopifyPedido = async () =>
    (await e.db.select().from(schema.shopifyPedidos))[0];

  it('rechaza firmas inválidas y es idempotente por pedido', async () => {
    await webhook('orders-create', orden(), 'otro-secreto').expect(401);
    await http()
      .post('/api/webhooks/shopify/orders-create')
      .send(orden())
      .expect(401);
    await webhook('orders-borrar', orden()).expect(404);

    await vincularS();
    const r1 = await webhook('orders-create', orden()).expect(200);
    expect(r1.body).toEqual({ ok: true, duplicado: false });
    const r2 = await webhook('orders-create', orden()).expect(200);
    expect(r2.body.duplicado).toBe(true);
    await esperarWebhooks();
    const pedidos = await e.db
      .select()
      .from(schema.pedidos)
      .where(eq(schema.pedidos.canal, 'shopify'));
    expect(pedidos).toHaveLength(1);
  });

  it('crea la comanda con receta, entrega y pago, y reserva los insumos', async () => {
    const t = await vincularS();
    const rosa = await e.insumo('ROS-ROJ');
    const antes = (await e.disponibilidad.disponibleDe())(rosa.id);

    await webhook('orders-create', orden()).expect(200);
    await esperarWebhooks();

    const sp = await shopifyPedido();
    expect(sp.estado).toBe('creado');
    expect(sp.pedidoId).toBeTruthy();
    const [p] = await e.db
      .select()
      .from(schema.pedidos)
      .where(eq(schema.pedidos.id, sp.pedidoId!));
    expect(p).toMatchObject({
      canal: 'shopify',
      estado: 'pendiente',
      shopifyOrderId: '820982911946154500',
      fechaEntrega: '2026-12-24',
      horaEntrega: '14:00:00',
      dedicatoria: 'Feliz Navidad, mamá',
      nombreReceptor: 'Carmen Pérez',
      telefonoReceptor: '944333222',
      direccion: 'Av. Larco 123',
      distritoId: await e.distritoId('Miraflores'),
      total: '193.00',
      costoEnvio: '14.00',
      descuento: '10.00',
      totalPagado: '193.00',
    });
    const items = await e.db
      .select()
      .from(schema.pedidoItems)
      .where(eq(schema.pedidoItems.pedidoId, p.id));
    expect(items).toMatchObject([
      {
        productoTallaId: t.id,
        cantidad: 2,
        precioUnitario: '94.50',
        subtotal: '189.00',
      },
    ]);
    const pagos = await e.db
      .select()
      .from(schema.pagos)
      .where(eq(schema.pagos.pedidoId, p.id));
    expect(pagos).toMatchObject([
      { metodo: 'shopify', estado: 'pagado', monto: '193.00' },
    ]);

    // Reserva: 2 ramos S × 12 rosas rojas.
    const despues = (await e.disponibilidad.disponibleDe())(rosa.id);
    expect(antes - despues).toBe(24);

    // orders/paid después no duplica el pago.
    await webhook('orders-paid', orden()).expect(200);
    await esperarWebhooks();
    const pagos2 = await e.db
      .select()
      .from(schema.pagos)
      .where(eq(schema.pagos.pedidoId, p.id));
    expect(pagos2).toHaveLength(1);

    // Pagado: boleta con los productos, el delivery (ZZ) y el descuento de Shopify.
    const [b] = await e.db
      .select()
      .from(schema.comprobantes)
      .where(eq(schema.comprobantes.pedidoId, p.id));
    expect(b).toMatchObject({
      tipo: 'boleta',
      serie: 'BBB1',
      numero: 1,
      total: '193.00',
    });
    const doc = nube.enviados[0] as { items: { unidad_de_medida: string }[] };
    expect(doc.items.map((i) => i.unidad_de_medida)).toEqual(['NIU', 'ZZ']);
    // Otro orders/paid no emite otra.
    await webhook('orders-paid', orden()).expect(200);
    await esperarWebhooks();
    expect(nube.enviados).toHaveLength(1);
  });

  it('SKU sin vincular: queda en revisión y se crea al vincularlo y reintentar', async () => {
    await webhook(
      'orders-create',
      orden({ financial_status: 'pending' }),
    ).expect(200);
    await esperarWebhooks();
    let sp = await shopifyPedido();
    expect(sp.estado).toBe('requiere_revision');
    expect(sp.pedidoId).toBeNull();
    expect((sp.motivos as string[])[0]).toContain(
      'SKU sin vincular: MOU-900-S',
    );

    const lista = (await admin.get('/api/shopify/pedidos').expect(200)).body;
    expect(lista[0]).toMatchObject({
      nombre: '#1001',
      estado: 'requiere_revision',
    });

    // Llega el pago mientras está en revisión: se guarda el estado.
    await webhook('orders-paid', orden({ financial_status: 'paid' })).expect(
      200,
    );
    await esperarWebhooks();
    sp = await shopifyPedido();
    expect(sp.estadoPago).toBe('paid');

    await vincularS();
    const r = await admin
      .post(`/api/shopify/pedidos/${sp.id}/reintentar`)
      .expect(201);
    expect(r.body.estado).toBe('creado');
    const [p] = await e.db
      .select()
      .from(schema.pedidos)
      .where(eq(schema.pedidos.id, r.body.pedidoId));
    expect(p.totalPagado).toBe('193.00');
    // El pago llegó cuando no había pedido: la boleta se emite al reintentar.
    const boletas = await e.db
      .select()
      .from(schema.comprobantes)
      .where(eq(schema.comprobantes.pedidoId, p.id));
    expect(boletas).toMatchObject([{ tipo: 'boleta', total: '193.00' }]);
    expect(nube.enviados).toHaveLength(1);
  });

  it('orders/create y orders/paid a la vez: un solo pedido, queda creado y con una boleta', async () => {
    await vincularS();
    // En producción ambos se procesan en paralelo: los dos ven que aún no hay
    // pedido y los dos intentan crearlo.
    const svc = app.get(ShopifyPedidosService);
    await Promise.all([svc.procesarOrden(orden()), svc.procesarPago(orden())]);

    const pedidos = await e.db
      .select()
      .from(schema.pedidos)
      .where(eq(schema.pedidos.canal, 'shopify'));
    expect(pedidos).toHaveLength(1);
    const sp = await shopifyPedido();
    expect(sp).toMatchObject({ estado: 'creado', pedidoId: pedidos[0].id });
    expect((sp.motivos as string[]).join(' ')).not.toMatch(
      /duplicate|duplicad/i,
    );
    const pagos = await e.db
      .select()
      .from(schema.pagos)
      .where(eq(schema.pagos.pedidoId, pedidos[0].id));
    expect(pagos).toHaveLength(1);
    expect(nube.enviados).toHaveLength(1);
  });

  it('pide revisión si falta la fecha o el distrito no tiene cobertura, y acepta completarlos', async () => {
    await vincularS();
    const sinDatos = orden({
      shipping_address: { address1: 'Av. Sáenz Peña 1', city: 'Callao' },
      line_items: [{ ...orden().line_items[0], properties: [] }],
    });
    await webhook('orders-create', sinDatos).expect(200);
    await esperarWebhooks();
    const sp = await shopifyPedido();
    expect(sp.estado).toBe('requiere_revision');
    expect(sp.motivos).toEqual([
      'Falta la fecha de entrega',
      'Distrito no reconocido o sin cobertura: "Callao"',
    ]);
    const r = await admin
      .post(`/api/shopify/pedidos/${sp.id}/reintentar`, {
        fechaEntrega: '2026-12-26',
        horario: 'Mañana (10 am – 12 pm)',
        distritoId: await e.distritoId('Surco'),
      })
      .expect(201);
    expect(r.body.estado).toBe('creado');
    const [p] = await e.db
      .select()
      .from(schema.pedidos)
      .where(eq(schema.pedidos.id, r.body.pedidoId));
    expect(p).toMatchObject({
      fechaEntrega: '2026-12-26',
      horaEntrega: '10:00:00',
    });
  });

  it('cancelación en Shopify cancela la comanda y libera los insumos', async () => {
    await vincularS();
    const rosa = await e.insumo('ROS-ROJ');
    const antes = (await e.disponibilidad.disponibleDe())(rosa.id);
    await webhook('orders-create', orden()).expect(200);
    await esperarWebhooks();
    await webhook(
      'orders-cancelled',
      orden({
        financial_status: 'refunded',
        cancelled_at: '2026-12-08T10:00:00-05:00',
        cancel_reason: 'customer',
      }),
    ).expect(200);
    await esperarWebhooks();

    const sp = await shopifyPedido();
    expect(sp.estado).toBe('cancelado');
    const [p] = await e.db
      .select()
      .from(schema.pedidos)
      .where(eq(schema.pedidos.id, sp.pedidoId!));
    expect(p.estado).toBe('cancelado');
    expect(p.totalPagado).toBe('0.00');
    expect((await e.disponibilidad.disponibleDe())(rosa.id)).toBe(antes);
  });

  it('publica en Shopify lo que se puede armar y solo vuelve a enviar si cambia', async () => {
    await admin
      .put('/api/shopify/config', {
        sincronizarStock: true,
        sincronizarPrecios: false,
        topeStock: 1000,
      })
      .expect(200);
    await vincularS();
    const sync = app.get(ShopifySyncService);
    await sync.sincronizar();
    const item = 'gid://shopify/InventoryItem/5001';
    const inicial = falso.ultimo(item)!;
    expect(inicial).toBeGreaterThan(2);

    // Sin cambios: no se envía nada nuevo.
    const envios = falso.inventario.length;
    await sync.sincronizar();
    expect(falso.inventario.length).toBe(envios);

    // Una venta de 2 ramos S (cualquier canal) baja 2 lo publicado.
    await webhook('orders-create', orden()).expect(200);
    await esperarWebhooks();
    await sync.sincronizar();
    expect(falso.ultimo(item)).toBe(inicial - 2);

    // Tope: nunca más que el configurado.
    await admin
      .put('/api/shopify/config', {
        sincronizarStock: true,
        sincronizarPrecios: false,
        topeStock: 3,
      })
      .expect(200);
    await sync.sincronizar();
    expect(falso.ultimo(item)).toBe(3);

    // Desactivar la talla en el ERP la deja en 0 en Shopify.
    const t = await tallaS();
    await e.db
      .update(schema.productoTallas)
      .set({ activo: false })
      .where(eq(schema.productoTallas.id, t.id));
    await sync.sincronizar();
    expect(falso.ultimo(item)).toBe(0);
  });

  it('precios: solo con el interruptor y solo cuando cambia el precio del ERP', async () => {
    const t = await vincularS();
    const sync = app.get(ShopifySyncService);
    await e.db
      .update(schema.productoTallas)
      .set({ precioBase: '99.00' })
      .where(eq(schema.productoTallas.id, t.id));
    await sync.sincronizar();
    expect(falso.precios).toHaveLength(0);

    await admin
      .put('/api/shopify/config', {
        sincronizarStock: true,
        sincronizarPrecios: true,
        topeStock: 20,
      })
      .expect(200);
    await sync.sincronizar();
    expect(falso.precios).toEqual([
      { productId: PRODUCTO, variantes: [{ id: VARIANTE_S, precio: 99 }] },
    ]);
    await sync.sincronizar();
    expect(falso.precios).toHaveLength(1);

    const registro = (await admin.get('/api/shopify/registro').expect(200))
      .body;
    expect(
      registro.some(
        (r: { tipo: string; ok: boolean }) => r.tipo === 'precio' && r.ok,
      ),
    ).toBe(true);
  });

  it('auto-vincula por SKU (foto del catálogo + talla) y lista los que no calzan', async () => {
    const productoId = await e.productoId('ramo-clasico-de-rosas');
    await e.db
      .update(schema.productos)
      .set({ imagenUrl: '/productos/catalogo/mou-900.webp' })
      .where(eq(schema.productos.id, productoId));
    const r = (await admin.post('/api/shopify/vinculos/auto').expect(201)).body;
    expect(r.vinculadas).toEqual(['MOU-900-S → Ramo Clásico de Rosas S']);
    expect(r.sinCalzar).toEqual([
      {
        id: VARIANTE_SIN_ERP,
        sku: 'NO-EXISTE',
        titulo: 'Producto sin ERP · Única',
      },
    ]);
    const panel = (await admin.get('/api/shopify/vinculos').expect(200)).body;
    expect(
      panel.variantes.find((v: { id: string }) => v.id === VARIANTE_S).vinculo,
    ).toBeTruthy();
  });

  it('registra los 3 webhooks sin duplicar y permite borrar los ajenos', async () => {
    process.env.SHOPIFY_WEBHOOK_BASE = 'https://erp.test';
    try {
      const antes = (await admin.get('/api/shopify/webhooks').expect(200)).body;
      expect(
        antes.esperados.map((w: { topic: string; registrado: boolean }) => [
          w.topic,
          w.registrado,
        ]),
      ).toEqual([
        ['ORDERS_CREATE', true],
        ['ORDERS_PAID', false],
        ['ORDERS_CANCELLED', false],
      ]);
      const r = (
        await admin.post('/api/shopify/webhooks/registrar').expect(201)
      ).body;
      expect(r.creados).toEqual(['ORDERS_PAID', 'ORDERS_CANCELLED']);
      expect(
        r.esperados.every((w: { registrado: boolean }) => w.registrado),
      ).toBe(true);
      // Otra vez: no duplica.
      const r2 = (
        await admin.post('/api/shopify/webhooks/registrar').expect(201)
      ).body;
      expect(r2.creados).toEqual([]);
      expect(falso.webhooks).toHaveLength(4);
      // El viejo no es del ERP y se puede borrar.
      const viejo = r2.existentes.find((w: { delErp: boolean }) => !w.delErp);
      expect(viejo.uri).toBe('https://viejo.test/hook');
      await http()
        .delete('/api/shopify/webhooks/2')
        .auth(tokens.admin, { type: 'bearer' })
        .expect(200);
      expect(falso.webhooks).toHaveLength(3);
      const c = (await admin.get('/api/shopify/conexion').expect(200)).body;
      expect(c).toMatchObject({ token: true, tienda: 'Mouregal' });
    } finally {
      delete process.env.SHOPIFY_WEBHOOK_BASE;
    }
  });

  it('vincula por nombre con vista previa, escribe el SKU del ERP y no publica stock apagado ni sin receta', async () => {
    const productoId = await e.productoId('ramo-clasico-de-rosas');
    await e.db
      .update(schema.productos)
      .set({ imagenUrl: '/productos/catalogo/mou-900.webp' })
      .where(eq(schema.productos.id, productoId));
    const V_M = 'gid://shopify/ProductVariant/7002';
    const V_30 = 'gid://shopify/ProductVariant/7003';
    falso.variantes.push(
      {
        id: V_M,
        sku: null,
        titulo: 'M',
        precio: 100,
        productId: 'gid://shopify/Product/9002',
        productoTitulo: '  ramo CLASICO  de rosas ',
        inventoryItemId: 'gid://shopify/InventoryItem/5002',
      },
      {
        id: V_30,
        sku: null,
        titulo: '30 rosas',
        precio: 100,
        productId: 'gid://shopify/Product/9002',
        productoTitulo: 'Ramo Clásico de Rosas',
        inventoryItemId: 'gid://shopify/InventoryItem/5003',
      },
    );

    // Vista previa: propone, no guarda.
    const prev = (
      await admin.get('/api/shopify/vinculos/por-nombre').expect(200)
    ).body;
    expect(prev.pares).toEqual([
      expect.objectContaining({
        variantId: V_M,
        erp: 'Ramo Clásico de Rosas M',
      }),
    ]);
    expect(
      prev.sinPareja.map((x: { variantId: string }) => x.variantId),
    ).toEqual([V_30]);
    expect(await e.db.select().from(schema.shopifyVinculos)).toHaveLength(0);

    // Al confirmar se guarda.
    await admin
      .post('/api/shopify/vinculos/por-nombre', {
        pares: [
          {
            variantId: prev.pares[0].variantId,
            productoTallaId: prev.pares[0].productoTallaId,
          },
        ],
      })
      .expect(201);
    expect(await e.db.select().from(schema.shopifyVinculos)).toHaveLength(1);

    // SKU del ERP: solo el SKU, a la variante vinculada sin SKU.
    const skus = (await admin.get('/api/shopify/skus').expect(200)).body;
    expect(skus.cambios).toEqual([
      expect.objectContaining({ sku: 'MOU-900-M' }),
    ]);
    await admin
      .post('/api/shopify/skus', { vinculoIds: [skus.cambios[0].vinculoId] })
      .expect(201);
    expect(falso.skus).toEqual([
      {
        productId: 'gid://shopify/Product/9002',
        variantes: [{ id: V_M, sku: 'MOU-900-M' }],
      },
    ]);
    const [b] = await e.db.select().from(schema.shopifyVinculos);
    expect(b.sku).toBe('MOU-900-M');

    // El stock viene apagado: "Sincronizar ahora" no envía stock.
    const r0 = (await admin.get('/api/shopify/sincronizar/resumen').expect(200))
      .body;
    expect(r0).toMatchObject({ publicarStock: false, total: 1, cambian: 1 });
    await admin.post('/api/shopify/sincronizar').expect(201);
    expect(falso.inventario).toHaveLength(0);

    // Sin receta: se salta (no se publica 0) aunque el stock esté encendido.
    const [m] = await e.db
      .select()
      .from(schema.productoTallas)
      .where(eq(schema.productoTallas.id, b.productoTallaId));
    await e.db
      .delete(schema.recetaLineas)
      .where(eq(schema.recetaLineas.productoTallaId, m.id));
    await admin
      .put('/api/shopify/config', {
        sincronizarStock: true,
        sincronizarPrecios: false,
        topeStock: 20,
      })
      .expect(200);
    const r1 = (await admin.get('/api/shopify/sincronizar/resumen').expect(200))
      .body;
    expect(r1).toMatchObject({ publicarStock: true, cambian: 0, enCero: [] });
    expect(r1.saltadas).toEqual([
      expect.objectContaining({ motivo: 'sin_receta' }),
    ]);
    await admin.post('/api/shopify/sincronizar').expect(201);
    expect(falso.inventario).toHaveLength(0);
    const panel = (await admin.get('/api/shopify/vinculos').expect(200)).body;
    expect(
      panel.variantes.find((v: { id: string }) => v.id === V_M).vinculo
        .saltoStock,
    ).toBe('sin_receta');
  });

  it('calcula el envío del checkout con el tarifario y registra el servicio en Shopify', async () => {
    const tarifa = (rate: object, firma?: string) => {
      const crudo = JSON.stringify({ rate });
      const r = http()
        .post('/api/shopify/tarifas')
        .set('Content-Type', 'application/json');
      if (firma !== undefined) r.set('X-Shopify-Hmac-Sha256', firma);
      return r.send(crudo);
    };
    const firmar = (rate: object) =>
      createHmac('sha256', SECRETO)
        .update(JSON.stringify({ rate }))
        .digest('base64');
    const ramo = {
      name: 'Ramo Clásico de Rosas - S',
      sku: 'MOU-900-S',
      quantity: 1,
      price: 8900,
      product_id: 9001,
    };
    const peluche = {
      name: 'Producto sin ERP',
      quantity: 1,
      price: 5000,
      product_id: 9099,
    };
    const lima = {
      destination: {
        country: 'PE',
        province: 'LIM',
        city: 'Lima',
        address1: 'Av. Larco 123',
      },
      items: [{ ...ramo, properties: { Distrito: 'Miraflores' } }],
      currency: 'PEN',
    };

    // Público (sin token), con o sin firma; una firma falsa se rechaza.
    const r1 = await tarifa(lima, firmar(lima)).expect(200);
    expect(r1.body).toEqual({
      rates: [
        {
          service_name: 'Delivery en Lima – Miraflores',
          service_code: 'MOUREGAL_LIMA',
          total_price: '1200',
          currency: 'PEN',
        },
      ],
    });
    await tarifa(lima, 'firma-falsa').expect(401);

    // Distrito por la dirección; envío gratis desde S/ 220.
    const caro = await tarifa({
      destination: {
        province: 'Lima',
        city: 'Lima',
        address1: 'Calle 1, San Isidro',
      },
      items: [{ ...ramo, quantity: 3 }],
    }).expect(200);
    expect(caro.body.rates[0]).toMatchObject({
      service_name: 'Delivery en Lima – San Isidro',
      total_price: '0',
    });

    // Lima fuera del tarifario: sin tarifas (por defecto).
    const fuera = await tarifa({
      destination: { province: 'LIM', city: 'Lima', address1: 'Km 40' },
      items: [{ ...ramo, properties: { Distrito: 'Punta Hermosa' } }],
    }).expect(200);
    expect(fuera.body.rates).toEqual([]);

    // Provincia: con un ramo no hay tarifas; solo no perecibles → Shalom.
    const prov = { country: 'PE', province: 'Arequipa', city: 'Arequipa' };
    expect(
      (await tarifa({ destination: prov, items: [ramo, peluche] }).expect(200))
        .body.rates,
    ).toEqual([]);
    const shalom = await tarifa({ destination: prov, items: [peluche] }).expect(
      200,
    );
    expect(shalom.body.rates).toEqual([
      expect.objectContaining({
        service_code: 'MOUREGAL_SHALOM',
        total_price: '500',
      }),
    ]);

    // Los ajustes cambian la tarifa (sin esperar el minuto de caché).
    const cfg = (await admin.get('/api/shopify/estado').expect(200)).body
      .config;
    expect(cfg).toMatchObject({
      tarifaShalom: '5.00',
      envioGratisDesde: '220.00',
      tarifaFueraCobertura: false,
    });
    await admin
      .put('/api/shopify/config', {
        ...cfg,
        tarifaShalom: 7,
        tarifaFueraCobertura: true,
        topeStock: 20,
      })
      .expect(200);
    expect(
      (await tarifa({ destination: prov, items: [peluche] }).expect(200)).body
        .rates[0].total_price,
    ).toBe('700');

    // Cada consulta queda en el registro.
    await new Promise((r) => setTimeout(r, 100));
    const registro = await e.db
      .select()
      .from(schema.shopifySyncLog)
      .where(eq(schema.shopifySyncLog.tipo, 'tarifas'));
    expect(registro.length).toBeGreaterThanOrEqual(5);
    expect(registro.map((x) => x.descripcion)).toContain(
      'Envío a Miraflores (por propiedad): Delivery en Lima – Miraflores: S/ 12.00',
    );

    // Servicio de envío: el error exacto de Shopify, y luego registrar sin duplicar.
    falso.errorCarrier =
      'Carrier Calculated Shipping must be enabled for your store';
    const mal = await admin.post('/api/shopify/envio/servicio').expect(201);
    expect(mal.body).toMatchObject({
      ok: false,
      error: falso.errorCarrier,
      carrier: null,
    });
    falso.errorCarrier = '';
    const bien = await admin.post('/api/shopify/envio/servicio').expect(201);
    expect(bien.body.ok).toBe(true);
    expect(bien.body.carrier).toMatchObject({ active: true });
    expect(bien.body.carrier.callbackUrl).toMatch(/\/api\/shopify\/tarifas$/);
    await admin.post('/api/shopify/envio/servicio').expect(201);
    expect(falso.carriers).toHaveLength(1);
    await http()
      .get('/api/shopify/envio/servicio')
      .auth(tokens.vendedora, { type: 'bearer' })
      .expect(403);
  });

  it('pedido a provincia (agencia Shalom): se crea sin fecha ni distrito y no va a revisión', async () => {
    await vincularS();
    const provincia = orden({
      shipping_address: {
        name: 'Ana Pérez',
        address1: 'Calle Mercaderes 100',
        city: 'Arequipa',
        province: 'Arequipa',
      },
      note_attributes: [
        { name: 'Agencia Shalom', value: 'Arequipa – Av. Ejército' },
      ],
      shipping_lines: [
        {
          title: 'Agencia Shalom – flete se paga en destino',
          code: 'MOUREGAL_SHALOM',
          price: '5.00',
        },
      ],
      total_shipping_price_set: { shop_money: { amount: '5.00' } },
      line_items: [{ ...orden().line_items[0], properties: [] }],
    });
    await webhook('orders-create', provincia).expect(200);
    await esperarWebhooks();
    const sp = await shopifyPedido();
    expect(sp.estado).toBe('creado');
    expect(sp.motivos).toEqual([
      'Provincia: despachar por Agencia Shalom: Arequipa – Av. Ejército',
    ]);
    expect(sp.entrega).toMatchObject({
      provincia: true,
      agenciaShalom: 'Arequipa – Av. Ejército',
    });
    const [p] = await e.db
      .select()
      .from(schema.pedidos)
      .where(eq(schema.pedidos.id, sp.pedidoId!));
    expect(p).toMatchObject({
      tipoEntrega: 'recojo',
      distritoId: null,
      vehiculo: null,
      direccion: 'Agencia Shalom: Arequipa – Av. Ejército',
      costoEnvio: '5.00',
    });
    expect(p.referencia).toContain('Calle Mercaderes 100');
  });

  it('tema en vivo: fecha legible + _fecha_iso, «Para» y «De» en la dedicatoria', async () => {
    await vincularS();
    const vivo = orden({
      line_items: [
        {
          ...orden().line_items[0],
          properties: [
            { name: 'Fecha de entrega', value: 'jueves 24 de diciembre' },
            { name: '_fecha_iso', value: '2026-12-24' },
            { name: 'Horario de entrega', value: 'Mañana (10 am – 12 pm)' },
            { name: 'Para', value: 'Carmen Pérez' },
            { name: 'De', value: 'Juan' },
            { name: 'Dedicatoria', value: 'Feliz Navidad, mamá' },
          ],
        },
      ],
    });
    await webhook('orders-create', vivo).expect(200);
    await esperarWebhooks();
    const sp = await shopifyPedido();
    expect(sp.estado).toBe('creado');
    const [p] = await e.db
      .select()
      .from(schema.pedidos)
      .where(eq(schema.pedidos.id, sp.pedidoId!));
    expect(p).toMatchObject({
      tipoEntrega: 'delivery',
      fechaEntrega: '2026-12-24',
      horaEntrega: '10:00:00',
      nombreReceptor: 'Carmen Pérez',
      dedicatoria: 'Feliz Navidad, mamá — De: Juan',
      distritoId: await e.distritoId('Miraflores'),
    });
  });

  it('recojo en tienda (atributo «Tipo de entrega»): sin distrito ni dirección y no va a revisión', async () => {
    await vincularS();
    const recojo = orden({
      shipping_address: null,
      billing_address: { name: 'Ana Pérez', phone: '+51987654321' },
      note_attributes: [{ name: 'Tipo de entrega', value: 'Recojo en tienda' }],
      shipping_lines: [],
      total_shipping_price_set: { shop_money: { amount: '0.00' } },
      total_price: '179.00',
    });
    await webhook('orders-create', recojo).expect(200);
    await esperarWebhooks();
    const sp = await shopifyPedido();
    expect(sp.estado).toBe('creado');
    expect(sp.motivos).toEqual(['Recoge en tienda']);
    expect(sp.entrega).toMatchObject({ recojoTienda: true, provincia: false });
    const [p] = await e.db
      .select()
      .from(schema.pedidos)
      .where(eq(schema.pedidos.id, sp.pedidoId!));
    expect(p).toMatchObject({
      tipoEntrega: 'recojo',
      distritoId: null,
      direccion: null,
      vehiculo: null,
      fechaEntrega: '2026-12-24',
      horaEntrega: '14:00:00',
      costoEnvio: '0.00',
    });
  });

  it('la administración es solo del admin', async () => {
    await http()
      .get('/api/shopify/estado')
      .auth(tokens.vendedora, { type: 'bearer' })
      .expect(403);
    const r = await admin.get('/api/shopify/estado').expect(200);
    expect(r.body).toMatchObject({ configurado: true, vinculos: 0 });
  });
});
