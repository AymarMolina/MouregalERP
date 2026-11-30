import { Component, HostListener, OnDestroy, OnInit, computed, inject, input, output, signal } from "@angular/core";
import { CATEGORIA_GASTO, ETIQUETA_CATEGORIA_GASTO, type CategoriaGasto } from "@erp/shared";
import { AvisosService } from "../../core/avisos/avisos.service";
import { GastosService, type Gasto } from "../../core/gastos/gastos.service";
import { mensajeError } from "../../core/http/errores";
import { hoyLima, soles } from "../../core/util/formato";
import { IconComponent } from "../../shared/icon/icon.component";

const METODOS = ["Efectivo", "Yape", "Plin", "Transferencia", "Tarjeta"];

/** Reduce la foto del comprobante en el navegador (~150–300 KB). */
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

/** Modal para registrar o corregir un gasto operativo. */
@Component({
  selector: "app-gasto-form",
  imports: [IconComponent],
  template: `
    <div class="modal-fondo" (click)="fondo($event)">
      <div class="modal max-w-[760px]" role="dialog" aria-modal="true" aria-labelledby="gasto-titulo">
        <div class="modal-cabecera items-center">
          <div>
            <h2 id="gasto-titulo" class="text-[22px] font-bold text-brand-darker">{{ gasto() ? "Corregir gasto" : "Registrar gasto" }}</h2>
            <p class="text-[14px] text-muted">Luz, agua, sueldos, alquiler… Solo lo ve el admin.</p>
          </div>
          <button type="button" class="flex h-11 w-11 items-center justify-center rounded-[10px] hover:bg-brand-soft" (click)="cerrar.emit()" aria-label="Cerrar" title="Cerrar">
            <app-icon name="cerrar" [size]="20" />
          </button>
        </div>

        <div class="modal-cuerpo">
          <div>
            <span class="field-label">¿De qué es el gasto?</span>
            <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
              @for (c of categorias; track c) {
                <button
                  type="button"
                  class="rounded-[10px] border px-3 py-2.5 text-left text-[14px] font-semibold transition hover:border-brand-darker"
                  [class.border-brand-darker]="categoria() === c"
                  [class.bg-brand-darker]="categoria() === c"
                  [class.text-white]="categoria() === c"
                  [class.border-brand-input]="categoria() !== c"
                  (click)="categoria.set(c)"
                  [attr.aria-pressed]="categoria() === c"
                >
                  {{ etiqueta[c] }}
                </button>
              }
            </div>
          </div>

          <div class="grid gap-4 md:grid-cols-[minmax(0,1fr)_200px]">
            <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label class="block sm:col-span-2">
                <span class="field-label">Monto (S/)</span>
                <input type="number" inputmode="decimal" min="0" step="0.10" class="input text-[22px] font-bold" [value]="monto()" (input)="monto.set($any($event.target).value)" placeholder="0.00" />
              </label>
              <label class="block">
                <span class="field-label">Fecha de pago</span>
                <input type="date" class="input" [value]="fecha()" (input)="cambiarFecha($any($event.target).value)" />
              </label>
              <label class="block">
                <span class="field-label">Mes al que corresponde</span>
                <input type="month" class="input" [value]="periodo()" (input)="periodo.set($any($event.target).value)" />
              </label>
              <label class="block">
                <span class="field-label">{{ categoria() === "sueldos" ? "¿A quién?" : "¿A quién se pagó? (opcional)" }}</span>
                <input type="text" class="input" maxlength="120" [value]="beneficiario()" (input)="beneficiario.set($any($event.target).value)" [placeholder]="categoria() === 'sueldos' ? 'Nombre de la persona' : 'Ej. Luz del Sur, Sedapal'" />
              </label>
              <label class="block">
                <span class="field-label">¿Cómo se pagó?</span>
                <select class="input" [value]="metodo()" (change)="metodo.set($any($event.target).value)">
                  <option value="">—</option>
                  @for (m of metodos; track m) { <option [value]="m">{{ m }}</option> }
                </select>
              </label>
              <label class="block sm:col-span-2">
                <span class="field-label">Detalle (opcional)</span>
                <input type="text" class="input" maxlength="300" [value]="descripcion()" (input)="descripcion.set($any($event.target).value)" placeholder="Ej. Recibo de octubre, quincena 2" />
              </label>
            </div>

            <div>
              <span class="field-label">Comprobante (opcional)</span>
              <label class="relative flex aspect-[3/4] w-full cursor-pointer items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-brand-input bg-brand-band hover:border-brand">
                @if (vista(); as src) {
                  <img [src]="src" alt="Comprobante del gasto" class="h-full w-full object-cover" />
                  <span class="absolute inset-x-0 bottom-0 bg-white/90 py-1.5 text-center text-[13px] font-semibold text-brand-darker">Tocar para cambiar</span>
                } @else {
                  <span class="flex flex-col items-center gap-2 p-3 text-center">
                    <span class="flex h-11 w-11 items-center justify-center rounded-full bg-white text-brand"><app-icon name="foto" [size]="20" /></span>
                    <span class="text-[13.5px] font-semibold">Foto del recibo</span>
                  </span>
                }
                <input type="file" accept="image/*" capture="environment" class="sr-only" (change)="elegir($event)" aria-label="Foto del comprobante" />
              </label>
            </div>
          </div>
          @if (error()) {
            <p class="text-[14px] font-semibold text-error" role="alert">{{ error() }}</p>
          }
        </div>

        <div class="modal-pie">
          <button type="button" class="btn-secondary" (click)="cerrar.emit()">Cancelar</button>
          <button type="button" class="btn-primary" [disabled]="guardando() || !valido()" (click)="guardar()">
            {{ guardando() ? "Guardando..." : valido() ? "Guardar " + soles(montoNumero()) : "Guardar gasto" }}
          </button>
        </div>
      </div>
    </div>
  `,
})
export class GastoFormComponent implements OnInit, OnDestroy {
  private readonly api = inject(GastosService);
  private readonly avisos = inject(AvisosService);

  /** Gasto a corregir; vacío para uno nuevo. */
  readonly gasto = input<Gasto | null>(null);
  /** Mes en pantalla: un gasto nuevo se propone para ese mes. */
  readonly periodoInicial = input<string>(hoyLima().slice(0, 7));
  readonly guardado = output<void>();
  readonly cerrar = output<void>();

  readonly categorias = CATEGORIA_GASTO;
  readonly etiqueta = ETIQUETA_CATEGORIA_GASTO;
  readonly metodos = METODOS;
  readonly soles = soles;

  readonly categoria = signal<CategoriaGasto | null>(null);
  readonly monto = signal("");
  readonly fecha = signal(hoyLima());
  readonly periodo = signal(hoyLima().slice(0, 7));
  readonly beneficiario = signal("");
  readonly metodo = signal("");
  readonly descripcion = signal("");
  readonly foto = signal<Blob | null>(null);
  readonly vista = signal<string | null>(null);
  readonly guardando = signal(false);
  readonly error = signal<string | null>(null);

  readonly montoNumero = computed(() => Number(this.monto()));
  readonly valido = computed(() => !!this.categoria() && this.monto() !== "" && this.montoNumero() > 0 && !!this.fecha() && !!this.periodo());

  async ngOnInit(): Promise<void> {
    const g = this.gasto();
    if (!g) {
      this.periodo.set(this.periodoInicial());
      return;
    }
    this.categoria.set(g.categoria);
    this.monto.set(String(Number(g.monto)));
    this.fecha.set(g.fecha);
    this.periodo.set(g.periodo);
    this.beneficiario.set(g.beneficiario ?? "");
    this.metodo.set(g.metodo ?? "");
    this.descripcion.set(g.descripcion ?? "");
    if (g.tieneComprobante) {
      try {
        this.ponerVista(URL.createObjectURL(await this.api.comprobante(g.id)));
      } catch {
        // Sin la foto anterior se puede subir otra.
      }
    }
  }

  /** Al cambiar la fecha de un gasto nuevo, el mes la sigue. */
  cambiarFecha(valor: string): void {
    this.fecha.set(valor);
    if (!this.gasto() && valor) this.periodo.set(valor.slice(0, 7));
  }

  async elegir(evento: Event): Promise<void> {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0];
    entrada.value = "";
    if (!archivo) return;
    try {
      const blob = await comprimir(archivo);
      this.foto.set(blob);
      this.ponerVista(URL.createObjectURL(blob));
    } catch {
      this.error.set("No se pudo leer la foto. Prueba con otra.");
    }
  }

  async guardar(): Promise<void> {
    if (!this.valido()) return;
    this.guardando.set(true);
    this.error.set(null);
    try {
      await this.api.guardar(
        {
          categoria: this.categoria()!,
          monto: this.montoNumero(),
          fecha: this.fecha(),
          periodo: this.periodo(),
          beneficiario: this.beneficiario().trim() || undefined,
          metodo: this.metodo() || undefined,
          descripcion: this.descripcion().trim() || undefined,
        },
        this.foto(),
        this.gasto()?.id,
      );
      this.avisos.exito(`Gasto de ${soles(this.montoNumero())} guardado`);
      this.guardado.emit();
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo guardar el gasto"));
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
