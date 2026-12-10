import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { gidShopify } from '@erp/shared';

/** Versión estable de la Admin GraphQL API (se puede cambiar con SHOPIFY_API_VERSION). */
export const SHOPIFY_API_VERSION_POR_DEFECTO = '2026-10';

export interface VarianteShopify {
  id: string;
  sku: string | null;
  titulo: string;
  precio: number;
  productId: string;
  productoTitulo: string;
  inventoryItemId: string | null;
}

export interface CantidadShopify {
  inventoryItemId: string;
  cantidad: number;
}

export interface ResultadoShopify {
  ok: boolean;
  solicitud: unknown;
  respuesta: unknown;
  error?: string;
}

export class ShopifyNoConfigurado extends Error {
  constructor() {
    super(
      'Shopify no está configurado: faltan SHOPIFY_SHOP y SHOPIFY_ADMIN_TOKEN (o SHOPIFY_CLIENT_ID + SHOPIFY_API_SECRET)',
    );
  }
}

/** Shopify no entregó el token: guarda el estado HTTP y su respuesta (sin el secreto). */
export class ErrorTokenShopify extends Error {
  constructor(
    readonly status: number,
    readonly detalle: string,
    readonly datos: { url: string; clientId: string; respuesta: string },
  ) {
    super(
      `Shopify no entregó el token (HTTP ${status})${detalle ? `: ${detalle}` : ''}`,
    );
  }
}

const QUERY_VARIANTES = `
query variantes($after: String) {
  productVariants(first: 250, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id sku title price
      product { id title }
      inventoryItem { id }
    }
  }
}`;

const QUERY_VARIANTE = `
query variante($id: ID!) {
  productVariant(id: $id) {
    id sku title price
    product { id title }
    inventoryItem { id }
  }
}`;

const MUTATION_INVENTARIO = `
mutation fijarInventario($input: InventorySetQuantitiesInput!, $idempotencyKey: String!) {
  inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey) {
    inventoryAdjustmentGroup { reason changes { name delta quantityAfterChange } }
    userErrors { code field message }
  }
}`;

const MUTATION_PRECIOS = `
mutation precios($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) {
    productVariants { id price }
    userErrors { field message }
  }
}`;

const MUTATION_SKUS = `
mutation skus($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) {
    productVariants { id sku }
    userErrors { field message }
  }
}`;

const QUERY_PRUEBA = `query prueba { shop { name myshopifyDomain } }`;

const QUERY_PRUEBA_CON_UBICACION = `
query prueba($id: ID!) {
  shop { name myshopifyDomain }
  location(id: $id) { name isActive }
}`;

const QUERY_WEBHOOKS = `
query webhooks {
  webhookSubscriptions(first: 100) { nodes { id topic uri format } }
}`;

const MUTATION_CREAR_WEBHOOK = `
mutation crearWebhook($topic: WebhookSubscriptionTopic!, $webhookSubscription: WebhookSubscriptionInput!) {
  webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) {
    webhookSubscription { id topic uri }
    userErrors { field message }
  }
}`;

const MUTATION_BORRAR_WEBHOOK = `
mutation borrarWebhook($id: ID!) {
  webhookSubscriptionDelete(id: $id) {
    deletedWebhookSubscriptionId
    userErrors { field message }
  }
}`;

const QUERY_TIPOS_PRODUCTO = `
  query tipos($after: String) {
    products(first: 250, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { id productType }
    }
  }`;

const CAMPOS_CARRIER = `id name formattedName callbackUrl active supportsServiceDiscovery`;

const QUERY_CARRIERS = `
  query carriers {
    carrierServices(first: 50) { nodes { ${CAMPOS_CARRIER} } }
  }`;

const MUTATION_CREAR_CARRIER = `
  mutation crearCarrier($input: DeliveryCarrierServiceCreateInput!) {
    carrierServiceCreate(input: $input) {
      carrierService { ${CAMPOS_CARRIER} }
      userErrors { field message }
    }
  }`;

const MUTATION_ACTUALIZAR_CARRIER = `
  mutation actualizarCarrier($input: DeliveryCarrierServiceUpdateInput!) {
    carrierServiceUpdate(input: $input) {
      carrierService { ${CAMPOS_CARRIER} }
      userErrors { field message }
    }
  }`;

/** Servicio de envío calculado (Carrier Service) registrado en la tienda. */
export interface CarrierShopify {
  id: string;
  name: string;
  formattedName: string | null;
  callbackUrl: string | null;
  active: boolean;
  supportsServiceDiscovery: boolean;
}

export interface PruebaConexionShopify {
  token: boolean;
  tienda: string | null;
  dominio: string | null;
  ubicacion: string | null;
  ubicacionActiva: boolean;
  error: string | null;
  /** Si falló el token: lo que respondió Shopify (sin el secreto). */
  tokenRespuesta?: {
    http: number;
    url: string;
    clientId: string;
    cuerpo: string;
  };
  /** Cómo está el secreto (sin mostrarlo). */
  secreto: DiagnosticoSecreto;
}

/** Variable de la que salen el client_secret del token y la firma de los webhooks. */
export const VARIABLE_SECRETO_SHOPIFY = 'SHOPIFY_API_SECRET';

export interface DiagnosticoSecreto {
  variable: string;
  existe: boolean;
  longitud: number;
  empiezaShpss: boolean;
  ultimos4: string | null;
  comillasEspaciosOIgual: boolean;
  igualAlClientId: boolean;
}

/** Diagnóstico del secreto sin revelarlo (solo los últimos 4 caracteres). */
export function diagnosticarSecreto(
  env: NodeJS.ProcessEnv = process.env,
): DiagnosticoSecreto {
  const crudo = env[VARIABLE_SECRETO_SHOPIFY];
  const v = crudo?.trim() ?? '';
  const clientId = env.SHOPIFY_CLIENT_ID?.trim() ?? '';
  return {
    variable: VARIABLE_SECRETO_SHOPIFY,
    existe: crudo !== undefined && v.length > 0,
    longitud: v.length,
    empiezaShpss: v.startsWith('shpss_'),
    ultimos4: v.length >= 8 ? v.slice(-4) : null,
    comillasEspaciosOIgual: /["'`\s=]/.test(v),
    igualAlClientId: !!v && v === clientId,
  };
}

export interface WebhookShopify {
  id: string;
  topic: string;
  uri: string;
  format: string;
}

interface NodoVariante {
  id: string;
  sku: string | null;
  title: string;
  price: string;
  product: { id: string; title: string };
  inventoryItem: { id: string } | null;
}

const aVariante = (n: NodoVariante): VarianteShopify => ({
  id: n.id,
  sku: n.sku || null,
  titulo: n.title,
  precio: Number(n.price),
  productId: n.product.id,
  productoTitulo: n.product.title,
  inventoryItemId: n.inventoryItem?.id ?? null,
});

/**
 * Cliente de la Admin GraphQL API de Shopify. Solo lee productos/variantes y
 * escribe inventario y precios: nunca títulos, fotos ni descripciones.
 *
 * Token: SHOPIFY_ADMIN_TOKEN (shpat_…) o, si no está, client credentials
 * (SHOPIFY_CLIENT_ID + SHOPIFY_API_SECRET, token de 24 h que se renueva solo).
 */
@Injectable()
export class ShopifyClient {
  private readonly log = new Logger('Shopify');
  private tokenTemporal: { valor: string; venceAt: number } | null = null;

  private get shop(): string | null {
    const s = process.env.SHOPIFY_SHOP?.trim();
    return s ? s.replace(/^https?:\/\//, '').replace(/\/$/, '') : null;
  }

  private get version(): string {
    return (
      process.env.SHOPIFY_API_VERSION?.trim() || SHOPIFY_API_VERSION_POR_DEFECTO
    );
  }

  configurado(): boolean {
    return (
      !!this.shop &&
      (!!process.env.SHOPIFY_ADMIN_TOKEN?.trim() ||
        (!!process.env.SHOPIFY_CLIENT_ID?.trim() &&
          !!process.env.SHOPIFY_API_SECRET?.trim()))
    );
  }

  /** gid://shopify/Location/… (acepta el número solo). */
  locationId(): string | null {
    const l = process.env.SHOPIFY_LOCATION_ID?.trim();
    return l ? gidShopify('Location', l) : null;
  }

  estado() {
    return {
      configurado: this.configurado(),
      tienda: this.shop,
      version: this.version,
      ubicacion: this.locationId(),
      webhooksConSecreto: !!process.env.SHOPIFY_API_SECRET?.trim(),
    };
  }

  /**
   * Token de la Admin API. Con SHOPIFY_ADMIN_TOKEN se usa tal cual; si no, se
   * pide por client credentials y se guarda hasta 1 min antes de `expires_in`.
   */
  private async token(): Promise<string> {
    const fijo = process.env.SHOPIFY_ADMIN_TOKEN?.trim();
    if (fijo) return fijo;
    if (this.tokenTemporal && this.tokenTemporal.venceAt > Date.now() + 60_000)
      return this.tokenTemporal.valor;
    const clientId = process.env.SHOPIFY_CLIENT_ID?.trim() ?? '';
    // El mismo secreto que valida la firma de los webhooks (hmacValido).
    const secreto = process.env[VARIABLE_SECRETO_SHOPIFY]?.trim() ?? '';
    const url = `https://${this.shop}/admin/oauth/access_token`;
    const r = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: secreto,
      }).toString(),
      signal: AbortSignal.timeout(20_000),
    });
    const texto = await r.text();
    if (!r.ok) {
      // Nunca se muestra el secreto, aunque Shopify lo devolviera.
      const limpio = (secreto ? texto.split(secreto).join('***') : texto).slice(
        0,
        1000,
      );
      let detalle = limpio.trim();
      try {
        const j = JSON.parse(limpio) as {
          error?: string;
          error_description?: string;
          errors?: unknown;
        };
        if (j.error || j.error_description)
          detalle = [j.error, j.error_description].filter(Boolean).join(': ');
        else if (j.errors) detalle = JSON.stringify(j.errors);
      } catch {
        // Respuesta no JSON (HTML): se deja el texto recortado.
      }
      throw new ErrorTokenShopify(r.status, detalle, {
        url,
        clientId,
        respuesta: limpio,
      });
    }
    const j = JSON.parse(texto) as {
      access_token: string;
      expires_in?: number;
    };
    this.tokenTemporal = {
      valor: j.access_token,
      venceAt: Date.now() + (j.expires_in ?? 86_399) * 1000,
    };
    return j.access_token;
  }

  async graphql<T>(
    query: string,
    variables: Record<string, unknown>,
  ): Promise<T> {
    if (!this.configurado()) throw new ShopifyNoConfigurado();
    const r = await fetch(
      `https://${this.shop}/admin/api/${this.version}/graphql.json`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Access-Token': await this.token(),
        },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(20_000),
      },
    );
    const texto = await r.text();
    if (!r.ok)
      throw new Error(
        `Shopify respondió HTTP ${r.status}: ${texto.slice(0, 300)}`,
      );
    const j = JSON.parse(texto) as { data?: T; errors?: { message: string }[] };
    if (j.errors?.length)
      throw new Error(j.errors.map((e) => e.message).join('; '));
    return j.data as T;
  }

  /** Todas las variantes de la tienda (paginado de a 250). */
  async listarVariantes(): Promise<VarianteShopify[]> {
    const r: VarianteShopify[] = [];
    let after: string | null = null;
    for (let pagina = 0; pagina < 40; pagina++) {
      const d: {
        productVariants: {
          pageInfo: { hasNextPage: boolean; endCursor: string };
          nodes: NodoVariante[];
        };
      } = await this.graphql(QUERY_VARIANTES, { after });
      r.push(...d.productVariants.nodes.map(aVariante));
      if (!d.productVariants.pageInfo.hasNextPage) break;
      after = d.productVariants.pageInfo.endCursor;
    }
    return r;
  }

  async variante(id: string): Promise<VarianteShopify | null> {
    const d = await this.graphql<{ productVariant: NodoVariante | null }>(
      QUERY_VARIANTE,
      { id: gidShopify('ProductVariant', id) },
    );
    return d.productVariant ? aVariante(d.productVariant) : null;
  }

  /** Fija la cantidad "available" de varias variantes en la ubicación. */
  async fijarInventario(
    cantidades: CantidadShopify[],
  ): Promise<ResultadoShopify> {
    const locationId = this.locationId();
    const solicitud = {
      input: {
        name: 'available',
        reason: 'correction',
        referenceDocumentUri: `gid://mouregal-erp/Sincronizacion/${Date.now()}`,
        quantities: cantidades.map((c) => ({
          inventoryItemId: c.inventoryItemId,
          locationId,
          quantity: c.cantidad,
          // null: el ERP manda; no se compara con lo que había en Shopify.
          changeFromQuantity: null,
        })),
      },
      idempotencyKey: randomUUID(),
    };
    if (!locationId)
      return {
        ok: false,
        solicitud,
        respuesta: null,
        error: 'Falta SHOPIFY_LOCATION_ID',
      };
    try {
      const d = await this.graphql<{
        inventorySetQuantities: { userErrors: { message: string }[] };
      }>(MUTATION_INVENTARIO, solicitud);
      const errores = d.inventorySetQuantities.userErrors;
      return {
        ok: !errores.length,
        solicitud,
        respuesta: d,
        error: errores.map((e) => e.message).join('; ') || undefined,
      };
    } catch (err) {
      this.log.warn(`Inventario: ${(err as Error).message}`);
      return {
        ok: false,
        solicitud,
        respuesta: null,
        error: (err as Error).message,
      };
    }
  }

  /**
   * Prueba la conexión: pide el token, lee la tienda (`shop { name }`) y la
   * ubicación configurada. Nunca lanza: devuelve qué funcionó y qué no.
   */
  async probarConexion(): Promise<PruebaConexionShopify> {
    const r: PruebaConexionShopify = {
      token: false,
      tienda: null,
      dominio: null,
      ubicacion: null,
      ubicacionActiva: false,
      error: null,
      secreto: diagnosticarSecreto(),
    };
    if (!this.configurado()) {
      r.error = new ShopifyNoConfigurado().message;
      return r;
    }
    try {
      await this.token();
      r.token = true;
      const locationId = this.locationId();
      const d = await this.graphql<{
        shop: { name: string; myshopifyDomain: string };
        location?: { name: string; isActive: boolean } | null;
      }>(locationId ? QUERY_PRUEBA_CON_UBICACION : QUERY_PRUEBA, {
        ...(locationId ? { id: locationId } : {}),
      });
      r.tienda = d.shop.name;
      r.dominio = d.shop.myshopifyDomain;
      if (!locationId) r.error = 'Falta SHOPIFY_LOCATION_ID';
      else if (!d.location)
        r.error = `La ubicación ${locationId} no existe en la tienda`;
      else {
        r.ubicacion = d.location.name;
        r.ubicacionActiva = d.location.isActive;
        if (!d.location.isActive) r.error = 'La ubicación está desactivada';
      }
    } catch (err) {
      r.error = (err as Error).message;
      if (err instanceof ErrorTokenShopify)
        r.tokenRespuesta = {
          http: err.status,
          url: err.datos.url,
          clientId: err.datos.clientId,
          cuerpo: err.datos.respuesta,
        };
    }
    return r;
  }

  /** Suscripciones a webhooks creadas por esta app (por API). */
  async listarWebhooks(): Promise<WebhookShopify[]> {
    const d = await this.graphql<{
      webhookSubscriptions: {
        nodes: { id: string; topic: string; uri: string; format: string }[];
      };
    }>(QUERY_WEBHOOKS, {});
    return d.webhookSubscriptions.nodes;
  }

  async crearWebhook(topic: string, uri: string): Promise<ResultadoShopify> {
    const solicitud = {
      topic,
      webhookSubscription: { uri, format: 'JSON' },
    };
    try {
      const d = await this.graphql<{
        webhookSubscriptionCreate: {
          webhookSubscription: { id: string } | null;
          userErrors: { message: string }[];
        };
      }>(MUTATION_CREAR_WEBHOOK, solicitud);
      const errores = d.webhookSubscriptionCreate.userErrors;
      return {
        ok: !errores.length,
        solicitud,
        respuesta: d,
        error: errores.map((e) => e.message).join('; ') || undefined,
      };
    } catch (err) {
      return {
        ok: false,
        solicitud,
        respuesta: null,
        error: (err as Error).message,
      };
    }
  }

  async borrarWebhook(id: string): Promise<ResultadoShopify> {
    const solicitud = { id: gidShopify('WebhookSubscription', id) };
    try {
      const d = await this.graphql<{
        webhookSubscriptionDelete: { userErrors: { message: string }[] };
      }>(MUTATION_BORRAR_WEBHOOK, solicitud);
      const errores = d.webhookSubscriptionDelete.userErrors;
      return {
        ok: !errores.length,
        solicitud,
        respuesta: d,
        error: errores.map((e) => e.message).join('; ') || undefined,
      };
    } catch (err) {
      return {
        ok: false,
        solicitud,
        respuesta: null,
        error: (err as Error).message,
      };
    }
  }

  /** Tipo de producto de cada producto de la tienda (id numérico → productType). */
  async tiposDeProducto(): Promise<Map<string, string>> {
    const r = new Map<string, string>();
    let after: string | null = null;
    for (let pagina = 0; pagina < 40; pagina++) {
      const d: {
        products: {
          pageInfo: { hasNextPage: boolean; endCursor: string };
          nodes: { id: string; productType: string }[];
        };
      } = await this.graphql(QUERY_TIPOS_PRODUCTO, { after });
      for (const p of d.products.nodes) {
        const id = p.id.match(/(\d+)$/)?.[1];
        if (id) r.set(id, p.productType ?? '');
      }
      if (!d.products.pageInfo.hasNextPage) break;
      after = d.products.pageInfo.endCursor;
    }
    return r;
  }

  async listarCarriers(): Promise<CarrierShopify[]> {
    const d = await this.graphql<{
      carrierServices: { nodes: CarrierShopify[] };
    }>(QUERY_CARRIERS, {});
    return d.carrierServices.nodes;
  }

  /** Crea el servicio de envío calculado, o actualiza y activa uno existente. */
  async guardarCarrier(
    datos: { name: string; callbackUrl: string },
    existenteId?: string,
  ): Promise<ResultadoShopify> {
    const input = existenteId
      ? {
          id: existenteId,
          ...datos,
          active: true,
          supportsServiceDiscovery: true,
        }
      : { ...datos, active: true, supportsServiceDiscovery: true };
    const solicitud = { input };
    const clave = existenteId ? 'carrierServiceUpdate' : 'carrierServiceCreate';
    try {
      const d = await this.graphql<
        Record<
          string,
          {
            carrierService: CarrierShopify | null;
            userErrors: { field?: string[] | null; message: string }[];
          }
        >
      >(
        existenteId ? MUTATION_ACTUALIZAR_CARRIER : MUTATION_CREAR_CARRIER,
        solicitud,
      );
      const errores = d[clave].userErrors;
      return {
        ok: !errores.length,
        solicitud,
        respuesta: d,
        error: errores.map((e) => e.message).join('; ') || undefined,
      };
    } catch (err) {
      return {
        ok: false,
        solicitud,
        respuesta: null,
        error: (err as Error).message,
      };
    }
  }

  /** Escribe solo el SKU de variantes de un producto (va en su inventoryItem). */
  async escribirSkus(
    productId: string,
    variantes: { id: string; sku: string }[],
  ): Promise<ResultadoShopify> {
    const solicitud = {
      productId,
      variants: variantes.map((v) => ({
        id: v.id,
        inventoryItem: { sku: v.sku },
      })),
    };
    try {
      const d = await this.graphql<{
        productVariantsBulkUpdate: { userErrors: { message: string }[] };
      }>(MUTATION_SKUS, solicitud);
      const errores = d.productVariantsBulkUpdate.userErrors;
      return {
        ok: !errores.length,
        solicitud,
        respuesta: d,
        error: errores.map((e) => e.message).join('; ') || undefined,
      };
    } catch (err) {
      return {
        ok: false,
        solicitud,
        respuesta: null,
        error: (err as Error).message,
      };
    }
  }

  /** Cambia solo el precio de variantes de un producto. */
  async actualizarPrecios(
    productId: string,
    variantes: { id: string; precio: number }[],
  ): Promise<ResultadoShopify> {
    const solicitud = {
      productId,
      variants: variantes.map((v) => ({
        id: v.id,
        price: v.precio.toFixed(2),
      })),
    };
    try {
      const d = await this.graphql<{
        productVariantsBulkUpdate: { userErrors: { message: string }[] };
      }>(MUTATION_PRECIOS, solicitud);
      const errores = d.productVariantsBulkUpdate.userErrors;
      return {
        ok: !errores.length,
        solicitud,
        respuesta: d,
        error: errores.map((e) => e.message).join('; ') || undefined,
      };
    } catch (err) {
      this.log.warn(`Precios: ${(err as Error).message}`);
      return {
        ok: false,
        solicitud,
        respuesta: null,
        error: (err as Error).message,
      };
    }
  }
}
