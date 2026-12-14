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
import { confirmarPagoInputSchema, pagoManualInputSchema } from '@erp/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import { PagosService } from './pagos.service';
import type { JwtPayload } from '../auth/strategies/jwt-access.strategy';

@Controller()
export class PagosController {
  constructor(private readonly pagos: PagosService) {}

  /** Tabla de pagos y saldos (pantalla /pagos). `saldo=1` filtra los que deben algo. */
  @Roles('admin', 'vendedora', 'recepcion')
  @Get('pagos')
  resumen(@Query('saldo') saldo?: string, @Query('fecha') fecha?: string) {
    return this.pagos.resumen({
      soloConSaldo: saldo === '1' || saldo === 'true',
      fecha: fecha && /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha : undefined,
    });
  }

  @Roles('admin', 'vendedora', 'delivery', 'recepcion')
  @Get('pedidos/:id/pagos')
  list(@Param('id', ParseUUIDPipe) id: string) {
    return this.pagos.listPorPedido(id);
  }

  @Roles('admin', 'vendedora', 'recepcion')
  @Post('pedidos/:id/pagos')
  registrar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.pagos.registrarManual(
      id,
      pagoManualInputSchema.parse(body),
      req.user.sub,
    );
  }

  @Roles('admin', 'vendedora', 'delivery', 'recepcion')
  @Post('pedidos/:id/pagos/link-saldo')
  linkSaldo(@Param('id', ParseUUIDPipe) id: string) {
    return this.pagos.generarLinkSaldo(id);
  }

  @Roles('admin', 'vendedora', 'recepcion')
  @Post('pagos/:id/confirmar')
  confirmar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.pagos.confirmar(
      id,
      confirmarPagoInputSchema.parse(body ?? {}),
      req.user.sub,
    );
  }

  @Roles('admin', 'vendedora', 'recepcion')
  @Post('pagos/:id/anular')
  anular(@Param('id', ParseUUIDPipe) id: string) {
    return this.pagos.anular(id);
  }
}
