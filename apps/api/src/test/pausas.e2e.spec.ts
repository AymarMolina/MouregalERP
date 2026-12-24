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

type Rol = 'admin' | 'vendedora' | 'produccion';
const PASSWORD = 'clave-de-prueba';

/**
 * Pausas en Producción: un pedido en armado se deja a un lado para tomar otro
 * más urgente, y luego se reanuda. También la casilla «Observaciones» de la
 * comanda (consultas del pedido).
 */
describe('Pausas en Producción (e2e)', () => {
  let e: EntornoDePrueba;
  let app: INestApplication;
  let tokens: Record<Rol, string>;

  beforeEach(async () => {
    process.env.DATABASE_URL = 'postgres://no-se-usa';
    process.env.JWT_SECRET = 'test-access';
    process.env.JWT_REFRESH_SECRET = 'test-refresh';

    e = await crearEntornoDePrueba();
    const hash = await bcrypt.hash(PASSWORD, 4);
    await e.db.update(schema.usuarios).set({ passwordHash: hash });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DB)
      .useValue(e.db)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();

    tokens = {} as Record<Rol, string>;
    for (const rol of ['admin', 'vendedora', 'produccion'] as const) {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: `${rol}@test.pe`, password: PASSWORD })
        .expect(200);
      tokens[rol] = res.body.accessToken as string;
    }
  });

  afterEach(async () => {
    await app?.close();
    await e?.cerrar();
  });

  const como = (rol: Rol) => {
    const http = app.getHttpServer();
    const auth = { type: 'bearer' } as const;
    return {
      get: (url: string) => request(http).get(url).auth(tokens[rol], auth),
      post: (url: string, body: object = {}) =>
        request(http).post(url).auth(tokens[rol], auth).send(body),
      patch: (url: string, body: object) =>
        request(http).patch(url).auth(tokens[rol], auth).send(body),
    };
  };

  async function nuevoPedido(cambioNoListado?: string): Promise<string> {
    const flor = await e.insumo('ROS-ROJ');
    const res = await como('vendedora')
      .post('/api/pedidos', {
        canal: 'vendedora',
        cliente: { nombre: 'Carla', telefono: '987654321' },
        items: [
          {
            productoId: await e.productoId('ramo-clasico-de-rosas'),
            talla: 'S',
            cantidad: 1,
            florId: flor.id,
            extraIds: [],
            ...(cambioNoListado ? { cambioNoListado } : {}),
          },
        ],
        fechaEntrega: '2026-11-12',
        horaEntrega: '15:30',
        distritoId: await e.distritoId('Surco'),
        direccion: 'Av. Primavera 100',
        telefonoReceptor: '912345678',
        nombreReceptor: 'Rosa',
        porcentajeAdelanto: 50,
      })
      .expect(201);
    return res.body.id as string;
  }

  async function aEnArmado(id: string) {
    await como('produccion')
      .patch(`/api/pedidos/${id}/asignar`, {
        encargadaId: e.usuarios.produccion,
      })
      .expect(200);
    await como('produccion')
      .post(`/api/pedidos/${id}/transicion`, { a: 'en_armado' })
      .expect(201);
  }

  it('pausa, lista activas, no pausa dos veces y reanuda (con historial)', async () => {
    const id = await nuevoPedido();
    await aEnArmado(id);

    const pausa = await como('produccion')
      .post(`/api/pedidos/${id}/pausa`, { motivo: 'Pedido urgente' })
      .expect(201);
    expect(pausa.body.reanudadoAt).toBeNull();

    // Una segunda pausa sobre la misma activa se rechaza.
    await como('admin')
      .post(`/api/pedidos/${id}/pausa`, { motivo: 'Otra vez' })
      .expect(409);

    const activas = await como('produccion')
      .get('/api/pedidos/pausas/activas')
      .expect(200);
    expect(activas.body).toHaveLength(1);
    expect(activas.body[0]).toMatchObject({
      pedidoId: id,
      motivo: 'Pedido urgente',
    });
    expect(typeof activas.body[0].pausadoPor).toBe('string');
    expect(activas.body[0].pausadoAt).toBeTruthy();

    // Sigue en armado: la pausa no cambia el estado.
    const pedido = await como('produccion').get(`/api/pedidos/${id}`);
    expect(pedido.body.estado).toBe('en_armado');

    await como('produccion').post(`/api/pedidos/${id}/reanudar`).expect(201);
    await como('produccion').post(`/api/pedidos/${id}/reanudar`).expect(409);
    const despues = await como('produccion')
      .get('/api/pedidos/pausas/activas')
      .expect(200);
    expect(despues.body).toHaveLength(0);

    // Se puede volver a pausar tras reanudar.
    await como('admin')
      .post(`/api/pedidos/${id}/pausa`, { motivo: 'Falta un insumo' })
      .expect(201);

    const historial = await como('produccion')
      .get(`/api/pedidos/${id}/historial`)
      .expect(200);
    const notas = (historial.body as { nota: string | null }[]).map(
      (h) => h.nota,
    );
    expect(notas).toEqual(
      expect.arrayContaining([
        'Pausado: Pedido urgente',
        'Reanudado',
        'Pausado: Falta un insumo',
      ]),
    );
  });

  it('el tablero trae pedidos y pausas en una solicitud; la vendedora no ve las pausas', async () => {
    const pendiente = await nuevoPedido();
    const armado = await nuevoPedido();
    await aEnArmado(armado);
    await como('produccion')
      .post(`/api/pedidos/${armado}/pausa`, { motivo: 'Pedido urgente' })
      .expect(201);
    const cancelado = await nuevoPedido();
    await como('admin')
      .post(`/api/pedidos/${cancelado}/transicion`, { a: 'cancelado' })
      .expect(201);

    const t = await como('produccion')
      .get('/api/pedidos/tablero/produccion')
      .expect(200);
    expect(
      t.body.pedidos
        .map((p: { id: string; estado: string }) => [p.id, p.estado])
        .sort(),
    ).toEqual(
      [
        [pendiente, 'pendiente'],
        [armado, 'en_armado'],
      ].sort(),
    );
    expect(t.body.pausas).toHaveLength(1);
    expect(t.body.pausas[0].pedidoId).toBe(armado);

    const v = await como('vendedora')
      .get('/api/pedidos/tablero/produccion')
      .expect(200);
    expect(v.body.pedidos).toHaveLength(2);
    expect(v.body.pausas).toEqual([]);
  });

  it('no pausa un pedido que no está en armado ni con motivo inválido', async () => {
    const id = await nuevoPedido();
    await como('produccion')
      .post(`/api/pedidos/${id}/pausa`, { motivo: 'Pedido urgente' })
      .expect(409);
    await aEnArmado(id);
    await como('produccion')
      .post(`/api/pedidos/${id}/pausa`, { motivo: 'x' })
      .expect(400);
    await como('produccion')
      .post(`/api/pedidos/${id}/pausa`, { motivo: 'a'.repeat(201) })
      .expect(400);
    await como('produccion').post(`/api/pedidos/${id}/reanudar`).expect(409);
  });

  it('la vendedora no puede pausar, reanudar ni ver las pausas (403)', async () => {
    const id = await nuevoPedido();
    await aEnArmado(id);
    await como('vendedora')
      .post(`/api/pedidos/${id}/pausa`, { motivo: 'Pedido urgente' })
      .expect(403);
    await como('vendedora').post(`/api/pedidos/${id}/reanudar`).expect(403);
    await como('vendedora').get('/api/pedidos/pausas/activas').expect(403);
  });

  it('observaciones de la comanda: las consultas del pedido con su respuesta', async () => {
    const id = await nuevoPedido('Agregar un peluche pequeño');
    const obs = await como('vendedora')
      .get(`/api/pedidos/${id}/observaciones`)
      .expect(200);
    expect(obs.body).toHaveLength(1);
    expect(obs.body[0].descripcion).toContain('peluche');
    expect(obs.body[0].respuesta).toBeNull();

    await como('produccion')
      .post(`/api/consultas/${obs.body[0].id}/resolver`, {
        estado: 'aprobada',
        respuesta: 'Sí hay peluches',
      })
      .expect(201);
    const resuelta = await como('produccion')
      .get(`/api/pedidos/${id}/observaciones`)
      .expect(200);
    expect(resuelta.body[0].respuesta).toBe('Sí hay peluches');
  });
});
