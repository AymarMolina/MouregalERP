import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  actualizarEntregaClubSchema,
  cambioEstadoClubSchema,
  configuracionClubSchema,
  editarSuscripcionSchema,
  pagoClubSchema,
} from '@erp/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/strategies/jwt-access.strategy';
import { ClubService } from './club.service';

type ConUsuario = Request & { user: JwtPayload };

/** Panel del Club: admin y vendedoras; la configuración, solo admin. */
@Roles('admin', 'vendedora', 'recepcion')
@Controller('club')
export class ClubController {
  constructor(private readonly club: ClubService) {}

  @Get('resumen')
  resumen() {
    return this.club.resumen();
  }

  @Get('suscripciones')
  listar(
    @Query('estado') estado?: string,
    @Query('grupo') grupo?: string,
    @Query('q') q?: string,
    @Query('porRenovar') porRenovar?: string,
  ) {
    return this.club.listar({
      estado,
      grupo,
      q,
      porRenovar: porRenovar === 'true',
    });
  }

  @Get('suscripciones/:id')
  detalle(@Param('id', ParseUUIDPipe) id: string) {
    return this.club.detalle(id);
  }

  @Patch('suscripciones/:id')
  editar(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.club.editar(id, editarSuscripcionSchema.parse(body));
  }

  /** Activa (primer pago) o renueva (pagos siguientes). */
  @Post('suscripciones/:id/pagos')
  pagar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: ConUsuario,
  ) {
    return this.club.registrarPago(
      id,
      pagoClubSchema.parse(body),
      req.user.sub,
    );
  }

  @Post('suscripciones/:id/pausar')
  pausar(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.club.pausar(
      id,
      cambioEstadoClubSchema.parse(body ?? {}).motivo,
    );
  }

  @Post('suscripciones/:id/reanudar')
  reanudar(@Param('id', ParseUUIDPipe) id: string) {
    return this.club.reanudar(id);
  }

  @Post('suscripciones/:id/cancelar')
  cancelar(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.club.cancelar(
      id,
      cambioEstadoClubSchema.parse(body ?? {}).motivo,
    );
  }

  /** Hoja de ruta: ?fecha=AAAA-MM-DD (un sábado). Delivery también la ve. */
  @Roles('admin', 'vendedora', 'delivery', 'recepcion')
  @Get('entregas')
  entregas(@Query('fecha') fecha: string) {
    return this.club.entregasDelDia(fecha);
  }

  @Roles('admin', 'vendedora', 'delivery', 'recepcion')
  @Patch('entregas/:id')
  actualizarEntrega(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: ConUsuario,
  ) {
    return this.club.actualizarEntrega(
      id,
      actualizarEntregaClubSchema.parse(body),
      req.user.sub,
    );
  }

  @Get('configuracion')
  configuracion() {
    return this.club.configuracion();
  }

  @Roles('admin')
  @Put('configuracion')
  guardarConfiguracion(@Body() body: unknown) {
    return this.club.guardarConfiguracion(configuracionClubSchema.parse(body));
  }
}
