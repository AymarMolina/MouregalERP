import { Body, Controller, Get, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { validarInscripcionClub } from '@erp/shared';
import { Public } from '../../common/decorators/public.decorator';
import { origenesClub } from '../../common/cors';
import { ClubRateLimiter } from './club-rate-limiter';
import {
  ClubService,
  ErroresInscripcion,
  InscripcionesCerradas,
} from './club.service';

/**
 * Rutas sin token que llama la tienda Shopify desde el navegador del cliente
 * (CORS propio en `common/cors.ts`). Responden con el formato acordado con la
 * web: `{ ok, ... }`, no con el formato de error del resto del API.
 */
@Public()
@Controller('public/club')
export class ClubPublicoController {
  constructor(
    private readonly club: ClubService,
    private readonly limitador: ClubRateLimiter,
  ) {}

  @Get('config')
  config() {
    return this.club.configuracionPublica();
  }

  @Get('planes')
  planes() {
    return this.club.planesPublicos();
  }

  @Post('inscripciones')
  async inscribir(
    @Body() body: unknown,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const origen = req.headers.origin;
    if (origen && !origenesClub().includes(origen))
      return res.status(403).json({ ok: false, error: 'Origen no permitido' });

    if (!this.limitador.permitir(req.ip ?? 'desconocida'))
      return res.status(429).json({
        ok: false,
        error: 'Demasiados intentos, intenta en un minuto',
      });

    const v = validarInscripcionClub(body);
    if (!v.ok) return res.status(422).json({ ok: false, errores: v.errores });

    const config = await this.club.configuracionPublica();
    // Honeypot lleno: un bot. Respuesta normal, sin guardar nada.
    if (v.honeypot)
      return res.status(200).json({
        ok: true,
        codigo: `CLB-${String(Math.floor(Math.random() * 900_000) + 100_000)}`,
        grupo: 'A',
        precio_mensual: config.precio_mensual,
        recargo_envio: 0,
      });

    try {
      const original = { ...(body as Record<string, unknown>) };
      delete original.website;
      const r = await this.club.inscribir(v.datos, original);
      return res.status(201).json({
        ok: true,
        codigo: r.codigo,
        grupo: r.grupo,
        precio_mensual: r.precioMensual,
        recargo_envio: r.recargoEnvio,
      });
    } catch (e) {
      if (e instanceof ErroresInscripcion)
        return res.status(422).json({ ok: false, errores: e.errores });
      if (e instanceof InscripcionesCerradas)
        return res.status(409).json({ ok: false, error: e.message });
      throw e;
    }
  }
}
