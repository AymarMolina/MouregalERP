import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type { ConfigShopifyInput, EstadoPedidoShopify, MotivoSaltoStock, ReintentoPedidoShopifyInput } from "@erp/shared";
import { environment } from "../../../environments/environment";

export interface ConfigShopify {
  sincronizarStock: boolean;
  sincronizarPrecios: boolean;
  topeStock: number;
  tiposPerecibles: string[];
  /** Texto numérico ("220.00") o null (sin envío gratis). */
  envioGratisDesde: string | null;
  tarifaShalom: string;
  tarifaFueraCobertura: boolean;
}

/** Servicio de envío calculado (Carrier Service) en Shopify. */
export interface CarrierShopify {
  id: string;
  name: string;
  formattedName: string | null;
  callbackUrl: string | null;
  active: boolean;
  supportsServiceDiscovery: boolean;
}

export interface PanelEnvio {
  callbackUrl: string;
  carrier: CarrierShopify | null;
  otros: CarrierShopify[];
  error: string | null;
}

export interface EstadoShopify {
  configurado: boolean;
  tienda: string | null;
  version: string;
  ubicacion: string | null;
  webhooksConSecreto: boolean;
  config: ConfigShopify;
  vinculos: number;
}

export interface ConexionShopify {
  token: boolean;
  tienda: string | null;
  dominio: string | null;
  ubicacion: string | null;
  ubicacionActiva: boolean;
  error: string | null;
  tokenRespuesta?: { http: number; url: string; clientId: string; cuerpo: string };
  secreto: {
    variable: string;
    existe: boolean;
    longitud: number;
    empiezaShpss: boolean;
    ultimos4: string | null;
    comillasEspaciosOIgual: boolean;
    igualAlClientId: boolean;
  };
}

export interface PanelWebhooks {
  base: string;
  esperados: { ruta: string; topic: string; uri: string; registrado: boolean }[];
  existentes: { id: string; topic: string; uri: string; format: string; delErp: boolean }[];
}

export interface TallaErpShopify {
  productoTallaId: string;
  productoId: string;
  producto: string;
  talla: string;
  precio: number;
  activo: boolean;
  conReceta: boolean;
  skus: string[];
  vinculada?: boolean;
}

export interface VarianteShopifyPanel {
  id: string;
  sku: string | null;
  titulo: string;
  precio: number;
  productId: string;
  productoTitulo: string;
  inventoryItemId: string | null;
  vinculo: (Partial<TallaErpShopify> & { id: string; ultimoStock: number | null; stockErp: number; saltoStock: MotivoSaltoStock | null }) | null;
  sugerida: TallaErpShopify | null;
}

export interface PanelVinculos {
  variantes: VarianteShopifyPanel[];
  tallas: TallaErpShopify[];
}

export interface PropuestaPorNombre {
  pares: { variantId: string; variante: string; productoTallaId: string; erp: string }[];
  sinPareja: { variantId: string; variante: string; motivo: string }[];
}

export interface PropuestaSkus {
  cambios: { vinculoId: string; variante: string; sku: string }[];
  sinSku: { vinculoId: string; variante: string; motivo: string }[];
}

export interface ResumenSincronizacion {
  publicarStock: boolean;
  sincronizarPrecios: boolean;
  tope: number;
  total: number;
  enCero: string[];
  cambian: number;
  sinCambio: number;
  saltadas: { titulo: string; motivo: MotivoSaltoStock }[];
}

export interface PedidoShopifyFila {
  id: string;
  nombre: string;
  estado: EstadoPedidoShopify;
  pedidoId: string | null;
  codigo: string | null;
  clienteNombre: string;
  telefono: string | null;
  total: number;
  estadoPago: string | null;
  lineas: { titulo: string; sku: string | null; cantidad: number; precio: number; productoTallaId: string | null }[];
  entrega: {
    fechaEntrega?: string | null;
    horario?: string | null;
    distritoNombre?: string | null;
    direccion?: string | null;
    dedicatoria?: string | null;
    recibe?: string | null;
    provincia?: boolean;
    recojoTienda?: boolean;
    agenciaShalom?: string | null;
    envio?: string | null;
  };
  motivos: string[];
  createdAt: string;
}

export interface RegistroShopify {
  id: string;
  tipo: string;
  descripcion: string;
  referencia: string | null;
  solicitud: unknown;
  respuesta: unknown;
  ok: boolean;
  error: string | null;
  reintentadoAt: string | null;
  createdAt: string;
}

/** Integración con Shopify (pantalla Integraciones, solo admin). */
@Injectable({ providedIn: "root" })
export class ShopifyService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/shopify`;

  estado() {
    return firstValueFrom(this.http.get<EstadoShopify>(`${this.base}/estado`));
  }
  conexion() {
    return firstValueFrom(this.http.get<ConexionShopify>(`${this.base}/conexion`));
  }
  webhooks() {
    return firstValueFrom(this.http.get<PanelWebhooks>(`${this.base}/webhooks`));
  }
  registrarWebhooks() {
    return firstValueFrom(
      this.http.post<PanelWebhooks & { creados: string[]; errores: string[] }>(`${this.base}/webhooks/registrar`, {}),
    );
  }
  /** `id` es el gid de Shopify; al API va solo el número. */
  borrarWebhook(id: string) {
    return firstValueFrom(this.http.delete<PanelWebhooks>(`${this.base}/webhooks/${id.split("/").pop()}`));
  }
  panelEnvio() {
    return firstValueFrom(this.http.get<PanelEnvio>(`${this.base}/envio/servicio`));
  }
  registrarEnvio() {
    return firstValueFrom(this.http.post<PanelEnvio & { ok: boolean }>(`${this.base}/envio/servicio`, {}));
  }
  guardarConfig(c: ConfigShopifyInput) {
    return firstValueFrom(this.http.put<ConfigShopify>(`${this.base}/config`, c));
  }
  vinculos() {
    return firstValueFrom(this.http.get<PanelVinculos>(`${this.base}/vinculos`));
  }
  autoVincular() {
    return firstValueFrom(
      this.http.post<{ vinculadas: string[]; sinCalzar: { id: string; sku: string | null; titulo: string }[] }>(`${this.base}/vinculos/auto`, {}),
    );
  }
  propuestaPorNombre() {
    return firstValueFrom(this.http.get<PropuestaPorNombre>(`${this.base}/vinculos/por-nombre`));
  }
  confirmarPorNombre(pares: { variantId: string; productoTallaId: string }[]) {
    return firstValueFrom(this.http.post<{ vinculadas: string[]; errores: string[] }>(`${this.base}/vinculos/por-nombre`, { pares }));
  }
  propuestaSkus() {
    return firstValueFrom(this.http.get<PropuestaSkus>(`${this.base}/skus`));
  }
  escribirSkus(vinculoIds: string[]) {
    return firstValueFrom(this.http.post<{ escritos: string[]; errores: string[] }>(`${this.base}/skus`, { vinculoIds }));
  }
  resumenSincronizacion() {
    return firstValueFrom(this.http.get<ResumenSincronizacion>(`${this.base}/sincronizar/resumen`));
  }
  vincular(productoTallaId: string, variantId: string) {
    return firstValueFrom(this.http.put<{ ok: boolean }>(`${this.base}/vinculos`, { productoTallaId, variantId }));
  }
  desvincular(id: string) {
    return firstValueFrom(this.http.delete<{ ok: boolean }>(`${this.base}/vinculos/${id}`));
  }
  sincronizar() {
    return firstValueFrom(this.http.post<{ stock: number; precios: number }>(`${this.base}/sincronizar`, {}));
  }
  pedidos() {
    return firstValueFrom(this.http.get<PedidoShopifyFila[]>(`${this.base}/pedidos`));
  }
  reintentarPedido(id: string, ajuste: ReintentoPedidoShopifyInput = {}) {
    return firstValueFrom(this.http.post<{ estado: EstadoPedidoShopify; pedidoId: string | null; motivos: string[] }>(`${this.base}/pedidos/${id}/reintentar`, ajuste));
  }
  registro() {
    return firstValueFrom(this.http.get<RegistroShopify[]>(`${this.base}/registro`));
  }
  reintentarRegistro(id: string) {
    return firstValueFrom(this.http.post<unknown>(`${this.base}/registro/${id}/reintentar`, {}));
  }
}
