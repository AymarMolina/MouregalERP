import { Component, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { ESTADO_PEDIDO_RAMO, ESTADO_PEDIDO_RAMO_ETIQUETA, type EstadoPedidoRamo } from "@erp/shared";
import { AuthService } from "../../core/auth/auth.service";
import { mensajeError } from "../../core/http/errores";
import { CLASE_ESTADO_RAMO, RamosService, type PedidoRamoFila } from "../../core/ramos/ramos.service";
import { fecha, hoyLima, soles } from "../../core/util/formato";
import { usarPolling } from "../../core/util/polling";
import { BuscadorComponent } from "../../shared/buscador/buscador.component";
import { IconComponent } from "../../shared/icon/icon.component";
import { Tabla, coincideBusqueda } from "../../shared/tabla/tabla";
import { TABLA_CONTROLES } from "../../shared/tabla/tabla-controles.component";

type Filtro = EstadoPedidoRamo | "hoy" | null;

/** Bandeja de ramos personalizados que llegan de "Arma tu ramo" en la tienda. */
@Component({
  selector: "app-ramos",
  imports: [RouterLink, IconComponent, BuscadorComponent, ...TABLA_CONTROLES],
  template: `
    <div class="px-4 pb-14 pt-6 sm:px-10">
      <div class="page-header">
        <div>
          <h1 class="page-title">Ramos personalizados</h1>
          <p class="page-subtitle">Pedidos de «Arma tu ramo» en la tienda. El total lo calcula el ERP con el catálogo y las reglas de aquí.</p>
        </div>
        @if (esAdmin()) {
          <div class="flex flex-wrap items-center gap-2">
            <a routerLink="/ramos/catalogo" class="btn-secondary"><app-icon name="flor" [size]="16" /> Catálogo</a>
            <a routerLink="/ramos/reglas" class="btn-secondary"><app-icon name="reglas" [size]="16" /> Reglas</a>
          </div>
        }
      </div>

      @if (error()) {
        <p class="mb-4 rounded-[10px] bg-[#FBE4E2] px-3.5 py-2.5 text-[14px] text-[#9B1C15]" role="alert">{{ error() }}</p>
      }

      <div class="mb-6 grid gap-4 sm:grid-cols-3">
        <button type="button" class="kpi text-left" (click)="filtrar('nuevo')">
          <div>
            <div class="kpi-label">Nuevos</div>
            <div class="kpi-value" [class.saldo]="conteo('nuevo') > 0">{{ conteo("nuevo") }}</div>
            <div class="kpi-delta">Confirmar con el cliente por WhatsApp</div>
          </div>
        </button>
        <button type="button" class="kpi text-left" (click)="filtrar('hoy')">
          <div>
            <div class="kpi-label">Para entregar hoy</div>
            <div class="kpi-value">{{ conteo("hoy") }}</div>
            <div class="kpi-delta">Sin contar entregados ni cancelados</div>
          </div>
        </button>
        <div class="kpi">
          <div>
            <div class="kpi-label">Por cobrar</div>
            <div class="kpi-value" [class.saldo]="porCobrar() > 0">{{ soles(porCobrar()) }}</div>
            <div class="kpi-delta">Saldo de los pedidos no cancelados</div>
          </div>
        </div>
      </div>

      <nav class="tabs" aria-label="Filtrar por estado">
        <button type="button" class="tab" [class.tab-active]="filtro() === null" (click)="filtrar(null)">Todos <span class="tab-count">{{ pedidos().length }}</span></button>
        <button type="button" class="tab" [class.tab-active]="filtro() === 'hoy'" (click)="filtrar('hoy')">Para hoy <span class="tab-count">{{ conteo("hoy") }}</span></button>
        @for (e of estados; track e) {
          <button type="button" class="tab" [class.tab-active]="filtro() === e" (click)="filtrar(e)">{{ etiqueta[e] }} <span class="tab-count">{{ conteo(e) }}</span></button>
        }
      </nav>

      <div class="mb-4 mt-4">
        <app-buscador [(valor)]="busqueda" placeholder="Buscar por código (RAM-…), cliente, quien recibe o teléfono" />
      </div>

      <div class="table-wrap">
        <div class="table-head">
          <h2 class="table-title">Pedidos</h2>
          <app-paginacion [tabla]="tabla" [buscador]="false" />
        </div>
        <app-seleccion-bar [tabla]="tabla" />
        <div class="overflow-x-auto">
          <table class="table">
            <thead>
              <tr>
                <th class="col-check"><app-check-todos [tabla]="tabla" /></th>
                <th>Código</th>
                <th>Cliente</th>
                <th>Entrega</th>
                <th>Distrito</th>
                <th>Estado</th>
                <th class="text-right">Total</th>
                <th class="text-right">Saldo</th>
              </tr>
            </thead>
            <tbody>
              @if (cargando()) {
                <tr><td colspan="8" class="p-4"><div class="skeleton h-6"></div></td></tr>
              } @else {
                @for (p of tabla.filas(); track p.id) {
                  <tr [class.fila-sel]="tabla.marcado(p)">
                    <td class="col-check"><app-check-fila [tabla]="tabla" [fila]="p" [etiqueta]="'Seleccionar ' + p.codigo" /></td>
                    <td>
                      <a [routerLink]="['/ramos', p.id]" class="font-semibold text-text hover:underline">{{ p.codigo }}</a>
                      <div class="text-[12px] text-muted">{{ p.tallos }} tallos</div>
                    </td>
                    <td>
                      <div class="font-medium">{{ p.cliente }}</div>
                      <div class="text-[13px] text-muted tabular-nums">{{ p.telefono }}</div>
                      @if (p.recibe) {
                        <div class="text-[12px] text-muted">Recibe: {{ p.recibe }}</div>
                      }
                    </td>
                    <td class="whitespace-nowrap">
                      <div class="tabular-nums" [class.font-semibold]="p.fechaEntrega === hoy">{{ p.fechaEntrega === hoy ? "Hoy" : fecha(p.fechaEntrega) }}</div>
                      <div class="text-[13px] text-muted">{{ p.horario }}</div>
                    </td>
                    <td>{{ p.distrito }}</td>
                    <td><span [class]="'badge ' + clase[p.estado]">{{ etiqueta[p.estado] }}</span></td>
                    <td class="text-right font-medium tabular-nums">{{ soles(p.total) }}</td>
                    <td class="text-right tabular-nums" [class.saldo]="p.saldo > 0 && p.estado !== 'cancelado'">{{ p.saldo > 0 ? soles(p.saldo) : "—" }}</td>
                  </tr>
                } @empty {
                  <tr>
                    <td colspan="8" class="py-12 text-center">
                      <p class="font-semibold">Sin pedidos{{ filtro() || busqueda() ? " con ese filtro" : " todavía" }}</p>
                      <p class="text-[14px] text-muted">Los pedidos de «Arma tu ramo» en la tienda aparecen aquí como «Nuevo».</p>
                    </td>
                  </tr>
                }
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `,
})
export class RamosComponent {
  private readonly api = inject(RamosService);
  private readonly auth = inject(AuthService);

  readonly estados = ESTADO_PEDIDO_RAMO;
  readonly etiqueta = ESTADO_PEDIDO_RAMO_ETIQUETA;
  readonly clase = CLASE_ESTADO_RAMO;
  readonly soles = soles;
  readonly fecha = fecha;
  readonly hoy = hoyLima();

  readonly esAdmin = computed(() => this.auth.user()?.rol === "admin");
  readonly pedidos = signal<PedidoRamoFila[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly filtro = signal<Filtro>(null);
  readonly busqueda = signal("");

  readonly porCobrar = computed(() =>
    this.pedidos()
      .filter((p) => p.estado !== "cancelado")
      .reduce((a, p) => a + p.saldo, 0),
  );

  private coincide(p: PedidoRamoFila, f: Filtro): boolean {
    if (f === null) return true;
    if (f === "hoy") return p.fechaEntrega === this.hoy && p.estado !== "entregado" && p.estado !== "cancelado";
    return p.estado === f;
  }

  readonly visibles = computed(() => {
    const f = this.filtro();
    const q = this.busqueda();
    return this.pedidos().filter((p) => this.coincide(p, f) && coincideBusqueda(q, p.codigo, p.cliente, p.recibe, p.telefono, p.distrito));
  });

  readonly tabla = new Tabla(() => this.visibles(), {
    id: (p) => p.id,
    porPagina: 20,
    nombreCsv: "ramos-personalizados",
    titulo: "Ramos personalizados",
    csv: (p) => ({
      codigo: p.codigo,
      cliente: p.cliente,
      telefono: p.telefono,
      recibe: p.recibe ?? "",
      entrega: fecha(p.fechaEntrega),
      horario: p.horario,
      distrito: p.distrito,
      tallos: p.tallos,
      estado: this.etiqueta[p.estado],
      total: p.total,
      saldo: p.saldo,
    }),
  });

  constructor() {
    void this.cargar();
    usarPolling(() => this.cargar(false), 30_000);
  }

  conteo(f: Filtro): number {
    return this.pedidos().filter((p) => this.coincide(p, f)).length;
  }

  filtrar(f: Filtro): void {
    this.filtro.set(f);
    this.tabla.limpiar();
  }

  async cargar(conCarga = true): Promise<void> {
    if (conCarga) this.cargando.set(true);
    try {
      const [r] = await Promise.all([this.api.listar(), this.api.resumen()]);
      this.pedidos.set(r.pedidos);
      this.error.set(null);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudieron cargar los pedidos"));
    } finally {
      this.cargando.set(false);
    }
  }
}
