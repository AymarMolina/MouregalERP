import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  clienteComprobanteSchema,
  configFacturacionSchema,
  emitirComprobanteSchema,
  notaCreditoSchema,
  ORIGEN_COMPROBANTE,
  type OrigenComprobante,
} from '@erp/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/strategies/jwt-access.strategy';
import { FacturacionService } from './facturacion.service';

type ReqUsuario = Request & { user: JwtPayload };

function origen(valor: string): OrigenComprobante {
  if (!(ORIGEN_COMPROBANTE as readonly string[]).includes(valor))
    throw new BadRequestException('Origen no válido');
  return valor as OrigenComprobante;
}

/** Configuración de la facturación electrónica: solo el admin la cambia. */
@Controller('facturacion')
export class FacturacionController {
  constructor(private readonly facturacion: FacturacionService) {}

  @Roles('admin', 'vendedora', 'recepcion')
  @Get('config')
  config() {
    return this.facturacion.configuracion();
  }

  @Roles('admin')
  @Put('config')
  guardar(@Body() body: unknown) {
    return this.facturacion.guardarConfiguracion(
      configFacturacionSchema.parse(body),
    );
  }
}

/** Boletas, facturas y notas de crédito emitidas con Nubefact. */
@Controller('comprobantes')
export class ComprobantesController {
  constructor(private readonly facturacion: FacturacionService) {}

  /** ?desde=AAAA-MM-DD&hasta=AAAA-MM-DD&tipo=boleta&estado=aceptado */
  @Roles('admin', 'vendedora', 'recepcion')
  @Get()
  listar(
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
    @Query('tipo') tipo?: string,
    @Query('estado') estado?: string,
  ) {
    return this.facturacion.listar({ desde, hasta, tipo, estado });
  }

  /** Comprobantes de una venta y los datos sugeridos del cliente. */
  @Roles('admin', 'vendedora', 'recepcion')
  @Get('venta/:origen/:id')
  async deVenta(
    @Param('origen') o: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const org = origen(o);
    const [comprobantes, cliente] = await Promise.all([
      this.facturacion.deVenta(org, id),
      this.facturacion.clienteSugerido(org, id),
    ]);
    return { comprobantes, cliente };
  }

  @Roles('admin', 'vendedora', 'recepcion')
  @Post('venta/:origen/:id')
  emitir(
    @Param('origen') o: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: ReqUsuario,
  ) {
    return this.facturacion.emitir(
      origen(o),
      id,
      emitirComprobanteSchema.parse(body ?? {}),
      req.user.sub,
    );
  }

  @Roles('admin', 'vendedora', 'recepcion')
  @Post(':id/reintentar')
  reintentar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { cliente?: unknown } | undefined,
  ) {
    const cliente = body?.cliente
      ? clienteComprobanteSchema.parse(body.cliente)
      : undefined;
    return this.facturacion.reintentar(id, cliente);
  }

  @Roles('admin', 'vendedora', 'recepcion')
  @Post(':id/consultar')
  consultar(@Param('id', ParseUUIDPipe) id: string) {
    return this.facturacion.consultar(id);
  }

  /** Nota de crédito (anulación de la operación): solo el admin. */
  @Roles('admin')
  @Post(':id/nota-credito')
  notaCredito(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: ReqUsuario,
  ) {
    const { motivo } = notaCreditoSchema.parse(body);
    return this.facturacion.notaCredito(id, motivo, req.user.sub);
  }
}
