import { Component, OnInit, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { ETIQUETA_CATEGORIA_GASTO, type CategoriaGasto } from "@erp/shared";
import { AvisosService } from "../../core/avisos/avisos.service";
import { DialogoService } from "../../core/dialogo/dialogo.service";
import { GastosService, type Gasto } from "../../core/gastos/gastos.service";
import { mensajeError } from "../../core/http/errores";
import { fecha, hoyLima, soles } from "../../core/util/formato";
import { IconComponent } from "../../shared/icon/icon.component";
import { RowMenuComponent } from "../../shared/tabla/row-menu.component";
import { Tabla } from "../../shared/tabla/tabla";
import { TABLA_CONTROLES } from "../../shared/tabla/tabla-controles.component";
import { GastoFormComponent } from "./gasto-form.component";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** "2026-11" → "noviembre 2026". */
export function nombreMes(periodo: string): string {
  const [a, m] = periodo.split("-").map(Number);
  return `${MESES[m - 1]} ${a}`;
}

/** Mes anterior o siguiente de un periodo AAAA-MM. */
export function moverMes(periodo: string, delta: number): string {
  const [a, m] = periodo.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Gastos operativos del mes (solo admin): registro con comprobante y resumen por categoría. */
@Component({
  selector: "app-gastos",
  imports: [RouterLink, IconComponent, RowMenuComponent, GastoFormComponent, ...TABLA_CONTROLES],
  template: `
    <div class="px-4 pb-14 pt-6 sm:px-10">
      <div class="page-header">
        <div>
          <h1 class="page-title">Gastos</h1>
          <p class="page-subtitle">Lo que cuesta mantener la tienda: sueldos, alquiler, luz, agua, internet… Solo lo ve el admin.</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <a routerLink="/reportes" [queryParams]="{ ver: 'resultados' }" class="btn-secondary">Ver utilidad del mes</a>
          <button type="button" class="btn-primary" (click)="abrirNuevo()"><app-icon name="nuevo" [size]="16" /> Registrar gasto</button>
        </div>
      </div>

      <div class="mb-5 flex flex-wrap items-center gap-2">
        <button type="button" class="btn-action h-10 w-10 rounded-[10px] border border-brand-line bg-white" (click)="cambiarMes(-1)" title="Mes anterior" aria-label="Mes anterior"><app-icon name="izquierda" [size]="18" /></button>
        <input type="month" class="input w-auto" [value]="periodo()" (input)="irA($any($event.target).value)" aria-label="Mes" />
        <button type="button" class="btn-action h-10 w-10 rounded-[10px] border border-brand-line bg-white" (click)="cambiarMes(1)" title="Mes siguiente" aria-label="Mes siguiente"><app-icon name="derecha" [size]="18" /></button>
        <span class="ml-1 text-[15px] font-semibold capitalize">{{ nombreMes(periodo()) }}</span>
      </div>

      @if (error()) {
        <p class="mb-4 rounded-[10px] bg-[#FBE4E2] px-3.5 py-2.5 text-[14px] text-[#9B1C15]" role="alert">{{ error() }}</p>
      }

      <div class="mb-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div class="kpi flex-col items-stretch gap-1">
          <div class="text-[13px] text-muted">Total de gastos del mes</div>
          <div class="text-[30px] font-bold tabular-nums">{{ soles(total()) }}</div>
          <div class="text-[13px] text-muted">
            {{ gastos().length }} {{ gastos().length === 1 ? "gasto" : "gastos" }}
            @if (totalAnterior() !== null) {
              · mes anterior {{ soles(totalAnterior()!) }}
              @if (variacion() !== null) {
                <span [class.text-negativo]="variacion()! > 0" [class.text-positivo]="variacion()! <= 0">({{ variacion()! > 0 ? "+" : "" }}{{ variacion() }}%)</span>
              }
            }
          </div>
        </div>
        <div class="kpi flex-col items-stretch gap-1">
          <div class="mb-2 text-[13px] text-muted">Por categoría</div>
          @if (porCategoria().length) {
            <ul class="space-y-1.5">
              @for (c of porCategoria(); track c.categoria) {
                <li class="grid grid-cols-[9rem_minmax(0,1fr)_6rem] items-center gap-3 text-[14px]">
                  <span class="truncate font-medium">{{ etiqueta[c.categoria] }}</span>
                  <span class="h-2.5 overflow-hidden rounded-full bg-brand-soft"><span class="block h-full rounded-full bg-brand" [style.width.%]="c.pct"></span></span>
                  <span class="text-right font-semibold tabular-nums">{{ soles(c.monto) }}</span>
                </li>
              }
            </ul>
          } @else {
            <p class="text-[14px] text-muted">Todavía no hay gastos este mes.</p>
          }
        </div>
      </div>

      <div class="table-wrap">
        <div class="table-head">
          <h2 class="table-title">Gastos de {{ nombreMes(periodo()) }}</h2>
          <app-paginacion [tabla]="tabla" />
        </div>
        <app-seleccion-bar [tabla]="tabla" />
        <div class="overflow-x-auto">
          <table class="table">
            <thead>
              <tr>
                <th class="col-check"><app-check-todos [tabla]="tabla" /></th>
                <th>Fecha</th>
                <th>Categoría</th>
                <th>Detalle</th>
                <th>A quién</th>
                <th>Cómo</th>
                <th class="text-right">Monto</th>
                <th class="w-10"><span class="sr-only">Acciones</span></th>
              </tr>
            </thead>
            <tbody>
              @if (cargando()) {
                <tr><td colspan="8" class="p-4"><div class="skeleton h-6"></div></td></tr>
              } @else {
                @for (g of tabla.filas(); track g.id) {
                  <tr [class.fila-sel]="tabla.marcado(g)">
                    <td class="col-check"><app-check-fila [tabla]="tabla" [fila]="g" [etiqueta]="'Seleccionar gasto ' + etiqueta[g.categoria]" /></td>
                    <td class="whitespace-nowrap text-muted">
                      {{ fechaCorta(g.fecha) }}
                      @if (g.periodo !== g.fecha.slice(0, 7)) {
                        <div class="text-[12px]" [title]="'Corresponde a ' + nombreMes(g.periodo)">de {{ nombreMes(g.periodo) }}</div>
                      }
                    </td>
                    <td><span class="badge badge-neutral">{{ etiqueta[g.categoria] }}</span></td>
                    <td>{{ g.descripcion || "—" }}</td>
                    <td>{{ g.beneficiario || "—" }}</td>
                    <td class="text-muted">{{ g.metodo || "—" }}</td>
                    <td class="text-right font-semibold tabular-nums">{{ soles(g.monto) }}</td>
                    <td>
                      <app-row-menu [etiqueta]="'Acciones del gasto'">
                        @if (g.tieneComprobante) {
                          <button type="button" class="btn-action" (click)="verComprobante(g)" title="Ver comprobante" aria-label="Ver comprobante"><app-icon name="foto" [size]="16" /></button>
                        }
                        <button type="button" class="btn-action" (click)="editar.set(g)" title="Corregir" aria-label="Corregir"><app-icon name="editar" [size]="16" /></button>
                        <button type="button" class="btn-action btn-action-danger" (click)="eliminar(g)" title="Eliminar" aria-label="Eliminar"><app-icon name="eliminar" [size]="16" /></button>
                      </app-row-menu>
                    </td>
                  </tr>
                } @empty {
                  <tr>
                    <td colspan="8" class="py-12 text-center">
                      <p class="font-semibold">Sin gastos en {{ nombreMes(periodo()) }}</p>
                      <button type="button" class="btn-text mt-1" (click)="abrirNuevo()">Registrar el primero</button>
                    </td>
                  </tr>
                }
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>

    @if (nuevo()) {
      <app-gasto-form [periodoInicial]="periodo()" (cerrar)="nuevo.set(false)" (guardado)="alGuardar()" />
    }
    @if (editar(); as g) {
      <app-gasto-form [gasto]="g" (cerrar)="editar.set(null)" (guardado)="alGuardar()" />
    }
    @if (comprobante(); as c) {
      <div class="modal-fondo" (click)="$event.target === $event.currentTarget && cerrarComprobante()">
        <div class="modal max-w-[560px]" role="dialog" aria-modal="true" aria-label="Comprobante del gasto">
          <div class="modal-cabecera items-center">
            <h2 class="text-[20px] font-bold text-brand-darker">Comprobante · {{ c.titulo }}</h2>
            <button type="button" class="flex h-11 w-11 items-center justify-center rounded-[10px] hover:bg-brand-soft" (click)="cerrarComprobante()" aria-label="Cerrar" title="Cerrar"><app-icon name="cerrar" [size]="20" /></button>
          </div>
          <div class="modal-cuerpo items-center">
            @if (c.url) {
              <img [src]="c.url" alt="Comprobante del gasto" class="max-h-[70vh] w-auto rounded-lg" />
            } @else {
              <div class="skeleton h-80 w-64"></div>
            }
          </div>
        </div>
      </div>
    }
  `,
})
export class GastosComponent implements OnInit {
  private readonly api = inject(GastosService);
  private readonly dialogo = inject(DialogoService);
  private readonly avisos = inject(AvisosService);

  readonly etiqueta = ETIQUETA_CATEGORIA_GASTO;
  readonly soles = soles;
  readonly nombreMes = nombreMes;

  readonly periodo = signal(hoyLima().slice(0, 7));
  readonly gastos = signal<Gasto[]>([]);
  readonly totalAnterior = signal<number | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly nuevo = signal(false);
  readonly editar = signal<Gasto | null>(null);
  readonly comprobante = signal<{ titulo: string; url: string | null } | null>(null);

  readonly tabla = new Tabla(() => this.gastos(), {
    id: (g) => g.id,
    porPagina: 15,
    nombreCsv: "gastos",
    titulo: "Gastos operativos",
    placeholderBusqueda: "Buscar gasto, persona o categoría",
    totales: ["monto"],
    csv: (g) => ({
      fecha: fecha(g.fecha),
      mes: nombreMes(g.periodo),
      categoria: this.etiqueta[g.categoria],
      detalle: g.descripcion ?? "",
      aQuien: g.beneficiario ?? "",
      metodo: g.metodo ?? "",
      monto: Number(g.monto),
      registro: g.registradoPor ?? "",
    }),
  });

  readonly total = computed(() => this.gastos().reduce((a, g) => a + Number(g.monto), 0));
  readonly variacion = computed(() => {
    const ant = this.totalAnterior();
    if (!ant) return null;
    return Math.round(((this.total() - ant) / ant) * 100);
  });
  readonly porCategoria = computed(() => {
    const suma = new Map<CategoriaGasto, number>();
    for (const g of this.gastos()) suma.set(g.categoria, (suma.get(g.categoria) ?? 0) + Number(g.monto));
    const max = Math.max(0, ...suma.values());
    return [...suma]
      .map(([categoria, monto]) => ({ categoria, monto, pct: max ? Math.round((monto / max) * 100) : 0 }))
      .sort((a, b) => b.monto - a.monto);
  });

  ngOnInit(): void {
    void this.cargar();
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    const p = this.periodo();
    try {
      const anterior = moverMes(p, -1);
      const [actual, previo] = await Promise.all([this.api.list(p, p), this.api.list(anterior, anterior)]);
      if (this.periodo() !== p) return;
      this.gastos.set(actual);
      this.totalAnterior.set(previo.length ? previo.reduce((a, g) => a + Number(g.monto), 0) : null);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudieron cargar los gastos"));
    } finally {
      this.cargando.set(false);
    }
  }

  cambiarMes(delta: number): void {
    this.irA(moverMes(this.periodo(), delta));
  }

  irA(periodo: string): void {
    if (!/^\d{4}-\d{2}$/.test(periodo)) return;
    this.periodo.set(periodo);
    this.tabla.limpiar();
    void this.cargar();
  }

  abrirNuevo(): void {
    this.nuevo.set(true);
  }

  alGuardar(): void {
    this.nuevo.set(false);
    this.editar.set(null);
    void this.cargar();
  }

  fechaCorta(iso: string): string {
    const [, m, d] = iso.split("-");
    return `${d}/${m}`;
  }

  async eliminar(g: Gasto): Promise<void> {
    const ok = await this.dialogo.confirmar({
      titulo: `¿Eliminar el gasto de ${soles(g.monto)}?`,
      detalle: `${this.etiqueta[g.categoria]}${g.beneficiario ? " · " + g.beneficiario : ""}. Se borra junto con su comprobante y no se puede deshacer.`,
      aceptar: "Eliminar gasto",
      peligro: true,
    });
    if (!ok) return;
    try {
      await this.api.eliminar(g.id);
      this.avisos.exito("Gasto eliminado");
      await this.cargar();
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo eliminar el gasto"));
    }
  }

  async verComprobante(g: Gasto): Promise<void> {
    const titulo = `${this.etiqueta[g.categoria]} · ${soles(g.monto)}`;
    this.comprobante.set({ titulo, url: null });
    try {
      this.comprobante.set({ titulo, url: URL.createObjectURL(await this.api.comprobante(g.id)) });
    } catch (err) {
      this.comprobante.set(null);
      this.avisos.error(mensajeError(err, "No se pudo cargar el comprobante"));
    }
  }

  cerrarComprobante(): void {
    const c = this.comprobante();
    if (c?.url) URL.revokeObjectURL(c.url);
    this.comprobante.set(null);
  }
}
