import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { PedidosModule } from '../pedidos/pedidos.module';
import { ShopifyClient } from './shopify.client';
import {
  ShopifyController,
  ShopifyWebhooksController,
} from './shopify.controller';
import { ShopifyPedidosService } from './shopify-pedidos.service';
import { ShopifySyncService } from './shopify-sync.service';
import {
  ShopifyCambiosInterceptor,
  ShopifyTareasService,
} from './shopify-tareas.service';

/** Integración con la tienda Shopify (pedidos, stock y precios). */
@Module({
  imports: [PedidosModule],
  controllers: [ShopifyWebhooksController, ShopifyController],
  providers: [
    ShopifyClient,
    ShopifySyncService,
    ShopifyPedidosService,
    ShopifyTareasService,
    { provide: APP_INTERCEPTOR, useClass: ShopifyCambiosInterceptor },
  ],
  exports: [ShopifySyncService],
})
export class ShopifyModule {}
