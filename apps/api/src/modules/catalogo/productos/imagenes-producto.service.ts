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
import { DB } from '../../../db/db.module';
import type { Db } from '../../../db/client';
import { productos } from '../../../db/schema';
import { FOTO_MAX_BYTES, tipoDeImagen } from '../../pedidos/fotos.service';

/** Ruta pública con la que se guarda en `productos.imagen_url` una foto subida. */
export const PREFIJO_IMAGEN_SUBIDA = '/api/productos/imagenes/';
/** `<uuid>-<marca de tiempo>.<ext>`: lo único que acepta la ruta pública. */
const NOMBRE_VALIDO = /^[0-9a-f-]{36}-\d+\.(jpg|png|webp)$/;

const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/**
 * Foto de catálogo de cada producto. El archivo va en `<FOTOS_DIR>/productos`
 * (en Railway, el volumen persistente) y `imagen_url` apunta a la ruta pública
 * que lo sirve. Las fotos que vienen con la web (`/productos/*.webp`) no se tocan.
 */
@Injectable()
export class ImagenesProductoService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly config: ConfigService,
  ) {}

  private get dir(): string {
    return join(
      this.config.get<string>('FOTOS_DIR') ||
        join(process.cwd(), 'uploads', 'fotos'),
      'productos',
    );
  }

  async subir(productoId: string, contenido: Buffer | undefined) {
    if (!contenido?.length) throw new BadRequestException('Adjunta una foto');
    if (contenido.length > FOTO_MAX_BYTES)
      throw new BadRequestException('La foto pesa más de 5 MB');
    const tipo = tipoDeImagen(contenido);
    if (!tipo)
      throw new BadRequestException('La foto debe ser JPG, PNG o WebP');

    const anterior = await this.imagenActual(productoId);
    const archivo = `${productoId}-${Date.now()}.${tipo.ext}`;
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, archivo), contenido);
    const imagenUrl = `${PREFIJO_IMAGEN_SUBIDA}${archivo}`;
    await this.db
      .update(productos)
      .set({ imagenUrl, updatedAt: new Date() })
      .where(eq(productos.id, productoId));
    await this.borrarArchivo(anterior);
    return { imagenUrl };
  }

  async quitar(productoId: string) {
    const anterior = await this.imagenActual(productoId);
    await this.db
      .update(productos)
      .set({ imagenUrl: null, updatedAt: new Date() })
      .where(eq(productos.id, productoId));
    await this.borrarArchivo(anterior);
  }

  async archivo(nombre: string) {
    if (!NOMBRE_VALIDO.test(nombre))
      throw new NotFoundException('Imagen no encontrada');
    const ruta = join(this.dir, nombre);
    await access(ruta).catch(() => {
      throw new NotFoundException('Imagen no encontrada');
    });
    const ext = nombre.slice(nombre.lastIndexOf('.') + 1);
    return { ruta, tipoMime: MIME[ext] };
  }

  private async imagenActual(productoId: string): Promise<string | null> {
    const [p] = await this.db
      .select({ imagenUrl: productos.imagenUrl })
      .from(productos)
      .where(eq(productos.id, productoId))
      .limit(1);
    if (!p) throw new NotFoundException('Producto no encontrado');
    return p.imagenUrl;
  }

  /** Solo borra archivos que subió esta pantalla, nunca los de la web. */
  private async borrarArchivo(imagenUrl: string | null): Promise<void> {
    if (!imagenUrl?.startsWith(PREFIJO_IMAGEN_SUBIDA)) return;
    const nombre = imagenUrl.slice(PREFIJO_IMAGEN_SUBIDA.length);
    if (!NOMBRE_VALIDO.test(nombre)) return;
    await unlink(join(this.dir, nombre)).catch(() => undefined);
  }
}
