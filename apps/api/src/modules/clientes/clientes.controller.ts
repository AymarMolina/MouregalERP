import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { creditoClienteSchema, pagoDeudaSchema } from '@erp/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/strategies/jwt-access.strategy';
import { ClientesService } from './clientes.service';
import { CreditoService } from './credito.service';

const fechaSchema = z
  .object({
    descripcion: z.string().trim().min(2),
    dia: z.coerce.number().int().min(1).max(31),
    mes: z.coerce.number().int().min(1).max(12),
  })
  .refine((f) => f.dia <= new Date(Date.UTC(2024, f.mes, 0)).getUTCDate(), {
    message: 'Ese día no existe en ese mes',
  });

@Controller('clientes')
export class ClientesController {
  constructor(
    private readonly clientes: ClientesService,
    private readonly credito: CreditoService,
  ) {}

  @Roles('admin', 'vendedora')
  @Get()
  list(@Query('q') q?: string) {
    return this.clientes.list(q);
  }

  @Roles('admin', 'vendedora')
  @Get('fechas-proximas')
  proximas(@Query('dias') dias?: string) {
    const n = Number(dias);
    return this.clientes.proximasFechas(
      Number.isInteger(n) && n > 0 && n <= 60 ? n : 7,
    );
  }

  /** Quiénes deben (clientes con crédito y trabajadoras). `todos=1`: cualquier saldo. */
  @Roles('admin', 'vendedora', 'recepcion')
  @Get('deudas')
  deudas(@Query('todos') todos?: string) {
    return this.credito.deudas(todos === '1' || todos === 'true');
  }

  @Roles('admin', 'vendedora')
  @Get(':id')
  async ficha(@Param('id', ParseUUIDPipe) id: string) {
    const [ficha, credito] = await Promise.all([
      this.clientes.ficha(id),
      this.credito.credito(id),
    ]);
    return { ...ficha, credito };
  }

  /** Solo Administración da o quita crédito (fiado) y fija el límite. */
  @Roles('admin')
  @Put(':id/credito')
  fijarCredito(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.credito.fijarCredito(
      id,
      creditoClienteSchema.parse(body),
      req.user.sub,
    );
  }

  @Roles('admin', 'vendedora', 'recepcion')
  @Post(':id/pago-deuda')
  pagarDeuda(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.credito.pagarDeuda(
      id,
      pagoDeudaSchema.parse(body),
      req.user.sub,
    );
  }

  @Roles('admin', 'vendedora')
  @Post(':id/fechas')
  agregarFecha(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.clientes.agregarFecha(id, fechaSchema.parse(body));
  }

  @Roles('admin', 'vendedora')
  @Delete(':id/fechas/:fechaId')
  quitarFecha(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fechaId', ParseUUIDPipe) fechaId: string,
  ) {
    return this.clientes.quitarFecha(id, fechaId);
  }
}
