import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../app.module';
import { configurarCors } from '../common/cors';
import { HttpExceptionFilter } from '../common/filters/http-exception.filter';
import { DB } from '../db/db.module';
import * as schema from '../db/schema';
import { RamosService } from '../modules/ramos/ramos.service';
import { crearEntornoDePrueba, type EntornoDePrueba } from './db-test';

jest.setTimeout(120_000);

const PASSWORD = 'clave-de-prueba';
const TIENDA = 'https://mouregal.com';
const URL = '/api/public/ramos/pedidos';
const CATALOGO = '/api/public/ramos/catalogo';

const cuerpo = (cambios: Record<string, unknown> = {}) => ({
  cliente: { nombre: 'Rosa Díaz', telefono: '+51 955 111 222' },
  recibe: { nombre: 'Carmen Díaz', telefono: '944333222' },
  flores: [
    { flor_id: 'rosa', color: 'Rojo', cantidad: 12 },
    { flor_id: 'paniculata', color: 'Blanco', cantidad: 3 },
  ],
  envoltura: { id: 'papel', color: 'Kraft' },
  extras: ['peluche', 'tarjeta'],
  entrega: {
    fecha: '2026-12-10',
    horario: 'Tarde (2 pm – 4 pm)',
    distrito: 'Surco',
    direccion: 'Av. Primavera 456, dpto 302',
  },
  dedicatoria: 'Feliz aniversario, mamá',
  // El total de la web no se usa: el servidor recalcula.
  total_estimado: 1,
  origen: 'shopify',
  pagina: 'https://mouregal.com/pages/arma-tu-ramo',
  website: '',
  ...cambios,
});

// 20 base + 12×8 + 3×4 + 15 papel + 35 peluche + 5 tarjeta + 10 Surco
const TOTAL = 20 + 96 + 12 + 15 + 35 + 5 + 10;

/** "Arma tu ramo": endpoints públicos y panel, por HTTP con el CORS real. */
describe('Ramos personalizados (e2e)', () => {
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
    // Miércoles 9 de diciembre de 2026, 9:00 a. m. en Lima.
    app.get(RamosService).ahora = () => ({
      fecha: '2026-12-09',
      minutos: 9 * 60,
    });
    for (const rol of ['admin', 'vendedora', 'produccion']) {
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
  });
  const pedir = (b: object = cuerpo()) =>
    http().post(URL).set('Origin', TIENDA).send(b);

  /** Abre la recepción y une rosa roja, papel kraft y peluche a insumos reales. */
  async function prepararCatalogo() {
    const admin = como('admin');
    const cat = (await admin.get('/api/ramos/catalogo').expect(200)).body;
    const reglas = cat.reglas;
    await admin
      .put('/api/ramos/reglas', { ...reglas, recepcionAbierta: true })
      .expect(200);
    const [rosaRoja, papel, peluche] = await Promise.all([
      e.insumo('ROS-ROJ'),
      e.insumo('PAP-KRA'),
      e.insumo('PEL-OSS'),
    ]);
    const rosa = cat.flores.find((f: { id: string }) => f.id === 'rosa');
    await admin
      .put('/api/ramos/flores', {
        ...rosa,
        colores: rosa.colores.map((c: { id: string }) =>
          c.id === 'rojo' ? { ...c, insumoId: rosaRoja.id } : c,
        ),
      })
      .expect(200);
    const env = cat.envolturas.find((x: { id: string }) => x.id === 'papel');
    await admin
      .put('/api/ramos/envolturas', {
        ...env,
        colores: env.colores.map((c: { id: string }) =>
          c.id === 'kraft'
            ? { ...c, insumoId: papel.id, insumoCantidad: 2 }
            : c,
        ),
      })
      .expect(200);
    const pel = cat.extras.find((x: { id: string }) => x.id === 'peluche');
    await admin
      .put('/api/ramos/extras', { ...pel, insumoId: peluche.id })
      .expect(200);
    return { rosaRoja, papel, peluche };
  }

  it('catálogo público: ids de la web, formato acordado, CORS y caché de 5 min', async () => {
    const r = await http().get(CATALOGO).set('Origin', TIENDA).expect(200);
    expect(r.headers['access-control-allow-origin']).toBe(TIENDA);
    expect(r.headers['cache-control']).toBe('public, max-age=300');
    const ids = (xs: { id: string }[]) => xs.map((x) => x.id).sort();
    expect(ids(r.body.flores)).toEqual(
      [
        'rosa',
        'girasol',
        'tulipan',
        'lirio',
        'gerbera',
        'hortensia',
        'peonia',
        'clavel',
        'paniculata',
        'eucalipto',
      ].sort(),
    );
    expect(ids(r.body.envolturas)).toEqual(
      ['papel', 'sombrerera', 'box', 'canasta'].sort(),
    );
    expect(ids(r.body.extras)).toEqual(
      [
        'peluche',
        'globo',
        'chocolates',
        'luces',
        'mariposas',
        'tarjeta',
      ].sort(),
    );
    const rosa = r.body.flores.find((f: { id: string }) => f.id === 'rosa');
    expect(rosa).toMatchObject({
      nombre: 'Rosa',
      precio: 8,
      forma: 'rosa',
      nota: 'Precio por tallo',
      activo: true,
    });
    expect(rosa.colores[0]).toEqual({
      id: 'rojo',
      nombre: 'Rojo',
      hex: '#c8102e',
    });
    expect(r.body.envolturas[0]).toMatchObject({
      id: 'papel',
      tipo: 'papel',
      precio: 15,
    });
    expect(r.body.extras[0]).toMatchObject({
      id: 'peluche',
      icono: 'peluche',
      precio: 35,
    });
    expect(r.body.estilos[0]).toMatchObject({
      nombre: 'Clásico rojo',
      flores: [
        { flor_id: 'rosa', color: 'Rojo', cantidad: 12 },
        { flor_id: 'paniculata', color: 'Blanco', cantidad: 3 },
      ],
      envoltura: { id: 'papel', color: 'Negro' },
      extras: [],
    });
    expect(r.body.reglas).toMatchObject({
      min_tallos: 6,
      max_tallos: 100,
      precio_base: 20,
      anticipacion_horas: 2,
      hora_corte: 20,
      fechas_bloqueadas: ['2026-12-25', '2027-01-01'],
      recepcion_abierta: false,
    });
    expect(r.body.reglas.horarios[0]).toEqual({
      nombre: 'Temprano',
      inicio: 8,
      fin: 10,
      etiqueta: 'Temprano (8 am – 10 am)',
    });
    expect(r.body.reglas.horarios.at(-1).nombre).toBe('Última entrega');
    expect(r.body.reglas.distritos).toContainEqual({
      nombre: 'Surco',
      costo: 10,
    });

    // Preflight del POST y origen ajeno.
    const pre = await http()
      .options(URL)
      .set('Origin', 'https://mouregal-puetamm1.myshopify.com')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type')
      .expect(204);
    expect(pre.headers['access-control-allow-origin']).toBe(
      'https://mouregal-puetamm1.myshopify.com',
    );
    const ajena = await http()
      .options(URL)
      .set('Origin', 'https://otra-tienda.com')
      .set('Access-Control-Request-Method', 'POST');
    expect(ajena.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('recepción cerrada (así empieza): 409', async () => {
    const r = await pedir().expect(409);
    expect(r.body).toEqual({
      ok: false,
      error: 'Por ahora no estamos recibiendo pedidos de ramos personalizados',
    });
  });

  it('201: recalcula el total, reserva stock y entra a la bandeja; doble envío no duplica', async () => {
    const { rosaRoja, papel, peluche } = await prepararCatalogo();
    const antes = await e.disponibilidad.disponibleDe();
    const dispRosa = antes(rosaRoja.id);

    const r = await pedir().expect(201);
    expect(r.body).toEqual({
      ok: true,
      codigo: 'RAM-000001',
      total: TOTAL,
      pago_url: null,
    });

    // Reserva: 12 rosas rojas, 2 hojas de papel kraft y 1 peluche.
    const despues = await e.disponibilidad.disponibleDe();
    expect(despues(rosaRoja.id)).toBe(dispRosa - 12);
    expect(despues(papel.id)).toBe(antes(papel.id) - 2);
    expect(despues(peluche.id)).toBe(antes(peluche.id) - 1);

    // Mismo formulario enviado dos veces: devuelve el mismo pedido.
    const otra = await pedir().expect(201);
    expect(otra.body.codigo).toBe('RAM-000001');

    const lista = (
      await como('vendedora').get('/api/ramos/pedidos').expect(200)
    ).body;
    expect(lista.pedidos).toHaveLength(1);
    expect(lista.pedidos[0]).toMatchObject({
      codigo: 'RAM-000001',
      estado: 'nuevo',
      cliente: 'Rosa Díaz',
      telefono: '955111222',
      recibe: 'Carmen Díaz',
      fechaEntrega: '2026-12-10',
      horario: 'Tarde (2 pm – 4 pm)',
      distrito: 'Surco',
      tallos: 15,
      total: TOTAL,
      saldo: TOTAL,
    });
    const resumen = (
      await como('vendedora').get('/api/ramos/resumen').expect(200)
    ).body;
    expect(resumen.nuevos).toBe(1);

    const d = (
      await como('admin')
        .get(`/api/ramos/pedidos/${lista.pedidos[0].id}`)
        .expect(200)
    ).body;
    expect(d.totalEstimado).toBe(1);
    expect(d.dedicatoria).toBe('Feliz aniversario, mamá');
    expect(d.cotizacion.flores).toEqual([
      expect.objectContaining({
        flor: 'Rosa',
        color: 'Rojo',
        cantidad: 12,
        subtotal: 96,
      }),
      expect.objectContaining({
        flor: 'Paniculata',
        color: 'Blanco',
        cantidad: 3,
        subtotal: 12,
      }),
    ]);
    expect(d.consumo).toContainEqual(
      expect.objectContaining({
        insumoId: rosaRoja.id,
        cantidad: 12,
        insumo: rosaRoja.nombre,
      }),
    );
    // El cliente queda en Clientes (por su celular).
    const [cliente] = await e.db
      .select()
      .from(schema.clientes)
      .where(eq(schema.clientes.id, d.clienteId));
    expect(cliente.telefono).toBe('955111222');
  });

  it('422 con claves con punto, 403 por origen y honeypot sin guardar', async () => {
    await prepararCatalogo();
    const mal = await pedir(
      cuerpo({
        cliente: { nombre: 'Ro', telefono: '12345' },
        flores: [
          { flor_id: 'rosa', color: 'Verde', cantidad: 12 },
          { flor_id: 'orquidea', color: '', cantidad: 1 },
        ],
        extras: ['vino'],
      }),
    ).expect(422);
    expect(mal.body.ok).toBe(false);
    expect(mal.body.errores).toMatchObject({
      'cliente.nombre': expect.stringContaining('mínimo 3'),
      'cliente.telefono': 'El teléfono debe tener 9 dígitos y empezar con 9',
    });

    const catalogo = await pedir(
      cuerpo({
        flores: [
          { flor_id: 'rosa', color: 'Verde', cantidad: 12 },
          { flor_id: 'orquidea', color: '', cantidad: 1 },
        ],
        extras: ['vino'],
        entrega: {
          fecha: '2026-12-25',
          horario: 'Noche',
          distrito: 'Callao',
          direccion: 'Av. Larco 123',
        },
      }),
    ).expect(422);
    expect(catalogo.body.errores).toEqual({
      'flores.0.color': 'Rosa: no tenemos el color Verde',
      'flores.1.flor_id': 'Esa flor no existe',
      'extras.0': 'Ese extra no existe',
      'entrega.fecha': 'Ese día no hacemos entregas, elige otra fecha',
      'entrega.distrito':
        'Por ahora no llegamos a Callao. Escríbenos por WhatsApp y lo vemos.',
    });

    const ajeno = await http()
      .post(URL)
      .set('Origin', 'https://otra-tienda.com')
      .send(cuerpo())
      .expect(403);
    expect(ajeno.body).toEqual({ ok: false, error: 'Origen no permitido' });

    const bot = await pedir(cuerpo({ website: 'http://spam.example' })).expect(
      201,
    );
    expect(bot.body).toMatchObject({ ok: true, pago_url: null });
    expect(await e.db.select().from(schema.ramoPedidos)).toHaveLength(0);
  });

  it('mismo día: respeta 2 h de anticipación; stock insuficiente da 422 con lo que queda', async () => {
    const { rosaRoja } = await prepararCatalogo();
    const hoy = await pedir(
      cuerpo({
        entrega: {
          fecha: '2026-12-09',
          horario: 'Media mañana',
          distrito: 'Miraflores',
          direccion: 'Av. Larco 123',
        },
      }),
    ).expect(422);
    expect(hoy.body.errores['entrega.horario']).toContain('2 horas');

    // Sube el máximo de tallos para que mande el stock, no la regla.
    const admin = como('admin');
    const { reglas } = (await admin.get('/api/ramos/catalogo').expect(200))
      .body;
    await admin
      .put('/api/ramos/reglas', { ...reglas, maxTallos: 1000 })
      .expect(200);
    const disp = Math.floor(
      (await e.disponibilidad.disponibleDe())(rosaRoja.id),
    );
    expect(disp).toBeGreaterThan(0);
    expect(disp).toBeLessThan(1000);
    const muchas = await pedir(
      cuerpo({
        flores: [{ flor_id: 'rosa', color: 'Rojo', cantidad: disp + 1 }],
      }),
    ).expect(422);
    expect(muchas.body.errores).toEqual({
      'flores.0.cantidad': `Rosa rojo: solo nos quedan ${disp} para hoy`,
    });
  });

  it('flujo: confirmar, cobrar (caja y cobros), preparar, en ruta descuenta stock, entregado', async () => {
    const { rosaRoja } = await prepararCatalogo();
    await pedir().expect(201);
    const [p] = await e.db.select().from(schema.ramoPedidos);
    const stockAntes = Number((await e.insumo('ROS-ROJ')).stockActual);
    const vend = como('vendedora');

    await vend
      .post(`/api/ramos/pedidos/${p.id}/estado`, { estado: 'pagado' })
      .expect(409);
    await vend
      .post(`/api/ramos/pedidos/${p.id}/estado`, { estado: 'confirmado' })
      .expect(201);
    await vend.post('/api/caja/abrir', { fondo: 50 });
    const pago1 = await vend
      .post(`/api/ramos/pedidos/${p.id}/pagos`, { metodo: 'yape', monto: 100 })
      .expect(201);
    expect(pago1.body).toMatchObject({
      estado: 'confirmado',
      saldo: TOTAL - 100,
    });
    await vend
      .post(`/api/ramos/pedidos/${p.id}/pagos`, {
        metodo: 'efectivo',
        monto: 999,
      })
      .expect(400);
    const pago2 = await vend
      .post(`/api/ramos/pedidos/${p.id}/pagos`, { metodo: 'efectivo' })
      .expect(201);
    expect(pago2.body).toMatchObject({ estado: 'pagado', saldo: 0 });

    // Los pagos suman en Cobros con tipo "ramo".
    const cobros = (
      await como('admin')
        .get('/api/reportes/cobros?desde=2020-01-01&hasta=2099-12-31')
        .expect(200)
    ).body;
    const deRamo = cobros.filas.filter(
      (f: { tipo: string }) => f.tipo === 'ramo',
    );
    expect(deRamo).toHaveLength(2);
    expect(deRamo[0]).toMatchObject({
      codigo: 'RAM-000001',
      ramoId: p.id,
      cliente: 'Rosa Díaz',
    });
    // Y en la caja de quien cobró: el efectivo cuenta para el esperado.
    const caja = (await vend.get('/api/caja').expect(200)).body.abierta;
    expect(caja.porMetodo).toEqual({ yape: 100, efectivo: TOTAL - 100 });
    expect(caja.efectivoEsperado).toBe(50 + TOTAL - 100);

    // Producción prepara y despacha; no puede cancelar.
    const prod = como('produccion');
    await prod
      .post(`/api/ramos/pedidos/${p.id}/estado`, { estado: 'cancelado' })
      .expect(403);
    await prod
      .post(`/api/ramos/pedidos/${p.id}/estado`, { estado: 'en_preparacion' })
      .expect(201);
    expect(Number((await e.insumo('ROS-ROJ')).stockActual)).toBe(stockAntes);
    const enRuta = await prod
      .post(`/api/ramos/pedidos/${p.id}/estado`, { estado: 'en_ruta' })
      .expect(201);
    expect(enRuta.body.aviso).toBeNull();

    // En ruta: descuenta lo reservado (Kardex consumo, referencia ramo) y libera la reserva.
    expect(Number((await e.insumo('ROS-ROJ')).stockActual)).toBe(
      stockAntes - 12,
    );
    const movs = await e.db
      .select()
      .from(schema.kardexMovimientos)
      .where(eq(schema.kardexMovimientos.referenciaId, p.id));
    expect(movs.map((m) => m.referenciaTipo)).toEqual(['ramo', 'ramo', 'ramo']);
    expect((await e.disponibilidad.reservadoRamos()).length).toBe(0);

    const fin = await vend
      .post(`/api/ramos/pedidos/${p.id}/estado`, {
        estado: 'entregado',
        nota: 'Recibió Carmen',
      })
      .expect(201);
    expect(fin.body.estado).toBe('entregado');
    expect(
      fin.body.historial.map((h: { estadoNuevo: string }) => h.estadoNuevo),
    ).toEqual([
      'nuevo',
      'confirmado',
      'pagado',
      'en_preparacion',
      'en_ruta',
      'entregado',
    ]);
    // No descuenta dos veces.
    expect(Number((await e.insumo('ROS-ROJ')).stockActual)).toBe(
      stockAntes - 12,
    );
    expect(rosaRoja.id).toBeTruthy();
  });

  it('cancelar libera la reserva; catálogo y reglas solo para admin', async () => {
    const { rosaRoja } = await prepararCatalogo();
    const antes = (await e.disponibilidad.disponibleDe())(rosaRoja.id);
    await pedir().expect(201);
    const [p] = await e.db.select().from(schema.ramoPedidos);
    await como('vendedora')
      .post(`/api/ramos/pedidos/${p.id}/estado`, {
        estado: 'cancelado',
        nota: 'No contestó',
      })
      .expect(201);
    expect((await e.disponibilidad.disponibleDe())(rosaRoja.id)).toBe(antes);

    await como('vendedora').get('/api/ramos/catalogo').expect(403);
    await como('vendedora')
      .put('/api/ramos/extras', {
        id: 'vino',
        nombre: 'Vino',
        precio: 60,
        icono: 'vino',
      })
      .expect(403);

    // Desactivar un color lo saca del catálogo público.
    const cat = (await como('admin').get('/api/ramos/catalogo').expect(200))
      .body;
    const tulipan = cat.flores.find((f: { id: string }) => f.id === 'tulipan');
    await como('admin')
      .put('/api/ramos/flores', { ...tulipan, activo: false })
      .expect(200);
    const pub = (await http().get(CATALOGO).expect(200)).body;
    expect(pub.flores.map((f: { id: string }) => f.id)).not.toContain(
      'tulipan',
    );
  });

  it('429 al sexto envío del minuto desde la misma IP', async () => {
    for (let i = 0; i < 5; i++) await pedir().expect(409);
    const r = await pedir().expect(429);
    expect(r.body).toEqual({
      ok: false,
      error: 'Demasiados intentos, intenta en un minuto',
    });
  });
});
