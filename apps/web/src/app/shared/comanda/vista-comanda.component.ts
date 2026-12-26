import { Component, HostListener, OnInit, computed, inject, input, output, signal } from "@angular/core";
import { DomSanitizer, type SafeHtml } from "@angular/platform-browser";
import { ETIQUETA_DOCUMENTO } from "@erp/shared";
import { htmlComanda } from "../../core/comanda/comanda";
import { ComandaService, type DatosParaComanda } from "../../core/comanda/comanda.service";
import { mensajeError } from "../../core/http/errores";
import type { Pedido, PedidoDetalle } from "../../core/pedidos/pedidos.types";
import { AvisosService } from "../../core/avisos/avisos.service";
import { ImpresionService, type Impresora } from "../../core/impresion/impresion.service";
import { IconComponent } from "../icon/icon.component";

/**
 * Vista previa de la comanda: el ticket de 80 mm tal como sale de la impresora,
 * con el botón para imprimirlo.
 */
@Component({
  selector: "app-vista-comanda",
  imports: [IconComponent],
  template: `
    <div class="modal-fondo" (click)="fondo($event)">
      <div class="modal max-w-[560px]" role="dialog" aria-modal="true" aria-labelledby="vista-comanda-titulo">
        <div class="modal-cabecera items-center">
          <div>
            <h2 id="vista-comanda-titulo" class="text-[22px] font-bold text-brand-darker">Comanda {{ pedido().codigo }}</h2>
            <p class="text-[14px] text-muted">Así sale en la impresora de tickets (80 mm). Se pega al ramo.</p>
          </div>
          <button type="button" class="flex h-11 w-11 items-center justify-center rounded-[10px] hover:bg-brand-soft" (click)="cerrar.emit()" aria-label="Cerrar" title="Cerrar">
            <app-icon name="cerrar" [size]="20" />
          </button>
        </div>
        <div class="modal-cuerpo items-center bg-brand-band">
          @if (error()) {
            <p class="text-[14px] font-semibold text-error" role="alert">{{ error() }}</p>
          } @else if (html()) {
            <iframe
              class="block w-[304px] shrink-0 rounded-sm bg-white shadow-[0_1px_4px_rgba(0,0,0,0.18)]"
              [style.height.px]="alto()"
              [srcdoc]="html()"
              (load)="medir($event)"
              title="Vista previa de la comanda"
            ></iframe>
          } @else {
            <div class="skeleton h-[420px] w-[302px]" aria-label="Cargando la comanda"></div>
          }
        </div>
        @if (impresion.activas().length) {
          <div class="flex flex-wrap items-center gap-2 border-t border-brand-line px-6 py-3">
            <span class="text-[14px] text-muted">Mandar a:</span>
            @for (i of impresion.activas(); track i.id) {
              <button type="button" class="btn-secondary" [disabled]="mandando()" (click)="mandar(i)" [title]="papeles(i)">
                <app-icon name="imprimir" [size]="16" /> {{ i.nombre }}
              </button>
            }
          </div>
        }
        <div class="modal-pie">
          <button type="button" class="btn-secondary" (click)="cerrar.emit()">Cerrar</button>
          <button type="button" class="btn-primary" [disabled]="!detalle() || imprimiendo()" (click)="imprimir()">
            <app-icon name="imprimir" [size]="16" /> {{ imprimiendo() ? "Imprimiendo..." : "Imprimir comanda" }}
          </button>
        </div>
      </div>
    </div>
  `,
})
export class VistaComandaComponent implements OnInit {
  private readonly comanda = inject(ComandaService);
  private readonly avisos = inject(AvisosService);
  readonly impresion = inject(ImpresionService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly pedido = input.required<Pedido | PedidoDetalle>();
  readonly cerrar = output<void>();

  readonly datos = signal<DatosParaComanda | null>(null);
  readonly detalle = computed<PedidoDetalle | null>(() => this.datos()?.detalle ?? null);
  readonly error = signal<string | null>(null);
  readonly imprimiendo = signal(false);
  readonly mandando = signal(false);
  readonly alto = signal(420);
  // htmlComanda escapa todo dato del pedido, así que el HTML es seguro.
  readonly html = computed<SafeHtml | null>(() => {
    const d = this.datos();
    return d ? this.sanitizer.bypassSecurityTrustHtml(htmlComanda(d.detalle, d.observaciones)) : null;
  });

  async ngOnInit(): Promise<void> {
    try {
      this.datos.set(await this.comanda.paraComanda(this.pedido()));
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo cargar la comanda"));
    }
  }

  /** El iframe toma el alto del ticket, sin barra de desplazamiento. */
  medir(evento: Event): void {
    const doc = (evento.target as HTMLIFrameElement).contentDocument;
    if (!doc?.body) return;
    // Sin barras: el ticket mide 80 mm y el iframe crece hasta su alto.
    doc.documentElement.style.overflow = "hidden";
    this.alto.set(Math.ceil(doc.documentElement.scrollHeight) + 4);
  }

  async imprimir(): Promise<void> {
    const d = this.detalle();
    if (!d) return;
    this.imprimiendo.set(true);
    try {
      await this.comanda.imprimir(d);
    } finally {
      this.imprimiendo.set(false);
    }
  }

  papeles(i: Impresora): string {
    return `Sale: ${i.documentos.map((d) => ETIQUETA_DOCUMENTO[d]).join(" + ")}`;
  }

  /** A una impresora registrada, aunque esté conectada a otro equipo. */
  async mandar(i: Impresora): Promise<void> {
    this.mandando.set(true);
    try {
      await this.impresion.mandar(this.pedido().id, i.id);
      const conectada = i.enLinea || this.impresion.conectadas().has(i.id);
      this.avisos.exito(`${this.pedido().codigo} enviado a ${i.nombre}`, conectada ? undefined : "Está desconectada: saldrá cuando la conecten.");
    } catch (err) {
      this.avisos.error("No se pudo enviar a la impresora", mensajeError(err, ""));
    } finally {
      this.mandando.set(false);
    }
  }

  @HostListener("document:keydown.escape")
  escape(): void {
    this.cerrar.emit();
  }

  fondo(e: MouseEvent): void {
    if (e.target === e.currentTarget) this.cerrar.emit();
  }
}
