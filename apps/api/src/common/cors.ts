import type { INestApplication } from '@nestjs/common';
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import type { Request } from 'express';

/** Prefijo de las rutas públicas del club (las llama la tienda Shopify). */
export const PREFIJO_PUBLICO_CLUB = '/api/public/club';

/** Orígenes por defecto si no se define CLUB_CORS_ORIGINS. */
const ORIGENES_CLUB_POR_DEFECTO = [
  'https://mouregal-puetamm1.myshopify.com',
  'https://mouregal.com',
  'https://www.mouregal.com',
];

const lista = (v: string | undefined) =>
  v
    ?.split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);

/** CLUB_CORS_ORIGINS="https://a.com,https://b.com" (sin definir: la tienda Mouregal). */
export function origenesClub(env: NodeJS.ProcessEnv = process.env): string[] {
  const propios = lista(env.CLUB_CORS_ORIGINS);
  return propios?.length ? propios : ORIGENES_CLUB_POR_DEFECTO;
}

/**
 * CORS del API:
 * - `/api/public/club/*`: solo los orígenes de la tienda (CLUB_CORS_ORIGINS),
 *   GET/POST con JSON, y responde el preflight OPTIONS.
 * - Todo lo demás, igual que antes: CORS_ORIGIN o, sin definir, todos.
 */
export function configurarCors(
  app: INestApplication,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const general = lista(env.CORS_ORIGIN);
  const opcionesGenerales: CorsOptions = general?.length
    ? { origin: general }
    : {};
  const opcionesClub: CorsOptions = {
    origin: origenesClub(env),
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type'],
    maxAge: 600,
  };
  app.enableCors((req: Request, cb) => {
    const ruta = req.originalUrl ?? req.url ?? '';
    cb(
      null,
      ruta.startsWith(PREFIJO_PUBLICO_CLUB) ? opcionesClub : opcionesGenerales,
    );
  });
}
