import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import {
  WEBHOOKS_SHOPIFY,
  configShopifySchema,
  reintentoPedidoShopifySchema,
  vincularShopifySchema,
  type RutaWebhookShopify,
} from '@erp/shared';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ShopifyClient } from './shopify.client';
import {
  ShopifyPedidosService,
  type OrdenShopify,
} from './shopify-pedidos.service';
import { ShopifySyncService } from './shopify-sync.service';

/** Valida X-Shopify-Hmac-Sha256: base64(HMAC-SHA256(cuerpo crudo, secreto)). */
export function hmacValido(
  cuerpo: Buffer,
  firma: string | undefined,
  secreto: string | undefined,
): boolean {
  if (!secreto || !firma) return false;
  const esperado = createHmac('sha256', secreto).update(cuerpo).digest();
  const recibido = Buffer.from(firma, 'base64');
  return (
    recibido.length === esperado.length && timingSafeEqual(recibido, esperado)
  );
}

/**
 * Webhooks de Shopify: valida la firma, guarda el pedido (idempotente por
 * tema + id) y responde 200 enseguida; lo procesa después, en segundo plano.
 */
@Public()
@Controller('webhooks/shopify')
export class ShopifyWebhooksController {
  private readonly log = new Logger('ShopifyWebhooks');

  constructor(private readonly pedidos: ShopifyPedidosService) {}

  @Post(':ruta')
  @HttpCode(200)
  async recibir(
    @Param('ruta') ruta: string,
    @Req() req: Request & { rawBody?: Buffer },
  ) {
    const topic = WEBHOOKS_SHOPIFY[ruta as RutaWebhookShopify];
    if (!topic) throw new NotFoundException('Webhook desconocido');
    const firma = req.header('x-shopify-hmac-sha256');
    if (
      !req.rawBody ||
      !hmacValido(req.rawBody, firma, process.env.SHOPIFY_API_SECRET?.trim())
    )
      throw new UnauthorizedException('Firma de Shopify inválida');

    const logId = await this.pedidos.recibirWebhook(
      topic,
      req.body as OrdenShopify,
    );
    if (logId)
      setImmediate(() => {
        this.pedidos
          .procesarWebhook(logId)
          .catch((err) => this.log.error((err as Error).message));
      });
    return { ok: true, duplicado: !logId };
  }
}

/** Pantalla de administración de la integración (solo admin). */
@Roles('admin')
@Controller('shopify')
export class ShopifyController {
  constructor(
    private readonly shopify: ShopifyClient,
    private readonly sync: ShopifySyncService,
    private readonly pedidos: ShopifyPedidosService,
  ) {}

  @Get('estado')
  async estado() {
    const [config, vinculos] = await Promise.all([
      this.sync.config(),
      this.sync.vinculos(),
    ]);
    return { ...this.shopify.estado(), config, vinculos: vinculos.length };
  }

  @Put('config')
  guardarConfig(@Body() body: unknown) {
    return this.sync.guardarConfig(configShopifySchema.parse(body));
  }

  @Get('vinculos')
  panelVinculos() {
    return this.sync.panelVinculos();
  }

  @Post('vinculos/auto')
  autoVincular() {
    return this.sync.autoVincular();
  }

  @Put('vinculos')
  vincular(@Body() body: unknown) {
    const { productoTallaId, variantId } = vincularShopifySchema.parse(body);
    return this.sync.vincular(productoTallaId, variantId);
  }

  @Delete('vinculos/:id')
  desvincular(@Param('id', ParseUUIDPipe) id: string) {
    return this.sync.desvincular(id);
  }

  @Post('sincronizar')
  sincronizar() {
    return this.sync.sincronizar({ forzar: true });
  }

  @Get('pedidos')
  listarPedidos() {
    return this.pedidos.listar();
  }

  @Post('pedidos/:id/reintentar')
  reintentarPedido(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.pedidos.reintentar(
      id,
      reintentoPedidoShopifySchema.parse(body ?? {}),
    );
  }

  @Get('registro')
  registro() {
    return this.sync.registro();
  }

  /** Reintenta lo que registra una fila del log: un envío o un webhook con error. */
  @Post('registro/:id/reintentar')
  async reintentarRegistro(@Param('id', ParseUUIDPipe) id: string) {
    const fila = (await this.sync.registro(1000)).find((f) => f.id === id);
    if (!fila) throw new NotFoundException('Registro no encontrado');
    if (fila.referencia?.startsWith('webhook:'))
      return this.pedidos.reintentarWebhook(
        fila.referencia.slice('webhook:'.length),
      );
    if (fila.tipo === 'pedido' && fila.referencia)
      return this.pedidos.reintentar(fila.referencia, {});
    return this.sync.reintentarEnvio(id);
  }
}
