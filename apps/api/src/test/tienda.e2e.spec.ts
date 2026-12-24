import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppModule } from '../app.module';
import { HttpExceptionFilter } from '../common/filters/http-exception.filter';
import { DB } from '../db/db.module';
import * as schema from '../db/schema';
import { BORRAR } from '../db/tablas-ventas';
import { FacturacionService } from '../modules/facturacion/facturacion.service';
import { PedidosService } from '../modules/pedidos/pedidos.service';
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

  /** Cliente con crédito activo, creado con una primera compra pagada. */
  async function clienteConCredito(limite: number | null) {
    const v = await como('vendedora')
      .post('/api/pedidos/venta-rapida', {
        items: [await itemRamoS()],
        pagos: [{ metodo: 'efectivo', monto: 89 }],
        cliente: { nombre: 'Bodega Rosita', telefono: '900000001' },
      })
      .expect(201);
    const id = v.body.clienteId as string;
    await como('admin')
      .put(`/api/clientes/${id}/credito`, { activo: true, limite })
      .expect(200);
    return id;
  }
  const fiar = async (id: string) =>
    (
      await como('vendedora')
        .post('/api/pedidos/venta-rapida', {
          items: [await itemRamoS()],
          cliente: { id },
          aCredito: true,
        })
        .expect(201)
    ).body as { id: string };

  it('el límite de crédito también vale al entregar un pedido que no se vendió como fiado', async () => {
    const clienteId = await clienteConCredito(100);
    const pedidoSinPagar = async () => {
      const r = await como('vendedora')
        .post('/api/pedidos', {
          canal: 'vendedora',
          tipoEntrega: 'recojo',
          cliente: { nombre: 'Bodega Rosita', telefono: '900000001' },
          items: [await itemRamoS()],
          fechaEntrega: '2030-01-10',
          horaEntrega: '10:00',
          montoAdelanto: 0,
        })
        .expect(201);
      expect(r.body.clienteId).toBe(clienteId);
      await e.db
        .update(schema.pedidos)
        .set({ estado: 'listo' })
        .where(eq(schema.pedidos.id, r.body.id));
      return r.body.id as string;
    };
    const a = await pedidoSinPagar();
    const b = await pedidoSinPagar();
    const entregar = (id: string) =>
      como('vendedora').post(`/api/pedidos/${id}/transicion`, {
        a: 'entregado',
      });
    // A la vez: 89 entra en el límite de 100, pero 178 no.
    const r = await Promise.all([entregar(a), entregar(b)]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 400]);
    expect(r.find((x) => x.status === 400)!.body.message).toContain('límite');
  });

  it('dos «Rehacer» a la vez crean una sola reposición y reservan stock una vez', async () => {
    const original = await como('vendedora')
      .post('/api/pedidos/venta-rapida', {
        items: [await itemRamoS()],
        pagos: [{ metodo: 'efectivo', monto: 89 }],
      })
      .expect(201);
    const reclamo = await como('vendedora')
      .post(`/api/pedidos/${original.body.id}/reclamos`, {
        motivo: 'demora',
        descripcion: 'Llegó tarde y marchito',
      })
      .expect(201);
    const antes = (await e.db.select().from(schema.pedidos)).length;
    const rehacer = () =>
      como('vendedora').post(`/api/reclamos/${reclamo.body.id}/rehacer`, {
        fechaEntrega: '2030-01-10',
        horaEntrega: '15:00',
      });
    // La otra persona lo resuelve justo después de que esta petición lo vio abierto.
    const servicio = app.get(PedidosService);
    const crear = servicio.crear.bind(servicio);
    const espia = jest
      .spyOn(servicio, 'crear')
      .mockImplementationOnce(async (...args) => {
        await rehacer().expect(201);
        return crear(...args);
      });
    const r = await rehacer();
    expect(espia).toHaveBeenCalledTimes(2);
    expect(r.status).toBe(400);
    expect(r.body.message).toContain('ya fue resuelto');
    expect((await e.db.select().from(schema.pedidos)).length).toBe(antes + 1);
  });

  it('pago de deuda: dice qué pagos salieron de cada método y emite la boleta de Shopify', async () => {
    const clienteId = await clienteConCredito(null);
    const a = await fiar(clienteId);
    const b = await fiar(clienteId);
    // 23/12 a las 20:30 en Lima ya es 24/12 en UTC: la deuda es del 23.
    await e.db
      .update(schema.pedidos)
      .set({ canal: 'shopify', createdAt: new Date('2026-12-24T01:30:00Z') })
      .where(eq(schema.pedidos.id, a.id));
    const deudas = await como('vendedora')
      .get('/api/clientes/deudas')
      .expect(200);
    expect(
      deudas.body[0].pedidos.find((p: { id: string }) => p.id === a.id).fecha,
    ).toBe('2026-12-23');
    const emitir = jest
      .spyOn(app.get(FacturacionService), 'emitirShopify')
      .mockResolvedValue(null);
    const r = await como('vendedora')
      .post(`/api/clientes/${clienteId}/pago-deuda`, {
        partes: [
          { metodo: 'efectivo', monto: 50 },
          { metodo: 'yape', monto: 128, referencia: '777' },
        ],
      })
      .expect(201);
    expect(r.body.tocados).toBeUndefined();
    expect(r.body.pagos).toHaveLength(3);
    // El Yape cubrió parte de los dos pedidos: su foto va a ambos pagos.
    const deYape = r.body.pagos.filter((p: { parte: number }) => p.parte === 1);
    expect(deYape).toHaveLength(2);
    for (const p of deYape) {
      const [fila] = await e.db
        .select()
        .from(schema.pagos)
        .where(eq(schema.pagos.id, p.id));
      expect(fila.metodo).toBe('yape');
      await como('vendedora')
        .subir(`/api/pagos/${p.id}/evidencias`, 'foto', PNG)
        .expect(201);
    }
    expect(emitir.mock.calls.map((c) => c[0])).toEqual([a.id]);
    expect(emitir.mock.calls.map((c) => c[0])).not.toContain(b.id);
  });

  it('ventas:limpiar borra también créditos, fotos de pagos, pausas, reclamos y compras de trabajadoras', async () => {
    // Toda tabla que apunta a una que se borra debe estar en la lista, y antes.
    const { rows } = (await e.db.execute(sql`
      select distinct h.relname as hija, p.relname as padre
      from pg_constraint c
      join pg_class h on h.oid = c.conrelid
      join pg_class p on p.oid = c.confrelid
      where c.contype = 'f' and c.confdeltype not in ('c', 'n')`)) as unknown as {
      rows: { hija: string; padre: string }[];
    };
    const mal = rows.filter(
      (f) =>
        f.hija !== f.padre &&
        BORRAR.includes(f.padre) &&
        (!BORRAR.includes(f.hija) ||
          BORRAR.indexOf(f.hija) > BORRAR.indexOf(f.padre)),
    );
    expect(mal).toEqual([]);

    const clienteId = await clienteConCredito(null);
    const p = await fiar(clienteId);
    await como('vendedora')
      .post(`/api/pedidos/${p.id}/reclamos`, {
        motivo: 'demora',
        descripcion: 'Llegó una hora tarde',
      })
      .expect(201);
    await e.db.transaction(async (tx) => {
      for (const tabla of BORRAR)
        await tx.execute(sql.raw(`delete from "${tabla}"`));
    });
    expect(await e.db.select().from(schema.pedidos)).toHaveLength(0);
    expect(await e.db.select().from(schema.clientes)).toHaveLength(0);
  });
});
