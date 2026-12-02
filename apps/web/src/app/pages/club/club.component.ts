import { Component, OnInit, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { ESTADO_SUSCRIPCION, GRUPO_CLUB_ETIQUETA, type EstadoSuscripcion, type GrupoClub } from "@erp/shared";
import {
  CLASE_ESTADO_SUSCRIPCION,
  ClubService,
  ETIQUETA_ESTADO_SUSCRIPCION,
  type ResumenClub,
  type SuscripcionFila,
} from "../../core/club/club.service";
import { mensajeError } from "../../core/http/errores";
import { fecha, soles } from "../../core/util/formato";
import { BuscadorComponent } from "../../shared/buscador/buscador.component";
import { IconComponent } from "../../shared/icon/icon.component";
import { Tabla } from "../../shared/tabla/tabla";
import { TABLA_CONTROLES } from "../../shared/tabla/tabla-controles.component";

type Filtro = EstadoSuscripcion | "por_renovar" | null;

/** Club de suscripción: lista con pestañas por estado, grupo y buscador. */
@Component({
  selector: "app-club",
  imports: [RouterLink, IconComponent, BuscadorComponent, ...TABLA_CONTROLES],
  template: `
    <div class="px-4 pb-14 pt-6 sm:px-10">
      <div class="page-header">
        <div>
          <h1 class="page-title">Club de flores</h1>
          <p class="page-subtitle">Suscripciones mensuales: 2 arreglos al mes, los sábados. Las inscripciones llegan desde la tienda.</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <a routerLink="/club/entregas" class="btn-secondary"><app-icon name="calendario" [size]="16" /> Entregas del sábado</a>
        </div>
      </div>

      @if (error()) {
        <p class="mb-4 rounded-[10px] bg-[#FBE4E2] px-3.5 py-2.5 text-[14px] text-[#9B1C15]" role="alert">{{ error() }}</p>
      }

      @if (resumen(); as r) {
        <div class="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <button type="button" class="kpi text-left" (click)="filtrar('pendiente_pago')">
            <div>
              <div class="kpi-label">Nuevas, pendientes de pago</div>
              <div class="kpi-value" [class.saldo]="r.pendientesPago > 0">{{ r.pendientesPago }}</div>
              <div class="kpi-delta">Coordinar el pago por WhatsApp</div>
            </div>
          </button>
          <button type="button" class="kpi text-left" (click)="filtrar('por_renovar')">
            <div>
              <div class="kpi-label">Por renovar</div>
              <div class="kpi-value" [class.saldo]="r.porRenovar > 0">{{ r.porRenovar }}</div>
              <div class="kpi-delta">Su mes vence en 5 días o menos</div>
            </div>
          </button>
          <div class="kpi">
            <div>
              <div class="kpi-label">Activas</div>
              <div class="kpi-value">{{ r.activas }}</div>
              <div class="kpi-delta">Grupo A: {{ r.grupos.A }} · Grupo B: {{ r.grupos.B }}</div>
            </div>
          </div>
          <button type="button" class="kpi text-left" (click)="filtrar('vencida')">
            <div>
              <div class="kpi-label">Vencidas</div>
              <div class="kpi-value">{{ r.vencidas }}</div>
              <div class="kpi-delta">Pasó su mes sin pago nuevo</div>
            </div>
          </button>
        </div>
      }

      <nav class="tabs" aria-label="Filtrar por estado">
        <button type="button" class="tab" [class.tab-active]="filtro() === null" (click)="filtrar(null)">Todas <span class="tab-count">{{ suscripciones().length }}</span></button>
        <button type="button" class="tab" [class.tab-active]="filtro() === 'por_renovar'" (click)="filtrar('por_renovar')">Por renovar <span class="tab-count">{{ conteo('por_renovar') }}</span></button>
        @for (e of estados; track e) {
          <button type="button" class="tab" [class.tab-active]="filtro() === e" (click)="filtrar(e)">{{ etiquetaEstado[e] }} <span class="tab-count">{{ conteo(e) }}</span></button>
        }
      </nav>

      <div class="mb-4 mt-4 flex flex-wrap items-center gap-2">
        <app-buscador [(valor)]="busqueda" placeholder="Buscar por nombre, teléfono o código (CLB-…)" />
        <select class="input w-auto" [value]="grupo() ?? ''" (change)="grupo.set($any($event.target).value || null)" aria-label="Grupo">
          <option value="">Todos los grupos</option>
          @for (g of grupos; track g) {
            <option [value]="g">Grupo {{ g }} ({{ etiquetaGrupo[g] }})</option>
          }
        </select>
      </div>

      <div class="table-wrap">
        <div class="table-head">
          <h2 class="table-title">Suscripciones</h2>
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
                <th>Grupo</th>
                <th>Distrito</th>
                <th>Estado</th>
                <th>Próxima entrega</th>
                <th>Pagado hasta</th>
                <th class="text-right">Mensual</th>
              </tr>
            </thead>
            <tbody>
              @if (cargando()) {
                <tr><td colspan="9" class="p-4"><div class="skeleton h-6"></div></td></tr>
              } @else {
                @for (s of tabla.filas(); track s.id) {
                  <tr [class.fila-sel]="tabla.marcado(s)">
                    <td class="col-check"><app-check-fila [tabla]="tabla" [fila]="s" [etiqueta]="'Seleccionar ' + s.codigo" /></td>
                    <td><a [routerLink]="['/club', s.id]" class="font-semibold text-text hover:underline">{{ s.codigo }}</a></td>
                    <td>
                      <div class="font-medium">{{ s.cliente }}</div>
                      <div class="text-[13px] text-muted tabular-nums">{{ s.telefono }}</div>
                    </td>
                    <td>{{ s.grupo }}</td>
                    <td>{{ s.distrito ?? "—" }}</td>
                    <td>
                      <span [class]="'badge ' + claseEstado[s.estado]">{{ etiquetaEstado[s.estado] }}</span>
                      @if (s.porRenovar) {
                        <span class="badge badge-warn ml-1">Por renovar</span>
                      }
                    </td>
                    <td class="tabular-nums">{{ s.proximaEntrega ? fecha(s.proximaEntrega) : "—" }}</td>
                    <td class="tabular-nums">{{ s.fechaFinPeriodo ? fecha(s.fechaFinPeriodo) : "—" }}</td>
                    <td class="text-right font-medium tabular-nums">{{ soles(s.precioMensual + s.recargoEnvio) }}</td>
                  </tr>
                } @empty {
                  <tr>
                    <td colspan="9" class="py-12 text-center">
                      <p class="font-semibold">Sin suscripciones{{ filtro() || grupo() || busqueda() ? " con ese filtro" : " todavía" }}</p>
                      <p class="text-[14px] text-muted">Las inscripciones de la página del club en la tienda aparecen aquí como «Pendiente de pago».</p>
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
export class ClubComponent implements OnInit {
  private readonly api = inject(ClubService);

  readonly estados = ESTADO_SUSCRIPCION;
  readonly grupos: GrupoClub[] = ["A", "B"];
  readonly etiquetaGrupo = GRUPO_CLUB_ETIQUETA;
  readonly etiquetaEstado = ETIQUETA_ESTADO_SUSCRIPCION;
  readonly claseEstado = CLASE_ESTADO_SUSCRIPCION;
  readonly soles = soles;
  readonly fecha = fecha;

  readonly suscripciones = signal<SuscripcionFila[]>([]);
  readonly resumen = signal<ResumenClub | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly filtro = signal<Filtro>(null);
  readonly grupo = signal<GrupoClub | null>(null);
  readonly busqueda = signal("");

  /** Filtra en el navegador: la lista completa ya está cargada. */
  readonly visibles = computed(() => {
    const f = this.filtro();
    const g = this.grupo();
    const q = this.busqueda().trim().toLowerCase();
    const digitos = q.replace(/\D/g, "");
    const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    return this.suscripciones().filter(
      (s) =>
        (f === null || (f === "por_renovar" ? s.porRenovar : s.estado === f)) &&
        (!g || s.grupo === g) &&
        (!q ||
          sinTildes(`${s.codigo} ${s.cliente}`).includes(sinTildes(q)) ||
          (digitos.length >= 3 && (s.telefono ?? "").replace(/\D/g, "").includes(digitos))),
    );
  });

  readonly tabla = new Tabla(() => this.visibles(), {
    id: (s) => s.id,
    porPagina: 20,
    nombreCsv: "club-suscripciones",
    titulo: "Club de flores · Suscripciones",
    csv: (s) => ({
      codigo: s.codigo,
      cliente: s.cliente,
      telefono: s.telefono ?? "",
      grupo: s.grupo,
      distrito: s.distrito ?? "",
      estado: this.etiquetaEstado[s.estado],
      proximaEntrega: s.proximaEntrega ? fecha(s.proximaEntrega) : "",
      pagadoHasta: s.fechaFinPeriodo ? fecha(s.fechaFinPeriodo) : "",
      mensual: s.precioMensual + s.recargoEnvio,
    }),
  });

  conteo(e: Filtro): number {
    return this.suscripciones().filter((s) => (e === "por_renovar" ? s.porRenovar : s.estado === e)).length;
  }

  filtrar(f: Filtro): void {
    this.filtro.set(f);
    this.tabla.limpiar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const [lista, resumen] = await Promise.all([this.api.listar(), this.api.resumen()]);
      this.suscripciones.set(lista);
      this.resumen.set(resumen);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudieron cargar las suscripciones"));
    } finally {
      this.cargando.set(false);
    }
  }
}
