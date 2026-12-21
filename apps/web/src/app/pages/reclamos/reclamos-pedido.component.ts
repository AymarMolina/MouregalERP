import { DatePipe } from "@angular/common";
import { Component, OnInit, inject, input, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { AvisosService } from "../../core/avisos/avisos.service";
import { DialogoService } from "../../core/dialogo/dialogo.service";
import { CLASE_ESTADO_RECLAMO, ETIQUETA_ESTADO_RECLAMO, ReclamosService, type Reclamo } from "../../core/reclamos/reclamos.service";
import { CLASE_ESTADO_PEDIDO, ETIQUETA_ESTADO_PEDIDO } from "../../core/util/formato";
import { cerrarReclamoConDialogo } from "./acciones-reclamo";
import { RehacerReclamoComponent } from "./rehacer-reclamo.component";

/** Reclamos de un pedido (en su detalle), con «Rehacer y reenviar» y «Cerrar sin rehacer». */
@Component({
  selector: "app-reclamos-pedido",
  imports: [DatePipe, RouterLink, RehacerReclamoComponent],
  template: `
    @if (lista().length) {
      <section class="card" data-tour="detalle-reclamos">
        <h2 class="panel-title mb-3">Reclamos</h2>
        <ul class="divide-y divide-line">
          @for (r of lista(); track r.id) {
            <li class="flex flex-wrap items-start justify-between gap-3 py-3">
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="font-semibold">{{ r.motivoEtiqueta }}</span>
                  <span [class]="'badge ' + claseReclamo[r.estado]">{{ etiquetaReclamo[r.estado] }}</span>
                  <span class="text-[13px] text-muted">{{ r.createdAt | date: "dd/MM/yyyy HH:mm" }}@if (r.registradoPor) { · {{ r.registradoPor }}}</span>
                </div>
                <p class="mt-1">{{ r.descripcion }}</p>
                @if (r.codigoReposicion && r.pedidoReposicionId) {
                  <p class="mt-1 text-[14px]">
                    Reposición <a [routerLink]="['/pedidos', r.pedidoReposicionId]" class="font-bold hover:underline">{{ r.codigoReposicion }}</a>
                    @if (r.estadoReposicion) {
                      <span [class]="'badge ml-1 ' + claseEstado[r.estadoReposicion]">{{ etiquetaEstado[r.estadoReposicion] }}</span>
                    }
                  </p>
                } @else if (r.resolucion) {
                  <p class="mt-1 text-[14px] text-muted">Resolución: {{ r.resolucion }}</p>
                }
              </div>
              @if (puedeGestionar() && r.estado === "abierto") {
                <div class="flex flex-wrap gap-2">
                  <button type="button" class="btn-secondary !min-h-[36px] !px-3 !text-[13px]" (click)="rehaciendo.set(r)">Rehacer y reenviar</button>
                  <button type="button" class="btn-text !text-[13px]" (click)="cerrar(r)">Cerrar sin rehacer</button>
                </div>
              }
            </li>
          }
        </ul>
      </section>
    }
    @if (rehaciendo(); as r) {
      <app-rehacer-reclamo [reclamo]="r" (cerrar)="rehaciendo.set(null)" (rehecho)="cargar()" />
    }
  `,
})
export class ReclamosPedidoComponent implements OnInit {
  private readonly api = inject(ReclamosService);
  private readonly avisos = inject(AvisosService);
  private readonly dialogo = inject(DialogoService);

  readonly pedidoId = input.required<string>();
  readonly puedeGestionar = input(false);

  readonly claseReclamo = CLASE_ESTADO_RECLAMO;
  readonly etiquetaReclamo = ETIQUETA_ESTADO_RECLAMO;
  readonly claseEstado = CLASE_ESTADO_PEDIDO;
  readonly etiquetaEstado = ETIQUETA_ESTADO_PEDIDO;

  readonly lista = signal<Reclamo[]>([]);
  readonly rehaciendo = signal<Reclamo | null>(null);

  ngOnInit(): void {
    void this.cargar();
  }

  async cargar(): Promise<void> {
    try {
      this.lista.set(await this.api.listar({ pedido: this.pedidoId() }));
    } catch {
      // Sin la lista, el detalle del pedido sigue sirviendo.
    }
  }

  async cerrar(r: Reclamo): Promise<void> {
    if (await cerrarReclamoConDialogo(r, { dialogo: this.dialogo, api: this.api, avisos: this.avisos })) await this.cargar();
  }
}
