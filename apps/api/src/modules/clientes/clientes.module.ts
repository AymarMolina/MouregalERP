import { Module } from '@nestjs/common';
import { PagosModule } from '../pagos/pagos.module';
import { ClientesController } from './clientes.controller';
import { ClientesService } from './clientes.service';
import { CreditoService } from './credito.service';

@Module({
  imports: [PagosModule],
  controllers: [ClientesController],
  providers: [ClientesService, CreditoService],
})
export class ClientesModule {}
