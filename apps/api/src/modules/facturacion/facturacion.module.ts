import {
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  ComprobantesController,
  FacturacionController,
} from './facturacion.controller';
import { FacturacionService } from './facturacion.service';
import { NubefactClient } from './nubefact.client';

/** Cada 5 min reenvía los comprobantes que quedaron pendientes por una falla de red. */
@Injectable()
export class FacturacionTareas
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly log = new Logger('Facturacion');
  private intervalo: NodeJS.Timeout | null = null;

  constructor(private readonly facturacion: FacturacionService) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    this.intervalo = setInterval(() => {
      this.facturacion
        .reintentarPendientes()
        .then(
          (n) => n && this.log.log(`${n} comprobantes pendientes reenviados`),
        )
        .catch((e: Error) =>
          this.log.warn(`Reintento de pendientes: ${e.message}`),
        );
    }, 5 * 60_000);
  }

  onModuleDestroy() {
    if (this.intervalo) clearInterval(this.intervalo);
  }
}

/** Facturación electrónica con Nubefact (boletas, facturas y notas de crédito). */
@Module({
  controllers: [FacturacionController, ComprobantesController],
  providers: [NubefactClient, FacturacionService, FacturacionTareas],
  exports: [FacturacionService],
})
export class FacturacionModule {}
