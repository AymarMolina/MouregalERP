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
  confirmarVinculosSchema,
  escribirSkusSchema,
  reintentoPedidoShopifySchema,
  vincularShopifySchema,
  type RutaWebhookShopify,
  type SolicitudTarifa,
} from '@erp/shared';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ShopifyClient, VARIABLE_SECRETO_SHOPIFY } from './shopify.client';
import {
  ShopifyPedidosService,
  type OrdenShopify,
} from './shopify-pedidos.service';
import { ShopifySyncService } from './shopify-sync.service';
import { ShopifyTarifasService } from './shopify-tarifas.service';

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
 * Dirección pública del ERP para los webhooks: SHOPIFY_WEBHOOK_BASE o, si no
 * está, el dominio por el que entró el admin (siempre https fuera de localhost).
 */
export function baseWebhooks(req: Request): string {
  const fija = process.env.SHOPIFY_WEBHOOK_BASE?.trim();
  if (fija) return fija.replace(/\/$/, '');
  const host = (req.get('x-forwarded-host') ?? req.get('host') ?? '')
    .split(',')[0]
    .trim();
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  return `${local ? req.protocol : 'https'}://${host}`;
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
      !hmacValido(
        req.rawBody,
        firma,
        process.env[VARIABLE_SECRETO_SHOPIFY]?.trim(),
      )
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

/**
 * Callback del Carrier Service: Shopify pide las tarifas de envío del checkout.
 * Si trae firma, se valida; responde siempre rápido con { rates }.
 */
@Public()
@Controller('shopify/tarifas')
export class ShopifyTarifasController {
  constructor(private readonly tarifas: ShopifyTarifasService) {}

  @Post()
  @HttpCode(200)
  cotizar(@Req() req: Request & { rawBody?: Buffer }) {
    const firma = req.header('x-shopify-hmac-sha256');
    if (
      firma &&
      (!req.rawBody ||
        !hmacValido(
          req.rawBody,
          firma,
          process.env[VARIABLE_SECRETO_SHOPIFY]?.trim(),
        ))
    )
      throw new UnauthorizedException('Firma de Shopify inválida');
    return this.tarifas.cotizar((req.body ?? {}) as SolicitudTarifa);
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
    private readonly tarifas: ShopifyTarifasService,
  ) {}

  @Get('estado')
  async estado() {
    const [config, vinculos] = await Promise.all([
      this.sync.config(),
      this.sync.vinculos(),
    ]);
    return { ...this.shopify.estado(), config, vinculos: vinculos.length };
  }

  /** Pide el token y lee `shop { name }` y la ubicación: confirma que todo responde. */
  @Get('conexion')
  conexion() {
    return this.sync.probarConexion();
  }

  @Get('webhooks')
  webhooks(@Req() req: Request) {
    return this.sync.panelWebhooks(baseWebhooks(req));
  }

  @Post('webhooks/registrar')
  registrarWebhooks(@Req() req: Request) {
    return this.sync.registrarWebhooks(baseWebhooks(req));
  }

  @Delete('webhooks/:id')
  borrarWebhook(@Param('id') id: string, @Req() req: Request) {
    if (!/^\d+$/.test(id)) throw new NotFoundException('Webhook no válido');
    return this.sync.borrarWebhook(id, baseWebhooks(req));
  }

  @Put('config')
  async guardarConfig(@Body() body: unknown) {
    const r = await this.sync.guardarConfig(configShopifySchema.parse(body));
    this.tarifas.invalidar();
    return r;
  }

  /** Estado del cálculo de envío en el checkout (Carrier Service). */
  @Get('envio/servicio')
  panelEnvio(@Req() req: Request) {
    return this.tarifas.panel(baseWebhooks(req));
  }

  /** Registra (o reactiva) el cálculo de envío en Shopify. */
  @Post('envio/servicio')
  registrarEnvio(@Req() req: Request) {
    return this.tarifas.registrar(baseWebhooks(req));
  }

  @Get('vinculos')
  panelVinculos() {
    return this.sync.panelVinculos();
  }

  @Post('vinculos/auto')
  autoVincular() {
    return this.sync.autoVincular();
  }

  /** Vista previa: parejas por nombre + talla para variantes sin SKU (no guarda). */
  @Get('vinculos/por-nombre')
  propuestaPorNombre() {
    return this.sync.propuestaPorNombre();
  }

  /** Guarda las parejas confirmadas en la vista previa. */
  @Post('vinculos/por-nombre')
  confirmarPorNombre(@Body() body: unknown) {
    return this.sync.confirmarVinculos(
      confirmarVinculosSchema.parse(body).pares,
    );
  }

  /** Vista previa: SKU del ERP para variantes vinculadas sin SKU en Shopify. */
  @Get('skus')
  propuestaSkus() {
    return this.sync.propuestaSkus();
  }

  /** Escribe solo el SKU en Shopify (productVariantsBulkUpdate). */
  @Post('skus')
  escribirSkus(@Body() body: unknown) {
    return this.sync.escribirSkus(escribirSkusSchema.parse(body).vinculoIds);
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

  /** Qué haría "Sincronizar ahora" (sin enviar nada). */
  @Get('sincronizar/resumen')
  resumenSincronizacion() {
    return this.sync.resumenSincronizacion();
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
