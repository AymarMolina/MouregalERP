import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../app.module';
import { HttpExceptionFilter } from '../common/filters/http-exception.filter';
import { DB } from '../db/db.module';
import * as schema from '../db/schema';
import { datosFacturaShopify } from '../modules/facturacion/facturacion.service';
import { NubefactClient } from '../modules/facturacion/nubefact.client';
import { crearEntornoDePrueba, type EntornoDePrueba } from './db-test';
import { NubefactFalso } from './nubefact-falso';

jest.setTimeout(90_000);

const PASSWORD = 'clave-de-prueba';
type Rol = 'admin' | 'vendedora' | 'recepcion' | 'produccion';

/** Facturación electrónica: boleta, factura, nota de crédito y correlativos. */
describe('Facturación electrónica (e2e)', () => {
  let e: EntornoDePrueba;
  let app: INestApplication;
  let nube: NubefactFalso;
  const tokens = {} as Record<Rol, string>;

  beforeEach(async () => {
    process.env.DATABASE_URL = 'postgres://no-se-usa';
    process.env.JWT_SECRET = 'test-access';
    process.env.JWT_REFRESH_SECRET = 'test-refresh';
    e = await crearEntornoDePrueba();
    await e.db
      .update(schema.usuarios)
      .set({ passwordHash: await bcrypt.hash(PASSWORD, 4) });
    nube = new NubefactFalso();
    const m = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DB)
      .useValue(e.db)
      .overrideProvider(NubefactClient)
      .useValue(nube)
      .compile();
    app = m.createNestApplication({ logger: ['error'] });
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    for (const rol of [
      'admin',
      'vendedora',
      'recepcion',
      'produccion',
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
      put: (u: string, b: object) =>
        request(http).put(u).auth(tokens[rol], a).send(b),
    };
  };

  /** Pedido pagado completo: recojo (por defecto) o delivery a Surco. */
  async function ventaRapida(
    cantidad = 1,
    descuento?: number,
    delivery = false,
  ) {
    const r = await como('vendedora').post('/api/pedidos', {
      canal: 'vendedora',
      cliente: { nombre: 'Carla', telefono: '987654321' },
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
      ...(delivery
        ? {
            distritoId: await e.distritoId('Surco'),
            direccion: 'Av. Primavera 100',
            telefonoReceptor: '912345678',
            nombreReceptor: 'Rosa',
          }
        : { tipoEntrega: 'recojo' }),
      ...(descuento ? { descuento, motivoDescuento: 'Cliente frecuente' } : {}),
      porcentajeAdelanto: 0,
    });
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    const total = Number(r.body.total);
    await como('vendedora')
      .post(`/api/pedidos/${r.body.id}/pagos`, {
        metodo: 'efectivo',
        monto: total,
      })
      .expect(201);
    return r.body as { id: string; codigo: string; total: string };
  }

  it('boleta a VARIOS: IGV que cuadra, correlativo BBB1 y lista', async () => {
    const p = await ventaRapida();
    const r = await como('vendedora')
      .post(`/api/comprobantes/venta/pedido/${p.id}`, { tipo: 'boleta' })
      .expect(201);
    expect(r.body).toMatchObject({
      tipo: 'boleta',
      numeroCompleto: 'BBB1-1',
      estado: 'enviado',
      total: 89,
      totalGravada: 75.42,
      totalIgv: 13.58,
      cliente: { tipoDoc: '-', denominacion: 'VARIOS' },
    });
    const doc = nube.enviados[0] as Record<string, unknown>;
    expect(doc).toMatchObject({
      tipo_de_comprobante: 2,
      serie: 'BBB1',
      numero: 1,
      moneda: 1,
      porcentaje_de_igv: 18,
      cliente_tipo_de_documento: '-',
      total: 89,
    });
    expect((doc.items as object[])[0]).toMatchObject({
      unidad_de_medida: 'NIU',
      cantidad: 1,
      precio_unitario: 89,
      tipo_de_igv: 1,
    });

    // Una venta, un comprobante vigente.
    await como('vendedora')
      .post(`/api/comprobantes/venta/pedido/${p.id}`, { tipo: 'boleta' })
      .expect(409);

    const p2 = await ventaRapida();
    const r2 = await como('recepcion')
      .post(`/api/comprobantes/venta/pedido/${p2.id}`, {})
      .expect(201);
    expect(r2.body.numeroCompleto).toBe('BBB1-2');

    const lista = (
      await como('admin').get('/api/comprobantes?tipo=boleta').expect(200)
    ).body;
    expect(
      lista.map((c: { numeroCompleto: string }) => c.numeroCompleto),
    ).toEqual(['BBB1-2', 'BBB1-1']);
    expect(lista[1].referencia).toBe(p.codigo);
    await como('produccion').get('/api/comprobantes').expect(403);
  });

  it('boleta de más de S/ 700 exige DNI; descuento repartido sin IGV', async () => {
    const p = await ventaRapida(8, 12);
    expect(Number(p.total)).toBe(700);
    // 700 exacto todavía puede ir a VARIOS: la regla es "más de".
    const p2 = await ventaRapida(9);
    const sin = await como('vendedora')
      .post(`/api/comprobantes/venta/pedido/${p2.id}`, { tipo: 'boleta' })
      .expect(400);
    expect(sin.body.message).toContain('DNI');
    const con = await como('vendedora')
      .post(`/api/comprobantes/venta/pedido/${p2.id}`, {
        tipo: 'boleta',
        cliente: {
          tipoDoc: 'dni',
          numero: '45678912',
          denominacion: 'Ana Pérez',
        },
      })
      .expect(201);
    expect(con.body).toMatchObject({
      total: 801,
      cliente: { tipoDoc: '1', numero: '45678912' },
    });

    const r = await como('vendedora')
      .post(`/api/comprobantes/venta/pedido/${p.id}`, {})
      .expect(201);
    expect(r.body).toMatchObject({
      total: 700,
      cliente: { denominacion: 'VARIOS' },
    });
    const doc = nube.enviados.find((d) => d.total === 700)!;
    expect(doc.total_descuento).toBeCloseTo(10.17, 2);
    expect(doc.total_gravada).toBe(593.22);
    expect(doc.total_igv).toBe(106.78);
  });

  it('factura con RUC válido; RUC malo 400; nota de crédito anula y es solo del admin', async () => {
    const p = await ventaRapida();
    await como('vendedora')
      .post(`/api/comprobantes/venta/pedido/${p.id}`, {
        tipo: 'factura',
        cliente: {
          tipoDoc: 'ruc',
          numero: '20100070971',
          denominacion: 'X',
          direccion: 'Lima',
        },
      })
      .expect(400);
    const f = await como('vendedora')
      .post(`/api/comprobantes/venta/pedido/${p.id}`, {
        tipo: 'factura',
        cliente: {
          tipoDoc: 'ruc',
          numero: '20131312955',
          denominacion:
            'SUPERINTENDENCIA NACIONAL DE ADUANAS Y DE ADMINISTRACION TRIBUTARIA',
          direccion: 'Av. Garcilaso de la Vega 1472, Lima',
        },
      })
      .expect(201);
    expect(f.body).toMatchObject({
      numeroCompleto: 'FFF1-1',
      estado: 'aceptado',
      aceptadaSunat: true,
    });

    await como('vendedora')
      .post(`/api/comprobantes/${f.body.id}/nota-credito`, { motivo: 'Error' })
      .expect(403);
    const nc = await como('admin')
      .post(`/api/comprobantes/${f.body.id}/nota-credito`, {
        motivo: 'Devolución del ramo',
      })
      .expect(201);
    expect(nc.body).toMatchObject({
      tipo: 'nota_credito',
      numeroCompleto: 'FFF1-1',
      modificaId: f.body.id,
    });
    const docNc = nube.enviados.at(-1)!;
    expect(docNc).toMatchObject({
      tipo_de_comprobante: 3,
      documento_que_se_modifica_tipo: 1,
      documento_que_se_modifica_serie: 'FFF1',
      documento_que_se_modifica_numero: 1,
      tipo_de_nota_de_credito: 1,
    });
    const deVenta = (
      await como('vendedora')
        .get(`/api/comprobantes/venta/pedido/${p.id}`)
        .expect(200)
    ).body;
    expect(
      deVenta.comprobantes.map((c: { estado: string }) => c.estado),
    ).toEqual(['anulado', 'aceptado']);
    // Anulado: se puede emitir otro (una boleta nueva).
    await como('vendedora')
      .post(`/api/comprobantes/venta/pedido/${p.id}`, {})
      .expect(201);
  });

  it('error de red: queda pendiente y se reintenta con el mismo número', async () => {
    const p = await ventaRapida();
    nube.forzar = { ok: false, red: true, error: 'sin red' };
    const r = await como('vendedora')
      .post(`/api/comprobantes/venta/pedido/${p.id}`, {})
      .expect(201);
    expect(r.body).toMatchObject({
      estado: 'pendiente',
      numeroCompleto: 'BBB1-1',
    });
    nube.forzar = { ok: false, red: false, error: 'Dato inválido', codigo: 20 };
    const r2 = await como('vendedora')
      .post(`/api/comprobantes/${r.body.id}/reintentar`, {})
      .expect(201);
    expect(r2.body).toMatchObject({
      estado: 'error',
      numeroCompleto: 'BBB1-1',
    });
    expect(r2.body.errores).toContain('código 20');
    const r3 = await como('vendedora')
      .post(`/api/comprobantes/${r.body.id}/reintentar`, {})
      .expect(201);
    expect(r3.body).toMatchObject({
      estado: 'enviado',
      numeroCompleto: 'BBB1-1',
      intentos: 3,
    });
    const c = await como('vendedora')
      .post(`/api/comprobantes/${r.body.id}/consultar`)
      .expect(201);
    expect(c.body).toMatchObject({ estado: 'aceptado', aceptadaSunat: true });
  });

  it('número ya usado en Nubefact por otro sistema: salta al siguiente libre', async () => {
    nube.existentes.set('2|BBB1|1', {});
    nube.existentes.set('2|BBB1|2', {});
    const p = await ventaRapida();
    const r = await como('vendedora')
      .post(`/api/comprobantes/venta/pedido/${p.id}`, {})
      .expect(201);
    expect(r.body).toMatchObject({
      numeroCompleto: 'BBB1-3',
      estado: 'enviado',
    });
    const c = (await como('admin').get('/api/facturacion/config').expect(200))
      .body;
    expect(c.siguienteBoleta).toBe(4);
  });

  it('más de 20 números ocupados seguidos: queda con error y nunca toma el documento ajeno', async () => {
    for (let n = 1; n <= 21; n++) nube.existentes.set(`2|BBB1|${n}`, {});
    const p = await ventaRapida();
    const r = await como('vendedora')
      .post(`/api/comprobantes/venta/pedido/${p.id}`, {})
      .expect(201);
    expect(r.body).toMatchObject({
      estado: 'error',
      numeroCompleto: 'BBB1-21',
      intentos: 0,
    });
    expect(r.body.errores).toContain('sube el siguiente número');
    // Reintentar sigue buscando un número libre (no adopta el 21 ajeno).
    const r2 = await como('vendedora')
      .post(`/api/comprobantes/${r.body.id}/reintentar`, {})
      .expect(201);
    expect(r2.body).toMatchObject({
      estado: 'enviado',
      numeroCompleto: 'BBB1-22',
    });
  });

  it('cancelar un pedido con comprobante emite la nota de crédito sola', async () => {
    // Pedido con delivery pagado completo (se puede cancelar antes de armarse).
    const id = (await ventaRapida(1, undefined, true)).id;
    const b = await como('vendedora')
      .post(`/api/comprobantes/venta/pedido/${id}`, {})
      .expect(201);
    // El delivery va como servicio (ZZ).
    const items = nube.enviados[0].items as {
      unidad_de_medida: string;
      descripcion: string;
    }[];
    expect(items.map((i) => i.unidad_de_medida)).toEqual(['NIU', 'ZZ']);
    expect(items[1].descripcion).toBe('Servicio de delivery');
    await como('vendedora')
      .post(`/api/pedidos/${id}/transicion`, {
        a: 'cancelado',
        nota: 'Cliente desistió',
      })
      .expect((r) => expect(r.status).toBeLessThan(300));
    const filas = await e.db
      .select()
      .from(schema.comprobantes)
      .where(eq(schema.comprobantes.pedidoId, id));
    expect(filas.map((f) => [f.tipo, f.estado]).sort()).toEqual([
      ['boleta', 'anulado'],
      ['nota_credito', 'aceptado'],
    ]);
    expect(filas.find((f) => f.tipo === 'nota_credito')!.modificaId).toBe(
      b.body.id,
    );
  });

  it('configuración: series editables, el correlativo no retrocede', async () => {
    const c = (await como('admin').get('/api/facturacion/config').expect(200))
      .body;
    expect(c).toMatchObject({
      modo: 'demo',
      serieBoleta: 'BBB1',
      serieFactura: 'FFF1',
      siguienteBoleta: 1,
      igv: 18,
    });
    const p = await ventaRapida();
    await como('vendedora')
      .post(`/api/comprobantes/venta/pedido/${p.id}`, {})
      .expect(201);
    const base = { ...c, rucEmisor: '', siguienteBoleta: 1 };
    delete base.modo;
    const malo = await como('admin')
      .put('/api/facturacion/config', base)
      .expect(400);
    expect(malo.body.message).toContain('el siguiente debe ser 2');
    const ok = await como('admin')
      .put('/api/facturacion/config', {
        ...base,
        serieBoleta: 'b001',
        siguienteBoleta: 1,
      })
      .expect(200);
    expect(ok.body).toMatchObject({ serieBoleta: 'B001', siguienteBoleta: 1 });
    await como('admin')
      .put('/api/facturacion/config', { ...base, serieBoleta: 'F001' })
      .expect(400);
    await como('vendedora').put('/api/facturacion/config', base).expect(403);
  });
});

describe('datosFacturaShopify', () => {
  it('RUC en la nota o en un atributo → factura con razón social y dirección', () => {
    const d = datosFacturaShopify(
      {
        note: 'Por favor factura RUC 20131312955',
        note_attributes: [{ name: 'Razón social', value: 'SUNAT' }],
        billing_address: {
          name: 'Ana Pérez',
          address1: 'Av. Garcilaso 1472',
          city: 'Lima',
        },
      },
      'Ana',
      'ana@x.pe',
    );
    expect(d).toMatchObject({
      ruc: '20131312955',
      razonSocial: 'SUNAT',
      direccion: 'Av. Garcilaso 1472, Lima',
    });
    const b = datosFacturaShopify(
      {
        note: 'Sin RUC',
        note_attributes: [{ name: 'DNI', value: '45678912' }],
      },
      'Ana',
      '',
    );
    expect(b).toMatchObject({ ruc: null, dni: '45678912', nombre: 'Ana' });
  });
});
