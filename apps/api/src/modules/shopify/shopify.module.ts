import { FacturacionModule } from '../facturacion/facturacion.module';
import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { PedidosModule } from '../pedidos/pedidos.module';
import { ShopifyClient } from './shopify.client';
import {
  ShopifyController,
  ShopifyTarifasController,
  ShopifyWebhooksController,
} from './shopify.controller';
import { ShopifyPedidosService } from './shopify-pedidos.service';
import { ShopifySyncService } from './shopify-sync.service';
import { ShopifyTarifasService } from './shopify-tarifas.service';
import {
  ShopifyCambiosInterceptor,
  ShopifyTareasService,
} from './shopify-tareas.service';

/** Integración con la tienda Shopify (pedidos, stock y precios). */
@Module({
  imports: [PedidosModule, FacturacionModule],
  controllers: [
    ShopifyWebhooksController,
    ShopifyTarifasController,
    ShopifyController,
  ],
  providers: [
    ShopifyClient,
    ShopifySyncService,
    ShopifyPedidosService,
    ShopifyTarifasService,
    ShopifyTareasService,
    { provide: APP_INTERCEPTOR, useClass: ShopifyCambiosInterceptor },
  ],
  exports: [ShopifySyncService],
})
export class ShopifyModule {}
