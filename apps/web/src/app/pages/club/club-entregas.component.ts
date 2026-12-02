import { Component, OnInit, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { AvisosService } from "../../core/avisos/avisos.service";
import { ClubService, ETIQUETA_ESTADO_ENTREGA, ETIQUETA_MODO, sabadoLargo, type EntregaDelDia } from "../../core/club/club.service";
import { DialogoService } from "../../core/dialogo/dialogo.service";
import { mensajeError } from "../../core/http/errores";
import { hoyLima } from "../../core/util/formato";
import { IconComponent } from "../../shared/icon/icon.component";
import { RowMenuComponent } from "../../shared/tabla/row-menu.component";
import { Tabla } from "../../shared/tabla/tabla";
import { TABLA_CONTROLES } from "../../shared/tabla/tabla-controles.component";

/** Suma días a una fecha AAAA-MM-DD. */
function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** El sábado de esta semana (hoy si es sábado). */
function proximoSabado(hoy: string): string {
  const dia = new Date(`${hoy}T12:00:00Z`).getUTCDay();
  return sumarDias(hoy, (6 - dia + 7) % 7);
}

/** Hoja de ruta del club: las entregas de un sábado, para marcar y exportar. */
@Component({
  selector: "app-club-entregas",
  imports: [RouterLink, IconComponent, RowMenuComponent, ...TABLA_CONTROLES],
  template: `
    <div class="px-4 pb-14 pt-6 sm:px-10">
      <div class="page-header">
        <div>
          <h1 class="page-title">Entregas del sábado</h1>
          <p class="page-subtitle">Club de flores · {{ horario() }} · Exporta la hoja de ruta con «Excel» o «PDF».</p>
        </div>
        <a routerLink="/club" class="btn-secondary">Ver suscripciones</a>
      </div>

      <div class="mb-5 flex flex-wrap items-center gap-2">
        <button type="button" class="btn-action h-10 w-10 rounded-[10px] border border-brand-line bg-white" (click)="mover(-7)" title="Sábado anterior" aria-label="Sábado anterior"><app-icon name="izquierda" [size]="18" /></button>
        <input type="date" class="input w-auto" [value]="fecha()" (input)="irA($any($event.target).value)" aria-label="Sábado" />
        <button type="button" class="btn-action h-10 w-10 rounded-[10px] border border-brand-line bg-white" (click)="mover(7)" title="Sábado siguiente" aria-label="Sábado siguiente"><app-icon name="derecha" [size]="18" /></button>
        <span class="ml-1 text-[15px] font-semibold first-letter:uppercase">{{ sabadoLargo(fecha()) }}</span>
        @if (!esSabado()) {
          <span class="badge badge-warn">No es sábado</span>
        }
      </div>

      @if (error()) {
        <p class="mb-4 rounded-[10px] bg-[#FBE4E2] px-3.5 py-2.5 text-[14px] text-[#9B1C15]" role="alert">{{ error() }}</p>
      }

      <div class="mb-6 grid gap-4 sm:grid-cols-3">
        <div class="kpi"><div><div class="kpi-label">Entregas</div><div class="kpi-value">{{ entregas().length }}</div><div class="kpi-delta">{{ conKit() }} con kit de bienvenida</div></div></div>
        <div class="kpi"><div><div class="kpi-label">Por entregar</div><div class="kpi-value" [class.saldo]="pendientes() > 0">{{ pendientes() }}</div></div></div>
        <div class="kpi"><div><div class="kpi-label">Entregadas</div><div class="kpi-value">{{ entregas().length - pendientes() - canceladas() }}</div></div></div>
      </div>

      <div class="table-wrap">
        <div class="table-head">
          <h2 class="table-title">Hoja de ruta</h2>
          <app-paginacion [tabla]="tabla" />
        </div>
        <app-seleccion-bar [tabla]="tabla" />
        <div class="overflow-x-auto">
          <table class="table">
            <thead>
              <tr>
                <th class="col-check"><app-check-todos [tabla]="tabla" /></th>
                <th>Código</th>
                <th>Recibe</th>
                <th>Dirección</th>
                <th>Modo</th>
                <th>Carnet</th>
                <th>Detalles</th>
                <th>Estado</th>
                <th class="w-10"><span class="sr-only">Acciones</span></th>
              </tr>
            </thead>
            <tbody>
              @if (cargando()) {
                <tr><td colspan="9" class="p-4"><div class="skeleton h-6"></div></td></tr>
              } @else {
                @for (e of tabla.filas(); track e.id) {
                  <tr [class.fila-sel]="tabla.marcado(e)">
                    <td class="col-check"><app-check-fila [tabla]="tabla" [fila]="e" [etiqueta]="'Seleccionar ' + e.codigo" /></td>
                    <td><a [routerLink]="['/club', e.suscripcionId]" class="font-semibold text-text hover:underline">{{ e.codigo }}</a><div class="text-[12px] text-muted">Grupo {{ e.grupo }} · {{ e.numeroEntrega }}.ª del mes</div></td>
                    <td><div class="font-medium">{{ e.recibe }}</div><div class="text-[13px] tabular-nums text-muted">{{ e.telefonoRecibe }}</div></td>
                    <td><div>{{ e.direccion ?? "—" }}</div><div class="text-[13px] text-muted">{{ e.distrito }}</div></td>
                    <td>{{ e.modo ? etiquetaModo[e.modo] : "—" }}</td>
                    <td>{{ e.nombreCarnet }}</td>
                    <td>
                      @if (e.incluyeKitBienvenida) {
                        <span class="badge badge-info">Kit de bienvenida</span>
                      }
                      @if (e.mascotas) {
                        <span class="badge badge-warn">Mascotas</span>
                      }
                      @if (e.notas) {
                        <div class="text-[12px] text-muted">{{ e.notas }}</div>
                      }
                    </td>
                    <td><span class="badge" [class.badge-success]="e.estado === 'entregada'" [class.badge-neutral]="e.estado !== 'entregada'">{{ etiquetaEstado[e.estado] }}</span></td>
                    <td>
                      @if (e.estado === "programada" || e.estado === "reprogramada") {
                        <app-row-menu [etiqueta]="'Acciones de ' + e.codigo">
                          <button type="button" class="btn-action btn-action-ok" (click)="entregar(e)" title="Marcar entregada" aria-label="Marcar entregada"><app-icon name="check" [size]="16" /></button>
                          <button type="button" class="btn-action btn-action-danger" (click)="cancelar(e)" title="No se entrega" aria-label="No se entrega"><app-icon name="anular" [size]="16" /></button>
                        </app-row-menu>
                      }
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="9" class="py-12 text-center text-muted">Sin entregas del club este día.</td></tr>
                }
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `,
})
export class ClubEntregasComponent implements OnInit {
  private readonly api = inject(ClubService);
  private readonly avisos = inject(AvisosService);
  private readonly dialogo = inject(DialogoService);

  readonly etiquetaModo = ETIQUETA_MODO;
  readonly etiquetaEstado = ETIQUETA_ESTADO_ENTREGA;
  readonly sabadoLargo = sabadoLargo;

  readonly fecha = signal(proximoSabado(hoyLima()));
  readonly entregas = signal<EntregaDelDia[]>([]);
  readonly horario = signal("3:00 – 5:00 p. m.");
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);

  readonly esSabado = computed(() => new Date(`${this.fecha()}T12:00:00Z`).getUTCDay() === 6);
  readonly pendientes = computed(() => this.entregas().filter((e) => e.estado === "programada" || e.estado === "reprogramada").length);
  readonly canceladas = computed(() => this.entregas().filter((e) => e.estado === "cancelada").length);
  readonly conKit = computed(() => this.entregas().filter((e) => e.incluyeKitBienvenida).length);

  readonly tabla = new Tabla(() => this.entregas(), {
    id: (e) => e.id,
    porPagina: 50,
    nombreCsv: "club-hoja-de-ruta",
    titulo: "Club de flores · Hoja de ruta",
    placeholderBusqueda: "Buscar código, nombre o distrito",
    csv: (e) => ({
      codigo: e.codigo,
      recibe: e.recibe ?? "",
      telefono: e.telefonoRecibe ?? "",
      direccion: e.direccion ?? "",
      distrito: e.distrito ?? "",
      modo: e.modo ? ETIQUETA_MODO[e.modo] : "",
      carnet: e.nombreCarnet,
      mascotas: e.mascotas ? "Sí" : "No",
      kit: e.incluyeKitBienvenida ? "Sí" : "",
      estado: ETIQUETA_ESTADO_ENTREGA[e.estado],
    }),
  });

  ngOnInit(): void {
    void this.cargar();
    void this.api
      .configuracion()
      .then((c) => this.horario.set(c.horarioEntrega))
      .catch(() => undefined);
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    const f = this.fecha();
    try {
      const lista = await this.api.entregas(f);
      if (this.fecha() === f) this.entregas.set(lista);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudieron cargar las entregas"));
    } finally {
      this.cargando.set(false);
    }
  }

  mover(dias: number): void {
    this.irA(sumarDias(this.fecha(), dias));
  }

  irA(fecha: string): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return;
    this.fecha.set(fecha);
    this.tabla.limpiar();
    void this.cargar();
  }

  async entregar(e: EntregaDelDia): Promise<void> {
    try {
      const r = await this.api.actualizarEntrega(e.id, { estado: "entregada" });
      this.avisos.exito(`${e.codigo} entregado`);
      if (r.aviso) this.avisos.error(r.aviso);
      await this.cargar();
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo marcar la entrega"));
    }
  }

  async cancelar(e: EntregaDelDia): Promise<void> {
    const motivo = await this.dialogo.pedirTexto({
      titulo: `¿No se entrega ${e.codigo} este día?`,
      detalle: "La entrega queda cancelada. Si se va a llevar otro sábado, reprográmala desde el detalle de la suscripción.",
      aceptar: "Marcar como no entregada",
      peligro: true,
      campo: { etiqueta: "Motivo", opciones: ["No había nadie", "Pidió no recibir", "Otro"] },
    });
    if (motivo === null) return;
    try {
      await this.api.actualizarEntrega(e.id, { estado: "cancelada", notas: motivo });
      this.avisos.exito(`${e.codigo}: entrega cancelada`);
      await this.cargar();
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo cancelar la entrega"));
    }
  }
}
