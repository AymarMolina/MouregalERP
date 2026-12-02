import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import request from 'supertest';
import { AppModule } from '../app.module';
import { configurarCors } from '../common/cors';
import { HttpExceptionFilter } from '../common/filters/http-exception.filter';
import { DB } from '../db/db.module';
import * as schema from '../db/schema';
import { crearEntornoDePrueba, type EntornoDePrueba } from './db-test';

jest.setTimeout(90_000);

const PASSWORD = 'clave-de-prueba';
const TIENDA = 'https://mouregal.com';
const URL = '/api/public/club/inscripciones';

const cuerpo = () => ({
  nombre: 'Ana Pérez',
  telefono: '987654321',
  recibe_el_cliente: true,
  destinatario: { nombre: 'María López', telefono: '912345678' },
  entrega_1: {
    direccion: 'Av. Larco 123, dpto 501',
    distrito: 'Miraflores',
    modo: 'persona',
  },
  entrega_2: {
    misma_direccion: true,
    direccion: '',
    distrito: '',
    modo: 'persona',
  },
  mascotas: false,
  nombre_carnet: 'Ana',
  grupo_preferido: null,
  acepta_terminos: true,
  origen: 'shopify',
  pagina: 'https://mouregal.com/pages/club',
  website: '',
  // El precio que mande la web se ignora.
  precio_mensual: 1,
});

/** Endpoints públicos del Club y su panel, por HTTP con el CORS real. */
describe('Club de suscripción (e2e)', () => {
  let e: EntornoDePrueba;
  let app: INestApplication;
  const tokens: Record<string, string> = {};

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
    configurarCors(app, {
      CORS_ORIGIN: 'http://localhost:4200',
      CLUB_CORS_ORIGINS:
        'https://mouregal-puetamm1.myshopify.com, https://mouregal.com, https://www.mouregal.com',
    });
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    for (const rol of ['admin', 'vendedora', 'produccion', 'delivery']) {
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

  const http = () => request(app.getHttpServer());
  const como = (rol: string) => ({
    get: (u: string) => http().get(u).auth(tokens[rol], { type: 'bearer' }),
    post: (u: string, b: object = {}) =>
      http().post(u).auth(tokens[rol], { type: 'bearer' }).send(b),
    put: (u: string, b: object) =>
      http().put(u).auth(tokens[rol], { type: 'bearer' }).send(b),
    patch: (u: string, b: object) =>
      http().patch(u).auth(tokens[rol], { type: 'bearer' }).send(b),
  });

  it('CORS: preflight y respuestas solo para los orígenes de la tienda', async () => {
    const pre = await http()
      .options(URL)
      .set('Origin', 'https://mouregal-puetamm1.myshopify.com')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type')
      .expect(204);
    expect(pre.headers['access-control-allow-origin']).toBe(
      'https://mouregal-puetamm1.myshopify.com',
    );
    expect(pre.headers['access-control-allow-methods']).toContain('POST');
    expect(pre.headers['access-control-allow-headers']).toMatch(
      /content-type/i,
    );

    const ajena = await http()
      .options(URL)
      .set('Origin', 'https://otra-tienda.com')
      .set('Access-Control-Request-Method', 'POST');
    expect(ajena.headers['access-control-allow-origin']).toBeUndefined();

    const cfg = await http()
      .get('/api/public/club/config')
      .set('Origin', 'https://www.mouregal.com')
      .expect(200);
    expect(cfg.headers['access-control-allow-origin']).toBe(
      'https://www.mouregal.com',
    );
    expect(cfg.body).toMatchObject({
      precio_mensual: 200,
      moneda: 'PEN',
      inscripciones_abiertas: true,
    });

    const planes = await http()
      .get('/api/public/club/planes')
      .set('Origin', TIENDA)
      .expect(200);
    expect(planes.headers['access-control-allow-origin']).toBe(TIENDA);
    expect(planes.body).toEqual([
      expect.objectContaining({
        id: 'club-mensual',
        precio: 200,
        moneda: 'PEN',
        frecuencia: 'mensual',
        activo: true,
      }),
    ]);

    // Un POST desde otro sitio se rechaza aunque el navegador no lo frene.
    const post = await http()
      .post(URL)
      .set('Origin', 'https://otra-tienda.com')
      .send(cuerpo())
      .expect(403);
    expect(post.body).toEqual({ ok: false, error: 'Origen no permitido' });

    // El resto del API sigue con CORS_ORIGIN: la tienda no entra.
    const salud = await http()
      .get('/api/salud')
      .set('Origin', TIENDA)
      .expect(200);
    expect(salud.headers['access-control-allow-origin']).toBeUndefined();
    const saludErp = await http()
      .get('/api/salud')
      .set('Origin', 'http://localhost:4200')
      .expect(200);
    expect(saludErp.headers['access-control-allow-origin']).toBe(
      'http://localhost:4200',
    );
  });

  it('inscripción: 201 con el precio del ERP, y el equipo la activa en el panel', async () => {
    const r = await http()
      .post(URL)
      .set('Origin', TIENDA)
      .send(cuerpo())
      .expect(201);
    expect(r.headers['access-control-allow-origin']).toBe(TIENDA);
    expect(r.body).toEqual({
      ok: true,
      codigo: 'CLB-000001',
      grupo: 'A',
      precio_mensual: 200,
      recargo_envio: 0,
    });

    // Sin token, el panel no responde.
    await http().get('/api/club/suscripciones').expect(401);
    await como('produccion').get('/api/club/suscripciones').expect(403);

    const resumen = await como('vendedora')
      .get('/api/club/resumen')
      .expect(200);
    expect(resumen.body.pendientesPago).toBe(1);
    const lista = await como('vendedora')
      .get('/api/club/suscripciones?q=9876')
      .expect(200);
    expect(lista.body).toHaveLength(1);
    const id = lista.body[0].id as string;
    expect(lista.body[0]).toMatchObject({
      codigo: 'CLB-000001',
      estado: 'pendiente_pago',
      distrito: 'Miraflores',
    });

    const pago = await como('vendedora')
      .post(`/api/club/suscripciones/${id}/pagos`, { metodo: 'yape' })
      .expect(201);
    expect(pago.body.fechas).toHaveLength(2);
    const d = await como('admin')
      .get(`/api/club/suscripciones/${id}`)
      .expect(200);
    expect(d.body.estado).toBe('activa');

    // Delivery ve la hoja del sábado y marca la entrega.
    const hoja = await como('delivery')
      .get(`/api/club/entregas?fecha=${pago.body.fechas[0]}`)
      .expect(200);
    expect(hoja.body).toHaveLength(1);
    await como('delivery')
      .patch(`/api/club/entregas/${hoja.body[0].id}`, { estado: 'entregada' })
      .expect(200);
    // Delivery no edita suscripciones.
    await como('delivery').get('/api/club/suscripciones').expect(403);

    // Configuración: solo admin la cambia.
    const cfg = await como('admin').get('/api/club/configuracion').expect(200);
    const nueva = {
      precioMensual: 220,
      horarioEntrega: cfg.body.horarioEntrega,
      inscripcionesAbiertas: true,
      productoTallaId: null,
      distritos: [{ nombre: 'Miraflores', recargo: 0 }],
    };
    await como('vendedora').put('/api/club/configuracion', nueva).expect(403);
    await como('admin').put('/api/club/configuracion', nueva).expect(200);
    const pub = await http().get('/api/public/club/config').expect(200);
    expect(pub.body.precio_mensual).toBe(220);
    expect(pub.body.distritos).toEqual([{ nombre: 'Miraflores', recargo: 0 }]);
  });

  it('422 con los errores por campo en español', async () => {
    const r = await http()
      .post(URL)
      .set('Origin', TIENDA)
      .send({
        ...cuerpo(),
        telefono: '12345',
        recibe_el_cliente: false,
        destinatario: { nombre: '', telefono: '' },
        acepta_terminos: false,
      })
      .expect(422);
    expect(r.body.ok).toBe(false);
    expect(r.body.errores).toMatchObject({
      telefono: 'El teléfono debe tener 9 dígitos y empezar con 9',
      acepta_terminos: 'Debes aceptar los términos y condiciones',
      'destinatario.nombre': 'Falta el nombre de quien recibe',
      'destinatario.telefono': 'Falta el teléfono de quien recibe',
    });
    const fuera = await http()
      .post(URL)
      .set('Origin', TIENDA)
      .send({
        ...cuerpo(),
        entrega_1: {
          direccion: 'Av. Lima 123',
          distrito: 'Ate',
          modo: 'persona',
        },
      })
      .expect(422);
    expect(fuera.body.errores['entrega_1.distrito']).toMatch(/no llega a Ate/);
    expect(await e.db.select().from(schema.suscripciones)).toHaveLength(0);
  });

  it('honeypot: 200 sin guardar nada', async () => {
    const r = await http()
      .post(URL)
      .set('Origin', TIENDA)
      .send({ ...cuerpo(), website: 'http://spam.example' })
      .expect(200);
    expect(r.body.ok).toBe(true);
    expect(r.body.codigo).toMatch(/^CLB-\d{6}$/);
    expect(await e.db.select().from(schema.suscripciones)).toHaveLength(0);
    expect(await e.db.select().from(schema.clientes)).toHaveLength(0);
  });

  it('máximo 5 envíos por minuto por IP', async () => {
    for (let i = 0; i < 5; i++)
      await http()
        .post(URL)
        .set('Origin', TIENDA)
        .send({ ...cuerpo(), telefono: `98765432${i}` })
        .expect(201);
    const r = await http()
      .post(URL)
      .set('Origin', TIENDA)
      .send(cuerpo())
      .expect(429);
    expect(r.body).toEqual({
      ok: false,
      error: 'Demasiados intentos, intenta en un minuto',
    });
    expect(r.headers['access-control-allow-origin']).toBe(TIENDA);
  });
});
