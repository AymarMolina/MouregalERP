import { createReadStream } from 'node:fs';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { gastoInputSchema } from '@erp/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/strategies/jwt-access.strategy';
import { FOTO_MAX_BYTES } from '../pedidos/fotos.service';
import { GastosService } from './gastos.service';

const subida = FileInterceptor('comprobante', {
  limits: { fileSize: FOTO_MAX_BYTES, files: 1 },
});

/** Gastos operativos: solo el admin los registra y los ve (incluye sueldos). */
@Roles('admin')
@Controller('gastos')
export class GastosController {
  constructor(private readonly gastos: GastosService) {}

  /** Estado de resultados mensual: ?desde=AAAA-MM&hasta=AAAA-MM */
  @Get('resultados')
  resultados(@Query('desde') desde: string, @Query('hasta') hasta: string) {
    return this.gastos.resultados(desde, hasta);
  }

  /** Gastos de un rango de meses: ?desde=AAAA-MM&hasta=AAAA-MM */
  @Get()
  list(@Query('desde') desde: string, @Query('hasta') hasta: string) {
    return this.gastos.list(desde, hasta);
  }

  @Post()
  @UseInterceptors(subida)
  crear(
    @Body() body: unknown,
    @UploadedFile() archivo: { buffer: Buffer } | undefined,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.gastos.crear(
      gastoInputSchema.parse(body),
      archivo?.buffer,
      req.user.sub,
    );
  }

  @Patch(':id')
  @UseInterceptors(subida)
  actualizar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @UploadedFile() archivo: { buffer: Buffer } | undefined,
  ) {
    return this.gastos.actualizar(
      id,
      gastoInputSchema.parse(body),
      archivo?.buffer,
    );
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  eliminar(@Param('id', ParseUUIDPipe) id: string) {
    return this.gastos.eliminar(id);
  }

  @Get(':id/comprobante')
  async comprobante(@Param('id', ParseUUIDPipe) id: string) {
    const f = await this.gastos.comprobante(id);
    return new StreamableFile(createReadStream(f.ruta), {
      type: f.tipoMime,
      disposition: 'inline',
    });
  }
}
