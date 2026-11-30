import { access, mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { eq } from 'drizzle-orm';
import type { CostoEnvioRealInput } from '@erp/shared';
import { DB } from '../../db/db.module';
import type { Db } from '../../db/client';
import { pedidos } from '../../db/schema';
import { FOTO_MAX_BYTES, tipoDeImagen } from './fotos.service';

/** Estados en que el envío ya se pidió (o se está por pedir) y se puede registrar su costo. */
const ESTADOS_CON_ENVIO = ['listo', 'en_camino', 'entregado'];

/**
 * Costo real de cada envío: cuánto se le pagó al taxi o motorizado, quién lo
 * llevó y la foto de la evidencia. La foto va en `<FOTOS_DIR>/envios` (en
 * Railway, el volumen persistente). Se puede corregir: el último registro gana
 * y la foto anterior se borra si se reemplaza.
 */
@Injectable()
export class EnvioCostoService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly config: ConfigService,
  ) {}

  private get dir(): string {
    return join(
      this.config.get<string>('FOTOS_DIR') ||
        join(process.cwd(), 'uploads', 'fotos'),
      'envios',
    );
  }

  async registrar(
    pedidoId: string,
    input: CostoEnvioRealInput,
    foto: Buffer | undefined,
    usuarioId: string,
  ) {
    const [p] = await this.db
      .select({
        tipoEntrega: pedidos.tipoEntrega,
        estado: pedidos.estado,
        evidencia: pedidos.envioEvidencia,
      })
      .from(pedidos)
      .where(eq(pedidos.id, pedidoId))
      .limit(1);
    if (!p) throw new NotFoundException('Pedido no encontrado');
    if (p.tipoEntrega !== 'delivery')
      throw new BadRequestException(
        'Este pedido se recoge en tienda: no tiene envío',
      );
    if (!ESTADOS_CON_ENVIO.includes(p.estado))
      throw new BadRequestException(
        `El costo del envío se registra con el pedido listo, en camino o entregado (está en "${p.estado}")`,
      );

    let archivo = p.evidencia;
    let mime: string | undefined;
    if (foto?.length) {
      if (foto.length > FOTO_MAX_BYTES)
        throw new BadRequestException('La foto pesa más de 5 MB');
      const tipo = tipoDeImagen(foto);
      if (!tipo)
        throw new BadRequestException('La foto debe ser JPG, PNG o WebP');
      archivo = `${pedidoId}-${Date.now()}.${tipo.ext}`;
      mime = tipo.mime;
      await mkdir(this.dir, { recursive: true });
      await writeFile(join(this.dir, archivo), foto);
    }
    if (!archivo)
      throw new BadRequestException(
        'Adjunta la foto de la evidencia (Yape, recibo o captura del app)',
      );

    await this.db
      .update(pedidos)
      .set({
        envioCostoReal: input.monto.toFixed(2),
        envioTransportista: input.transportista || null,
        envioRegistradoPor: usuarioId,
        envioRegistradoAt: new Date(),
        ...(mime && { envioEvidencia: archivo, envioEvidenciaMime: mime }),
        updatedAt: new Date(),
      })
      .where(eq(pedidos.id, pedidoId));

    // Foto reemplazada: la anterior ya no se usa.
    if (mime && p.evidencia && p.evidencia !== archivo)
      await unlink(join(this.dir, p.evidencia)).catch(() => undefined);

    return {
      envioCostoReal: input.monto.toFixed(2),
      envioTransportista: input.transportista || null,
      tieneEvidencia: true,
    };
  }

  async evidencia(pedidoId: string) {
    const [p] = await this.db
      .select({
        archivo: pedidos.envioEvidencia,
        mime: pedidos.envioEvidenciaMime,
      })
      .from(pedidos)
      .where(eq(pedidos.id, pedidoId))
      .limit(1);
    if (!p?.archivo) throw new NotFoundException('Este envío no tiene foto');
    const ruta = join(this.dir, p.archivo);
    await access(ruta).catch(() => {
      throw new NotFoundException('El archivo de la foto ya no existe');
    });
    return { ruta, tipoMime: p.mime ?? 'image/jpeg' };
  }
}
