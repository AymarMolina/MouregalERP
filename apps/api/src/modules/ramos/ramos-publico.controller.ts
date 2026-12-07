import { Body, Controller, Get, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { validarPedidoRamo } from '@erp/shared';
import { Public } from '../../common/decorators/public.decorator';
import { origenesClub } from '../../common/cors';
import { ClubRateLimiter } from '../club/club-rate-limiter';
import {
  ErroresPedidoRamo,
  RamosService,
  RecepcionRamosCerrada,
} from './ramos.service';

/**
 * "Arma tu ramo" de la tienda Shopify, sin token. Mismo CORS, honeypot
 * ("website") y límite por IP que el club. Responde `{ ok, ... }`.
 */
@Public()
@Controller('public/ramos')
export class RamosPublicoController {
  constructor(
    private readonly ramos: RamosService,
    private readonly limitador: ClubRateLimiter,
  ) {}

  /** Cacheable 5 minutos (la disponibilidad se vuelve a revisar al pedir). */
  @Get('catalogo')
  async catalogo(@Res() res: Response) {
    const c = await this.ramos.catalogoPublico();
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json(c);
  }

  @Post('pedidos')
  async crear(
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

    const v = validarPedidoRamo(body);
    if (!v.ok) return res.status(422).json({ ok: false, errores: v.errores });

    // Honeypot lleno: un bot. Respuesta normal, sin guardar nada.
    if (v.honeypot) {
      const estimado = Number(
        (body as { total_estimado?: unknown }).total_estimado,
      );
      return res.status(201).json({
        ok: true,
        codigo: `RAM-${String(Math.floor(Math.random() * 900_000) + 100_000)}`,
        total: Number.isFinite(estimado) ? estimado : 0,
        pago_url: null,
      });
    }

    try {
      const original = { ...(body as Record<string, unknown>) };
      delete original.website;
      const r = await this.ramos.crearPedido(v.datos, original);
      return res.status(201).json({
        ok: true,
        codigo: r.codigo,
        total: r.total,
        pago_url: null,
      });
    } catch (e) {
      if (e instanceof ErroresPedidoRamo)
        return res.status(422).json({ ok: false, errores: e.errores });
      if (e instanceof RecepcionRamosCerrada)
        return res.status(409).json({ ok: false, error: e.message });
      throw e;
    }
  }
}
