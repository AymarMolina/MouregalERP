import { access, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { asc, eq, inArray } from 'drizzle-orm';
import { DB } from '../../db/db.module';
import type { Db } from '../../db/client';
import { pagoEvidencias, pagos } from '../../db/schema';
import { FOTO_MAX_BYTES, tipoDeImagen } from '../pedidos/fotos.service';

/** Fotos por pago (la captura del Yape y, si hace falta, otra). */
export const EVIDENCIAS_MAX = 3;

/**
 * Foto del comprobante de un pago (captura del Yape o Plin, voucher de
 * tarjeta…). Archivo en `<FOTOS_DIR>/pagos`, fila en `pago_evidencias`.
 */
@Injectable()
export class EvidenciasPagoService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly config: ConfigService,
  ) {}

  private get dir(): string {
    return join(
      this.config.get<string>('FOTOS_DIR') ||
        join(process.cwd(), 'uploads', 'fotos'),
      'pagos',
    );
  }

  /** Evidencias de varios pagos (para la lista de pagos de un pedido). */
  async porPagos(pagoIds: string[]) {
    if (!pagoIds.length) return [];
    return this.db
      .select({
        id: pagoEvidencias.id,
        pagoId: pagoEvidencias.pagoId,
        tipoMime: pagoEvidencias.tipoMime,
        createdAt: pagoEvidencias.createdAt,
      })
      .from(pagoEvidencias)
      .where(inArray(pagoEvidencias.pagoId, pagoIds))
      .orderBy(asc(pagoEvidencias.createdAt));
  }

  async subir(
    pagoId: string,
    contenido: Buffer | undefined,
    usuarioId: string,
  ) {
    if (!contenido?.length) throw new BadRequestException('Adjunta una foto');
    if (contenido.length > FOTO_MAX_BYTES)
      throw new BadRequestException('La foto pesa más de 5 MB');
    const tipo = tipoDeImagen(contenido);
    if (!tipo)
      throw new BadRequestException('La foto debe ser JPG, PNG o WebP');

    return this.db.transaction(async (tx) => {
      const [pago] = await tx
        .select({ id: pagos.id, estado: pagos.estado })
        .from(pagos)
        .where(eq(pagos.id, pagoId))
        .for('update')
        .limit(1);
      if (!pago) throw new NotFoundException('Pago no encontrado');
      if (pago.estado === 'anulado')
        throw new BadRequestException('El pago está anulado');
      const ya = await tx
        .select({ id: pagoEvidencias.id })
        .from(pagoEvidencias)
        .where(eq(pagoEvidencias.pagoId, pagoId));
      if (ya.length >= EVIDENCIAS_MAX)
        throw new BadRequestException(
          `El pago ya tiene ${EVIDENCIAS_MAX} fotos`,
        );
      const [fila] = await tx
        .insert(pagoEvidencias)
        .values({
          pagoId,
          archivo: '',
          tipoMime: tipo.mime,
          subidaPor: usuarioId,
        })
        .returning();
      const archivo = `${fila.id}.${tipo.ext}`;
      // Si escribir falla, la transacción se revierte y no queda una fila sin archivo.
      await mkdir(this.dir, { recursive: true });
      await writeFile(join(this.dir, archivo), contenido);
      await tx
        .update(pagoEvidencias)
        .set({ archivo })
        .where(eq(pagoEvidencias.id, fila.id));
      return {
        id: fila.id,
        pagoId,
        tipoMime: tipo.mime,
        createdAt: fila.createdAt,
      };
    });
  }

  async archivo(evidenciaId: string) {
    const [f] = await this.db
      .select()
      .from(pagoEvidencias)
      .where(eq(pagoEvidencias.id, evidenciaId))
      .limit(1);
    if (!f) throw new NotFoundException('Foto no encontrada');
    const ruta = join(this.dir, f.archivo);
    await access(ruta).catch(() => {
      throw new NotFoundException('El archivo de la foto ya no existe');
    });
    return { ruta, tipoMime: f.tipoMime };
  }
}
