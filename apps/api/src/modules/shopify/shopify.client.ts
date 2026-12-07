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

  private async token(): Promise<string> {
    const fijo = process.env.SHOPIFY_ADMIN_TOKEN?.trim();
    if (fijo) return fijo;
    if (this.tokenTemporal && this.tokenTemporal.venceAt > Date.now() + 60_000)
      return this.tokenTemporal.valor;
    const r = await fetch(`https://${this.shop}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.SHOPIFY_CLIENT_ID!.trim(),
        client_secret: process.env.SHOPIFY_API_SECRET!.trim(),
        grant_type: 'client_credentials',
      }),
    });
    if (!r.ok)
      throw new Error(`Shopify no entregó el token (HTTP ${r.status})`);
    const j = (await r.json()) as { access_token: string; expires_in?: number };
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
