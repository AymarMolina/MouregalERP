import { and, eq } from 'drizzle-orm';
import type { InscripcionClub } from '@erp/shared';
import * as schema from '../../db/schema';
import { crearEntornoDePrueba, type EntornoDePrueba } from '../../test/db-test';
import { CajaService } from '../caja/caja.service';
import {
  ClubService,
  ErroresInscripcion,
  InscripcionesCerradas,
  hoyLima,
} from './club.service';

jest.setTimeout(60_000);

const inscripcion = (
  telefono: string,
  extra: Partial<InscripcionClub> = {},
): InscripcionClub => ({
  nombre: 'Ana Pérez',
  telefono,
  recibeElCliente: true,
  destinatario: null,
  entregas: [
    {
      direccion: 'Av. Larco 123, dpto 501',
      distrito: 'miraflores',
      modo: 'persona',
    },
    null,
  ],
  mascotas: true,
  nombreCarnet: 'Ana',
  grupoPreferido: null,
  origen: 'shopify',
  pagina: 'https://mouregal.com/pages/club',
  ...extra,
});

describe('Club de suscripción (integración)', () => {
  let e: EntornoDePrueba;
  let club: ClubService;
  let hoy: string;

  beforeEach(async () => {
    e = await crearEntornoDePrueba();
    club = new ClubService(e.db, e.kardex);
    hoy = '2026-12-02';
    club.hoy = () => hoy;
  });
  afterEach(async () => {
    await e.cerrar();
  });

  /** Usa el Ramo Clásico M como receta del club. */
  async function configurarReceta() {
    const productoId = await e.productoId('ramo-clasico-de-rosas');
    const [talla] = await e.db
      .select()
      .from(schema.productoTallas)
      .where(
        and(
          eq(schema.productoTallas.productoId, productoId),
          eq(schema.productoTallas.talla, 'M'),
        ),
      );
    const c = await club.configuracion();
    await club.guardarConfiguracion({
      precioMensual: c.precioMensual,
      horarioEntrega: c.horarioEntrega,
      inscripcionesAbiertas: true,
      productoTallaId: talla.id,
      distritos: c.distritos.map((d) => ({
        nombre: d.nombre,
        recargo: d.recargo,
      })),
    });
    return (await club.recetaClub())!;
  }

  it('la migración deja la configuración inicial y la web la lee', async () => {
    const c = await club.configuracionPublica();
    expect(c).toMatchObject({
      precio_mensual: 200,
      moneda: 'PEN',
      horario_entrega: '3:00 – 5:00 p. m.',
      grupos: { A: '1.er y 3.er sábado', B: '2.º y 4.º sábado' },
      inscripciones_abiertas: true,
    });
    expect(c.distritos).toContainEqual({ nombre: 'Miraflores', recargo: 0 });
    expect(c.distritos).toContainEqual({ nombre: 'La Molina', recargo: 15 });
  });

  it('inscribe: reutiliza el cliente por teléfono, asigna grupo y calcula el recargo', async () => {
    const [existente] = await e.db
      .insert(schema.clientes)
      .values({ nombre: 'Ana P. (tienda)', telefono: '+51 987-654-321' })
      .returning();

    const a = await club.inscribir(inscripcion('987654321'), { x: 1 });
    expect(a).toMatchObject({
      codigo: 'CLB-000001',
      grupo: 'A',
      precioMensual: 200,
      recargoEnvio: 0,
      nueva: true,
    });
    const [s] = await e.db.select().from(schema.suscripciones);
    expect(s.clienteId).toBe(existente.id);
    expect(s.estado).toBe('pendiente_pago');
    expect(s.datosOriginales).toEqual({ x: 1 });
    // No le cambia el nombre al cliente desde el formulario público.
    const [cli] = await e.db
      .select()
      .from(schema.clientes)
      .where(eq(schema.clientes.id, existente.id));
    expect(cli.nombre).toBe('Ana P. (tienda)');

    // Doble envío: devuelve la misma inscripción.
    const repetida = await club.inscribir(inscripcion('987654321'), {});
    expect(repetida).toMatchObject({ codigo: 'CLB-000001', nueva: false });

    // Otro cliente: grupo con menos suscriptores (B) y recargo del distrito más caro.
    const b = await club.inscribir(
      inscripcion('912345678', {
        entregas: [
          { direccion: 'Calle 1 123', distrito: 'Miraflores', modo: 'persona' },
          {
            direccion: 'Av. Raúl Ferrero 999',
            distrito: 'La Molina',
            modo: 'recepcion',
          },
        ],
      }),
      {},
    );
    expect(b).toMatchObject({
      codigo: 'CLB-000002',
      grupo: 'B',
      recargoEnvio: 15,
    });
    const clientes = await e.db.select().from(schema.clientes);
    expect(clientes.filter((c) => c.telefono === '912345678')).toHaveLength(1);

    // Grupo preferido manda.
    const c = await club.inscribir(
      inscripcion('911111111', { grupoPreferido: 'B' }),
      {},
    );
    expect(c.grupo).toBe('B');
  });

  it('rechaza distritos fuera de cobertura e inscripciones cerradas', async () => {
    await expect(
      club.inscribir(
        inscripcion('987654321', {
          entregas: [
            { direccion: 'Av. Lima 123', distrito: 'Ate', modo: 'persona' },
            null,
          ],
        }),
        {},
      ),
    ).rejects.toBeInstanceOf(ErroresInscripcion);
    const cfg = await club.configuracion();
    await club.guardarConfiguracion({
      ...cfg,
      inscripcionesAbiertas: false,
      distritos: cfg.distritos,
    });
    await expect(
      club.inscribir(inscripcion('987654321'), {}),
    ).rejects.toBeInstanceOf(InscripcionesCerradas);
    expect(await e.db.select().from(schema.suscripciones)).toHaveLength(0);
  });

  it('activación, renovación, entrega con stock, vencimiento y reinicio', async () => {
    const receta = await configurarReceta();
    const { codigo } = await club.inscribir(inscripcion('987654321'), {});
    const [{ id }] = await e.db.select().from(schema.suscripciones);
    expect(codigo).toBe('CLB-000001');

    // Activar el 2/12 (grupo A): diciembre, sábados 5 y 19, kit en la 1.ª.
    const p1 = await club.registrarPago(
      id,
      { metodo: 'yape' },
      e.usuarios.vendedora,
    );
    expect(p1).toMatchObject({
      periodo: '2026-12',
      monto: 200,
      fechas: ['2026-12-05', '2026-12-19'],
    });
    let d = await club.detalle(id);
    expect(d).toMatchObject({
      estado: 'activa',
      fechaInicio: '2026-12-05',
      fechaFinPeriodo: '2026-12-31',
      siguientePeriodo: '2027-01',
    });
    expect(
      d.entregas.map((x) => [x.fecha, x.incluyeKitBienvenida, x.estado]),
    ).toEqual([
      ['2026-12-19', false, 'programada'],
      ['2026-12-05', true, 'programada'],
    ]);

    // El mismo mes no se cobra dos veces: un 2.º pago renueva enero (sin kit).
    hoy = '2026-12-28';
    expect((await club.resumen()).porRenovar).toBe(1);
    const p2 = await club.registrarPago(
      id,
      { metodo: 'efectivo', monto: 180 },
      e.usuarios.vendedora,
    );
    expect(p2).toMatchObject({
      periodo: '2027-01',
      monto: 180,
      fechas: ['2027-01-02', '2027-01-16'],
    });
    d = await club.detalle(id);
    expect(d.fechaFinPeriodo).toBe('2027-01-31');
    expect(d.entregas.filter((x) => x.incluyeKitBienvenida)).toHaveLength(1);
    expect(d.pagos.map((p) => p.periodo)).toEqual(['2027-01', '2026-12']);

    // Entregar la 1.ª: descuenta la receta del Kardex y marca el kit.
    const rosa = await e.insumo('ROS-ROJ');
    const lineaRosa = receta.find((l) => l.insumoId === rosa.id)!;
    hoy = '2026-12-05';
    const hoja = await club.entregasDelDia('2026-12-05');
    expect(hoja).toHaveLength(1);
    expect(hoja[0]).toMatchObject({
      codigo: 'CLB-000001',
      distrito: 'Miraflores',
      modo: 'persona',
      mascotas: true,
      recibe: 'Ana Pérez',
      telefonoRecibe: '987654321',
      incluyeKitBienvenida: true,
    });
    const r = await club.actualizarEntrega(
      hoja[0].id,
      { estado: 'entregada' },
      e.usuarios.delivery,
    );
    expect(r.aviso).toBeNull();
    expect(Number((await e.insumo('ROS-ROJ')).stockActual)).toBe(
      Number(rosa.stockActual) - lineaRosa.cantidad,
    );
    const movs = await e.db
      .select()
      .from(schema.kardexMovimientos)
      .where(eq(schema.kardexMovimientos.referenciaId, hoja[0].id));
    expect(movs.length).toBe(receta.length);
    expect(
      movs.every((m) => m.referenciaTipo === 'club' && m.tipo === 'consumo'),
    ).toBe(true);
    expect((await club.detalle(id)).kitBienvenidaEntregado).toBe(true);
    await expect(
      club.actualizarEntrega(
        hoja[0].id,
        { estado: 'entregada' },
        e.usuarios.delivery,
      ),
    ).rejects.toThrow('ya figura como entregada');

    // Reprogramar: solo a un sábado.
    const segunda = (await club.entregasDelDia('2026-12-19'))[0];
    await expect(
      club.actualizarEntrega(
        segunda.id,
        { fecha: '2026-12-21' },
        e.usuarios.admin,
      ),
    ).rejects.toThrow('sábado');
    const rep = await club.actualizarEntrega(
      segunda.id,
      { fecha: '2026-12-26' },
      e.usuarios.admin,
    );
    expect(rep.estado).toBe('reprogramada');

    // Sin pagar febrero: el 1/2 queda vencida.
    hoy = '2027-02-01';
    expect(await club.resumen()).toMatchObject({ activas: 0, vencidas: 1 });
    expect((await club.detalle(id)).estado).toBe('vencida');

    // Vuelve a pagar el 10/3: marzo ya no alcanza (el 1.er sábado fue el 6) → abril.
    hoy = '2027-03-10';
    const p3 = await club.registrarPago(
      id,
      { metodo: 'plin' },
      e.usuarios.admin,
    );
    expect(p3).toMatchObject({
      periodo: '2027-04',
      fechas: ['2027-04-03', '2027-04-17'],
    });
    expect((await club.detalle(id)).estado).toBe('activa');
  });

  it('sin receta configurada entrega igual pero avisa que no descontó stock', async () => {
    await club.inscribir(inscripcion('987654321'), {});
    const [{ id }] = await e.db.select().from(schema.suscripciones);
    await club.registrarPago(id, { metodo: 'yape' }, e.usuarios.admin);
    const [entrega] = await club.entregasDelDia('2026-12-05');
    const r = await club.actualizarEntrega(
      entrega.id,
      { estado: 'entregada' },
      e.usuarios.admin,
    );
    expect(r.aviso).toMatch(/receta del club/);
  });

  it('las entregas de los próximos 7 días reservan stock', async () => {
    const receta = await configurarReceta();
    await club.inscribir(inscripcion('987654321'), {});
    const [{ id }] = await e.db.select().from(schema.suscripciones);
    await club.registrarPago(id, { metodo: 'yape' }, e.usuarios.admin);
    // La reserva usa la fecha real: pone una entrega en 2 días y la otra en 30.
    const real = hoyLima();
    const mas = (n: number) => {
      const f = new Date(`${real}T12:00:00Z`);
      f.setUTCDate(f.getUTCDate() + n);
      return f.toISOString().slice(0, 10);
    };
    const entregas = await e.db
      .select()
      .from(schema.suscripcionEntregas)
      .where(eq(schema.suscripcionEntregas.suscripcionId, id));
    await e.db
      .update(schema.suscripcionEntregas)
      .set({ fecha: mas(2) })
      .where(eq(schema.suscripcionEntregas.id, entregas[0].id));
    await e.db
      .update(schema.suscripcionEntregas)
      .set({ fecha: mas(30) })
      .where(eq(schema.suscripcionEntregas.id, entregas[1].id));

    const reservado = await e.disponibilidad.calcularReservados();
    for (const l of receta) expect(reservado.get(l.insumoId)).toBe(l.cantidad);

    // Pausada: deja de reservar.
    await club.pausar(id, 'viaje');
    expect((await e.disponibilidad.reservadoClub()).length).toBe(0);
  });

  it('el pago suma en la caja de quien cobró, en cobros, ventas y resultados', async () => {
    const caja = new CajaService(e.db);
    await caja.abrir(e.usuarios.vendedora, 100);
    await club.inscribir(inscripcion('987654321'), {});
    const [{ id }] = await e.db.select().from(schema.suscripciones);
    await club.registrarPago(
      id,
      { metodo: 'efectivo', referencia: 'recibo 1' },
      e.usuarios.vendedora,
    );

    const actual = (await caja.actual(e.usuarios.vendedora)).abierta!;
    expect(actual.porMetodo.efectivo).toBe(200);
    expect(actual.efectivoEsperado).toBe(300);
    expect(actual.cobros[0].codigo).toBe('CLB-000001');

    const dia = hoyLima();
    const cobros = await e.reportes.cobros({ desde: dia, hasta: dia });
    expect(cobros.filas).toHaveLength(1);
    expect(cobros.filas[0]).toMatchObject({
      tipo: 'club',
      codigo: 'CLB-000001',
      pedidoId: null,
      suscripcionId: id,
      monto: 200,
    });
    const ventas = await e.reportes.ventas({ desde: dia, hasta: dia });
    expect(ventas.kpis.cobrado).toBe(200);
    expect(ventas.kpis.club).toEqual({ pagos: 1, monto: 200 });
    expect(ventas.kpis.pedidos).toBe(0);

    const mes = dia.slice(0, 7);
    const r = await e.gastos.resultados(mes, mes);
    expect(r.filas[0].cobrado).toBe(200);
  });

  it('pausar, reanudar y cancelar', async () => {
    await club.inscribir(inscripcion('987654321'), {});
    const [{ id }] = await e.db.select().from(schema.suscripciones);
    await expect(club.pausar(id)).rejects.toThrow('activa');
    await club.registrarPago(id, { metodo: 'yape' }, e.usuarios.admin);
    await club.pausar(id, 'de viaje');
    // En pausa no sale en la hoja del sábado.
    expect(await club.entregasDelDia('2026-12-05')).toHaveLength(0);
    // Reanuda el 10: la del 5 queda cancelada, la del 19 sigue.
    hoy = '2026-12-10';
    const d = await club.reanudar(id);
    expect(d.estado).toBe('activa');
    expect(d.notas).toMatch(/Pausada el 2026-12-02: de viaje/);
    expect(d.entregas.map((x) => [x.fecha, x.estado])).toEqual([
      ['2026-12-19', 'programada'],
      ['2026-12-05', 'cancelada'],
    ]);
    const c = await club.cancelar(id, 'ya no quiere');
    expect(c.estado).toBe('cancelada');
    expect(c.entregas.every((x) => x.estado === 'cancelada')).toBe(true);
    await expect(
      club.registrarPago(id, { metodo: 'yape' }, e.usuarios.admin),
    ).rejects.toThrow('cancelada');
  });

  it('editar: cambio de grupo mueve las entregas pendientes y la 2.ª dirección', async () => {
    await club.inscribir(inscripcion('987654321'), {});
    const [{ id }] = await e.db.select().from(schema.suscripciones);
    await club.registrarPago(id, { metodo: 'yape' }, e.usuarios.admin);
    const d = await club.editar(id, {
      grupo: 'B',
      direccion2: {
        direccion: 'Jr. Nuevo 456',
        distrito: 'Barranco',
        modo: 'recepcion',
      },
      recibeElCliente: false,
      destinatarioNombre: 'María López',
      destinatarioTelefono: '912 345 678',
    });
    expect(d.grupo).toBe('B');
    expect(d.entregas.map((x) => [x.fecha, x.distrito])).toEqual([
      ['2026-12-26', 'Barranco'],
      ['2026-12-12', 'Miraflores'],
    ]);
    expect(d.fechaInicio).toBe('2026-12-12');
    expect(d.destinatarioTelefono).toBe('912345678');
    await expect(club.editar(id, { destinatarioNombre: '' })).rejects.toThrow(
      'quien recibe',
    );
  });
});
