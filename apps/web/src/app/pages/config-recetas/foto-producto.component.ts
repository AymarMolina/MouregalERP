import { Component, HostListener, OnDestroy, computed, inject, input, output, signal } from "@angular/core";
import { AvisosService } from "../../core/avisos/avisos.service";
import type { Producto } from "../../core/catalogo/catalogo.types";
import { ProductosService } from "../../core/catalogo/productos.service";
import { mensajeError } from "../../core/http/errores";
import { soles } from "../../core/util/formato";
import { IconComponent } from "../../shared/icon/icon.component";

/** Lado mayor de la foto de catálogo: nítida en las tarjetas y liviana (~80–150 KB). */
const LADO_MAX_CATALOGO = 1000;
const TIPOS = ["image/jpeg", "image/png", "image/webp"];

/** Reduce la foto en el navegador (respeta la orientación EXIF). WebP si el navegador lo genera; si no, JPEG. */
async function comprimirFoto(archivo: File): Promise<Blob> {
  const bmp = await createImageBitmap(archivo, { imageOrientation: "from-image" });
  const escala = Math.min(1, LADO_MAX_CATALOGO / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * escala);
  canvas.height = Math.round(bmp.height * escala);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const aBlob = (tipo: string) => new Promise<Blob | null>((ok) => canvas.toBlob(ok, tipo, 0.85));
  const webp = await aBlob("image/webp");
  if (webp?.type === "image/webp") return webp;
  const jpeg = await aBlob("image/jpeg");
  if (!jpeg) throw new Error("No se pudo procesar la foto");
  return jpeg;
}

/**
 * Modal "Foto del producto": muestra la foto grande, deja elegir o arrastrar
 * una nueva y la previsualiza (ya reducida) antes de guardar. Quitar la foto
 * también se confirma con "Guardar". Nada cambia hasta entonces.
 */
@Component({
  selector: "app-foto-producto",
  imports: [IconComponent],
  template: `
    <div class="modal-fondo" (click)="fondo($event)">
      <div class="modal max-w-[960px]" role="dialog" aria-modal="true" aria-labelledby="foto-titulo">
        <div class="modal-cabecera">
          <div>
            <h2 id="foto-titulo" class="text-[22px] font-bold text-brand-darker">Foto del producto</h2>
            <p class="text-[14px] text-muted">{{ producto().nombre }}</p>
          </div>
          <button type="button" class="flex h-11 w-11 items-center justify-center rounded-[10px] hover:bg-brand-soft" (click)="cerrar.emit()" aria-label="Cerrar" title="Cerrar">
            <app-icon name="cerrar" [size]="20" />
          </button>
        </div>

        <div class="modal-cuerpo">
          <div class="grid gap-6 md:grid-cols-[minmax(0,1fr)_260px]">
            <!-- Foto grande: también es la zona para soltar una foto. -->
            <div>
              <div
                class="relative flex aspect-[4/5] max-h-[60vh] w-full items-center justify-center overflow-hidden rounded-2xl border-2 transition"
                [class.border-dashed]="!vista()"
                [class.border-brand-input]="!arrastrando()"
                [class.border-brand]="arrastrando()"
                [class.bg-brand-soft]="arrastrando()"
                [class.bg-brand-band]="!arrastrando()"
                (dragover)="sobre($event)"
                (dragleave)="arrastrando.set(false)"
                (drop)="soltar($event)"
              >
                @if (procesando()) {
                  <span class="text-[15px] font-medium text-muted">Preparando la foto...</span>
                } @else if (vista()) {
                  <img [src]="vista()"[alt]="'Foto de ' + producto().nombre" class="h-full w-full object-contain" />
                  <span class="absolute left-3 top-3 rounded-full px-3 py-1 text-[13px] font-semibold" [class]="etiquetaClase()">{{ etiqueta() }}</span>
                } @else {
                  <button type="button" class="flex flex-col items-center gap-3 p-8 text-center" (click)="selector.click()">
                    <span class="flex h-16 w-16 items-center justify-center rounded-full bg-white text-brand"><app-icon name="foto" [size]="28" /></span>
                    <span class="text-[16px] font-semibold text-text">{{ quitar() ? "La foto se quitará al guardar" : "Arrastra una foto aquí" }}</span>
                    <span class="text-[14px] text-muted">o toca para elegirla de tu equipo</span>
                  </button>
                }
              </div>
              <input #selector type="file" [accept]="tipos" class="sr-only" (change)="elegir($event)" aria-label="Elegir foto" />
              <div class="mt-3 flex flex-wrap items-center gap-2">
                <button type="button" class="btn-secondary" [disabled]="procesando() || guardando()" (click)="selector.click()">
                  {{ tieneFoto() || nueva() ? "Elegir otra foto" : "Elegir foto" }}
                </button>
                @if (nueva() || quitar()) {
                  <button type="button" class="btn-text" (click)="deshacer()">Deshacer cambio</button>
                } @else if (producto().imagenUrl) {
                  <button type="button" class="btn-text text-error" (click)="marcarQuitar()">Quitar foto</button>
                }
              </div>
              @if (error()) {
                <p class="mt-2 text-[14px] font-semibold text-error" role="alert">{{ error() }}</p>
              }
            </div>

            <!-- Cómo se verá en Nuevo pedido y Venta rápida. -->
            <div class="space-y-3">
              <div>
                <h3 class="mb-2 text-[14px] font-semibold">Así se verá al vender</h3>
                <div class="overflow-hidden rounded-xl border border-brand-line/80 bg-white">
                  <div class="aspect-[4/5] w-full bg-brand-band">
                    @if (vista(); as src) {
                      <img [src]="src" alt="" class="h-full w-full object-cover" />
                    } @else {
                      <div class="flex h-full w-full items-center justify-center text-muted"><app-icon name="foto" [size]="24" /></div>
                    }
                  </div>
                  <div class="px-3 py-2.5">
                    <div class="truncate text-[15px] font-semibold">{{ producto().nombre }}</div>
                    @if (precioDesde() !== null) {
                      <div class="text-[14px] text-muted">desde {{ soles(precioDesde()!) }}</div>
                    }
                  </div>
                </div>
              </div>

              @if (nueva() && producto().imagenUrl) {
                <div class="flex items-center gap-3">
                  <img [src]="producto().imagenUrl" alt="Foto actual" class="h-[72px] w-[58px] rounded-lg border border-brand-line/80 object-cover" />
                  <span class="text-[14px] text-muted">Foto actual. Se reemplaza al guardar.</span>
                </div>
              }

              <p class="text-[14px] text-muted">Mejor una foto vertical del ramo, con buena luz. JPG, PNG o WebP.</p>
            </div>
          </div>
        </div>

        <div class="modal-pie">
          <button type="button" class="btn-secondary" (click)="cerrar.emit()">Cancelar</button>
          <button type="button" class="btn-primary" [disabled]="!hayCambio() || guardando() || procesando()" (click)="guardar()">
            {{ guardando() ? "Guardando..." : quitar() ? "Quitar foto" : "Guardar foto" }}
          </button>
        </div>
      </div>
    </div>
  `,
})
export class FotoProductoComponent implements OnDestroy {
  private readonly api = inject(ProductosService);
  private readonly avisos = inject(AvisosService);

  readonly producto = input.required<Producto>();
  /** Nueva URL de la foto (o null si se quitó). */
  readonly guardado = output<string | null>();
  readonly cerrar = output<void>();

  readonly tipos = TIPOS.join(",");
  readonly soles = soles;

  readonly nueva = signal<{ blob: Blob; url: string } | null>(null);
  readonly quitar = signal(false);
  readonly procesando = signal(false);
  readonly guardando = signal(false);
  readonly arrastrando = signal(false);
  readonly error = signal<string | null>(null);

  readonly tieneFoto = computed(() => !!this.producto().imagenUrl && !this.quitar());
  readonly vista = computed(() => this.nueva()?.url ?? (this.quitar() ? null : this.producto().imagenUrl));
  readonly hayCambio = computed(() => !!this.nueva() || this.quitar());
  readonly etiqueta = computed(() => (this.nueva() ? "Foto nueva, sin guardar" : "Foto actual"));
  readonly etiquetaClase = computed(() => (this.nueva() ? "bg-brand-darker text-white" : "bg-white/90 text-text"));
  readonly precioDesde = computed(() => {
    const precios = this.producto()
      .tallas.filter((t) => t.activo)
      .map((t) => Number(t.precioBase))
      .filter((n) => n > 0);
    return precios.length ? Math.min(...precios) : null;
  });

  @HostListener("document:keydown.escape")
  escape(): void {
    if (!this.guardando()) this.cerrar.emit();
  }

  fondo(e: MouseEvent): void {
    if (e.target === e.currentTarget && !this.guardando()) this.cerrar.emit();
  }

  sobre(e: DragEvent): void {
    e.preventDefault();
    this.arrastrando.set(true);
  }

  soltar(e: DragEvent): void {
    e.preventDefault();
    this.arrastrando.set(false);
    const archivo = e.dataTransfer?.files?.[0];
    if (archivo) void this.preparar(archivo);
  }

  elegir(e: Event): void {
    const entrada = e.target as HTMLInputElement;
    const archivo = entrada.files?.[0];
    entrada.value = "";
    if (archivo) void this.preparar(archivo);
  }

  private async preparar(archivo: File): Promise<void> {
    this.error.set(null);
    if (!TIPOS.includes(archivo.type)) {
      this.error.set("Ese archivo no es una foto JPG, PNG o WebP.");
      return;
    }
    this.procesando.set(true);
    try {
      const blob = await comprimirFoto(archivo);
      this.limpiarNueva();
      this.nueva.set({ blob, url: URL.createObjectURL(blob) });
      this.quitar.set(false);
    } catch {
      this.error.set("No se pudo leer la foto. Prueba con otra.");
    } finally {
      this.procesando.set(false);
    }
  }

  marcarQuitar(): void {
    this.limpiarNueva();
    this.quitar.set(true);
  }

  deshacer(): void {
    this.limpiarNueva();
    this.quitar.set(false);
    this.error.set(null);
  }

  async guardar(): Promise<void> {
    const p = this.producto();
    this.guardando.set(true);
    this.error.set(null);
    try {
      const nueva = this.nueva();
      if (nueva) {
        const url = await this.api.subirImagen(p.id, nueva.blob);
        this.avisos.exito(`Foto de "${p.nombre}" guardada`);
        this.guardado.emit(url);
      } else if (this.quitar()) {
        await this.api.quitarImagen(p.id);
        this.avisos.exito(`Foto de "${p.nombre}" quitada`);
        this.guardado.emit(null);
      }
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo guardar la foto"));
    } finally {
      this.guardando.set(false);
    }
  }

  private limpiarNueva(): void {
    const n = this.nueva();
    if (n) URL.revokeObjectURL(n.url);
    this.nueva.set(null);
  }

  ngOnDestroy(): void {
    this.limpiarNueva();
  }
}
