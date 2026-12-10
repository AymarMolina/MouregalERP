import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  calcularTarifasEnvio,
  type ConfigTarifas,
  type SolicitudTarifa,
  type TarifaShopify,
} from '@erp/shared';
import { eq } from 'drizzle-orm';
import { DB } from '../../db/db.module';
import type { Db } from '../../db/client';
import { distritos } from '../../db/schema';
import { ShopifyClient, type CarrierShopify } from './shopify.client';
import { ShopifySyncService } from './shopify-sync.service';

/** Nombre del servicio de envío en Shopify (lo ve el admin de la tienda). */
export const NOMBRE_CARRIER = 'ERP Mouregal – envío';
export const RUTA_TARIFAS = '/api/shopify/tarifas';

/** El tarifario y los ajustes se releen como mucho cada minuto. */
const VIGENCIA_DATOS_MS = 60_000;
/** Los tipos de producto de Shopify se releen cada 30 min (y en la reconciliación). */
const VIGENCIA_TIPOS_MS = 30 * 60_000;
/** Shopify espera la respuesta pocos segundos: no se espera más a los tipos. */
const ESPERA_TIPOS_MS = 1_200;

interface DatosTarifas {
  config: ConfigTarifas;
  distritos: { id: string; nombre: string; tarifaMoto: number }[];
  leidoAt: number;
}

/**
 * Envío calculado en el checkout (Carrier Service): Shopify llama a
 * POST /api/shopify/tarifas con el destino y el carrito, y el ERP responde las
 * tarifas según su tarifario por distrito. Debe responder rápido: todo sale de
 * memoria y el registro se escribe después de responder.
 */
@Injectable()
export class ShopifyTarifasService {
  private readonly log = new Logger('ShopifyTarifas');
  private datos: DatosTarifas | null = null;
  private tipos: { mapa: Map<string, string>; leidoAt: number } | null = null;
  private cargandoTipos: Promise<void> | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly shopify: ShopifyClient,
    private readonly sync: ShopifySyncService,
  ) {}

  /** Tras cambiar los ajustes o el tarifario. */
  invalidar() {
    this.datos = null;
  }

  private async leerDatos(): Promise<DatosTarifas> {
    if (this.datos && Date.now() - this.datos.leidoAt < VIGENCIA_DATOS_MS)
      return this.datos;
    const [c, lista] = await Promise.all([
      this.sync.config(),
      this.db
        .select({
          id: distritos.id,
          nombre: distritos.nombre,
          tarifaMoto: distritos.tarifaMoto,
        })
        .from(distritos)
        .where(eq(distritos.activo, true)),
    ]);
    this.datos = {
      config: {
        tiposPerecibles: c.tiposPerecibles,
        envioGratisDesde:
          c.envioGratisDesde === null ? null : Number(c.envioGratisDesde),
        tarifaShalom: Number(c.tarifaShalom),
        tarifaFueraCobertura: c.tarifaFueraCobertura,
      },
      distritos: lista.map((d) => ({ ...d, tarifaMoto: Number(d.tarifaMoto) })),
      leidoAt: Date.now(),
    };
    return this.datos;
  }

  /** Relee los tipos de producto de Shopify (una sola lectura a la vez). */
  refrescarTipos(): Promise<void> {
    if (!this.shopify.configurado()) return Promise.resolve();
    this.cargandoTipos ??= this.shopify
      .tiposDeProducto()
      .then((mapa) => {
        this.tipos = { mapa, leidoAt: Date.now() };
      })
      .catch((err) =>
        this.log.warn(`Tipos de producto: ${(err as Error).message}`),
      )
      .finally(() => {
        this.cargandoTipos = null;
      });
    return this.cargandoTipos;
  }

  /** Tipos conocidos; si no hay o están viejos, los pide sin hacer esperar a Shopify. */
  private async mapaTipos(): Promise<Map<string, string> | null> {
    const viejo =
      !this.tipos || Date.now() - this.tipos.leidoAt > VIGENCIA_TIPOS_MS;
    if (viejo) {
      const carga = this.refrescarTipos();
      if (!this.tipos)
        await Promise.race([
          carga,
          new Promise((r) => setTimeout(r, ESPERA_TIPOS_MS)),
        ]);
    }
    return this.tipos?.mapa ?? null;
  }

  async cotizar(
    solicitud: SolicitudTarifa,
  ): Promise<{ rates: TarifaShopify[] }> {
    const inicio = Date.now();
    const [datos, tipos] = await Promise.all([
      this.leerDatos(),
      this.mapaTipos(),
    ]);
    const r = calcularTarifasEnvio(
      solicitud,
      datos.distritos,
      datos.config,
      (id) => (id && tipos?.has(id) ? tipos.get(id) || null : null),
    );
    const destino = solicitud.rate?.destination ?? {};
    const lugar =
      r.destino.zona === 'provincia'
        ? `Provincia (${destino.province || destino.city || 'sin región'})`
        : r.destino.distrito
          ? `${r.destino.distrito.nombre} (por ${r.destino.fuente})`
          : (r.destino.propiedadDistrito ?? destino.city ?? 'sin distrito');
    const resultado = r.tarifas.length
      ? r.tarifas
          .map(
            (t) =>
              `${t.service_name}: S/ ${(Number(t.total_price) / 100).toFixed(2)}`,
          )
          .join(' · ')
      : `sin tarifas (${r.motivo})`;
    // El registro va después de responder: Shopify no debe esperar a la base.
    setImmediate(() => {
      this.sync
        .registrar({
          tipo: 'tarifas',
          descripcion: `Envío a ${lugar}: ${resultado}`,
          solicitud: {
            destino,
            productos: (solicitud.rate?.items ?? []).map((i) => ({
              nombre: i.name,
              sku: i.sku,
              cantidad: i.quantity,
              tipo: tipos?.get(String(i.product_id)) ?? null,
            })),
          },
          respuesta: {
            zona: r.destino.zona,
            distrito: r.destino.distrito?.nombre ?? null,
            fuente: r.destino.fuente,
            propiedadDistrito: r.destino.propiedadDistrito,
            perecibles: r.perecibles,
            subtotal: r.subtotal,
            rates: r.tarifas,
            ms: Date.now() - inicio,
          },
          ok: r.tarifas.length > 0,
          error: r.tarifas.length ? null : r.motivo,
        })
        .catch((err) => this.log.error((err as Error).message));
    });
    return { rates: r.tarifas };
  }

  // ---------- Servicio de envío en Shopify ----------

  private nuestro(lista: CarrierShopify[], url: string) {
    return (
      lista.find((c) => c.callbackUrl === url) ??
      lista.find((c) => c.name === NOMBRE_CARRIER) ??
      null
    );
  }

  async panel(base: string) {
    const callbackUrl = `${base}${RUTA_TARIFAS}`;
    if (!this.shopify.configurado())
      return { callbackUrl, carrier: null, otros: [], error: null };
    try {
      const lista = await this.shopify.listarCarriers();
      const carrier = this.nuestro(lista, callbackUrl);
      return {
        callbackUrl,
        carrier,
        otros: lista.filter((c) => c !== carrier),
        error: null,
      };
    } catch (err) {
      return {
        callbackUrl,
        carrier: null,
        otros: [],
        error: (err as Error).message,
      };
    }
  }

  /** Registra (o actualiza y activa) el servicio de envío calculado. */
  async registrar(base: string) {
    const callbackUrl = `${base}${RUTA_TARIFAS}`;
    let existente: CarrierShopify | null = null;
    try {
      existente = this.nuestro(
        await this.shopify.listarCarriers(),
        callbackUrl,
      );
    } catch {
      // Si no se puede listar, se intenta crear: el error real sale de ahí.
    }
    const r = await this.shopify.guardarCarrier(
      { name: NOMBRE_CARRIER, callbackUrl },
      existente?.id,
    );
    await this.sync.registrar({
      tipo: 'envio',
      descripcion: `${existente ? 'Actualizar' : 'Registrar'} cálculo de envío → ${callbackUrl}`,
      solicitud: r.solicitud,
      respuesta: r.respuesta,
      ok: r.ok,
      error: r.error ?? null,
    });
    void this.refrescarTipos();
    const panel = await this.panel(base);
    return { ...panel, ok: r.ok, error: r.error ?? panel.error };
  }
}
