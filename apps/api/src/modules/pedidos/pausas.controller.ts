import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/strategies/jwt-access.strategy';
import { PausasService } from './pausas.service';

const pausaInputSchema = z.object({
  motivo: z
    .string()
    .trim()
    .min(2, 'Escribe el motivo de la pausa')
    .max(200, 'El motivo es muy largo (máximo 200 caracteres)'),
});

/**
 * Pausas en Producción. Se registra antes que PedidosController en el módulo,
 * así `pausas/activas` nunca se confunde con un `:id`.
 */
@Controller('pedidos')
export class PausasController {
  constructor(private readonly pausas: PausasService) {}

  @Roles('admin', 'produccion')
  @Get('pausas/activas')
  activas() {
    return this.pausas.activas();
  }

  @Roles('admin', 'produccion')
  @Post(':id/pausa')
  pausar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request & { user: JwtPayload },
  ) {
    const { motivo } = pausaInputSchema.parse(body);
    return this.pausas.pausar(id, motivo, req.user.sub);
  }

  @Roles('admin', 'produccion')
  @Post(':id/reanudar')
  reanudar(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.pausas.reanudar(id, req.user.sub);
  }

  /** Consultas a Producción del pedido, para la casilla «Observaciones» de la comanda. */
  @Roles('admin', 'vendedora', 'produccion', 'recepcion')
  @Get(':id/observaciones')
  observaciones(@Param('id', ParseUUIDPipe) id: string) {
    return this.pausas.observaciones(id);
  }
}
