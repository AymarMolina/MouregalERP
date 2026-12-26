import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../app.module';
import { HttpExceptionFilter } from '../common/filters/http-exception.filter';
import { DB } from '../db/db.module';
import * as schema from '../db/schema';
import { crearEntornoDePrueba, type EntornoDePrueba } from './db-test';

jest.setTimeout(120_000);

const PASSWORD = 'clave-de-prueba';
type Rol = 'admin' | 'vendedora' | 'produccion' | 'delivery';
interface Trabajo {
  id: string;
  impresoraId: string;
  pedidoId: string;
  documento: string;
}

/** Una impresora en Recepción y otra en Producción: cada una saca lo suyo. */
describe('Impresoras y cola de impresión (e2e)', () => {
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
    for (const rol of [
      'admin',
      'vendedora',
      'produccion',
      'delivery',
    ] as const) {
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
      patch: (u: string, b: object) =>
        request(http).patch(u).auth(tokens[rol], a).send(b),
    };
  };
  const registrar = async (nombre: string, extra: object = {}) =>
    (
      await como('admin')
        .post('/api/impresoras', { nombre, ...extra })
        .expect(201)
    ).body.id as string;
  const tomar = async (...ids: string[]) =>
    (
      await como('produccion')
        .post('/api/impresoras/tomar', { impresoraIds: ids, equipo: 'PC' })
        .expect(200)
    ).body as Trabajo[];
  const item = async () => ({
    productoId: await e.productoId('ramo-clasico-de-rosas'),
    talla: 'S',
    cantidad: 1,
    florId: (await e.insumo('ROS-ROJ')).id,
    extraIds: [],
  });
  const pedido = async () =>
    (
      await como('vendedora')
        .post('/api/pedidos', {
          canal: 'vendedora',
          tipoEntrega: 'recojo',
          cliente: { nombre: 'Rosa', telefono: '900000001' },
          items: [await item()],
          fechaEntrega: '2030-01-10',
          horaEntrega: '10:00',
        })
        .expect(201)
    ).body.id as string;
  const ventaRapida = async () =>
    (
      await como('vendedora')
        .post('/api/pedidos/venta-rapida', {
          items: [await item()],
          pagos: [{ metodo: 'efectivo', monto: 89 }],
        })
        .expect(201)
    ).body.id as string;

  it('cada venta sale una vez en cada impresora, aunque pregunten a la vez', async () => {
    await pedido(); // antes de registrarlas: no debe salir
    const recepcion = await registrar('Recepción');
    const produccion = await registrar('Producción');
    const id = await pedido();

    const juntos = (
      await Promise.all([
        tomar(recepcion),
        tomar(produccion),
        tomar(recepcion, produccion),
      ])
    ).flat();
    expect(juntos.map((t) => t.impresoraId).sort()).toEqual(
      [recepcion, produccion].sort(),
    );
    expect(juntos.every((t) => t.pedidoId === id)).toBe(true);

    for (const t of juntos)
      await como('produccion')
        .post(`/api/impresoras/trabajos/${t.id}/resultado`, { ok: true })
        .expect(200);
    expect(await tomar(recepcion, produccion)).toEqual([]);
    const [p] = await e.db
      .select()
      .from(schema.pedidos)
      .where(eq(schema.pedidos.id, id));
    expect(p.comandaImpresaAt).not.toBeNull();
  });

  it('lo vendido y entregado en el mostrador sale en el ticket, no en la comanda', async () => {
    const taller = await registrar('Producción');
    const caja = await registrar('Caja', { documentos: ['ticket'] });
    const id = await ventaRapida();
    const t = await tomar(taller, caja);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({
      impresoraId: caja,
      pedidoId: id,
      documento: 'ticket',
    });
  });

  it('si falla se reintenta; tras 5 intentos queda en error y se puede reintentar a mano', async () => {
    const imp = await registrar('Producción');
    await pedido();
    let trabajo!: Trabajo;
    for (let i = 0; i < 5; i++) {
      [trabajo] = await tomar(imp);
      expect(trabajo).toBeDefined();
      await como('produccion')
        .post(`/api/impresoras/trabajos/${trabajo.id}/resultado`, {
          ok: false,
          error: 'Sin papel',
        })
        .expect(200);
    }
    expect(await tomar(imp)).toEqual([]);
    const lista = (
      await como('vendedora').get('/api/impresoras/trabajos').expect(200)
    ).body;
    expect(lista[0]).toMatchObject({ estado: 'error', error: 'Sin papel' });
    await como('vendedora')
      .post(`/api/impresoras/trabajos/${trabajo.id}/reintentar`)
      .expect(200);
    expect(await tomar(imp)).toHaveLength(1);
  });

  it('un equipo que se cuelga no pierde la comanda: a los 2 minutos la toma otro', async () => {
    const imp = await registrar('Producción');
    await pedido();
    const [t] = await tomar(imp);
    expect(await tomar(imp)).toEqual([]);
    await e.db
      .update(schema.impresionTrabajos)
      .set({ tomadoAt: new Date(Date.now() - 3 * 60_000) });
    expect((await tomar(imp))[0].id).toBe(t.id);
  });

  it('no imprime lo cancelado, y al apagarla y encenderla no suelta lo viejo', async () => {
    const imp = await registrar('Producción');
    const cancelado = await pedido();
    await como('admin')
      .post(`/api/pedidos/${cancelado}/transicion`, { a: 'cancelado' })
      .expect(201);
    expect(await tomar(imp)).toEqual([]);

    await como('admin')
      .patch(`/api/impresoras/${imp}`, { activo: false })
      .expect(200);
    await pedido();
    expect(await tomar(imp)).toEqual([]);
    await como('admin')
      .patch(`/api/impresoras/${imp}`, { activo: true })
      .expect(200);
    expect(await tomar(imp)).toEqual([]);
    const nuevo = await pedido();
    expect((await tomar(imp)).map((t) => t.pedidoId)).toEqual([nuevo]);
  });

  it('separa por área: la comanda a Producción, sus insumos a Almacén y el despacho al estar listo', async () => {
    const taller = await registrar('Producción');
    const almacen = await registrar('Almacén', { documentos: ['almacen'] });
    const mesa = await registrar('Recepción', { documentos: ['despacho'] });
    const peluche = await e.insumo('PEL-OSS');
    const rosa = await e.insumo('ROS-ROJ');
    const [extra] = await e.db
      .select()
      .from(schema.extras)
      .where(eq(schema.extras.insumoId, peluche.id));
    // Sin accesorios ni peluches en la receta: solo cuenta lo que se agrega.
    const base = await e.db.select().from(schema.recetaLineas);
    const insumos = new Map(
      (await e.db.select().from(schema.insumos)).map((i) => [i.id, i]),
    );
    for (const l of base)
      if (['accesorio', 'peluche'].includes(insumos.get(l.insumoId)!.categoria))
        await e.db
          .delete(schema.recetaLineas)
          .where(eq(schema.recetaLineas.id, l.id));

    const crear = async (extraIds: string[]) =>
      (
        await como('vendedora')
          .post('/api/pedidos', {
            canal: 'vendedora',
            tipoEntrega: 'recojo',
            cliente: { nombre: 'Rosa', telefono: '900000001' },
            items: [
              { ...(await item()), florId: rosa.id, cantidad: 2, extraIds },
            ],
            fechaEntrega: '2030-01-10',
            horaEntrega: '10:00',
          })
          .expect(201)
      ).body.id as string;
    const solo = await crear([]);
    const conPeluche = await crear([extra.id]);

    const t = (await tomar(taller, almacen, mesa)) as (Trabajo & {
      insumos: { nombre: string; cantidad: number }[];
    })[];
    const de = (imp: string) => t.filter((x) => x.impresoraId === imp);
    expect(de(taller).map((x) => x.pedidoId)).toEqual([solo, conPeluche]);
    expect(de(almacen).map((x) => x.pedidoId)).toEqual([conPeluche]);
    expect(de(almacen)[0].insumos).toEqual([
      expect.objectContaining({ nombre: peluche.nombre, cantidad: 2 }),
    ]);
    expect(de(mesa)).toEqual([]);

    // Producción lo termina: recién ahí sale la hoja para pedir el carro.
    await e.db
      .update(schema.pedidos)
      .set({ estado: 'listo' })
      .where(eq(schema.pedidos.id, solo));
    await e.db
      .insert(schema.pedidoHistorialEstado)
      .values({ pedidoId: solo, estadoNuevo: 'listo' });
    expect(await tomar(taller, almacen, mesa)).toEqual([
      expect.objectContaining({
        impresoraId: mesa,
        pedidoId: solo,
        documento: 'despacho',
      }),
    ]);
    expect(await tomar(taller, almacen, mesa)).toEqual([]);

    await como('vendedora')
      .post(`/api/pedidos/${solo}/imprimir`, { impresoraIds: [almacen] })
      .expect(400);
  });

  it('una sola impresora puede sacar dos papeles del mismo pedido', async () => {
    const imp = await registrar('Producción', {
      documentos: ['comanda', 'almacen'],
      categorias: ['flor'],
    });
    await pedido();
    expect((await tomar(imp)).map((t) => t.documento).sort()).toEqual([
      'almacen',
      'comanda',
    ]);
    await como('admin')
      .post('/api/impresoras', { nombre: 'Otra', documentos: [] })
      .expect(400);
  });

  it('reimprimir a mano, nombres repetidos y permisos', async () => {
    const imp = await registrar('Producción', { automatica: false });
    const id = await pedido();
    expect(await tomar(imp)).toEqual([]);
    for (let i = 0; i < 2; i++)
      await como('vendedora')
        .post(`/api/pedidos/${id}/imprimir`, { impresoraIds: [imp] })
        .expect(201);
    expect(await tomar(imp)).toHaveLength(2);

    await como('admin')
      .post('/api/impresoras', { nombre: 'producción' })
      .expect(400);
    await como('vendedora')
      .post('/api/impresoras', { nombre: 'Otra' })
      .expect(403);
    await como('vendedora')
      .patch(`/api/impresoras/${imp}`, { copias: 2 })
      .expect(403);
    await como('delivery').get('/api/impresoras').expect(403);
    const [fila] = (await como('vendedora').get('/api/impresoras').expect(200))
      .body;
    expect(fila).toMatchObject({
      nombre: 'Producción',
      enLinea: true,
      equipo: 'PC',
      pendientes: 2,
    });
  });
});
