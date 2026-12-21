import { FacturacionModule } from '../facturacion/facturacion.module';
import { Module } from '@nestjs/common';
import { PagosController } from './pagos.controller';
import { PagosService } from './pagos.service';
import { EvidenciasPagoService } from './evidencias.service';

@Module({
  imports: [FacturacionModule],
  controllers: [PagosController],
  providers: [PagosService, EvidenciasPagoService],
  exports: [PagosService],
})
export class PagosModule {}
