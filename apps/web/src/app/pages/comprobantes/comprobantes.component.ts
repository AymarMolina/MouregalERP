import { Component, OnInit, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import {
  ESTADO_COMPROBANTE,
  ETIQUETA_ESTADO_COMPROBANTE,
  ETIQUETA_TIPO_COMPROBANTE,
  type EstadoComprobante,
} from "@erp/shared";
import {
  FacturacionService,
  claseEstadoComprobante,
  type Comprobante,
} from "../../core/facturacion/facturacion.service";
import { mensajeError } from "../../core/http/errores";
import { diasDesdeHoy, fecha, hoyLima, soles } from "../../core/util/formato";
import { IconComponent } from "../../shared/icon/icon.component";
import { RowMenuComponent } from "../../shared/tabla/row-menu.component";
import { Tabla } from "../../shared/tabla/tabla";
import { TABLA_CONTROLES } from "../../shared/tabla/tabla-controles.component";

/** Boletas, facturas y notas de crédito emitidas (Nubefact), con filtros y Excel. */
@Component({
  selector: "app-comprobantes",
  imports: [RouterLink, IconComponent, RowMenuComponent, ...TABLA_CONTROLES],
  template: `
    <div class="px-4 pb-14 pt-6 sm:px-10">
      <div class="page-header">
        <div>
          <h1 class="page-title">Comprobantes</h1>
          <p class="page-subtitle">
            Boletas, facturas y notas de crédito enviadas a SUNAT por Nubefact.
            @if (modo() === "demo") {
              <span class="badge badge-warn ml-1">Modo demo: no van a SUNAT</span>
            }
          </p>
        </div>
      </div>

      <div class="mb-4 flex flex-wrap items-end gap-3">
        <label class="block">
          <span class="field-label">Desde</span>
          <input type="date" class="input w-auto" [value]="desde()" (change)="desde.set($any($event.target).value); cargar()" />
        </label>
        <label class="block">
          <span class="field-label">Hasta</span>
          <input type="date" class="input w-auto" [value]="hasta()" (change)="hasta.set($any($event.target).value); cargar()" />
        </label>
        <label class="block">
          <span class="field-label">Tipo</span>
          <select class="input w-auto" [value]="tipo()" (change)="tipo.set($any($event.target).value); cargar()">
            <option value="">Todos</option>
            <option value="boleta">Boletas</option>
            <option value="factura">Facturas</option>
            <option value="nota_credito">Notas de crédito</option>
          </select>
        </label>
      </div>

      @if (error()) {
        <p class="mb-4 rounded-[10px] bg-[#FBE4E2] px-3.5 py-2.5 text-[14px] text-[#9B1C15]" role="alert">{{ error() }}</p>
      }

      <section class="table-wrap">
        <nav class="tabs" aria-label="Filtrar por estado">
          <button type="button" class="tab" [class.tab-active]="estado() === null" (click)="estado.set(null)">Todos <span class="tab-count">{{ todos().length }}</span></button>
          @for (e of estadosLista; track e) {
            <button type="button" class="tab" [class.tab-active]="estado() === e" (click)="estado.set(e)">{{ etiquetaEstado[e] }} <span class="tab-count">{{ conteo(e) }}</span></button>
          }
        </nav>
        <div class="table-head">
          @if (cargando()) {
            <div class="skeleton h-6 w-56" aria-label="Cargando comprobantes"></div>
          } @else {
            <h2 class="table-title">{{ filtrados().length }} comprobantes · {{ soles(totalVentas()) }}</h2>
          }
          <app-paginacion [tabla]="tabla" />
        </div>
        <app-seleccion-bar [tabla]="tabla" />
        <div class="overflow-x-auto">
          <table class="table">
            <thead>
              <tr>
                <th class="col-check"><app-check-todos [tabla]="tabla" /></th>
                <th>Fecha</th>
                <th>Número</th>
                <th>Tipo</th>
                <th>Cliente</th>
                <th>Venta</th>
                <th class="text-right">Total</th>
                <th>Estado</th>
                <th class="w-10"><span class="sr-only">Acciones</span></th>
              </tr>
            </thead>
            <tbody>
              @if (cargando()) {
                @for (f of filasEsqueleto; track f) {
                  <tr aria-hidden="true">
                    <td class="col-check"><div class="skeleton h-4 w-4"></div></td>
                    <td><div class="skeleton h-4 w-20"></div></td>
                    <td><div class="skeleton h-4 w-20"></div></td>
                    <td><div class="skeleton h-4 w-16"></div></td>
                    <td><div class="skeleton h-4 w-36"></div></td>
                    <td><div class="skeleton h-4 w-16"></div></td>
                    <td><div class="skeleton ml-auto h-4 w-16"></div></td>
                    <td><div class="skeleton h-5 w-24 rounded-md"></div></td>
                    <td><div class="skeleton h-6 w-6"></div></td>
                  </tr>
                }
              } @else {
                @for (c of tabla.filas(); track c.id) {
                  <tr [class.fila-sel]="tabla.marcado(c)">
                    <td class="col-check"><app-check-fila [tabla]="tabla" [fila]="c" [etiqueta]="'Seleccionar ' + c.numeroCompleto" /></td>
                    <td class="whitespace-nowrap text-muted">{{ fecha(c.createdAt) }}</td>
                    <td class="whitespace-nowrap font-semibold tabular-nums">{{ c.numeroCompleto }}</td>
                    <td>{{ tipos[c.tipo] }}</td>
                    <td>
                      {{ c.cliente.denominacion }}
                      @if (c.cliente.numero && c.cliente.numero !== "-") {
                        <div class="text-[12px] text-muted tabular-nums">{{ c.cliente.numero }}</div>
                      }
                    </td>
                    <td>
                      @if (c.pedidoId) {
                        <a class="btn-text whitespace-nowrap" [routerLink]="['/pedidos', c.pedidoId]">{{ c.referencia }}</a>
                      } @else if (c.ramoPedidoId) {
                        <a class="btn-text whitespace-nowrap" [routerLink]="['/ramos', c.ramoPedidoId]">{{ c.referencia }}</a>
                      } @else {
                        <span class="whitespace-nowrap text-muted">{{ c.referencia ?? "—" }}</span>
                      }
                    </td>
                    <td class="text-right font-semibold tabular-nums" [class.text-error]="c.tipo === 'nota_credito'">{{ c.tipo === "nota_credito" ? "−" : "" }}{{ soles(c.total) }}</td>
                    <td>
                      @if (procesando() === c.id) {
                        <span class="inline-flex items-center gap-1.5 text-[13px] text-muted"><span class="h-4 w-4 animate-spin rounded-full border-2 border-brand-line border-t-brand-darker" aria-hidden="true"></span> Consultando…</span>
                      } @else {
                        <span [class]="'badge ' + clase(c.estado)" [title]="c.sunatDescripcion || c.errores || ''">{{ etiquetaEstado[c.estado] }}</span>
                      }
                    </td>
                    <td>
                      <app-row-menu [etiqueta]="'Acciones de ' + c.numeroCompleto">
                        @if (c.enlacePdf) {
                          <a class="btn-action" [href]="c.enlacePdf" target="_blank" rel="noopener" title="Ver PDF" aria-label="Ver PDF"><app-icon name="descargar" [size]="16" /></a>
                        }
                        @if (c.estado === "pendiente" || c.estado === "error") {
                          <button type="button" class="btn-action" (click)="reintentar(c)" title="Reintentar" aria-label="Reintentar"><app-icon name="restaurar" [size]="16" /></button>
                        } @else {
                          <button type="button" class="btn-action" [disabled]="procesando() === c.id" (click)="consultar(c)" title="Consultar estado" aria-label="Consultar estado"><app-icon name="historial" [size]="16" /></button>
                        }
                      </app-row-menu>
                    </td>
                  </tr>
                } @empty {
                  <tr>
                    <td colspan="9" class="py-12 text-center">
                      <p class="font-semibold">Sin comprobantes en este rango</p>
                      <p class="text-[13px] text-muted">Se emiten desde el detalle del pedido, del ramo o del pago del club.</p>
                    </td>
                  </tr>
                }
              }
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `,
})
export class ComprobantesComponent implements OnInit {
  private readonly api = inject(FacturacionService);

  readonly tipos = ETIQUETA_TIPO_COMPROBANTE;
  readonly etiquetaEstado = ETIQUETA_ESTADO_COMPROBANTE;
  readonly estadosLista = ESTADO_COMPROBANTE;
  readonly soles = soles;
  readonly fecha = fecha;
  readonly clase = claseEstadoComprobante;
  readonly filasEsqueleto = [1, 2, 3, 4, 5, 6];

  readonly desde = signal(diasDesdeHoy(-30));
  readonly hasta = signal(hoyLima());
  readonly tipo = signal("");
  readonly estado = signal<EstadoComprobante | null>(null);
  readonly todos = signal<Comprobante[]>([]);
  readonly modo = signal<string | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  /** Comprobante con una acción en curso (reintentar o consultar). */
  readonly procesando = signal<string | null>(null);

  readonly filtrados = computed(() => {
    const e = this.estado();
    return e ? this.todos().filter((c) => c.estado === e) : this.todos();
  });
  readonly totalVentas = computed(() =>
    this.filtrados().reduce((a, c) => a + (c.estado === "anulado" ? 0 : c.tipo === "nota_credito" ? 0 : c.total), 0),
  );

  readonly tabla = new Tabla(() => this.filtrados(), {
    id: (c) => c.id,
    porPagina: 20,
    nombreCsv: "comprobantes",
    titulo: "Comprobantes electrónicos",
    placeholderBusqueda: "Buscar número, cliente o pedido",
    totales: ["total"],
    csv: (c) => ({
      fecha: fecha(c.createdAt),
      numero: c.numeroCompleto,
      tipo: this.tipos[c.tipo],
      documento: c.cliente.numero,
      cliente: c.cliente.denominacion,
      venta: c.referencia ?? "",
      gravada: c.tipo === "nota_credito" ? -c.totalGravada : c.totalGravada,
      igv: c.tipo === "nota_credito" ? -c.totalIgv : c.totalIgv,
      total: c.tipo === "nota_credito" ? -c.total : c.total,
      estado: this.etiquetaEstado[c.estado],
      sunat: c.sunatDescripcion ?? c.errores ?? "",
    }),
    formatos: { gravada: "moneda", igv: "moneda", total: "moneda", documento: "texto" },
  });

  conteo(e: EstadoComprobante): number {
    return this.todos().filter((c) => c.estado === e).length;
  }

  ngOnInit(): void {
    void this.cargar();
    this.api.configuracion().then((c) => this.modo.set(c.modo)).catch(() => undefined);
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.todos.set(await this.api.listar({ desde: this.desde(), hasta: this.hasta(), tipo: this.tipo() }));
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudieron cargar los comprobantes"));
    } finally {
      this.cargando.set(false);
    }
  }

  async reintentar(c: Comprobante): Promise<void> {
    await this.accion(c.id, () => this.api.reintentar(c.id));
  }

  async consultar(c: Comprobante): Promise<void> {
    await this.accion(c.id, () => this.api.consultar(c.id));
  }

  private async accion(id: string, fn: () => Promise<Comprobante>): Promise<void> {
    this.procesando.set(id);
    try {
      const r = await fn();
      this.todos.update((xs) => xs.map((x) => (x.id === r.id ? { ...x, ...r } : x)));
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo completar la acción"));
    } finally {
      this.procesando.set(null);
    }
  }
}
