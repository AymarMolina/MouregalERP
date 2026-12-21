import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import request from 'supertest';
import { AppModule } from '../app.module';
import { HttpExceptionFilter } from '../common/filters/http-exception.filter';
import { DB } from '../db/db.module';
import * as schema from '../db/schema';
import { crearEntornoDePrueba, type EntornoDePrueba } from './db-test';

jest.setTimeout(90_000);

const PASSWORD = 'clave-de-prueba';
const RANGO = 'desde=2000-01-01&hasta=2100-01-01';
type Rol = 'admin' | 'vendedora' | 'recepcion';

type MetodoReporte = { metodo: string; monto: number; cantidad: number };
type CajaHistorial = { id: string; usuarioId: string; abierta: boolean };

/** Reporte e historial de caja: cifras por método, cierre y control de acceso. */
describe('Reporte de caja (e2e)', () => {
  let e: EntornoDePrueba;
  let app: INestApplication;
  const tokens = {} as Record<Rol, string>;

  beforeEach(async () => {
    process.env.DATABASE_URL = 'postgres://no-se-usa';
    process.env.JWT_SECRET = 'test-access';
    process.env.JWT_REFRESH_SECRET = 'test-refresh';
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
    for (const rol of ['admin', 'vendedora', 'recepcion'] as const) {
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
    };
  };

  const itemRamoS = async () => ({
    productoId: await e.productoId('ramo-clasico-de-rosas'),
    talla: 'S',
    cantidad: 1,
    florId: (await e.insumo('ROS-ROJ')).id,
    extraIds: [],
  });

  const metodo = (lista: MetodoReporte[], m: string) =>
    lista.find((x) => x.metodo === m);

  it('abrir, cobrar en efectivo y Yape, movimiento, cerrar y ver el reporte', async () => {
    await como('vendedora').post('/api/caja/abrir', { fondo: 100 }).expect(201);
    // 89 = 39 efectivo + 50 Yape; luego otra venta de 89 toda en efectivo.
    await como('vendedora')
      .post('/api/pedidos/venta-rapida', {
        items: [await itemRamoS()],
        pagos: [
          { metodo: 'efectivo', monto: 39 },
          { metodo: 'yape', monto: 50, referencia: 'YP-123' },
        ],
      })
      .expect(201);
    await como('vendedora')
      .post('/api/pedidos/venta-rapida', {
        items: [await itemRamoS()],
        pagos: [{ metodo: 'efectivo', monto: 89 }],
      })
      .expect(201);
    await como('vendedora')
      .post('/api/caja/movimientos', {
        tipo: 'egreso',
        monto: 20,
        motivo: 'Taxi',
      })
      .expect(201);
    await como('vendedora')
      .post('/api/caja/movimientos', {
        tipo: 'ingreso',
        monto: 10,
        motivo: 'Sencillo',
      })
      .expect(201);

    // Con la caja abierta el reporte ya sale, sin contado.
    const abierta = (await como('vendedora').get('/api/caja').expect(200)).body
      .abierta;
    const id = abierta.caja.id as string;
    const previo = (
      await como('vendedora').get(`/api/caja/${id}/reporte`).expect(200)
    ).body;
    expect(previo.abierta).toBe(true);
    expect(previo.contado).toBeNull();
    expect(previo.esperado).toBe(218); // 100 + 128 − 20 + 10

    await como('vendedora')
      .post('/api/caja/cerrar', { contado: 215, nota: 'Faltó sencillo' })
      .expect(201);

    // Un cobro después del cierre no entra en el reporte de esa caja.
    await como('vendedora')
      .post('/api/pedidos/venta-rapida', {
        items: [await itemRamoS()],
        pagos: [{ metodo: 'plin', monto: 89 }],
      })
      .expect(201);

    const r = (
      await como('vendedora').get(`/api/caja/${id}/reporte`).expect(200)
    ).body;
    expect(r.abierta).toBe(false);
    expect(r.usuarioNombre).toBe('Usuario vendedora');
    expect(r.fondo).toBe(100);
    expect(r.efectivoCobrado).toBe(128);
    expect(r.totalCobrado).toBe(178);
    expect(r.ingresos).toBe(10);
    expect(r.egresos).toBe(20);
    expect(r.esperado).toBe(218);
    expect(r.contado).toBe(215);
    expect(r.diferencia).toBe(-3);
    expect(r.nota).toBe('Faltó sencillo');
    expect(metodo(r.porMetodo, 'efectivo')).toEqual({
      metodo: 'efectivo',
      monto: 128,
      cantidad: 2,
    });
    expect(metodo(r.porMetodo, 'yape')).toEqual({
      metodo: 'yape',
      monto: 50,
      cantidad: 1,
    });
    expect(metodo(r.porMetodo, 'plin')).toEqual({
      metodo: 'plin',
      monto: 0,
      cantidad: 0,
    });
    expect(metodo(r.porMetodo, 'tarjeta')?.monto).toBe(0);
    expect(metodo(r.porMetodo, 'transferencia')?.monto).toBe(0);
    expect(r.cobros).toHaveLength(3);
    const yape = r.cobros.find((c: { metodo: string }) => c.metodo === 'yape');
    expect(yape).toMatchObject({ monto: 50, referencia: 'YP-123' });
    expect(yape.codigo).toBeTruthy();
    expect(r.movimientos).toHaveLength(2);

    // Historial: la vendedora ve su caja cerrada con las mismas cifras.
    const h = (
      await como('vendedora').get(`/api/caja/historial?${RANGO}`).expect(200)
    ).body;
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({
      id,
      abierta: false,
      fondo: 100,
      efectivoCobrado: 128,
      esperado: 218,
      contado: 215,
      diferencia: -3,
    });
    // Sin fechas usa los últimos 30 días, que incluyen hoy.
    expect(
      (await como('vendedora').get('/api/caja/historial').expect(200)).body,
    ).toHaveLength(1);
    // Un rango sin cajas devuelve vacío; un rango al revés, 400.
    expect(
      (
        await como('vendedora')
          .get('/api/caja/historial?desde=2001-01-01&hasta=2001-01-31')
          .expect(200)
      ).body,
    ).toHaveLength(0);
    await como('vendedora')
      .get('/api/caja/historial?desde=2026-02-01&hasta=2026-01-01')
      .expect(400);
  });

  it('cada persona ve solo sus cajas; el admin ve todas y filtra por persona', async () => {
    await como('vendedora').post('/api/caja/abrir', { fondo: 50 }).expect(201);
    await como('recepcion').post('/api/caja/abrir', { fondo: 80 }).expect(201);
    const idVendedora = (await como('vendedora').get('/api/caja')).body.abierta
      .caja.id as string;

    // Recepción no ve la caja de la vendedora.
    await como('recepcion').get(`/api/caja/${idVendedora}/reporte`).expect(403);
    const hRecepcion = (
      await como('recepcion')
        .get(`/api/caja/historial?${RANGO}&usuarioId=${e.usuarios.vendedora}`)
        .expect(200)
    ).body as CajaHistorial[];
    // Ignora usuarioId: solo la suya.
    expect(hRecepcion).toHaveLength(1);
    expect(hRecepcion[0].usuarioId).toBe(e.usuarios.recepcion);

    // El admin ve las dos y puede filtrar.
    await como('admin').get(`/api/caja/${idVendedora}/reporte`).expect(200);
    const hAdmin = (
      await como('admin').get(`/api/caja/historial?${RANGO}`).expect(200)
    ).body as CajaHistorial[];
    expect(hAdmin).toHaveLength(2);
    const filtrado = (
      await como('admin')
        .get(`/api/caja/historial?${RANGO}&usuarioId=${e.usuarios.vendedora}`)
        .expect(200)
    ).body as CajaHistorial[];
    expect(filtrado.map((c) => c.id)).toEqual([idVendedora]);

    // Una caja que no existe: 404. Un id que no es uuid: 400.
    await como('admin')
      .get('/api/caja/00000000-0000-4000-8000-000000000000/reporte')
      .expect(404);
    await como('admin').get('/api/caja/abc/reporte').expect(400);
  });
});
