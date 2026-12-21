import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppModule } from '../app.module';
import { HttpExceptionFilter } from '../common/filters/http-exception.filter';
import { DB } from '../db/db.module';
import * as schema from '../db/schema';
import { crearEntornoDePrueba, type EntornoDePrueba } from './db-test';

jest.setTimeout(120_000);

const PASSWORD = 'clave-de-prueba';
type Rol = 'admin' | 'vendedora' | 'produccion';

// PNG de 1×1 válido.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** Tienda: compra de trabajadora, fiado, pago de deuda, foto del pago y reclamos. */
describe('Tienda: trabajadoras, crédito, deudas, fotos de pago y reclamos (e2e)', () => {
  let e: EntornoDePrueba;
  let app: INestApplication;
  const tokens = {} as Record<Rol, string>;

  beforeEach(async () => {
    process.env.DATABASE_URL = 'postgres://no-se-usa';
    process.env.JWT_SECRET = 'test-access';
    process.env.JWT_REFRESH_SECRET = 'test-refresh';
    process.env.FOTOS_DIR = mkdtempSync(join(tmpdir(), 'fotos-'));
    delete process.env.PERMITIR_ENTREGA_CON_SALDO;
    e = await crearEntornoDePrueba();
    await e.db
      .update(schema.usuarios)
      .set({ passwordHash: await bcrypt.hash(PASSWORD, 4) });
    const m = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DB)
      .useValue(e.db)
      .compile();
    app = m.createNestApplication({ logger: ['error'] });
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    for (const rol of ['admin', 'vendedora', 'produccion'] as const) {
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
  });

  const como = (rol: Rol) => {
    const http = app.getHttpServer();
    const a = { type: 'bearer' } as const;
    return {
      get: (u: string) => request(http).get(u).auth(tokens[rol], a),
      post: (u: string, b: object = {}) =>
        request(http).post(u).auth(tokens[rol], a).send(b),
      put: (u: string, b: object) =>
        request(http).put(u).auth(tokens[rol], a).send(b),
      subir: (u: string, campo: string, archivo: Buffer) =>
        request(http)
          .post(u)
          .auth(tokens[rol], a)
          .attach(campo, archivo, 'foto.png'),
    };
  };

  const itemRamoS = async () => ({
    productoId: await e.productoId('ramo-clasico-de-rosas'),
    talla: 'S',
    cantidad: 1,
    florId: (await e.insumo('ROS-ROJ')).id,
    extraIds: [],
  });
  const usuarioId = async (email: string) =>
    (
      await e.db
        .select({ id: schema.usuarios.id })
        .from(schema.usuarios)
        .where(eq(schema.usuarios.email, email))
    )[0].id;
  const rosas = async () => Number((await e.insumo('ROS-ROJ')).stockActual);

  it('compra de trabajadora pagada: 10 % fijo, descuenta stock y queda entregada', async () => {
    const stock = await rosas();
    const r = await como('vendedora')
      .post('/api/pedidos/venta-rapida', {
        items: [await itemRamoS()],
        pagos: [{ metodo: 'efectivo', monto: 80.1 }],
        trabajadora: {
          usuarioId: await usuarioId('produccion@test.pe'),
          modalidad: 'pagado',
        },
      })
      .expect(201);
    expect(Number(r.body.descuento)).toBe(8.9);
    expect(Number(r.body.total)).toBe(80.1);
    expect(r.body.estado).toBe('entregado');
    expect(r.body.motivoDescuento).toContain('Compra de trabajadora');
    expect(await rosas()).toBe(stock - 12);
  });

  it('compra de trabajadora como deuda: se entrega con saldo y se paga después', async () => {
    const trabajadora = {
      usuarioId: await usuarioId('produccion@test.pe'),
      modalidad: 'deuda',
    };
    const a = await como('vendedora')
      .post('/api/pedidos/venta-rapida', {
        items: [await itemRamoS()],
        trabajadora,
      })
      .expect(201);
    expect(a.body.estado).toBe('entregado');
    expect(Number(a.body.totalPagado)).toBe(0);
    // Su segunda compra queda en la misma ficha.
    const b = await como('vendedora')
      .post('/api/pedidos/venta-rapida', {
        items: [await itemRamoS()],
        pagos: [{ metodo: 'yape', monto: 30.1 }],
        trabajadora,
      })
      .expect(201);
    expect(b.body.clienteId).toBe(a.body.clienteId);

    const deudas = (
      await como('vendedora').get('/api/clientes/deudas').expect(200)
    ).body;
    expect(deudas).toHaveLength(1);
    expect(deudas[0].deuda).toBe(130.1);
    expect(deudas[0].trabajadora).toBeTruthy();

    // Paga 100: 80.10 cubre la primera (más antigua) y 19.90 va a la segunda.
    await como('vendedora').post('/api/caja/abrir', { fondo: 0 }).expect(201);
    const p = await como('vendedora')
      .post(`/api/clientes/${a.body.clienteId}/pago-deuda`, {
        partes: [
          { metodo: 'efectivo', monto: 60 },
          { metodo: 'plin', monto: 40, referencia: 'PL-1' },
        ],
      })
      .expect(201);
    expect(p.body.cobrado).toBe(100);
    expect(p.body.deudaQueda).toBe(30.1);
    const [pa, pb] = await Promise.all(
      [a.body.id, b.body.id].map(
        async (id: string) =>
          (
            await e.db
              .select()
              .from(schema.pedidos)
              .where(eq(schema.pedidos.id, id))
          )[0],
      ),
    );
    expect(Number(pa.totalPagado)).toBe(80.1);
    expect(Number(pb.totalPagado)).toBe(50);
    // No se puede pagar más de lo que debe.
    await como('vendedora')
      .post(`/api/clientes/${a.body.clienteId}/pago-deuda`, {
        partes: [{ metodo: 'efectivo', monto: 31 }],
      })
      .expect(400);
    // El efectivo entra a la caja de quien cobró.
    const caja = (await como('vendedora').get('/api/caja').expect(200)).body;
    expect(JSON.stringify(caja)).toContain('60');
  });

  it('fiado: solo con crédito del admin, respeta el límite y deja entregar con saldo', async () => {
    // Una primera compra crea al cliente.
    const primera = await como('vendedora')
      .post('/api/pedidos/venta-rapida', {
        items: [await itemRamoS()],
        pagos: [{ metodo: 'efectivo', monto: 89 }],
        cliente: { nombre: 'Bodega Rosita', telefono: '900000001' },
      })
      .expect(201);
    const clienteId = primera.body.clienteId;
    const fiar = async () =>
      como('vendedora').post('/api/pedidos/venta-rapida', {
        items: [await itemRamoS()],
        cliente: { id: clienteId },
        aCredito: true,
      });

    expect((await fiar()).status).toBe(400); // sin crédito
    await como('vendedora')
      .put(`/api/clientes/${clienteId}/credito`, { activo: true, limite: 100 })
      .expect(403); // solo admin
    await como('admin')
      .put(`/api/clientes/${clienteId}/credito`, { activo: true, limite: 100 })
      .expect(200);

    const stock = await rosas();
    const ok = await fiar();
    if (ok.status !== 201) console.log(JSON.stringify(ok.body));
    expect(ok.status).toBe(201);
    expect(ok.body.estado).toBe('entregado');
    expect(await rosas()).toBe(stock - 12);
    const segunda = await fiar(); // 89 + 89 > 100
    expect(segunda.status).toBe(400);
    expect(segunda.body.message).toContain('límite');
    expect(await rosas()).toBe(stock - 12);

    const ficha = (
      await como('vendedora').get(`/api/clientes/${clienteId}`).expect(200)
    ).body;
    expect(ficha.credito).toEqual({ activo: true, limite: 100, deuda: 89 });
  });

  it('foto del pago (captura del Yape) se sube y se ve en los pagos del pedido', async () => {
    const v = await como('vendedora')
      .post('/api/pedidos/venta-rapida', {
        items: [await itemRamoS()],
        pagos: [
          { metodo: 'efectivo', monto: 30 },
          { metodo: 'yape', monto: 59, referencia: '123456' },
        ],
      })
      .expect(201);
    const lista = (
      await como('vendedora').get(`/api/pedidos/${v.body.id}/pagos`).expect(200)
    ).body as { id: string; metodo: string; evidencias: unknown[] }[];
    const yape = lista.find((p) => p.metodo === 'yape')!;
    await como('vendedora')
      .subir(
        `/api/pagos/${yape.id}/evidencias`,
        'foto',
        Buffer.from('no es foto'),
      )
      .expect(400);
    const f = await como('vendedora')
      .subir(`/api/pagos/${yape.id}/evidencias`, 'foto', PNG)
      .expect(201);
    const despues = (
      await como('vendedora').get(`/api/pedidos/${v.body.id}/pagos`).expect(200)
    ).body as { id: string; evidencias: { id: string }[] }[];
    expect(despues.find((p) => p.id === yape.id)!.evidencias).toHaveLength(1);
    const img = await como('vendedora')
      .get(`/api/pagos/evidencias/${f.body.id}`)
      .expect(200);
    expect(img.headers['content-type']).toContain('image/png');
  });

  it('reclamo: rehacer crea una reposición sin costo que reserva stock; cerrar sin rehacer', async () => {
    const original = await como('vendedora')
      .post('/api/pedidos/venta-rapida', {
        items: [await itemRamoS()],
        pagos: [{ metodo: 'efectivo', monto: 89 }],
      })
      .expect(201);
    const r = await como('vendedora')
      .post(`/api/pedidos/${original.body.id}/reclamos`, {
        motivo: 'flor_mal_puesta',
        descripcion: 'Pidió rosas rojas y llevaron rosadas',
      })
      .expect(201);
    expect(
      (await como('vendedora').get('/api/reclamos/abiertos').expect(200)).body
        .abiertos,
    ).toBe(1);

    const stock = await rosas();
    const rehecho = await como('vendedora')
      .post(`/api/reclamos/${r.body.id}/rehacer`, {
        fechaEntrega: '2030-01-10',
        horaEntrega: '15:00',
      })
      .expect(201);
    const repo = (
      await como('vendedora')
        .get(`/api/pedidos/${rehecho.body.pedido.id}`)
        .expect(200)
    ).body;
    expect(Number(repo.total)).toBe(0);
    expect(repo.estado).toBe('pendiente');
    expect(repo.motivoDescuento).toContain(original.body.codigo);
    // Reserva (no descuenta) hasta que Producción confirme el consumo.
    expect(await rosas()).toBe(stock);
    const disp = await como('vendedora').post('/api/cotizaciones', {
      ...(await itemRamoS()),
    });
    expect(disp.status).toBeLessThan(300);

    const lista = (await como('vendedora').get('/api/reclamos').expect(200))
      .body;
    expect(lista[0].estado).toBe('rehecho');
    expect(lista[0].codigoReposicion).toBe(repo.codigo);
    await como('vendedora')
      .post(`/api/reclamos/${r.body.id}/rehacer`, {
        fechaEntrega: '2030-01-10',
        horaEntrega: '15:00',
      })
      .expect(400);

    const otro = await como('vendedora')
      .post(`/api/pedidos/${original.body.id}/reclamos`, {
        motivo: 'demora',
        descripcion: 'Llegó una hora tarde',
      })
      .expect(201);
    await como('vendedora')
      .post(`/api/reclamos/${otro.body.id}/cerrar`, {
        resolucion: 'Se le devolvió el envío',
      })
      .expect(201);
    await como('produccion')
      .post(`/api/pedidos/${original.body.id}/reclamos`, {
        motivo: 'otro',
        descripcion: 'xx yy',
      })
      .expect(403);
  });
});
