import { access, mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import type { GastoInput } from '@erp/shared';
import { DB } from '../../db/db.module';
import type { Db } from '../../db/client';
import { gastos, usuarios } from '../../db/schema';
import { FOTO_MAX_BYTES, tipoDeImagen } from '../pedidos/fotos.service';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** db.execute devuelve una lista (postgres-js) o { rows } (PGlite en los tests). */
function filasDe<T>(r: unknown): T[] {
  return Array.isArray(r) ? (r as T[]) : ((r as { rows?: T[] }).rows ?? []);
}
const PERIODO = /^\d{4}-\d{2}$/;

/** Meses entre dos periodos AAAA-MM, ambos incluidos. */
export function mesesEntre(desde: string, hasta: string): string[] {
  const [ad, md] = desde.split('-').map(Number);
  const [ah, mh] = hasta.split('-').map(Number);
  const meses: string[] = [];
  for (let a = ad, m = md; a < ah || (a === ah && m <= mh); m++) {
    if (m > 12) {
      m = 1;
      a++;
      if (a > ah || (a === ah && m > mh)) break;
    }
    meses.push(`${a}-${String(m).padStart(2, '0')}`);
    if (meses.length > 36) break;
  }
  return meses;
}

/**
 * Gastos operativos (solo admin) y estado de resultados por mes:
 * cobrado − flores e insumos − merma de almacén − envíos reales − gastos.
 */
@Injectable()
export class GastosService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly config: ConfigService,
  ) {}

  private get dir(): string {
    return join(
      this.config.get<string>('FOTOS_DIR') ||
        join(process.cwd(), 'uploads', 'fotos'),
      'gastos',
    );
  }

  list(desde: string, hasta: string) {
    if (!PERIODO.test(desde) || !PERIODO.test(hasta))
      throw new BadRequestException('Rango de meses inválido (AAAA-MM)');
    return this.db
      .select({
        id: gastos.id,
        fecha: gastos.fecha,
        periodo: gastos.periodo,
        categoria: gastos.categoria,
        descripcion: gastos.descripcion,
        beneficiario: gastos.beneficiario,
        metodo: gastos.metodo,
        monto: gastos.monto,
        tieneComprobante: sql<boolean>`${gastos.comprobante} is not null`,
        registradoPor: usuarios.nombre,
        createdAt: gastos.createdAt,
      })
      .from(gastos)
      .leftJoin(usuarios, eq(usuarios.id, gastos.registradoPor))
      .where(and(gte(gastos.periodo, desde), lte(gastos.periodo, hasta)))
      .orderBy(desc(gastos.fecha), desc(gastos.createdAt));
  }

  async crear(input: GastoInput, foto: Buffer | undefined, usuarioId: string) {
    const archivo = await this.guardarFoto(foto);
    const [g] = await this.db
      .insert(gastos)
      .values({
        ...this.valores(input),
        ...(archivo && {
          comprobante: archivo.nombre,
          comprobanteMime: archivo.mime,
        }),
        registradoPor: usuarioId,
      })
      .returning({ id: gastos.id });
    return g;
  }

  async actualizar(id: string, input: GastoInput, foto: Buffer | undefined) {
    const anterior = await this.uno(id);
    const archivo = await this.guardarFoto(foto);
    await this.db
      .update(gastos)
      .set({
        ...this.valores(input),
        ...(archivo && {
          comprobante: archivo.nombre,
          comprobanteMime: archivo.mime,
        }),
        updatedAt: new Date(),
      })
      .where(eq(gastos.id, id));
    if (archivo && anterior.comprobante)
      await unlink(join(this.dir, anterior.comprobante)).catch(() => undefined);
    return { id };
  }

  async eliminar(id: string): Promise<void> {
    const g = await this.uno(id);
    await this.db.delete(gastos).where(eq(gastos.id, id));
    if (g.comprobante)
      await unlink(join(this.dir, g.comprobante)).catch(() => undefined);
  }

  async comprobante(id: string) {
    const g = await this.uno(id);
    if (!g.comprobante)
      throw new NotFoundException('Este gasto no tiene comprobante');
    const ruta = join(this.dir, g.comprobante);
    await access(ruta).catch(() => {
      throw new NotFoundException('El archivo del comprobante ya no existe');
    });
    return { ruta, tipoMime: g.comprobanteMime ?? 'image/jpeg' };
  }

  /**
   * Estado de resultados por mes (hora de Lima):
   * - cobrado: pagos confirmados (por fecha de pago);
   * - flores e insumos: salidas de Kardex de pedidos (consumo y merma de
   *   producción) al costo con que salieron;
   * - merma de almacén: lo que se perdió fuera de un pedido;
   * - envíos: lo pagado de verdad a taxis y motorizados (por fecha de registro);
   * - gastos: por el mes al que corresponden, con el detalle por categoría.
   */
  async resultados(desde: string, hasta: string) {
    if (!PERIODO.test(desde) || !PERIODO.test(hasta) || desde > hasta)
      throw new BadRequestException('Rango de meses inválido (AAAA-MM)');
    const mes = (col: string) =>
      sql.raw(`to_char(${col} at time zone 'America/Lima', 'YYYY-MM')`);
    const enRango = (col: string) =>
      sql`${mes(col)} between ${desde} and ${hasta}`;

    const [cobrosR, insumosR, enviosR, gastosMes] = await Promise.all([
      this.db.execute<{ periodo: string; total: string }>(sql`
        select periodo, sum(total) as total from (
          select ${mes('pagado_at')} as periodo, monto as total
          from pagos where estado = 'pagado' and pagado_at is not null and ${enRango('pagado_at')}
          union all
          select ${mes('pagado_at')}, monto
          from suscripcion_pagos where ${enRango('pagado_at')}
          union all
          select ${mes('pagado_at')}, monto
          from ramo_pagos where ${enRango('pagado_at')}
        ) c group by 1`),
      this.db.execute<{
        periodo: string;
        referencia: string;
        total: string;
      }>(sql`
        select ${mes('fecha')} as periodo,
          case when referencia_tipo in ('club', 'ramo') then 'pedido' else referencia_tipo end as referencia,
          sum(salida * costo_unitario) as total
        from kardex_movimientos
        where referencia_tipo in ('pedido', 'club', 'ramo', 'almacen') and salida > 0 and ${enRango('fecha')}
        group by 1, 2`),
      this.db.execute<{ periodo: string; total: string; n: number }>(sql`
        select ${mes('envio_registrado_at')} as periodo, sum(envio_costo_real) as total, count(*)::int as n
        from pedidos where envio_costo_real is not null and ${enRango('envio_registrado_at')}
        group by 1`),
      this.db
        .select({
          periodo: gastos.periodo,
          categoria: gastos.categoria,
          total: sql<string>`sum(${gastos.monto})`,
        })
        .from(gastos)
        .where(and(gte(gastos.periodo, desde), lte(gastos.periodo, hasta)))
        .groupBy(gastos.periodo, gastos.categoria),
    ]);
    const cobros = filasDe<{ periodo: string; total: string }>(cobrosR);
    const insumos = filasDe<{
      periodo: string;
      referencia: string;
      total: string;
    }>(insumosR);
    const envios = filasDe<{ periodo: string; total: string; n: number }>(
      enviosR,
    );

    const filas = mesesEntre(desde, hasta).map((periodo) => {
      const cobrado = Number(
        cobros.find((c) => c.periodo === periodo)?.total ?? 0,
      );
      const insumosPedidos = Number(
        insumos.find((i) => i.periodo === periodo && i.referencia === 'pedido')
          ?.total ?? 0,
      );
      const mermaAlmacen = Number(
        insumos.find((i) => i.periodo === periodo && i.referencia === 'almacen')
          ?.total ?? 0,
      );
      const envio = envios.find((e) => e.periodo === periodo);
      const porCategoria = Object.fromEntries(
        gastosMes
          .filter((g) => g.periodo === periodo)
          .map((g) => [g.categoria, r2(Number(g.total))]),
      ) as Record<string, number>;
      const totalGastos = Object.values(porCategoria).reduce(
        (a, b) => a + b,
        0,
      );
      const costos =
        insumosPedidos + mermaAlmacen + Number(envio?.total ?? 0) + totalGastos;
      return {
        periodo,
        cobrado: r2(cobrado),
        insumos: r2(insumosPedidos),
        mermaAlmacen: r2(mermaAlmacen),
        envios: r2(Number(envio?.total ?? 0)),
        enviosRegistrados: envio?.n ?? 0,
        gastos: r2(totalGastos),
        gastosPorCategoria: porCategoria,
        utilidad: r2(cobrado - costos),
      };
    });
    const suma = (
      k:
        | 'cobrado'
        | 'insumos'
        | 'mermaAlmacen'
        | 'envios'
        | 'gastos'
        | 'utilidad',
    ) => r2(filas.reduce((a, f) => a + f[k], 0));
    const categorias: Record<string, number> = {};
    for (const f of filas)
      for (const [c, v] of Object.entries(f.gastosPorCategoria))
        categorias[c] = r2((categorias[c] ?? 0) + v);
    return {
      desde,
      hasta,
      filas,
      totales: {
        cobrado: suma('cobrado'),
        insumos: suma('insumos'),
        mermaAlmacen: suma('mermaAlmacen'),
        envios: suma('envios'),
        gastos: suma('gastos'),
        utilidad: suma('utilidad'),
        gastosPorCategoria: categorias,
      },
    };
  }

  private valores(input: GastoInput) {
    return {
      fecha: input.fecha,
      periodo: input.periodo,
      categoria: input.categoria,
      descripcion: input.descripcion || null,
      beneficiario: input.beneficiario || null,
      metodo: input.metodo || null,
      monto: input.monto.toFixed(2),
    };
  }

  private async uno(id: string) {
    const [g] = await this.db
      .select()
      .from(gastos)
      .where(eq(gastos.id, id))
      .limit(1);
    if (!g) throw new NotFoundException('Gasto no encontrado');
    return g;
  }

  private async guardarFoto(foto: Buffer | undefined) {
    if (!foto?.length) return null;
    if (foto.length > FOTO_MAX_BYTES)
      throw new BadRequestException('La foto pesa más de 5 MB');
    const tipo = tipoDeImagen(foto);
    if (!tipo)
      throw new BadRequestException('El comprobante debe ser JPG, PNG o WebP');
    const nombre = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${tipo.ext}`;
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, nombre), foto);
    return { nombre, mime: tipo.mime };
  }
}
