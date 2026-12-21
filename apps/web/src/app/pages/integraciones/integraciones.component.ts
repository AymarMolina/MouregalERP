import { Component, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { ESTADO_PEDIDO_SHOPIFY_ETIQUETA, MOTIVO_SALTO_STOCK_ETIQUETA, WEBHOOKS_SHOPIFY, type EstadoPedidoShopify } from "@erp/shared";
import { AvisosService } from "../../core/avisos/avisos.service";
import { DistritosService } from "../../core/catalogo/distritos.service";
import type { Distrito } from "../../core/catalogo/catalogo.types";
import { DialogoService } from "../../core/dialogo/dialogo.service";
import { mensajeError } from "../../core/http/errores";
import {
  ShopifyService,
  type ConexionShopify,
  type EstadoShopify,
  type CarrierShopify,
  type PanelEnvio,
  type PanelWebhooks,
  type PropuestaPorNombre,
  type PropuestaSkus,
  type ResumenSincronizacion,
  type PanelVinculos,
  type PedidoShopifyFila,
  type RegistroShopify,
  type VarianteShopifyPanel,
} from "../../core/shopify/shopify.service";
import { fecha, soles } from "../../core/util/formato";
import { BuscadorComponent } from "../../shared/buscador/buscador.component";
import { IconComponent } from "../../shared/icon/icon.component";
import { Tabla, coincideBusqueda } from "../../shared/tabla/tabla";
import { TABLA_CONTROLES } from "../../shared/tabla/tabla-controles.component";

type Pestana = "pedidos" | "vincular" | "webhooks" | "envio" | "registro" | "ajustes";

const CLASE_ESTADO: Record<EstadoPedidoShopify, string> = {
  creado: "badge-success",
  requiere_revision: "badge-warn",
  cancelado: "badge-neutral",
  error: "badge-warn",
};

/** Integraciones → Shopify: pedidos que llegan, vínculos por SKU, registro y ajustes. */
@Component({
  selector: "app-integraciones",
  imports: [RouterLink, IconComponent, BuscadorComponent, ...TABLA_CONTROLES],
  template: `
    <div class="px-4 pb-14 pt-6 sm:px-10">
      <div class="page-header">
        <div>
          <h1 class="page-title">Shopify</h1>
          <p class="page-subtitle">La tienda es la vitrina; el ERP manda en recetas, stock y pedidos. Se unen por SKU.</p>
        </div>
        <button type="button" class="btn-primary" [disabled]="sincronizando() || !estado()?.configurado" (click)="abrirResumen()">
          {{ sincronizando() ? "Sincronizando..." : "Sincronizar ahora" }}
        </button>
      </div>

      @if (error()) {
        <p class="mb-4 rounded-[10px] bg-[#FBE4E2] px-3.5 py-2.5 text-[14px] text-[#9B1C15]" role="alert">{{ error() }}</p>
      }

      @if (estado(); as s) {
        <div class="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div class="kpi">
            <div>
              <div class="kpi-label">Conexión</div>
              <div class="kpi-value text-[20px]" [class.text-error]="!s.configurado">{{ s.configurado ? "Configurada" : "Sin configurar" }}</div>
              <div class="kpi-delta">{{ s.tienda ?? "Falta SHOPIFY_SHOP" }} · API {{ s.version }}</div>
            </div>
          </div>
          <div class="kpi">
            <div>
              <div class="kpi-label">Webhooks</div>
              <div class="kpi-value text-[20px]" [class.text-error]="!s.webhooksConSecreto">{{ s.webhooksConSecreto ? "Con firma" : "Sin secreto" }}</div>
              <div class="kpi-delta">{{ s.webhooksConSecreto ? "Se valida cada pedido" : "Falta SHOPIFY_API_SECRET" }}</div>
            </div>
          </div>
          <div class="kpi">
            <div>
              <div class="kpi-label">Token</div>
              @if (conexion(); as c) {
                <div class="kpi-value text-[20px]" [class.text-error]="!c.token">{{ c.token ? "Token OK" : "Sin token" }}</div>
                <div class="kpi-delta">{{ c.tienda ? "Tienda: " + c.tienda : (c.error ?? "") }}</div>
              } @else {
                <div class="kpi-value text-[20px] text-muted">Probando...</div>
              }
            </div>
          </div>
          <div class="kpi">
            <div>
              <div class="kpi-label">Ubicación</div>
              @if (conexion(); as c) {
                <div class="kpi-value text-[20px]" [class.text-error]="!c.ubicacionActiva">{{ c.ubicacionActiva ? "Ubicación OK" : "Revisar" }}</div>
                <div class="kpi-delta">{{ c.ubicacion ?? (s.ubicacion ? "No responde" : "Falta SHOPIFY_LOCATION_ID") }} · {{ s.vinculos }} vinculados</div>
              } @else {
                <div class="kpi-value text-[20px] text-muted">Probando...</div>
              }
            </div>
          </div>
          <button type="button" class="kpi text-left" (click)="pestana.set('pedidos')">
            <div>
              <div class="kpi-label">Requieren revisión</div>
              <div class="kpi-value" [class.saldo]="enRevision() > 0">{{ enRevision() }}</div>
              <div class="kpi-delta">Pedidos de la tienda sin crear en el ERP</div>
            </div>
          </button>
        </div>
      }

      @if (conexion(); as c) {
        @if (c.error) {
          <section class="card mb-5 border-l-4 border-l-[#B3261E] p-4" role="alert">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0 flex-1">
                <h2 class="panel-title mb-1">{{ c.token ? "La ubicación no responde" : "Shopify no entregó el token" }}</h2>
                <p class="text-[14px] text-error">{{ c.error }}</p>
                @if (c.tokenRespuesta; as t) {
                  <p class="mt-2 text-[13px] text-muted">POST {{ t.url }} · application/x-www-form-urlencoded · grant_type=client_credentials&amp;client_id={{ t.clientId }}&amp;client_secret=***</p>
                  <pre class="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-brand-soft p-2 text-[12px]">HTTP {{ t.http }}
{{ t.cuerpo || "(respuesta vacía)" }}</pre>
                }
                @if (!c.token) {
                  @let d = c.secreto;
                  <h3 class="mt-3 text-[14px] font-semibold">Diagnóstico del secreto (no se muestra)</h3>
                  <dl class="mt-1 grid max-w-[520px] grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-[13px]">
                    <dt class="text-muted">Variable que se usa</dt><dd class="font-mono">{{ d.variable }}</dd>
                    <dt class="text-muted">¿Existe?</dt><dd>{{ d.existe ? "Sí" : "No" }}</dd>
                    <dt class="text-muted">Largo (sin espacios al inicio/fin)</dt><dd class="tabular-nums">{{ d.longitud }}</dd>
                    <dt class="text-muted">¿Empieza con «shpss_»?</dt><dd>{{ d.empiezaShpss ? "Sí" : "No" }}</dd>
                    <dt class="text-muted">Últimos 4</dt><dd class="font-mono">{{ d.ultimos4 ?? "—" }}</dd>
                    <dt class="text-muted">¿Comillas, espacios o «=»?</dt><dd [class.text-error]="d.comillasEspaciosOIgual">{{ d.comillasEspaciosOIgual ? "Sí" : "No" }}</dd>
                    <dt class="text-muted">¿Igual al client_id?</dt><dd [class.text-error]="d.igualAlClientId">{{ d.igualAlClientId ? "Sí — es el Client ID, no el secreto" : "No" }}</dd>
                  </dl>
                  <p class="mt-1 text-[12px] text-muted">La misma variable firma los webhooks (X-Shopify-Hmac-Sha256).</p>
                }
              </div>
              <button type="button" class="btn-secondary" [disabled]="probando()" (click)="reprobar()">{{ probando() ? "Probando..." : "Probar de nuevo" }}</button>
            </div>
          </section>
        }
      }

      <nav class="tabs mb-4" aria-label="Secciones de Shopify">
        <button type="button" class="tab" [class.tab-active]="pestana() === 'pedidos'" (click)="pestana.set('pedidos')">Pedidos de la tienda <span class="tab-count">{{ pedidos().length }}</span></button>
        <button type="button" class="tab" [class.tab-active]="pestana() === 'vincular'" (click)="abrirVincular()">Vincular con Shopify</button>
        <button type="button" class="tab" [class.tab-active]="pestana() === 'webhooks'" (click)="abrirWebhooks()">Webhooks</button>
        <button type="button" class="tab" [class.tab-active]="pestana() === 'envio'" (click)="abrirEnvio()">Envío</button>
        <button type="button" class="tab" [class.tab-active]="pestana() === 'registro'" (click)="pestana.set('registro')">Registro <span class="tab-count">{{ fallidos() }}</span></button>
        <button type="button" class="tab" [class.tab-active]="pestana() === 'ajustes'" (click)="pestana.set('ajustes')">Ajustes</button>
      </nav>

      @switch (pestana()) {
        @case ("pedidos") {
          <div class="table-wrap">
            <div class="table-head">
              <h2 class="table-title">Pedidos recibidos de Shopify</h2>
              <app-paginacion [tabla]="tablaPedidos" />
            </div>
            <div class="overflow-x-auto">
              <table class="table">
                <thead>
                  <tr>
                    <th>Pedido</th>
                    <th>Cliente</th>
                    <th>Entrega</th>
                    <th>Productos</th>
                    <th class="text-right">Total</th>
                    <th>Estado</th>
                    <th class="w-28"><span class="sr-only">Acciones</span></th>
                  </tr>
                </thead>
                <tbody>
                  @for (p of tablaPedidos.filas(); track p.id) {
                    <tr>
                      <td>
                        <div class="font-semibold">{{ p.nombre }}</div>
                        @if (p.pedidoId) {
                          <a [routerLink]="['/pedidos', p.pedidoId]" class="text-[13px] hover:underline">{{ p.codigo }}</a>
                        }
                      </td>
                      <td>
                        <div>{{ p.clienteNombre }}</div>
                        <div class="text-[13px] text-muted tabular-nums">{{ p.telefono ?? "Sin teléfono" }}</div>
                      </td>
                      <td class="text-[13px]">
                        @if (p.entrega.provincia) {
                          <div class="font-semibold">Provincia · Agencia Shalom</div>
                          <div class="text-muted">{{ p.entrega.agenciaShalom ?? "Agencia sin indicar" }}</div>
                        } @else if (p.entrega.recojoTienda) {
                          <div>{{ p.entrega.fechaEntrega ? fecha(p.entrega.fechaEntrega) : "Sin fecha" }} · {{ p.entrega.horario ?? "sin horario" }}</div>
                          <div class="font-semibold">Recoge en tienda</div>
                        } @else {
                          <div>{{ p.entrega.fechaEntrega ? fecha(p.entrega.fechaEntrega) : "Sin fecha" }} · {{ p.entrega.horario ?? "sin horario" }}</div>
                          <div class="text-muted">{{ p.entrega.distritoNombre ?? "Sin distrito" }}</div>
                        }
                        @if (p.entrega.envio) {
                          <div class="text-[12px] text-muted">{{ p.entrega.envio }}</div>
                        }
                      </td>
                      <td class="text-[13px]">
                        @for (l of p.lineas; track $index) {
                          <div [class.text-saldo]="!l.productoTallaId">{{ l.cantidad }} × {{ l.titulo }} <span class="text-muted">{{ l.sku ?? "" }}</span></div>
                        }
                      </td>
                      <td class="text-right tabular-nums">
                        {{ soles(p.total) }}
                        <div class="text-[12px] text-muted">{{ etiquetaPago(p.estadoPago) }}</div>
                      </td>
                      <td>
                        <span [class]="'badge ' + claseEstado[p.estado]">{{ etiquetaEstado[p.estado] }}</span>
                        @for (m of p.motivos; track $index) {
                          <div class="mt-1 text-[12px]" [class.text-saldo]="p.estado === 'requiere_revision'">{{ m }}</div>
                        }
                      </td>
                      <td>
                        @if (p.estado === "requiere_revision" || p.estado === "error") {
                          <button type="button" class="btn-secondary" (click)="abrirReintento(p)">Reintentar</button>
                        }
                      </td>
                    </tr>
                  } @empty {
                    <tr>
                      <td colspan="7" class="py-12 text-center">
                        <p class="font-semibold">Aún no llegan pedidos de Shopify</p>
                        <p class="text-[14px] text-muted">Registra los webhooks (pestaña Ajustes) y haz un pedido de prueba en la tienda.</p>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        }

        @case ("vincular") {
          <div class="mb-4 flex flex-wrap items-center gap-3">
            <button type="button" class="btn-secondary" [disabled]="vinculando()" (click)="autoVincular()">Auto-vincular por SKU</button>
            <button type="button" class="btn-secondary" [disabled]="vinculando()" (click)="abrirPorNombre()">Auto-vincular por nombre</button>
            <button type="button" class="btn-secondary" [disabled]="vinculando()" (click)="abrirSkus()">Escribir SKU del ERP en Shopify</button>
            <span class="w-full text-[13px] text-muted">El SKU del ERP sale de la foto del catálogo: MOU-001-M (o MOU-001 si tiene una sola talla). Por nombre: mismo nombre de producto y talla («Default Title» = M). Ambos muestran una vista previa antes de guardar.</span>
          </div>
          @if (sinCalzar().length) {
            <div class="card mb-4 p-4">
              <h2 class="panel-title mb-2">No calzan por SKU ({{ sinCalzar().length }})</h2>
              <p class="mb-2 text-[13px] text-muted">Vincúlalos a mano abajo o corrige el SKU en Shopify.</p>
              <div class="flex flex-wrap gap-1.5">
                @for (s of sinCalzar(); track s.id) {
                  <span class="chip">{{ s.sku ?? "sin SKU" }} · {{ s.titulo }}</span>
                }
              </div>
            </div>
          }
          @if (panel(); as pv) {
            <div class="mb-4">
              <app-buscador [(valor)]="busquedaVariantes" placeholder="Buscar por producto o SKU" />
            </div>
            <div class="table-wrap">
              <div class="table-head">
                <h2 class="table-title">Variantes de Shopify</h2>
                <app-paginacion [tabla]="tablaVariantes" [buscador]="false" />
              </div>
              <div class="overflow-x-auto">
                <table class="table">
                  <thead>
                    <tr>
                      <th>Producto en Shopify</th>
                      <th>SKU</th>
                      <th class="text-right">Precio Shopify</th>
                      <th>Producto del ERP</th>
                      <th class="text-right">Stock (ERP → publicado)</th>
                      <th class="w-10"><span class="sr-only">Acciones</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (v of tablaVariantes.filas(); track v.id) {
                      <tr>
                        <td><div class="font-medium">{{ v.productoTitulo }}</div><div class="text-[12px] text-muted">{{ v.titulo }}</div></td>
                        <td class="font-mono text-[13px]">{{ v.sku ?? "—" }}</td>
                        <td class="text-right tabular-nums">{{ soles(v.precio) }}</td>
                        <td>
                          @if (v.vinculo) {
                            <div class="font-medium">{{ v.vinculo.producto }} {{ v.vinculo.talla }}</div>
                            <div class="text-[12px] text-muted">
                              {{ soles(v.vinculo.precio ?? 0) }} en el ERP
                              @if (v.vinculo.conReceta === false) { · <span class="text-saldo">sin receta</span> }
                            </div>
                          } @else {
                            <select class="input min-w-[240px]" (change)="vincular(v, $any($event.target).value)" [attr.aria-label]="'Vincular ' + v.productoTitulo">
                              <option value="">{{ v.sugerida ? "Sugerido: " + v.sugerida.producto + " " + v.sugerida.talla : "Elegir producto del ERP…" }}</option>
                              @if (v.sugerida) {
                                <option [value]="v.sugerida.productoTallaId">{{ v.sugerida.producto }} {{ v.sugerida.talla }} (por SKU)</option>
                              }
                              @for (t of tallasLibres(); track t.productoTallaId) {
                                <option [value]="t.productoTallaId">{{ t.producto }} {{ t.talla }}{{ t.conReceta ? "" : " · sin receta" }}</option>
                              }
                            </select>
                          }
                        </td>
                        <td class="text-right tabular-nums">
                          @if (v.vinculo; as b) {
                            @if (b.saltoStock) {
                              <span class="badge badge-warn">{{ etiquetaSalto[b.saltoStock] }}</span>
                            } @else {
                              {{ b.stockErp }} → {{ b.ultimoStock ?? "—" }}
                            }
                          } @else {
                            —
                          }
                        </td>
                        <td>
                          @if (v.vinculo) {
                            <button type="button" class="btn-action" (click)="desvincular(v)" title="Desvincular" aria-label="Desvincular"><app-icon name="cerrar" [size]="16" /></button>
                          }
                        </td>
                      </tr>
                    } @empty {
                      <tr><td colspan="6" class="py-8 text-center text-muted">Sin variantes en Shopify.</td></tr>
                    }
                  </tbody>
                </table>
              </div>
            </div>
            <p class="mt-3 text-[13px] text-muted">{{ tallasLibres().length }} productos del ERP (por talla) siguen sin vincular.</p>
          } @else if (!error()) {
            <div class="skeleton h-40"></div>
          }
        }

        @case ("webhooks") {
          <div class="mb-4 flex flex-wrap items-center gap-3">
            <button type="button" class="btn-secondary" [disabled]="registrandoWebhooks() || !estado()?.configurado" (click)="registrarWebhooks()">
              {{ registrandoWebhooks() ? "Registrando..." : "Registrar webhooks" }}
            </button>
            <span class="text-[13px] text-muted">Crea en Shopify los que falten (formato JSON). No duplica los que ya están.</span>
          </div>
          @if (panelWebhooks(); as pw) {
            <section class="card mb-5 p-5">
              <h2 class="panel-title mb-3">Los que necesita el ERP</h2>
              <div class="space-y-2">
                @for (w of pw.esperados; track w.topic) {
                  <div class="flex flex-wrap items-center gap-2 rounded-[10px] border border-brand-line p-2">
                    <span class="w-40 font-semibold">{{ w.topic }}</span>
                    <code class="flex-1 break-all text-[13px]">{{ w.uri }}</code>
                    <span [class]="'badge ' + (w.registrado ? 'badge-success' : 'badge-warn')">{{ w.registrado ? "Registrado" : "Falta" }}</span>
                  </div>
                }
              </div>
            </section>
            <div class="table-wrap">
              <div class="table-head">
                <h2 class="table-title">Registrados en Shopify por esta app ({{ pw.existentes.length }})</h2>
              </div>
              <div class="overflow-x-auto">
                <table class="table">
                  <thead>
                    <tr><th>Evento</th><th>Dirección</th><th>Formato</th><th>Del ERP</th><th class="w-10"><span class="sr-only">Acciones</span></th></tr>
                  </thead>
                  <tbody>
                    @for (w of pw.existentes; track w.id) {
                      <tr>
                        <td class="font-semibold">{{ w.topic }}</td>
                        <td class="break-all font-mono text-[13px]">{{ w.uri }}</td>
                        <td>{{ w.format }}</td>
                        <td><span [class]="'badge ' + (w.delErp ? 'badge-success' : 'badge-neutral')">{{ w.delErp ? "Sí" : "Otro destino" }}</span></td>
                        <td>
                          <button type="button" class="btn-action" (click)="borrarWebhook(w)" title="Borrar webhook" aria-label="Borrar webhook"><app-icon name="cerrar" [size]="16" /></button>
                        </td>
                      </tr>
                    } @empty {
                      <tr><td colspan="5" class="py-8 text-center text-muted">Aún no hay webhooks. Pulsa «Registrar webhooks».</td></tr>
                    }
                  </tbody>
                </table>
              </div>
            </div>
          } @else if (!error()) {
            <div class="skeleton h-40"></div>
          }
        }

        @case ("registro") {
          <div class="table-wrap">
            <div class="table-head">
              <h2 class="table-title">Registro de sincronización</h2>
              <app-paginacion [tabla]="tablaRegistro" />
            </div>
            <div class="overflow-x-auto">
              <table class="table">
                <thead>
                  <tr>
                    <th>Cuándo</th>
                    <th>Tipo</th>
                    <th>Qué pasó</th>
                    <th>Resultado</th>
                    <th class="w-28"><span class="sr-only">Acciones</span></th>
                  </tr>
                </thead>
                <tbody>
                  @for (r of tablaRegistro.filas(); track r.id) {
                    <tr>
                      <td class="whitespace-nowrap text-[13px] tabular-nums">{{ fechaHora(r.createdAt) }}</td>
                      <td>{{ tipoRegistro[r.tipo] ?? r.tipo }}</td>
                      <td class="text-[13px]">
                        {{ r.descripcion }}
                        @if (r.solicitud || r.respuesta) {
                          <details class="mt-1 text-[12px] text-muted">
                            <summary class="cursor-pointer">Ver lo enviado y la respuesta</summary>
                            <pre class="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-brand-soft p-2">{{ json(r) }}</pre>
                          </details>
                        }
                      </td>
                      <td>
                        <span [class]="'badge ' + (r.ok ? 'badge-success' : 'badge-warn')">{{ r.ok ? "Bien" : "Error" }}</span>
                        @if (r.error) {
                          <div class="mt-1 text-[12px] text-saldo">{{ r.error }}</div>
                        }
                      </td>
                      <td>
                        @if (!r.ok && r.referencia) {
                          <button type="button" class="btn-secondary" (click)="reintentarRegistro(r)">Reintentar</button>
                        }
                      </td>
                    </tr>
                  } @empty {
                    <tr><td colspan="5" class="py-8 text-center text-muted">Sin movimientos todavía.</td></tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        }

        @case ("envio") {
          <section class="card mb-5 p-5">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0 flex-1">
                <h2 class="panel-title mb-1">Envío calculado en el checkout</h2>
                <p class="text-[13px] text-muted">Shopify le pregunta al ERP cuánto cobrar de envío según el distrito (tarifario de Distritos, columna Moto). A provincia solo se ofrece la agencia Shalom si nada del carrito es perecible.</p>
              </div>
              <button type="button" class="btn-secondary" [disabled]="registrandoEnvio()" (click)="registrarEnvio()">
                {{ registrandoEnvio() ? "Registrando..." : panelEnvio()?.carrier ? "Actualizar en Shopify" : "Registrar cálculo de envío" }}
              </button>
            </div>
            @if (panelEnvio(); as pe) {
              <dl class="mt-4 grid max-w-[720px] grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[14px]">
                <dt class="text-muted">Estado</dt>
                <dd>
                  @if (pe.carrier; as c) {
                    <span [class]="'badge ' + (c.active ? 'badge-success' : 'badge-warn')">{{ c.active ? "Activo" : "Inactivo" }}</span>
                    <span class="ml-2">{{ c.formattedName || c.name }}</span>
                  } @else {
                    <span class="badge badge-warn">No registrado</span>
                  }
                </dd>
                <dt class="text-muted">URL que llama Shopify</dt>
                <dd class="flex items-center gap-2">
                  <code class="break-all text-[13px]">{{ pe.callbackUrl }}</code>
                  <button type="button" class="btn-action" (click)="copiar(pe.callbackUrl)" title="Copiar" aria-label="Copiar URL"><app-icon name="copiar" [size]="16" /></button>
                </dd>
                @if (pe.carrier && pe.carrier.callbackUrl !== pe.callbackUrl) {
                  <dt class="text-muted">En Shopify apunta a</dt>
                  <dd class="break-all text-saldo">{{ pe.carrier.callbackUrl }} (pulsa «Actualizar en Shopify»)</dd>
                }
                @if (pe.otros.length) {
                  <dt class="text-muted">Otros servicios</dt>
                  <dd>{{ nombresCarriers(pe.otros) }}</dd>
                }
              </dl>
            } @else {
              <p class="mt-4 text-muted">Consultando Shopify...</p>
            }
            @if (errorEnvio(); as err) {
              <div class="mt-4 rounded-[10px] border-l-4 border-l-[#B3261E] bg-brand-soft p-3" role="alert">
                <div class="font-semibold">Shopify respondió:</div>
                <pre class="mt-1 whitespace-pre-wrap text-[13px] text-error">{{ err }}</pre>
                <p class="mt-2 text-[13px] text-muted">Si dice que faltan permisos, agrega <code>read_shipping</code> y <code>write_shipping</code> en el Dev Dashboard y vuelve a instalar la app. Si dice que la tienda no tiene tarifas calculadas («carrier calculated shipping»), hay que activarlas en el plan de Shopify.</p>
              </div>
            }
          </section>

          <section class="card p-5">
            <h2 class="panel-title mb-3">Reglas del envío</h2>
            <label class="mb-3 block max-w-[560px]">
              <span class="field-label">Tipos de producto perecibles (no van a provincia)</span>
              <input type="text" class="input" [value]="reglasEnvio().tipos" (input)="cambiarReglaEnvio('tipos', $any($event.target).value)" placeholder="Ramo, Buchón, Arreglo, Box de regalo" />
              <span class="mt-1 block text-[12px] text-muted">Separados por coma. Se comparan con el «Tipo de producto» de Shopify; si un producto no tiene tipo, se busca en su nombre.</span>
            </label>
            <div class="mb-3 flex flex-wrap gap-4">
              <label class="block w-[220px]">
                <span class="field-label">Envío gratis en Lima desde (S/)</span>
                <input type="number" min="0" step="0.1" class="input" [value]="reglasEnvio().gratis" (input)="cambiarReglaEnvio('gratis', $any($event.target).value)" placeholder="Vacío: nunca" />
              </label>
              <label class="block w-[220px]">
                <span class="field-label">Agencia Shalom (S/)</span>
                <input type="number" min="0" step="0.1" class="input" [value]="reglasEnvio().shalom" (input)="cambiarReglaEnvio('shalom', $any($event.target).value)" />
              </label>
            </div>
            <label class="mb-3 flex items-start gap-3">
              <input type="checkbox" class="mt-0.5 h-5 w-5 accent-[#C2185B]" [checked]="reglasEnvio().fuera" (change)="cambiarReglaEnvio('fuera', $any($event.target).checked)" />
              <span><span class="font-semibold">Lima fuera del tarifario: ofrecer «Fuera de cobertura – coordina por WhatsApp» (S/ 0)</span><span class="block text-[13px] text-muted">Apagado: si el distrito no está en el tarifario, Shopify no muestra envío y no deja pagar.</span></span>
            </label>
            <button type="button" class="btn-secondary" [disabled]="guardando()" (click)="guardarReglasEnvio()">{{ guardando() ? "Guardando..." : "Guardar reglas" }}</button>
          </section>
        }

        @case ("ajustes") {
          @if (estado(); as s) {
            <section class="card mb-5 p-5">
              <h2 class="panel-title mb-3">Qué se envía a Shopify</h2>
              <label class="mb-3 flex items-start gap-3">
                <input type="checkbox" class="mt-0.5 h-5 w-5 accent-[#C2185B]" [checked]="ajustes().sincronizarStock" (change)="cambiarAjuste('sincronizarStock', $any($event.target).checked)" />
                <span><span class="font-semibold">Publicar stock en Shopify</span><span class="block text-[13px] text-muted">Apagado: nada se agota en la tienda. Encendido: publica cuántos ramos se pueden armar con lo disponible (stock − reservado), con tope. Los productos sin receta o con insumos sin cargar nunca se tocan.</span></span>
              </label>
              <label class="mb-3 flex items-start gap-3">
                <input type="checkbox" class="mt-0.5 h-5 w-5 accent-[#C2185B]" [checked]="ajustes().sincronizarPrecios" (change)="cambiarAjuste('sincronizarPrecios', $any($event.target).checked)" />
                <span><span class="font-semibold">Precios</span><span class="block text-[13px] text-muted">Al cambiar el precio de un producto vinculado en el ERP, cambia el de su variante en Shopify. Nunca toca títulos, fotos ni descripciones.</span></span>
              </label>
              <label class="block max-w-[220px]">
                <span class="field-label">Tope de unidades publicadas</span>
                <input type="number" min="1" max="1000" class="input" [value]="ajustes().topeStock" (input)="cambiarAjuste('topeStock', +$any($event.target).value)" />
              </label>
              <button type="button" class="btn-secondary mt-4" [disabled]="guardando()" (click)="guardarAjustes()">{{ guardando() ? "Guardando..." : "Guardar ajustes" }}</button>
            </section>

            <section class="card p-5">
              <h2 class="panel-title mb-1">Webhooks para registrar en Shopify</h2>
              <p class="mb-3 text-[13px] text-muted">Formato JSON. Shopify los firma con el secreto de la app (SHOPIFY_API_SECRET).</p>
              <div class="space-y-2">
                @for (w of webhooks; track w.ruta) {
                  <div class="flex flex-wrap items-center gap-2 rounded-[10px] border border-brand-line p-2">
                    <span class="w-36 font-semibold">{{ w.topic }}</span>
                    <code class="flex-1 break-all text-[13px]">{{ origen }}/api/webhooks/shopify/{{ w.ruta }}</code>
                    <button type="button" class="btn-action" (click)="copiar(origen + '/api/webhooks/shopify/' + w.ruta)" title="Copiar" aria-label="Copiar URL"><app-icon name="copiar" [size]="16" /></button>
                  </div>
                }
              </div>
              @if (!s.configurado) {
                <p class="mt-3 text-[13px] text-saldo">Faltan variables en Railway: SHOPIFY_SHOP, SHOPIFY_ADMIN_TOKEN, SHOPIFY_API_SECRET y SHOPIFY_LOCATION_ID.</p>
              }
            </section>
          }
        }
      }
    </div>

    @if (previa(); as pv) {
      <div class="modal-fondo" (click)="$event.target === $event.currentTarget && previa.set(null)">
        <div class="modal max-w-[720px]" role="dialog" aria-modal="true" aria-labelledby="previa-titulo">
          <div class="modal-cabecera items-center">
            <h2 id="previa-titulo" class="text-[22px] font-bold text-brand-darker">
              @switch (pv.tipo) {
                @case ("nombre") { Auto-vincular por nombre }
                @case ("skus") { Escribir SKU del ERP en Shopify }
                @case ("sync") { Sincronizar ahora }
              }
            </h2>
            <button type="button" class="flex h-11 w-11 items-center justify-center rounded-[10px] hover:bg-brand-soft" (click)="previa.set(null)" aria-label="Cerrar" title="Cerrar"><app-icon name="cerrar" [size]="20" /></button>
          </div>
          <div class="modal-cuerpo max-h-[60vh] overflow-y-auto">
            @switch (pv.tipo) {
              @case ("nombre") {
                @let d = pv.datos;
                <p class="mb-2 text-[14px]"><span class="font-semibold">{{ d.pares.length }}</span> parejas propuestas · <span class="font-semibold">{{ d.sinPareja.length }}</span> sin pareja. No se guarda nada hasta confirmar.</p>
                @if (d.pares.length) {
                  <h3 class="mb-1 mt-3 font-semibold">Se vincularán</h3>
                  <ul class="space-y-0.5 text-[13px]">
                    @for (x of d.pares; track x.variantId) {
                      <li>{{ x.variante }} → <span class="font-semibold">{{ x.erp }}</span></li>
                    }
                  </ul>
                }
                @if (d.sinPareja.length) {
                  <h3 class="mb-1 mt-3 font-semibold">No se encontró pareja</h3>
                  <ul class="space-y-0.5 text-[13px]">
                    @for (x of d.sinPareja; track x.variantId) {
                      <li>{{ x.variante }} <span class="text-muted">— {{ x.motivo }}</span></li>
                    }
                  </ul>
                }
              }
              @case ("skus") {
                @let d = pv.datos;
                <p class="mb-2 text-[14px]">Solo se escribe el SKU: no cambia títulos, precios, fotos ni descripciones. <span class="font-semibold">{{ d.cambios.length }}</span> variantes · <span class="font-semibold">{{ d.sinSku.length }}</span> sin SKU del ERP.</p>
                @if (d.cambios.length) {
                  <h3 class="mb-1 mt-3 font-semibold">Se escribirá</h3>
                  <ul class="space-y-0.5 text-[13px]">
                    @for (x of d.cambios; track x.vinculoId) {
                      <li>{{ x.variante }} → <span class="font-mono font-semibold">{{ x.sku }}</span></li>
                    }
                  </ul>
                }
                @if (d.sinSku.length) {
                  <h3 class="mb-1 mt-3 font-semibold">No se tocan</h3>
                  <ul class="space-y-0.5 text-[13px]">
                    @for (x of d.sinSku; track x.vinculoId) {
                      <li>{{ x.variante }} <span class="text-muted">— {{ x.motivo }}</span></li>
                    }
                  </ul>
                }
              }
              @case ("sync") {
                @let d = pv.datos;
                @if (!d.publicarStock) {
                  <p class="mb-3 rounded-[10px] bg-brand-soft p-3 text-[14px]">«Publicar stock en Shopify» está <span class="font-semibold">apagado</span> (Ajustes): no se enviará stock. {{ d.sincronizarPrecios ? "Solo se enviarán los precios que cambiaron." : "Los precios también están apagados: no se enviará nada." }}</p>
                  <p class="mb-2 text-[13px] text-muted">Esto es lo que se publicaría al encenderlo:</p>
                }
                <div class="grid gap-3 sm:grid-cols-4">
                  <div class="kpi"><div><div class="kpi-label">Quedarían en 0</div><div class="kpi-value" [class.text-error]="d.enCero.length > 0">{{ d.enCero.length }}</div></div></div>
                  <div class="kpi"><div><div class="kpi-label">Cambian</div><div class="kpi-value">{{ d.cambian }}</div></div></div>
                  <div class="kpi"><div><div class="kpi-label">Sin cambio</div><div class="kpi-value">{{ d.sinCambio }}</div></div></div>
                  <div class="kpi"><div><div class="kpi-label">Se saltan</div><div class="kpi-value">{{ d.saltadas.length }}</div></div></div>
                </div>
                <p class="mt-2 text-[13px] text-muted">{{ d.total }} variantes vinculadas · tope {{ d.tope }} unidades.</p>
                @if (d.enCero.length) {
                  <h3 class="mb-1 mt-3 font-semibold">Quedarían agotadas en la tienda</h3>
                  <ul class="space-y-0.5 text-[13px]">
                    @for (t of d.enCero; track $index) {
                      <li>{{ t }}</li>
                    }
                  </ul>
                }
                @if (d.saltadas.length) {
                  <h3 class="mb-1 mt-3 font-semibold">Se saltan (no se toca su stock en Shopify)</h3>
                  <ul class="space-y-0.5 text-[13px]">
                    @for (x of d.saltadas; track $index) {
                      <li>{{ x.titulo }} <span class="badge badge-warn ml-1.5">{{ etiquetaSalto[x.motivo] }}</span></li>
                    }
                  </ul>
                }
              }
            }
          </div>
          <div class="modal-pie">
            <button type="button" class="btn-secondary" (click)="previa.set(null)">Cancelar</button>
            @switch (pv.tipo) {
              @case ("nombre") {
                <button type="button" class="btn-primary" [disabled]="guardando() || !pv.datos.pares.length" (click)="confirmarPorNombre(pv.datos)">{{ guardando() ? "Guardando..." : "Vincular " + pv.datos.pares.length }}</button>
              }
              @case ("skus") {
                <button type="button" class="btn-primary" [disabled]="guardando() || !pv.datos.cambios.length" (click)="confirmarSkus(pv.datos)">{{ guardando() ? "Escribiendo..." : "Escribir " + pv.datos.cambios.length + " SKU" }}</button>
              }
              @case ("sync") {
                <button type="button" class="btn-primary" [disabled]="sincronizando() || (!pv.datos.publicarStock && !pv.datos.sincronizarPrecios)" (click)="sincronizar()">{{ sincronizando() ? "Sincronizando..." : "Confirmar y sincronizar" }}</button>
              }
            }
          </div>
        </div>
      </div>
    }

    @if (reintento(); as p) {
      <div class="modal-fondo" (click)="$event.target === $event.currentTarget && reintento.set(null)">
        <div class="modal max-w-[560px]" role="dialog" aria-modal="true" aria-labelledby="reintento-titulo">
          <div class="modal-cabecera items-center">
            <h2 id="reintento-titulo" class="text-[22px] font-bold text-brand-darker">Reintentar {{ p.nombre }}</h2>
            <button type="button" class="flex h-11 w-11 items-center justify-center rounded-[10px] hover:bg-brand-soft" (click)="reintento.set(null)" aria-label="Cerrar" title="Cerrar"><app-icon name="cerrar" [size]="20" /></button>
          </div>
          <div class="modal-cuerpo">
            <ul class="mb-4 list-disc pl-5 text-[14px] text-saldo">
              @for (m of p.motivos; track $index) {
                <li>{{ m }}</li>
              }
            </ul>
            <p class="mb-3 text-[13px] text-muted">Si faltaba vincular un SKU, vincúlalo primero. Completa aquí lo que no llegó de la tienda (vacío: se usa lo del pedido).</p>
            <div class="grid gap-3 sm:grid-cols-2">
              <label class="block">
                <span class="field-label">Fecha de entrega</span>
                <input type="date" class="input" [value]="ajuste.fechaEntrega ?? ''" (input)="ajuste.fechaEntrega = $any($event.target).value || undefined" />
              </label>
              <label class="block">
                <span class="field-label">Horario</span>
                <input class="input" placeholder="Tarde (2 pm – 4 pm)" [value]="ajuste.horario ?? ''" (input)="ajuste.horario = $any($event.target).value || undefined" />
              </label>
              <label class="block sm:col-span-2">
                <span class="field-label">Distrito</span>
                <select class="input" (change)="ajuste.distritoId = $any($event.target).value || undefined">
                  <option value="">El del pedido</option>
                  @for (d of distritos(); track d.id) {
                    <option [value]="d.id">{{ d.nombre }}</option>
                  }
                </select>
              </label>
            </div>
            @if (errorReintento()) {
              <p class="mt-3 text-[14px] font-semibold text-error" role="alert">{{ errorReintento() }}</p>
            }
          </div>
          <div class="modal-pie">
            <button type="button" class="btn-secondary" (click)="reintento.set(null)">Cancelar</button>
            <button type="button" class="btn-primary" [disabled]="guardando()" (click)="reintentar(p)">{{ guardando() ? "Creando..." : "Crear en el ERP" }}</button>
          </div>
        </div>
      </div>
    }
  `,
})
export class IntegracionesComponent {
  private readonly api = inject(ShopifyService);
  private readonly distritosApi = inject(DistritosService);
  private readonly avisos = inject(AvisosService);
  private readonly dialogo = inject(DialogoService);

  readonly soles = soles;
  readonly fecha = fecha;
  readonly etiquetaEstado = ESTADO_PEDIDO_SHOPIFY_ETIQUETA;
  readonly etiquetaSalto = MOTIVO_SALTO_STOCK_ETIQUETA;
  readonly previa = signal<
    | { tipo: "nombre"; datos: PropuestaPorNombre }
    | { tipo: "skus"; datos: PropuestaSkus }
    | { tipo: "sync"; datos: ResumenSincronizacion }
    | null
  >(null);
  readonly claseEstado = CLASE_ESTADO;
  readonly origen = window.location.origin;
  readonly webhooks = Object.entries(WEBHOOKS_SHOPIFY).map(([ruta, topic]) => ({ ruta, topic }));
  readonly tipoRegistro: Partial<Record<string, string>> = { inventario: "Stock", precio: "Precio", pedido: "Pedido", productos: "Vínculos", webhook: "Webhook", conexion: "Conexión", sku: "SKU", tarifas: "Envío (checkout)", envio: "Envío" };

  readonly pestana = signal<Pestana>("pedidos");
  readonly estado = signal<EstadoShopify | null>(null);
  readonly pedidos = signal<PedidoShopifyFila[]>([]);
  readonly registro = signal<RegistroShopify[]>([]);
  readonly panel = signal<PanelVinculos | null>(null);
  readonly distritos = signal<Distrito[]>([]);
  readonly sinCalzar = signal<{ id: string; sku: string | null; titulo: string }[]>([]);
  readonly ajustes = signal({ sincronizarStock: false, sincronizarPrecios: false, topeStock: 20 });
  readonly error = signal<string | null>(null);
  readonly sincronizando = signal(false);
  readonly vinculando = signal(false);
  readonly guardando = signal(false);
  readonly reintento = signal<PedidoShopifyFila | null>(null);
  readonly errorReintento = signal<string | null>(null);
  readonly busquedaVariantes = signal("");
  readonly conexion = signal<ConexionShopify | null>(null);
  readonly panelWebhooks = signal<PanelWebhooks | null>(null);
  readonly registrandoWebhooks = signal(false);
  readonly probando = signal(false);
  readonly panelEnvio = signal<PanelEnvio | null>(null);
  readonly errorEnvio = signal<string | null>(null);
  readonly registrandoEnvio = signal(false);
  readonly reglasEnvio = signal({ tipos: "", gratis: "", shalom: "5", fuera: false });
  ajuste: { fechaEntrega?: string; horario?: string; distritoId?: string } = {};

  readonly enRevision = computed(() => this.pedidos().filter((p) => p.estado === "requiere_revision" || p.estado === "error").length);
  readonly fallidos = computed(() => this.registro().filter((r) => !r.ok && !r.reintentadoAt).length);
  readonly tallasLibres = computed(() => (this.panel()?.tallas ?? []).filter((t) => !t.vinculada && t.activo));

  readonly tablaPedidos = new Tabla(() => this.pedidos(), {
    id: (p) => p.id,
    porPagina: 20,
    nombreCsv: "pedidos-shopify",
    titulo: "Pedidos de Shopify",
    placeholderBusqueda: "Buscar por pedido, cliente o teléfono",
    csv: (p) => ({
      pedido: p.nombre,
      erp: p.codigo ?? "",
      cliente: p.clienteNombre,
      telefono: p.telefono ?? "",
      total: p.total,
      estado: this.etiquetaEstado[p.estado],
      motivos: p.motivos.join(" · "),
    }),
  });

  private readonly variantesVisibles = computed(() => {
    const q = this.busquedaVariantes();
    return (this.panel()?.variantes ?? []).filter((v) => coincideBusqueda(q, v.productoTitulo, v.titulo, v.sku, v.vinculo?.producto));
  });
  readonly tablaVariantes = new Tabla(() => this.variantesVisibles(), { id: (v) => v.id, porPagina: 25 });

  readonly tablaRegistro = new Tabla(() => this.registro(), {
    id: (r) => r.id,
    porPagina: 25,
    nombreCsv: "registro-shopify",
    titulo: "Registro de sincronización con Shopify",
    csv: (r) => ({ fecha: this.fechaHora(r.createdAt), tipo: r.tipo, descripcion: r.descripcion, ok: r.ok ? "Bien" : "Error", error: r.error ?? "" }),
  });

  constructor() {
    void this.cargar();
    void this.probarConexion();
    void this.distritosApi.list().then((d) => this.distritos.set(d.filter((x) => x.activo)));
  }

  async cargar(): Promise<void> {
    try {
      const [estado, pedidos, registro] = await Promise.all([this.api.estado(), this.api.pedidos(), this.api.registro()]);
      this.estado.set(estado);
      this.ajustes.set({ sincronizarStock: estado.config.sincronizarStock, sincronizarPrecios: estado.config.sincronizarPrecios, topeStock: estado.config.topeStock });
      this.reglasEnvio.set({
        tipos: (estado.config.tiposPerecibles ?? []).join(", "),
        gratis: estado.config.envioGratisDesde === null ? "" : String(Number(estado.config.envioGratisDesde)),
        shalom: String(Number(estado.config.tarifaShalom ?? 5)),
        fuera: !!estado.config.tarifaFueraCobertura,
      });
      this.pedidos.set(pedidos);
      this.registro.set(registro);
      this.error.set(null);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo cargar la integración"));
    }
  }

  async probarConexion(): Promise<void> {
    try {
      this.conexion.set(await this.api.conexion());
    } catch (err) {
      this.conexion.set({ token: false, tienda: null, dominio: null, ubicacion: null, ubicacionActiva: false, error: mensajeError(err, "No se pudo probar"), secreto: { variable: "SHOPIFY_API_SECRET", existe: false, longitud: 0, empiezaShpss: false, ultimos4: null, comillasEspaciosOIgual: false, igualAlClientId: false } });
    }
  }

  async reprobar(): Promise<void> {
    this.probando.set(true);
    this.conexion.set(null);
    await this.probarConexion();
    this.probando.set(false);
    if (this.pestana() === "registro") await this.cargar();
  }

  async abrirWebhooks(): Promise<void> {
    this.pestana.set("webhooks");
    try {
      this.panelWebhooks.set(await this.api.webhooks());
      this.error.set(null);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudieron leer los webhooks de Shopify"));
    }
  }

  async registrarWebhooks(): Promise<void> {
    this.registrandoWebhooks.set(true);
    try {
      const r = await this.api.registrarWebhooks();
      this.panelWebhooks.set(r);
      if (r.errores.length) this.avisos.error(`Shopify rechazó: ${r.errores.join(" · ")}`);
      else this.avisos.exito(r.creados.length ? `Webhooks registrados: ${r.creados.join(", ")}` : "Los webhooks ya estaban registrados");
      await this.cargar();
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudieron registrar los webhooks"));
    } finally {
      this.registrandoWebhooks.set(false);
    }
  }

  async borrarWebhook(w: PanelWebhooks["existentes"][number]): Promise<void> {
    const ok = await this.dialogo.confirmar({
      titulo: `¿Borrar el webhook ${w.topic}?`,
      detalle: w.delErp ? "Es uno de los que usa el ERP: dejarán de llegar esos pedidos hasta registrarlo de nuevo." : `Apunta a ${w.uri}.`,
      aceptar: "Borrar",
      peligro: true,
    });
    if (!ok) return;
    try {
      this.panelWebhooks.set(await this.api.borrarWebhook(w.id));
      this.avisos.exito("Webhook borrado");
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo borrar el webhook"));
    }
  }

  async abrirVincular(): Promise<void> {
    this.pestana.set("vincular");
    if (!this.panel()) await this.cargarPanel();
  }

  private async cargarPanel(): Promise<void> {
    try {
      this.panel.set(await this.api.vinculos());
      this.error.set(null);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudieron leer los productos de Shopify"));
    }
  }

  fechaHora(iso: string): string {
    return new Date(iso).toLocaleString("es-PE", { timeZone: "America/Lima", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  }

  json(r: RegistroShopify): string {
    return JSON.stringify({ enviado: r.solicitud, respuesta: r.respuesta }, null, 2);
  }

  etiquetaPago(e: string | null): string {
    const m: Record<string, string> = { paid: "Pagado", pending: "Pago pendiente", partially_paid: "Pago parcial", refunded: "Reembolsado", voided: "Anulado", authorized: "Autorizado" };
    return e ? (m[e] ?? e) : "";
  }

  /** Resumen antes de sincronizar: cuántas quedan en 0, cambian o se saltan. */
  async abrirResumen(): Promise<void> {
    this.sincronizando.set(true);
    try {
      this.previa.set({ tipo: "sync", datos: await this.api.resumenSincronizacion() });
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo preparar el resumen"));
    } finally {
      this.sincronizando.set(false);
    }
  }

  async abrirPorNombre(): Promise<void> {
    this.vinculando.set(true);
    try {
      this.previa.set({ tipo: "nombre", datos: await this.api.propuestaPorNombre() });
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo preparar la vista previa"));
    } finally {
      this.vinculando.set(false);
    }
  }

  async confirmarPorNombre(d: PropuestaPorNombre): Promise<void> {
    this.guardando.set(true);
    try {
      const r = await this.api.confirmarPorNombre(d.pares.map((x) => ({ variantId: x.variantId, productoTallaId: x.productoTallaId })));
      if (r.errores.length) this.avisos.error(`${r.vinculadas.length} vinculados; con error: ${r.errores.join(" · ")}`);
      else this.avisos.exito(`${r.vinculadas.length} vinculados por nombre`);
      this.previa.set(null);
      await Promise.all([this.cargarPanel(), this.cargar()]);
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo vincular"));
    } finally {
      this.guardando.set(false);
    }
  }

  async abrirSkus(): Promise<void> {
    this.vinculando.set(true);
    try {
      this.previa.set({ tipo: "skus", datos: await this.api.propuestaSkus() });
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo preparar la vista previa"));
    } finally {
      this.vinculando.set(false);
    }
  }

  async confirmarSkus(d: PropuestaSkus): Promise<void> {
    this.guardando.set(true);
    try {
      const r = await this.api.escribirSkus(d.cambios.map((x) => x.vinculoId));
      if (r.errores.length) this.avisos.error(`${r.escritos.length} SKU escritos; con error: ${r.errores.join(" · ")}`);
      else this.avisos.exito(`${r.escritos.length} SKU escritos en Shopify`);
      this.previa.set(null);
      await Promise.all([this.cargarPanel(), this.cargar()]);
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudieron escribir los SKU"));
    } finally {
      this.guardando.set(false);
    }
  }

  async sincronizar(): Promise<void> {
    this.sincronizando.set(true);
    try {
      const r = await this.api.sincronizar();
      this.previa.set(null);
      this.avisos.exito(`Enviado a Shopify: ${r.stock} stock, ${r.precios} precios`);
      await this.cargar();
      if (this.panel()) await this.cargarPanel();
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo sincronizar"));
    } finally {
      this.sincronizando.set(false);
    }
  }

  async autoVincular(): Promise<void> {
    this.vinculando.set(true);
    try {
      const r = await this.api.autoVincular();
      this.sinCalzar.set(r.sinCalzar);
      this.avisos.exito(`${r.vinculadas.length} vinculados por SKU; ${r.sinCalzar.length} sin calzar`);
      await Promise.all([this.cargarPanel(), this.cargar()]);
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo auto-vincular"));
    } finally {
      this.vinculando.set(false);
    }
  }

  async vincular(v: VarianteShopifyPanel, productoTallaId: string): Promise<void> {
    if (!productoTallaId) return;
    try {
      await this.api.vincular(productoTallaId, v.id);
      this.avisos.exito(`${v.productoTitulo} vinculado`);
      await Promise.all([this.cargarPanel(), this.cargar()]);
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo vincular"));
    }
  }

  async desvincular(v: VarianteShopifyPanel): Promise<void> {
    if (!v.vinculo) return;
    const ok = await this.dialogo.confirmar({
      titulo: `¿Desvincular ${v.productoTitulo} · ${v.titulo}?`,
      detalle: "El ERP deja de publicar su stock y sus pedidos quedarán en revisión hasta vincularlo de nuevo.",
      aceptar: "Desvincular",
      peligro: true,
    });
    if (!ok) return;
    try {
      await this.api.desvincular(v.vinculo.id);
      this.avisos.exito("Desvinculado");
      await Promise.all([this.cargarPanel(), this.cargar()]);
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo desvincular"));
    }
  }

  abrirReintento(p: PedidoShopifyFila): void {
    this.ajuste = {};
    this.errorReintento.set(null);
    this.reintento.set(p);
  }

  async reintentar(p: PedidoShopifyFila): Promise<void> {
    this.guardando.set(true);
    this.errorReintento.set(null);
    try {
      const r = await this.api.reintentarPedido(p.id, this.ajuste);
      if (r.estado === "creado") {
        this.avisos.exito(`${p.nombre} creado en el ERP`);
        this.reintento.set(null);
      } else {
        this.errorReintento.set(`Sigue pendiente: ${r.motivos.join(" · ")}`);
      }
      await this.cargar();
    } catch (err) {
      this.errorReintento.set(mensajeError(err, "No se pudo reintentar"));
    } finally {
      this.guardando.set(false);
    }
  }

  async reintentarRegistro(r: RegistroShopify): Promise<void> {
    try {
      await this.api.reintentarRegistro(r.id);
      this.avisos.exito("Reintentado");
      await this.cargar();
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo reintentar"));
    }
  }

  cambiarAjuste<K extends "sincronizarStock" | "sincronizarPrecios" | "topeStock">(k: K, v: { sincronizarStock: boolean; sincronizarPrecios: boolean; topeStock: number }[K]): void {
    this.ajustes.update((a) => ({ ...a, [k]: v }));
  }

  async guardarAjustes(): Promise<void> {
    const a = this.ajustes();
    if (a.sincronizarStock && !this.estado()?.config.sincronizarStock) {
      const r = await this.api.resumenSincronizacion();
      const ok = await this.dialogo.confirmar({
        titulo: "¿Publicar el stock del ERP en Shopify?",
        detalle: `Desde ahora la tienda muestra cuántos se pueden armar: ${r.enCero.length} quedarían agotados, ${r.cambian} cambian y ${r.saltadas.length} se saltan (sin receta o insumos sin cargar).`,
        aceptar: "Publicar stock",
      });
      if (!ok) return;
    }
    if (a.sincronizarPrecios && !this.estado()?.config.sincronizarPrecios) {
      const ok = await this.dialogo.confirmar({
        titulo: "¿Enviar los precios del ERP a Shopify?",
        detalle: "Desde ahora, cada cambio de precio de un producto vinculado cambia el precio en la tienda.",
        aceptar: "Activar",
      });
      if (!ok) return;
    }
    this.guardando.set(true);
    try {
      await this.api.guardarConfig(a);
      this.avisos.exito("Ajustes de Shopify guardados");
      await this.cargar();
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudieron guardar los ajustes"));
    } finally {
      this.guardando.set(false);
    }
  }

  async abrirEnvio(): Promise<void> {
    this.pestana.set("envio");
    try {
      const p = await this.api.panelEnvio();
      this.panelEnvio.set(p);
      this.errorEnvio.set(p.error);
    } catch (err) {
      this.errorEnvio.set(mensajeError(err, "No se pudo consultar Shopify"));
    }
  }

  nombresCarriers(lista: CarrierShopify[]): string {
    return lista.map((c) => `${c.formattedName || c.name}${c.active ? "" : " (inactivo)"}`).join(", ");
  }

  async registrarEnvio(): Promise<void> {
    const ok = await this.dialogo.confirmar({
      titulo: this.panelEnvio()?.carrier ? "¿Actualizar el cálculo de envío en Shopify?" : "¿Registrar el cálculo de envío en Shopify?",
      detalle: "Desde ahora el checkout de la tienda pedirá al ERP las tarifas de envío por distrito (y la agencia Shalom para provincia).",
      aceptar: "Registrar",
    });
    if (!ok) return;
    this.registrandoEnvio.set(true);
    try {
      const r = await this.api.registrarEnvio();
      this.panelEnvio.set(r);
      this.errorEnvio.set(r.ok ? null : r.error);
      if (r.ok) this.avisos.exito("Cálculo de envío registrado en Shopify");
      else this.avisos.error("Shopify no aceptó el cálculo de envío");
      await this.cargar();
    } catch (err) {
      this.errorEnvio.set(mensajeError(err, "No se pudo registrar"));
    } finally {
      this.registrandoEnvio.set(false);
    }
  }

  cambiarReglaEnvio<K extends "tipos" | "gratis" | "shalom" | "fuera">(k: K, v: { tipos: string; gratis: string; shalom: string; fuera: boolean }[K]): void {
    this.reglasEnvio.update((r) => ({ ...r, [k]: v }));
  }

  async guardarReglasEnvio(): Promise<void> {
    const c = this.estado()?.config;
    if (!c) return;
    const r = this.reglasEnvio();
    const gratis = r.gratis.trim() === "" ? null : Number(r.gratis);
    const shalom = Number(r.shalom);
    if ((gratis !== null && !(gratis >= 0)) || !(shalom >= 0)) {
      this.avisos.error("Revisa los montos: deben ser números de 0 o más");
      return;
    }
    this.guardando.set(true);
    try {
      // Los interruptores de stock y precios se mandan como están guardados (no los de la otra pestaña).
      await this.api.guardarConfig({
        sincronizarStock: c.sincronizarStock,
        sincronizarPrecios: c.sincronizarPrecios,
        topeStock: c.topeStock,
        tiposPerecibles: r.tipos.split(",").map((t) => t.trim()).filter(Boolean),
        envioGratisDesde: gratis,
        tarifaShalom: shalom,
        tarifaFueraCobertura: r.fuera,
      });
      this.avisos.exito("Reglas de envío guardadas");
      await this.cargar();
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudieron guardar las reglas"));
    } finally {
      this.guardando.set(false);
    }
  }

  async copiar(texto: string): Promise<void> {
    await navigator.clipboard.writeText(texto);
    this.avisos.exito("URL copiada");
  }
}
