import {
  crearEntornoDePrueba,
  JPEG_PRUEBA,
  type EntornoDePrueba,
} from '../../test/db-test';
import { mesesEntre } from './gastos.service';

describe('Gastos operativos y estado de resultados', () => {
  let e: EntornoDePrueba;
  beforeEach(async () => {
    e = await crearEntornoDePrueba();
  });
  afterEach(async () => {
    await e.pg.close();
  });

  it('meses entre dos periodos, cruzando el año', () => {
    expect(mesesEntre('2026-11', '2027-02')).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    expect(mesesEntre('2026-05', '2026-05')).toEqual(['2026-05']);
  });

  it('registra gastos con comprobante y los suma por mes y categoría', async () => {
    const admin = e.usuarios.admin;
    await e.gastos.crear(
      {
        categoria: 'sueldos',
        monto: 1200,
        fecha: '2026-10-31',
        periodo: '2026-10',
        beneficiario: 'Florista',
      },
      undefined,
      admin,
    );
    const luz = await e.gastos.crear(
      {
        categoria: 'luz',
        monto: 85.5,
        fecha: '2026-11-05',
        periodo: '2026-10',
      },
      JPEG_PRUEBA,
      admin,
    );
    await e.gastos.crear(
      { categoria: 'agua', monto: 40, fecha: '2026-11-06', periodo: '2026-11' },
      undefined,
      admin,
    );

    const octubre = await e.gastos.list('2026-10', '2026-10');
    expect(octubre).toHaveLength(2);
    expect(octubre.find((g) => g.id === luz.id)?.tieneComprobante).toBe(true);

    const r = await e.gastos.resultados('2026-10', '2026-11');
    const oct = r.filas.find((f) => f.periodo === '2026-10')!;
    expect(oct.gastos).toBe(1285.5);
    expect(oct.gastosPorCategoria).toEqual({ sueldos: 1200, luz: 85.5 });
    expect(oct.utilidad).toBe(
      Math.round(
        (oct.cobrado -
          oct.insumos -
          oct.mermaAlmacen -
          oct.envios -
          oct.gastos) *
          100,
      ) / 100,
    );
    expect(r.totales.gastos).toBe(1325.5);

    await e.gastos.eliminar(luz.id);
    expect(await e.gastos.list('2026-10', '2026-10')).toHaveLength(1);
  });
});
