import { Component, HostListener, OnInit, inject, input, output, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { AvisosService } from "../../core/avisos/avisos.service";
import { mensajeError } from "../../core/http/errores";
import { ReclamosService, type Reclamo } from "../../core/reclamos/reclamos.service";
import { IconComponent } from "../../shared/icon/icon.component";
import { entregaPorDefecto } from "./acciones-reclamo";

/**
 * «Rehacer y reenviar»: crea una reposición sin costo (mismo arreglo y
 * destino) que pasa por Producción. Pide fecha y hora de entrega (por
 * defecto, dentro de 2 h en Lima) y una nota opcional.
 */
@Component({
  selector: "app-rehacer-reclamo",
  imports: [IconComponent, RouterLink],
  template: `
    <div class="modal-fondo" (click)="fondo($event)">
      <div class="modal max-w-[520px]" role="dialog" aria-modal="true" aria-labelledby="rehacer-titulo">
        <div class="modal-cabecera items-center">
          <div>
            <h2 id="rehacer-titulo" class="text-[22px] font-bold text-brand-darker">Rehacer y reenviar {{ reclamo().codigo }}</h2>
            <p class="text-[14px] text-muted">Se crea una reposición sin costo con el mismo arreglo y destino. Pasa por Producción y descuenta stock.</p>
          </div>
          <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] hover:bg-brand-soft" (click)="cerrar.emit()" aria-label="Cerrar" title="Cerrar">
            <app-icon name="cerrar" [size]="20" />
          </button>
        </div>

        <div class="modal-cuerpo">
          @if (creado(); as c) {
            <p class="text-[15px]">
              Reposición <a [routerLink]="['/pedidos', c.id]" class="font-bold hover:underline" (click)="cerrar.emit()">{{ c.codigo }}</a> creada. Ya está en Producción.
            </p>
          } @else {
            <p class="rounded-[10px] bg-brand-soft px-3.5 py-2.5 text-[14px]"><strong class="font-semibold">{{ reclamo().motivoEtiqueta }}:</strong> {{ reclamo().descripcion }}</p>
            <div class="grid grid-cols-2 gap-3">
              <label class="block">
                <span class="field-label">Fecha de entrega</span>
                <input type="date" class="input" [value]="fecha()" (input)="fecha.set($any($event.target).value)" />
              </label>
              <label class="block">
                <span class="field-label">Hora de entrega</span>
                <input type="time" class="input" [value]="hora()" (input)="hora.set($any($event.target).value)" />
              </label>
            </div>
            <label class="block">
              <span class="field-label">Nota para Producción (opcional)</span>
              <input type="text" class="input" maxlength="300" [value]="nota()" (input)="nota.set($any($event.target).value)" placeholder="Ej. rosas más abiertas, revisar el papel" />
            </label>
            @if (error()) {
              <p class="rounded-[10px] bg-[#FBE4E2] px-3.5 py-2.5 text-[14px] text-[#9B1C15]" role="alert">{{ error() }}</p>
            }
          }
        </div>

        <div class="modal-pie">
          @if (creado(); as c) {
            <button type="button" class="btn-secondary" (click)="cerrar.emit()">Cerrar</button>
            <a [routerLink]="['/pedidos', c.id]" class="btn-primary" (click)="cerrar.emit()">Ver {{ c.codigo }}</a>
          } @else {
            <button type="button" class="btn-secondary" (click)="cerrar.emit()" [disabled]="guardando()">Volver</button>
            <button type="button" class="btn-primary" (click)="rehacer()" [disabled]="guardando() || !fecha() || !hora()">
              {{ guardando() ? "Creando…" : "Crear reposición" }}
            </button>
          }
        </div>
      </div>
    </div>
  `,
})
export class RehacerReclamoComponent implements OnInit {
  private readonly api = inject(ReclamosService);
  private readonly avisos = inject(AvisosService);

  readonly reclamo = input.required<Reclamo>();
  readonly cerrar = output<void>();
  readonly rehecho = output<{ id: string; codigo: string }>();

  readonly fecha = signal("");
  readonly hora = signal("");
  readonly nota = signal("");
  readonly guardando = signal(false);
  readonly error = signal<string | null>(null);
  readonly creado = signal<{ id: string; codigo: string } | null>(null);

  ngOnInit(): void {
    const d = entregaPorDefecto();
    this.fecha.set(d.fecha);
    this.hora.set(d.hora);
  }

  async rehacer(): Promise<void> {
    this.guardando.set(true);
    this.error.set(null);
    try {
      const r = await this.api.rehacer(this.reclamo().id, {
        fechaEntrega: this.fecha(),
        horaEntrega: this.hora().slice(0, 5),
        nota: this.nota().trim() || undefined,
      });
      this.creado.set(r.pedido);
      this.avisos.exito(`Reposición ${r.pedido.codigo} creada`, `Reclamo de ${this.reclamo().codigo} rehecho.`);
      this.api.refrescar();
      this.rehecho.emit(r.pedido);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo crear la reposición."));
    } finally {
      this.guardando.set(false);
    }
  }

  @HostListener("document:keydown.escape")
  escape(): void {
    if (!this.guardando()) this.cerrar.emit();
  }

  fondo(e: MouseEvent): void {
    if (e.target === e.currentTarget && !this.guardando()) this.cerrar.emit();
  }
}
