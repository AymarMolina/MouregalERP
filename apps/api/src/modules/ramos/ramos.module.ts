import { FacturacionModule } from '../facturacion/facturacion.module';
import { Module } from '@nestjs/common';
import { ClubRateLimiter } from '../club/club-rate-limiter';
import { InventarioModule } from '../inventario/inventario.module';
import { PedidosModule } from '../pedidos/pedidos.module';
import { RamosPublicoController } from './ramos-publico.controller';
import { RamosController } from './ramos.controller';
import { RamosService } from './ramos.service';

@Module({
  imports: [InventarioModule, PedidosModule, FacturacionModule],
  controllers: [RamosPublicoController, RamosController],
  // Su propio contador de intentos (no comparte cupo con el club).
  providers: [RamosService, ClubRateLimiter],
})
export class RamosModule {}
