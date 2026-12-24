import { Component, HostListener, OnInit, computed, inject, input, output, signal } from "@angular/core";
import { AvisosService } from "../../core/avisos/avisos.service";
import { CreditoService, type ResultadoPagoDeuda } from "../../core/clientes/credito.service";
import { mensajeError } from "../../core/http/errores";
import { soles } from "../../core/util/formato";
import { CobroComponent, type EstadoCobro } from "../../shared/cobro/cobro.component";
import { FotosCobroService } from "../../shared/cobro/fotos-cobro";
import { IconComponent } from "../../shared/icon/icon.component";

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * «Registrar pago de deuda»: el cliente paga todo o parte de lo que debe, en
 * uno o varios métodos. El API lo reparte de la deuda más antigua a la más
 * nueva; el efectivo entra a la caja de quien cobra.
 */
@Component({
  selector: "app-pago-deuda",
  imports: [CobroComponent, IconComponent],
  template: `
    <div class="modal-fondo" (click)="fondo($event)">
      <div class="modal max-w-[600px]" role="dialog" aria-modal="true" aria-labelledby="pago-deuda-titulo">
        <div class="modal-cabecera items-center">
          <div>
            <h2 id="pago-deuda-titulo" class="text-[22px] font-bold text-brand-darker">Pago de deuda · {{ cliente() }}</h2>
            <p class="text-[14px] text-muted">Debe <strong class="font-bold text-saldo-fg tabular-nums">{{ soles(deuda()) }}</strong>. Se descuenta de la deuda más antigua a la más nueva.</p>
          </div>
          <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] hover:bg-brand-soft" (click)="cerrar.emit()" aria-label="Cerrar" title="Cerrar">
            <app-icon name="cerrar" [size]="20" />
          </button>
        </div>

        <div class="modal-cuerpo">
          @if (resultado(); as r) {
            <p class="text-[16px] font-semibold" role="status">{{ textoResultado(r) }}</p>
            @if (r.pedidos.length) {
              <p class="text-[14px] text-muted">Se aplicó a {{ r.pedidos.join(", ") }}.</p>
            }
          } @else {
            <div>
              <label class="field-label" for="montoDeuda">¿Cuánto paga?</label>
              <div class="flex flex-wrap items-center gap-3">
                <div class="relative max-w-[10rem]">
                  <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">S/</span>
                  <input id="montoDeuda" type="number" step="0.01" min="0.01" [max]="deuda()" class="input pl-8 text-right tabular" [value]="monto()" (input)="monto.set($any($event.target).value)" />
                </div>
                @if (montoNum() !== deuda()) {
                  <button type="button" class="btn-text text-[13px]" (click)="monto.set(deuda().toFixed(2))">Todo ({{ soles(deuda()) }})</button>
                }
              </div>
              @if (montoNum() > deuda()) {
                <p class="mt-1 text-[13px] text-red-700">Debe {{ soles(deuda()) }}; no puede pagar más.</p>
              } @else if (montoNum() > 0 && montoNum() < deuda()) {
                <p class="mt-1 text-[13px] text-muted">Quedará debiendo {{ soles(deuda() - montoNum()) }}.</p>
              }
            </div>
            <div>
              <span class="field-label">¿Cómo paga?</span>
              <app-cobro [monto]="montoValido() ? montoNum() : 0" (cambio)="cobro.set($event)" />
            </div>
            @if (error()) {
              <p class="rounded-[10px] bg-[#FBE4E2] px-3.5 py-2.5 text-[14px] text-[#9B1C15]" role="alert">{{ error() }}</p>
            }
          }
        </div>

        <div class="modal-pie">
          @if (resultado()) {
            <button type="button" class="btn-secondary" (click)="cerrar.emit()">Cerrar</button>
          } @else {
            <button type="button" class="btn-secondary" (click)="cerrar.emit()" [disabled]="guardando()">Volver</button>
            <button type="button" class="btn-primary" (click)="pagar()" [disabled]="guardando() || !montoValido() || !!cobro().error || !cobro().partes.length">
              {{ guardando() ? "Registrando…" : "Registrar " + soles(montoValido() ? montoNum() : 0) }}
            </button>
          }
        </div>
      </div>
    </div>
  `,
})
export class PagoDeudaComponent implements OnInit {
  private readonly api = inject(CreditoService);
  private readonly avisos = inject(AvisosService);
  private readonly fotosCobro = inject(FotosCobroService);

  readonly clienteId = input.required<string>();
  readonly cliente = input.required<string>();
  readonly deuda = input.required<number>();
  readonly cerrar = output<void>();
  readonly pagado = output<ResultadoPagoDeuda>();

  readonly soles = soles;
  readonly monto = signal("");
  readonly cobro = signal<EstadoCobro>({ partes: [], error: null });
  readonly guardando = signal(false);
  readonly error = signal<string | null>(null);
  readonly resultado = signal<ResultadoPagoDeuda | null>(null);

  readonly montoNum = computed(() => r2(Number(this.monto()) || 0));
  readonly montoValido = computed(() => this.montoNum() > 0 && this.montoNum() <= this.deuda());

  ngOnInit(): void {
    this.monto.set(this.deuda().toFixed(2));
  }

  textoResultado(r: ResultadoPagoDeuda): string {
    return r.deudaQueda > 0
      ? `Pago de ${soles(r.cobrado)} registrado · debe ${soles(r.deudaQueda)}`
      : `Pago de ${soles(r.cobrado)} registrado · deuda saldada`;
  }

  async pagar(): Promise<void> {
    const partes = this.cobro().partes;
    if (!this.montoValido() || this.cobro().error || !partes.length) return;
    this.guardando.set(true);
    this.error.set(null);
    try {
      const r = await this.api.pagarDeuda(
        this.clienteId(),
        partes.map((p) => ({ metodo: p.metodo, monto: p.monto, referencia: p.referencia })),
      );
      await this.fotosCobro.subirFotosDePagos(r.pagos, partes);
      this.resultado.set(r);
      this.avisos.exito(this.textoResultado(r), this.cliente());
      this.pagado.emit(r);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo registrar el pago."));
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
