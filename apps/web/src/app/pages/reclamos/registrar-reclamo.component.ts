import { Component, HostListener, inject, input, output, signal } from "@angular/core";
import { MOTIVO_RECLAMO, type MotivoReclamo } from "@erp/shared";
import { AvisosService } from "../../core/avisos/avisos.service";
import { mensajeError } from "../../core/http/errores";
import { ReclamosService } from "../../core/reclamos/reclamos.service";
import { IconComponent } from "../../shared/icon/icon.component";

/** Formulario «Registrar reclamo» de un pedido: motivo y qué pasó. */
@Component({
  selector: "app-registrar-reclamo",
  imports: [IconComponent],
  template: `
    <div class="modal-fondo" (click)="fondo($event)">
      <div class="modal max-w-[520px]" role="dialog" aria-modal="true" aria-labelledby="reclamo-titulo">
        <div class="modal-cabecera items-center">
          <div>
            <h2 id="reclamo-titulo" class="text-[22px] font-bold text-brand-darker">Registrar reclamo · {{ codigo() }}</h2>
            <p class="text-[14px] text-muted">Queda abierto hasta que se rehaga el arreglo o se cierre con una resolución.</p>
          </div>
          <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] hover:bg-brand-soft" (click)="cerrar.emit()" aria-label="Cerrar" title="Cerrar">
            <app-icon name="cerrar" [size]="20" />
          </button>
        </div>
        <div class="modal-cuerpo">
          <fieldset>
            <legend class="field-label">Motivo</legend>
            <div class="flex flex-wrap gap-2">
              @for (m of motivos; track m.valor) {
                <button type="button" class="chip py-2" [class.chip-sel]="motivo() === m.valor" [attr.aria-pressed]="motivo() === m.valor" (click)="motivo.set(m.valor)">{{ m.etiqueta }}</button>
              }
            </div>
          </fieldset>
          <label class="block">
            <span class="field-label">¿Qué pasó?</span>
            <textarea class="input min-h-[96px]" maxlength="1000" [value]="descripcion()" (input)="descripcion.set($any($event.target).value)" placeholder="Ej. llegó una hora tarde y las rosas estaban abiertas"></textarea>
          </label>
          @if (error()) {
            <p class="rounded-[10px] bg-[#FBE4E2] px-3.5 py-2.5 text-[14px] text-[#9B1C15]" role="alert">{{ error() }}</p>
          }
        </div>
        <div class="modal-pie">
          <button type="button" class="btn-secondary" (click)="cerrar.emit()" [disabled]="guardando()">Volver</button>
          <button type="button" class="btn-primary" (click)="guardar()" [disabled]="guardando() || !motivo() || descripcion().trim().length < 3">
            {{ guardando() ? "Guardando…" : "Registrar reclamo" }}
          </button>
        </div>
      </div>
    </div>
  `,
})
export class RegistrarReclamoComponent {
  private readonly api = inject(ReclamosService);
  private readonly avisos = inject(AvisosService);

  readonly pedidoId = input.required<string>();
  readonly codigo = input.required<string>();
  readonly cerrar = output<void>();
  readonly registrado = output<void>();

  readonly motivos = MOTIVO_RECLAMO;
  readonly motivo = signal<MotivoReclamo | null>(null);
  readonly descripcion = signal("");
  readonly guardando = signal(false);
  readonly error = signal<string | null>(null);

  async guardar(): Promise<void> {
    const motivo = this.motivo();
    if (!motivo) return;
    this.guardando.set(true);
    this.error.set(null);
    try {
      await this.api.registrar(this.pedidoId(), { motivo, descripcion: this.descripcion().trim() });
      this.avisos.exito(`Reclamo de ${this.codigo()} registrado`);
      this.api.refrescar();
      this.registrado.emit();
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo registrar el reclamo."));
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
