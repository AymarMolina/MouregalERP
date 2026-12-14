import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../app.module';
import { HttpExceptionFilter } from '../common/filters/http-exception.filter';
import { DB } from '../db/db.module';
import * as schema from '../db/schema';
import { ShopifyClient } from '../modules/shopify/shopify.client';
import { ShopifyPedidosService } from '../modules/shopify/shopify-pedidos.service';
import { ShopifySyncService } from '../modules/shopify/shopify-sync.service';
import { crearEntornoDePrueba, type EntornoDePrueba } from './db-test';

jest.setTimeout(180_000);

/**
 * Pruebas REALES contra la cuenta demo de Nubefact (no van a SUNAT). No
 * corren con `pnpm test`: solo con NUBEFACT_DEMO=1 y NUBEFACT_RUTA/TOKEN en
 * apps/api/.env. La base es PGlite (no toca Neon).
 *
 *   NUBEFACT_DEMO=1 pnpm --filter api test -- nubefact-demo
 */
const correr = process.env.NUBEFACT_DEMO === '1' ? describe : describe.skip;

correr('Nubefact demo (real)', () => {
  let e: EntornoDePrueba;
  let app: INestApplication;
  let token = '';
  const resultados: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgres://no-se-usa';
    process.env.JWT_SECRET = 'test-access';
    process.env.JWT_REFRESH_SECRET = 'test-refresh';
    e = await crearEntornoDePrueba();
    await e.db
      .update(schema.usuarios)
      .set({ passwordHash: await bcrypt.hash('clave', 4) });
    const m = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DB)
      .useValue(e.db)
      // Nada de Shopify real en esta prueba.
      .overrideProvider(ShopifyClient)
      .useValue({})
      .compile();
    app = m.createNestApplication({ logger: ['error', 'warn', 'log'] });
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    app.get(ShopifySyncService).solicitar = () => undefined;
    const r = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: 'admin@test.pe', password: 'clave' })
      .expect(200);
    token = r.body.accessToken;
  });

  afterAll(async () => {
    console.log(`\nRESULTADOS NUBEFACT DEMO\n${resultados.join('\n')}\n`);
    await app?.close();
    await e?.cerrar();
  });

  const post = (u: string, b: object = {}) =>
    request(app.getHttpServer())
      .post(u)
      .auth(token, { type: 'bearer' })
      .send(b);

  async function pedidoPagado(cantidad: number, descuento = 0) {
    const r = await post('/api/pedidos', {
      canal: 'vendedora',
      cliente: { nombre: 'Cliente Demo', telefono: '987654321' },
      items: [
        {
          productoId: await e.productoId('ramo-clasico-de-rosas'),
          talla: 'S',
          cantidad,
          florId: (await e.insumo('ROS-ROJ')).id,
          extraIds: [],
        },
      ],
      fechaEntrega: '2026-12-30',
      horaEntrega: '15:30',
      tipoEntrega: 'recojo',
      porcentajeAdelanto: 0,
      ...(descuento ? { descuento, motivoDescuento: 'Prueba demo' } : {}),
    });
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    await post(`/api/pedidos/${r.body.id}/pagos`, {
      metodo: 'efectivo',
      monto: Number(r.body.total),
    }).expect(201);
    return r.body as { id: string; codigo: string; total: string };
  }

  function anotar(caso: string, c: Record<string, unknown>) {
    resultados.push(
      `${caso}: ${String(c.numeroCompleto)} total S/ ${String(c.total)} estado=${String(c.estado)} aceptada_por_sunat=${String(c.aceptadaSunat)}${c.sunatDescripcion ? ` sunat="${String(c.sunatDescripcion)}"` : ''}${c.errores ? ` errores="${String(c.errores)}"` : ''} pdf=${String(c.enlacePdf)}`,
    );
  }

  it('1. boleta a VARIOS por S/ 89, y 4. su nota de crédito', async () => {
    const p = await pedidoPagado(1);
    const b = await post(`/api/comprobantes/venta/pedido/${p.id}`, {
      tipo: 'boleta',
    });
    expect(b.status).toBe(201);
    anotar('1. Boleta VARIOS S/ 89', b.body);
    expect(['enviado', 'aceptado']).toContain(b.body.estado);

    const nc = await post(`/api/comprobantes/${b.body.id}/nota-credito`, {
      motivo: 'Prueba demo: anulación de la operación',
    });
    expect(nc.status).toBe(201);
    anotar('4. Nota de crédito de la boleta', nc.body);
    expect(['enviado', 'aceptado']).toContain(nc.body.estado);
  });

  it('2. boleta con DNI por S/ 750', async () => {
    const p = await pedidoPagado(9, 51);
    expect(Number(p.total)).toBe(750);
    const b = await post(`/api/comprobantes/venta/pedido/${p.id}`, {
      tipo: 'boleta',
      cliente: {
        tipoDoc: 'dni',
        numero: '45678912',
        denominacion: 'Ana Pérez Demo',
      },
    });
    expect(b.status).toBe(201);
    anotar('2. Boleta DNI S/ 750', b.body);
    expect(['enviado', 'aceptado']).toContain(b.body.estado);
  });

  it('3. factura con RUC', async () => {
    const p = await pedidoPagado(1);
    const f = await post(`/api/comprobantes/venta/pedido/${p.id}`, {
      tipo: 'factura',
      cliente: {
        tipoDoc: 'ruc',
        numero: '20131312955',
        denominacion:
          'SUPERINTENDENCIA NACIONAL DE ADUANAS Y DE ADMINISTRACION TRIBUTARIA - SUNAT',
        direccion: 'Av. Garcilaso de la Vega 1472, Lima',
      },
    });
    expect(f.status).toBe(201);
    anotar('3. Factura RUC S/ 89', f.body);
    expect(['enviado', 'aceptado']).toContain(f.body.estado);
  });

  it('5. pedido de Shopify con delivery, pagado', async () => {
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
    await e.db.insert(schema.shopifyVinculos).values({
      productoTallaId: t.id,
      shopifyProductId: '9001',
      shopifyVariantId: '7001',
      sku: 'MOU-900-S',
      titulo: 'Ramo Clásico de Rosas - S',
    });
    await app.get(ShopifyPedidosService).procesarPago({
      id: 990000000000 + Math.floor(Math.random() * 1e6),
      name: '#D-DEMO',
      email: 'demo@example.com',
      currency: 'PEN',
      total_price: '193.00',
      total_discounts: '10.00',
      financial_status: 'paid',
      customer: { first_name: 'Ana', last_name: 'Demo', phone: '+51987654321' },
      shipping_address: {
        name: 'Ana Demo',
        address1: 'Av. Larco 123',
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
            { name: 'Quién recibe', value: 'Carmen Demo' },
            { name: 'Teléfono de quien recibe', value: '944 333 222' },
          ],
        },
      ],
    } as never);
    const todos = await e.db.select().from(schema.comprobantes);
    const shop = todos.find((x) => Number(x.total) === 193);
    expect(shop).toBeDefined();
    anotar('5. Shopify con delivery S/ 193', {
      numeroCompleto: `${shop!.serie}-${shop!.numero}`,
      total: shop!.total,
      estado: shop!.estado,
      aceptadaSunat: shop!.aceptadaSunat,
      sunatDescripcion: shop!.sunatDescripcion,
      errores: shop!.errores,
      enlacePdf: shop!.enlacePdf,
    });
    const items = (shop!.solicitud as { items: { unidad_de_medida: string }[] })
      .items;
    expect(items.map((i) => i.unidad_de_medida)).toEqual(['NIU', 'ZZ']);
  });
});
