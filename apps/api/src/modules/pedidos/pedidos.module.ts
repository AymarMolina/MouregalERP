import { FacturacionModule } from '../facturacion/facturacion.module';
import { Module } from '@nestjs/common';
import { InventarioModule } from '../inventario/inventario.module';
import { ConsultasController } from './consultas.controller';
import { ConsultasService } from './consultas.service';
import { CotizacionesController } from './cotizaciones.controller';
import { CotizacionesService } from './cotizaciones.service';
import { DisponibilidadService } from './disponibilidad.service';
import { FotosService } from './fotos.service';
import { EnvioCostoService } from './envio-costo.service';
import { ItemResolverService } from './item-resolver.service';
import { DeliveryController, PedidosController } from './pedidos.controller';
import { PagosModule } from '../pagos/pagos.module';
import { PausasController } from './pausas.controller';
import { PausasService } from './pausas.service';
import { PedidosService } from './pedidos.service';
import { UbicacionService } from './ubicacion.service';

@Module({
  imports: [InventarioModule, PagosModule, FacturacionModule],
  controllers: [
    CotizacionesController,
    // Antes que PedidosController: «pausas/activas» no debe tomarse como un :id.
    PausasController,
    PedidosController,
    DeliveryController,
    ConsultasController,
  ],
  providers: [
    DisponibilidadService,
    ItemResolverService,
    CotizacionesService,
    PedidosService,
    ConsultasService,
    UbicacionService,
    FotosService,
    EnvioCostoService,
    PausasService,
  ],
  exports: [DisponibilidadService, PedidosService],
})
export class PedidosModule {}
