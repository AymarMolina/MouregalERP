import { createReadStream } from 'node:fs';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { FOTO_MAX_BYTES } from '../pedidos/fotos.service';
import { EvidenciasPagoService } from './evidencias.service';
import { confirmarPagoInputSchema, pagoManualInputSchema } from '@erp/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import { PagosService } from './pagos.service';
import type { JwtPayload } from '../auth/strategies/jwt-access.strategy';

@Controller()
export class PagosController {
  constructor(
    private readonly pagos: PagosService,
    private readonly evidencias: EvidenciasPagoService,
  ) {}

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
  async list(@Param('id', ParseUUIDPipe) id: string) {
    const lista = await this.pagos.listPorPedido(id);
    const fotos = await this.evidencias.porPagos(lista.map((p) => p.id));
    return lista.map((p) => ({
      ...p,
      evidencias: fotos.filter((f) => f.pagoId === p.id),
    }));
  }

  /** Foto del comprobante del pago (captura del Yape, voucher). Multipart, campo "foto". */
  @Roles('admin', 'vendedora', 'recepcion', 'delivery')
  @Post('pagos/:id/evidencias')
  @UseInterceptors(
    FileInterceptor('foto', { limits: { fileSize: FOTO_MAX_BYTES, files: 1 } }),
  )
  subirEvidencia(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() archivo: { buffer: Buffer } | undefined,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.evidencias.subir(id, archivo?.buffer, req.user.sub);
  }

  @Roles('admin', 'vendedora', 'recepcion', 'delivery')
  @Get('pagos/evidencias/:evidenciaId')
  async verEvidencia(@Param('evidenciaId', ParseUUIDPipe) evidenciaId: string) {
    const f = await this.evidencias.archivo(evidenciaId);
    return new StreamableFile(createReadStream(f.ruta), {
      type: f.tipoMime,
      disposition: 'inline',
    });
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
