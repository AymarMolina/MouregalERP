import { Component, HostListener, OnDestroy, OnInit, computed, inject, input, output, signal } from "@angular/core";
import { AvisosService } from "../../core/avisos/avisos.service";
import { mensajeError } from "../../core/http/errores";
import { PedidosService } from "../../core/pedidos/pedidos.service";
import { soles } from "../../core/util/formato";
import { IconComponent } from "../icon/icon.component";

/** Lo que el modal necesita del pedido (sirve el del tablero de Delivery o el detalle). */
export interface EnvioParaCosto {
  id: string;
  codigo: string;
  costoEnvio: string;
  envioCostoReal: string | null;
  envioTransportista: string | null;
  tieneEvidencia: boolean;
}

/** Reduce la foto en el navegador (respeta la orientación EXIF): ~150–300 KB. */
async function comprimir(archivo: File): Promise<Blob> {
  const bmp = await createImageBitmap(archivo, { imageOrientation: "from-image" });
  const escala = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * escala);
  canvas.height = Math.round(bmp.height * escala);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return new Promise((ok, mal) =>
    canvas.toBlob((b) => (b ? ok(b) : mal(new Error("No se pudo procesar la foto"))), "image/jpeg", 0.82),
  );
}

/**
 * Modal "Costo del envío": cuánto se le pagó de verdad al taxi o motorizado,
 * quién lo llevó y la foto de la evidencia (Yape, recibo o captura del app).
 * La tarifa que pagó el cliente se muestra para ver la diferencia al momento.
 */
@Component({
  selector: "app-costo-envio",
  imports: [IconComponent],
  template: `
    <div class="modal-fondo" (click)="fondo($event)">
      <div class="modal max-w-[720px]" role="dialog" aria-modal="true" aria-labelledby="costo-envio-titulo">
        <div class="modal-cabecera items-center">
          <div>
            <h2 id="costo-envio-titulo" class="text-[22px] font-bold text-brand-darker">Costo del envío · {{ envio().codigo }}</h2>
            <p class="text-[14px] text-muted">Lo que le pagaste al taxi o motorizado, con la foto que lo prueba.</p>
          </div>
          <button type="button" class="flex h-11 w-11 items-center justify-center rounded-[10px] hover:bg-brand-soft" (click)="cerrar.emit()" aria-label="Cerrar" title="Cerrar">
            <app-icon name="cerrar" [size]="20" />
          </button>
        </div>

        <div class="modal-cuerpo">
          <div class="grid gap-5 md:grid-cols-[minmax(0,1fr)_240px]">
            <div class="space-y-4">
              <label class="block">
                <span class="field-label">¿Cuánto le pagaste? (S/)</span>
                <input
                  type="number"
                  inputmode="decimal"
                  min="0"
                  step="0.10"
                  class="input text-[22px] font-bold"
                  [value]="monto()"
                  (input)="monto.set($any($event.target).value)"
                  placeholder="0.00"
                  autofocus
                />
              </label>
              <label class="block">
                <span class="field-label">¿Quién lo llevó? (opcional)</span>
                <input type="text" class="input" maxlength="120" [value]="transportista()" (input)="transportista.set($any($event.target).value)" placeholder="Ej. Juan · Indrive, Motorizado Carlos" />
              </label>

              <div class="grid grid-cols-3 gap-2 rounded-xl border border-brand-line p-3 text-center">
                <div>
                  <div class="text-[12px] text-muted">Cobrado al cliente</div>
                  <div class="text-[17px] font-bold tabular-nums">{{ soles(envio().costoEnvio) }}</div>
                </div>
                <div>
                  <div class="text-[12px] text-muted">Pagaste</div>
                  <div class="text-[17px] font-bold tabular-nums">{{ montoValido() ? soles(montoNumero()) : "—" }}</div>
                </div>
                <div>
                  <div class="text-[12px] text-muted">Diferencia</div>
                  <div class="text-[17px] font-bold tabular-nums" [class.text-positivo]="(diferencia() ?? 0) >= 0" [class.text-negativo]="(diferencia() ?? 0) < 0">
                    {{ diferencia() === null ? "—" : (diferencia()! >= 0 ? "+" : "−") + soles(abs(diferencia()!)) }}
                  </div>
                </div>
              </div>
              @if ((diferencia() ?? 0) < 0) {
                <p class="text-[13.5px] text-negativo">Costó más de lo que se cobró: la diferencia sale de la tienda.</p>
              }
            </div>

            <!-- Foto de la evidencia -->
            <div>
              <span class="field-label">Foto de la evidencia</span>
              <label
                class="relative flex aspect-[3/4] w-full cursor-pointer items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-brand-input bg-brand-band hover:border-brand"
              >
                @if (vista(); as src) {
                  <img [src]="src" alt="Evidencia del pago del envío" class="h-full w-full object-cover" />
                  <span class="absolute inset-x-0 bottom-0 bg-white/90 py-1.5 text-center text-[13px] font-semibold text-brand-darker">{{ nueva() ? "Foto nueva · tocar para cambiar" : "Tocar para cambiar" }}</span>
                } @else if (cargandoFoto()) {
                  <span class="text-[14px] text-muted">Cargando foto...</span>
                } @else {
                  <span class="flex flex-col items-center gap-2 p-4 text-center">
                    <span class="flex h-12 w-12 items-center justify-center rounded-full bg-white text-brand"><app-icon name="foto" [size]="22" /></span>
                    <span class="text-[14px] font-semibold">Tomar o subir foto</span>
                    <span class="text-[12.5px] text-muted">Yape, recibo o captura del app</span>
                  </span>
                }
                <input type="file" accept="image/*" capture="environment" class="sr-only" (change)="elegir($event)" aria-label="Foto de la evidencia" />
              </label>
            </div>
          </div>
          @if (error()) {
            <p class="text-[14px] font-semibold text-error" role="alert">{{ error() }}</p>
          }
        </div>

        <div class="modal-pie">
          <button type="button" class="btn-secondary" (click)="cerrar.emit()">Cancelar</button>
          <button type="button" class="btn-primary" [disabled]="guardando() || !puedeGuardar()" (click)="guardar()">
            {{ guardando() ? "Guardando..." : "Guardar costo del envío" }}
          </button>
        </div>
      </div>
    </div>
  `,
})
export class CostoEnvioComponent implements OnInit, OnDestroy {
  private readonly api = inject(PedidosService);
  private readonly avisos = inject(AvisosService);

  readonly envio = input.required<EnvioParaCosto>();
  readonly guardado = output<{ envioCostoReal: string; envioTransportista: string | null; tieneEvidencia: boolean }>();
  readonly cerrar = output<void>();

  readonly soles = soles;
  readonly abs = Math.abs;
  readonly monto = signal("");
  readonly transportista = signal("");
  readonly nueva = signal<Blob | null>(null);
  readonly vista = signal<string | null>(null);
  readonly cargandoFoto = signal(false);
  readonly guardando = signal(false);
  readonly error = signal<string | null>(null);

  readonly montoNumero = computed(() => Number(this.monto()));
  readonly montoValido = computed(() => this.monto() !== "" && this.montoNumero() > 0);
  readonly diferencia = computed(() =>
    this.montoValido() ? Math.round((Number(this.envio().costoEnvio) - this.montoNumero()) * 100) / 100 : null,
  );
  /** Monto válido y foto (nueva o la que ya estaba). */
  readonly puedeGuardar = computed(() => this.montoValido() && (!!this.nueva() || this.envio().tieneEvidencia));

  async ngOnInit(): Promise<void> {
    const e = this.envio();
    if (e.envioCostoReal) this.monto.set(String(Number(e.envioCostoReal)));
    this.transportista.set(e.envioTransportista ?? "");
    if (e.tieneEvidencia) {
      this.cargandoFoto.set(true);
      try {
        this.ponerVista(URL.createObjectURL(await this.api.evidenciaEnvio(e.id)));
      } catch {
        // Sin la foto anterior se puede subir otra.
      } finally {
        this.cargandoFoto.set(false);
      }
    }
  }

  async elegir(evento: Event): Promise<void> {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0];
    entrada.value = "";
    if (!archivo) return;
    this.error.set(null);
    try {
      const blob = await comprimir(archivo);
      this.nueva.set(blob);
      this.ponerVista(URL.createObjectURL(blob));
    } catch {
      this.error.set("No se pudo leer la foto. Prueba con otra.");
    }
  }

  async guardar(): Promise<void> {
    if (!this.puedeGuardar()) return;
    this.guardando.set(true);
    this.error.set(null);
    try {
      const r = await this.api.registrarCostoEnvio(this.envio().id, this.montoNumero(), this.transportista(), this.nueva());
      this.avisos.exito(`Costo del envío de ${this.envio().codigo} guardado`);
      this.guardado.emit(r);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo guardar el costo del envío"));
    } finally {
      this.guardando.set(false);
    }
  }

  private ponerVista(url: string): void {
    const anterior = this.vista();
    if (anterior) URL.revokeObjectURL(anterior);
    this.vista.set(url);
  }

  @HostListener("document:keydown.escape")
  escape(): void {
    if (!this.guardando()) this.cerrar.emit();
  }

  fondo(e: MouseEvent): void {
    if (e.target === e.currentTarget && !this.guardando()) this.cerrar.emit();
  }

  ngOnDestroy(): void {
    const v = this.vista();
    if (v) URL.revokeObjectURL(v);
  }
}
