import {
  Injectable,
  Logger,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { Request } from 'express';
import { tap, type Observable } from 'rxjs';
import { ShopifyClient } from './shopify.client';
import { ShopifyPedidosService } from './shopify-pedidos.service';
import { ShopifySyncService } from './shopify-sync.service';
import { ShopifyTarifasService } from './shopify-tarifas.service';

/** Cada cuánto se reconcilia todo con Shopify. */
export const RECONCILIAR_CADA_MS = 15 * 60_000;

/**
 * Reconciliación cada 15 min: reprocesa webhooks que fallaron y vuelve a
 * publicar el stock de todas las variantes vinculadas (por si se perdió algún
 * evento o alguien lo cambió a mano en Shopify). No corre en los tests.
 */
@Injectable()
export class ShopifyTareasService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly log = new Logger('ShopifyTareas');
  private intervalo: NodeJS.Timeout | null = null;

  constructor(
    private readonly shopify: ShopifyClient,
    private readonly pedidos: ShopifyPedidosService,
    private readonly sync: ShopifySyncService,
    private readonly tarifas: ShopifyTarifasService,
  ) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    this.intervalo = setInterval(
      () => void this.reconciliar(),
      RECONCILIAR_CADA_MS,
    );
    this.intervalo.unref?.();
  }

  onModuleDestroy() {
    if (this.intervalo) clearInterval(this.intervalo);
  }

  async reconciliar() {
    try {
      for (const w of await this.pedidos.pendientes())
        await this.pedidos.procesarWebhook(w.id);
      if (this.shopify.configurado()) {
        await this.tarifas.refrescarTipos();
        const r = await this.sync.sincronizar({ forzar: true });
        this.log.log(`Reconciliación: ${r.stock} stock, ${r.precios} precios`);
      }
    } catch (err) {
      this.log.error(`Reconciliación: ${(err as Error).message}`);
    }
  }
}

/**
 * Tras cualquier cambio que salió bien (venta, compra, ajuste, cancelación,
 * receta, precio…), pide publicar a Shopify lo que cambió. La sincronización
 * espera unos segundos y agrupa los cambios seguidos; solo envía diferencias.
 */
@Injectable()
export class ShopifyCambiosInterceptor implements NestInterceptor {
  constructor(private readonly sync: ShopifySyncService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const escribe =
      req?.method && req.method !== 'GET' && req.method !== 'OPTIONS';
    if (!escribe || req.path?.startsWith('/api/shopify')) return next.handle();
    return next.handle().pipe(tap(() => this.sync.solicitar()));
  }
}
