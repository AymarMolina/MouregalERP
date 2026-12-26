import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  ROLES_IMPRESORA,
  impresoraCambiosSchema,
  impresoraInputSchema,
  imprimirPedidoSchema,
  resultadoTrabajoSchema,
  tomarTrabajosSchema,
} from '@erp/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/strategies/jwt-access.strategy';
import { PedidosModule } from '../pedidos/pedidos.module';
import { ImpresorasService } from './impresoras.service';

/** Impresoras de la tienda y su cola (la página `/config/impresoras`). */
@Controller()
export class ImpresorasController {
  constructor(private readonly impresoras: ImpresorasService) {}

  @Roles(...ROLES_IMPRESORA)
  @Get('impresoras')
  listar() {
    return this.impresoras.listar();
  }

  @Roles('admin')
  @Post('impresoras')
  crear(@Body() body: unknown) {
    return this.impresoras.crear(impresoraInputSchema.parse(body));
  }

  @Roles('admin')
  @Patch('impresoras/:id')
  cambiar(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.impresoras.cambiar(id, impresoraCambiosSchema.parse(body));
  }

  @Roles(...ROLES_IMPRESORA)
  @Get('impresoras/trabajos')
  recientes() {
    return this.impresoras.recientes();
  }

  /** El equipo con la impresora conectada pide qué imprimir. */
  @Roles(...ROLES_IMPRESORA)
  @Post('impresoras/tomar')
  @HttpCode(200)
  tomar(@Body() body: unknown) {
    return this.impresoras.tomar(tomarTrabajosSchema.parse(body));
  }

  @Roles(...ROLES_IMPRESORA)
  @Post('impresoras/trabajos/:id/resultado')
  @HttpCode(200)
  resultado(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { ok, error } = resultadoTrabajoSchema.parse(body);
    return this.impresoras.resultado(id, ok, error);
  }

  @Roles(...ROLES_IMPRESORA)
  @Post('impresoras/trabajos/:id/reintentar')
  @HttpCode(200)
  reintentar(@Param('id', ParseUUIDPipe) id: string) {
    return this.impresoras.reintentar(id);
  }

  @Roles(...ROLES_IMPRESORA)
  @Post('pedidos/:id/imprimir')
  imprimir(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.impresoras.imprimirPedido(
      id,
      imprimirPedidoSchema.parse(body).impresoraIds,
      req.user.sub,
    );
  }
}

@Module({
  imports: [PedidosModule],
  controllers: [ImpresorasController],
  providers: [ImpresorasService],
})
export class ImpresorasModule {}
