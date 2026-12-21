import {
  Body,
  Controller,
  Get,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  ESTADO_RECLAMO,
  cerrarReclamoSchema,
  reclamoInputSchema,
  rehacerReclamoSchema,
} from '@erp/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/strategies/jwt-access.strategy';
import { PedidosModule } from '../pedidos/pedidos.module';
import { ReclamosService } from './reclamos.service';

const ROLES_RECLAMO = ['admin', 'vendedora', 'recepcion'] as const;

@Controller()
export class ReclamosController {
  constructor(private readonly reclamos: ReclamosService) {}

  @Roles(...ROLES_RECLAMO, 'produccion')
  @Get('reclamos')
  listar(@Query('estado') estado?: string, @Query('pedido') pedido?: string) {
    return this.reclamos.listar({
      estado: (ESTADO_RECLAMO as readonly string[]).includes(estado ?? '')
        ? estado
        : undefined,
      pedidoId: pedido && /^[0-9a-f-]{36}$/i.test(pedido) ? pedido : undefined,
    });
  }

  @Roles(...ROLES_RECLAMO, 'produccion')
  @Get('reclamos/abiertos')
  abiertos() {
    return this.reclamos.abiertos();
  }

  @Roles(...ROLES_RECLAMO)
  @Post('pedidos/:id/reclamos')
  registrar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.reclamos.registrar(
      id,
      reclamoInputSchema.parse(body),
      req.user.sub,
    );
  }

  /** Rehacer y reenviar sin costo (crea la reposición). */
  @Roles(...ROLES_RECLAMO)
  @Post('reclamos/:id/rehacer')
  rehacer(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.reclamos.rehacer(id, rehacerReclamoSchema.parse(body), {
      sub: req.user.sub,
      rol: req.user.rol,
    });
  }

  @Roles(...ROLES_RECLAMO)
  @Post('reclamos/:id/cerrar')
  cerrar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.reclamos.cerrar(
      id,
      cerrarReclamoSchema.parse(body).resolucion,
      req.user.sub,
    );
  }
}

@Module({
  imports: [PedidosModule],
  controllers: [ReclamosController],
  providers: [ReclamosService],
})
export class ReclamosModule {}
