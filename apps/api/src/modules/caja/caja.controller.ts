import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/strategies/jwt-access.strategy';
import { CajaService } from './caja.service';

type Req_ = Request & { user: JwtPayload };

const abrirSchema = z.object({ fondo: z.coerce.number().min(0) });
const movimientoSchema = z.object({
  tipo: z.enum(['egreso', 'ingreso']),
  monto: z.coerce.number().positive(),
  motivo: z.string().trim().min(1),
});
const cerrarSchema = z.object({
  contado: z.coerce.number().min(0),
  nota: z.string().trim().optional(),
});
const dia = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha en formato AAAA-MM-DD')
  .optional();
const historialSchema = z.object({
  desde: dia,
  hasta: dia,
  usuarioId: z.string().uuid().optional().or(z.literal('')),
});

/** Caja de quien está conectado (cada vendedora maneja la suya). */
@Controller('caja')
export class CajaController {
  constructor(private readonly caja: CajaService) {}

  @Roles('admin', 'vendedora', 'recepcion')
  @Get()
  actual(@Req() req: Req_) {
    return this.caja.actual(req.user.sub);
  }

  /** Cajas anteriores (y la abierta). El admin ve todas; los demás, solo las suyas. */
  @Roles('admin', 'vendedora', 'recepcion')
  @Get('historial')
  historial(@Req() req: Req_, @Query() query: unknown) {
    const f = historialSchema.parse(query);
    return this.caja.historial(req.user, {
      desde: f.desde,
      hasta: f.hasta,
      usuarioId: f.usuarioId || undefined,
    });
  }

  /** Reporte de una caja: cobros por método, detalle y movimientos. */
  @Roles('admin', 'vendedora', 'recepcion')
  @Get(':id/reporte')
  reporte(@Req() req: Req_, @Param('id', ParseUUIDPipe) id: string) {
    return this.caja.reporte(id, req.user);
  }

  @Roles('admin', 'vendedora', 'recepcion')
  @Post('abrir')
  abrir(@Req() req: Req_, @Body() body: unknown) {
    return this.caja.abrir(req.user.sub, abrirSchema.parse(body).fondo);
  }

  @Roles('admin', 'vendedora', 'recepcion')
  @Post('movimientos')
  movimiento(@Req() req: Req_, @Body() body: unknown) {
    return this.caja.movimiento(req.user.sub, movimientoSchema.parse(body));
  }

  @Roles('admin', 'vendedora', 'recepcion')
  @Post('cerrar')
  cerrar(@Req() req: Req_, @Body() body: unknown) {
    const d = cerrarSchema.parse(body);
    return this.caja.cerrar(req.user.sub, d.contado, d.nota);
  }
}
