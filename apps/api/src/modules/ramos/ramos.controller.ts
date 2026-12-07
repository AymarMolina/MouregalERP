import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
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
import { z } from 'zod';
import {
  cambioEstadoRamoSchema,
  envolturaRamoSchema,
  estiloRamoSchema,
  extraRamoSchema,
  florRamoSchema,
  notaRamoSchema,
  pagoRamoSchema,
  reglasRamosSchema,
} from '@erp/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/strategies/jwt-access.strategy';
import { RamosService } from './ramos.service';

type ConUsuario = Request & { user: JwtPayload };
const idCatalogo = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/);

/**
 * Panel de ramos personalizados. Bandeja: admin, vendedora y producción
 * (producción solo cambia estados de armado). Catálogo y reglas: solo admin.
 */
@Roles('admin', 'vendedora')
@Controller('ramos')
export class RamosController {
  constructor(private readonly ramos: RamosService) {}

  @Roles('admin', 'vendedora', 'produccion')
  @Get('resumen')
  resumen() {
    return this.ramos.resumen();
  }

  @Roles('admin', 'vendedora', 'produccion')
  @Get('pedidos')
  listar(
    @Query('estado') estado?: string,
    @Query('q') q?: string,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
  ) {
    return this.ramos.listar({ estado, q, desde, hasta });
  }

  @Roles('admin', 'vendedora', 'produccion')
  @Get('pedidos/:id')
  detalle(@Param('id', ParseUUIDPipe) id: string) {
    return this.ramos.detalle(id);
  }

  @Roles('admin', 'vendedora', 'produccion')
  @Post('pedidos/:id/estado')
  estado(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: ConUsuario,
  ) {
    const { estado, nota } = cambioEstadoRamoSchema.parse(body);
    if (
      req.user.rol === 'produccion' &&
      estado !== 'en_preparacion' &&
      estado !== 'en_ruta'
    )
      throw new ForbiddenException(
        'Producción solo marca en preparación y en ruta',
      );
    return this.ramos.cambiarEstado(id, estado, nota, req.user.sub);
  }

  @Post('pedidos/:id/pagos')
  pagar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: ConUsuario,
  ) {
    return this.ramos.registrarPago(
      id,
      pagoRamoSchema.parse(body),
      req.user.sub,
    );
  }

  @Patch('pedidos/:id/notas')
  notas(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.ramos.guardarNotas(id, notaRamoSchema.parse(body).notas);
  }

  // ---------- Catálogo y reglas (admin) ----------

  @Roles('admin')
  @Get('catalogo')
  catalogo() {
    return this.ramos.catalogoAdmin();
  }

  @Roles('admin')
  @Put('flores')
  flor(@Body() body: unknown) {
    return this.ramos.guardarFlor(florRamoSchema.parse(body));
  }

  @Roles('admin')
  @Put('envolturas')
  envoltura(@Body() body: unknown) {
    return this.ramos.guardarEnvoltura(envolturaRamoSchema.parse(body));
  }

  @Roles('admin')
  @Put('extras')
  extra(@Body() body: unknown) {
    return this.ramos.guardarExtra(extraRamoSchema.parse(body));
  }

  @Roles('admin')
  @Delete(':tipo(flores|envolturas|extras)/:id')
  eliminar(@Param('tipo') tipo: string, @Param('id') id: string) {
    const t =
      tipo === 'flores'
        ? 'flor'
        : tipo === 'envolturas'
          ? 'envoltura'
          : 'extra';
    return this.ramos.eliminar(t, idCatalogo.parse(id));
  }

  @Roles('admin')
  @Post('estilos')
  crearEstilo(@Body() body: unknown) {
    return this.ramos.guardarEstilo(null, estiloRamoSchema.parse(body));
  }

  @Roles('admin')
  @Put('estilos/:id')
  editarEstilo(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.ramos.guardarEstilo(id, estiloRamoSchema.parse(body));
  }

  @Roles('admin')
  @Delete('estilos/:id')
  eliminarEstilo(@Param('id', ParseUUIDPipe) id: string) {
    return this.ramos.eliminarEstilo(id);
  }

  @Roles('admin')
  @Put('reglas')
  reglas(@Body() body: unknown) {
    return this.ramos.guardarReglas(reglasRamosSchema.parse(body));
  }
}
