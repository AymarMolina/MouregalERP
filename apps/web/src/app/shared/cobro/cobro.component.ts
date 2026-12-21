import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from "@angular/core";
import type { MetodoCobroDirecto } from "@erp/shared";
import { soles } from "../../core/util/formato";
import { IconComponent, type NombreIcono } from "../icon/icon.component";
import { AvisoCajaComponent } from "./aviso-caja.component";

export interface ParteCobroUi {
  metodo: MetodoCobroDirecto;
  monto: number;
  referencia?: string;
  /**
   * Captura del pago (Yape, voucher). No viaja en el JSON: quien usa el
   * componente la sube después con `FotosCobroService.subirFotosDeCobro()`.
   */
  foto?: File;
}

/** Lo que el bloque de cobro le cuenta a quien lo usa. */
export interface EstadoCobro {
  partes: ParteCobroUi[];
  /** null = todo cuadra. */
  error: string | null;
  /** Vuelto del efectivo si escribió «Paga con» (negativo = no alcanza). */
  vuelto?: number | null;
}

type Modo = "soles" | "pct";

interface Linea {
  metodo: MetodoCobroDirecto;
  /** En soles, la primera línea se lleva lo que falta; las demás tienen monto escrito. */
  modo: Modo;
  monto: number | null;
  /** Porcentaje del total (modo "pct"). */
  pct: number | null;
  referencia: string;
  foto: File | null;
  fotoUrl: string | null;
}

export const METODOS_COBRO: { valor: MetodoCobroDirecto; etiqueta: string; icono: NombreIcono }[] = [
  { valor: "efectivo", etiqueta: "Efectivo", icono: "ventas" },
  { valor: "yape", etiqueta: "Yape", icono: "telefono" },
  { valor: "plin", etiqueta: "Plin", icono: "telefono" },
  { valor: "tarjeta", etiqueta: "Tarjeta", icono: "pagos" },
  { valor: "transferencia", etiqueta: "Transferencia", icono: "enlace" },
];

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const nuevaLinea = (metodo: MetodoCobroDirecto): Linea => ({
  metodo,
  modo: "soles",
  monto: null,
  pct: null,
  referencia: "",
  foto: null,
  fotoUrl: null,
});

/**
 * Cobro en uno o varios métodos. La primera línea siempre se lleva lo que
 * falta (no hay que sumar a mano): "10 en efectivo y 20 por Yape" es elegir
 * Yape, tocar "Dividir", escribir 10 y elegir Efectivo. Cada línea puede ir en
 * S/ o en % del total (30 % efectivo, 60 % Yape, 10 % Plin); la última línea
 * en % absorbe el redondeo. En efectivo calcula el vuelto. Las líneas que no
 * son efectivo pueden llevar la foto del pago.
 */
@Component({
  selector: "app-cobro",
  imports: [IconComponent, AvisoCajaComponent],
  template: `
    <div class="space-y-3">
      @for (l of lineas(); track $index; let i = $index) {
        <div class="rounded-xl border border-brand-line p-3" [class.bg-sidebar]="lineas().length > 1">
          <div class="flex flex-wrap items-center gap-2">
            @for (m of metodos; track m.valor) {
              <button
                type="button"
                class="chip py-2"
                [class.chip-sel]="l.metodo === m.valor"
                [attr.aria-pressed]="l.metodo === m.valor"
                (click)="elegirMetodo(i, m.valor)"
              >
                <app-icon [name]="m.icono" [size]="14" class="mr-1" /> {{ m.etiqueta }}
              </button>
            }
          </div>
          <div class="mt-3 flex flex-wrap items-center gap-3">
            @if (lineas().length > 1) {
              <div class="inline-flex overflow-hidden rounded-[8px] border border-brand-input" role="group" aria-label="Monto en soles o en porcentaje">
                <button type="button" class="h-10 min-w-[40px] px-2.5 text-[13px]" [class]="l.modo === 'soles' ? 'bg-brand-darker font-semibold text-white' : 'bg-white'" [attr.aria-pressed]="l.modo === 'soles'" (click)="cambiarModo(i, 'soles')">S/</button>
                <button type="button" class="h-10 min-w-[40px] border-l border-brand-input px-2.5 text-[13px]" [class]="l.modo === 'pct' ? 'bg-brand-darker font-semibold text-white' : 'bg-white'" [attr.aria-pressed]="l.modo === 'pct'" (click)="cambiarModo(i, 'pct')">%</button>
              </div>
            }
            @if (l.modo === "pct") {
              <div class="relative">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  class="input w-24 py-2 pr-8 text-right tabular"
                  [value]="l.pct ?? ''"
                  (input)="cambiar(i, { pct: numero($any($event.target).value) })"
                  [attr.aria-label]="'Porcentaje en ' + etiqueta(l.metodo)"
                  placeholder="0"
                />
                <span class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted">%</span>
              </div>
              <span class="text-[14px] tabular">= <strong>{{ soles(montos()[i]) }}</strong></span>
            } @else if (i === 0) {
              <div class="text-[14px]">
                <span class="text-muted">{{ lineas().length > 1 ? "Resto" : "Monto" }}:</span>&nbsp;
                <strong class="tabular" [class.text-red-700]="montos()[0] < 0">{{ soles(montos()[0]) }}</strong>
              </div>
            } @else {
              <div class="relative">
                <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">S/</span>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  class="input w-32 py-2 pl-8 text-right tabular"
                  [value]="l.monto ?? ''"
                  (input)="cambiar(i, { monto: numero($any($event.target).value) })"
                  [attr.aria-label]="'Monto en ' + etiqueta(l.metodo)"
                  placeholder="0.00"
                />
              </div>
            }
            @if (i > 0) {
              <button type="button" class="btn-text text-red-700" (click)="quitar(i)">
                <app-icon name="eliminar" [size]="14" /> Quitar
              </button>
            }
            @if (l.metodo !== "efectivo") {
              <input
                class="input max-w-[13rem] flex-1 py-2"
                placeholder="N° de operación (opcional)"
                [value]="l.referencia"
                (input)="cambiar(i, { referencia: $any($event.target).value })"
                aria-label="Número de operación"
              />
            }
          </div>
          @if (l.metodo !== "efectivo") {
            <div class="mt-2 flex flex-wrap items-center gap-2">
              @if (l.fotoUrl) {
                <img [src]="l.fotoUrl" [alt]="'Foto del pago por ' + etiqueta(l.metodo)" class="h-12 w-12 rounded-md border border-brand-line object-cover" />
                <span class="text-[13px] text-muted">Foto del pago</span>
                <button type="button" class="btn-text text-red-700" (click)="quitarFoto(i)">
                  <app-icon name="eliminar" [size]="14" /> Quitar foto
                </button>
              } @else {
                <label class="btn-text -ml-2 cursor-pointer text-[13px]">
                  <app-icon name="foto" [size]="14" title="Foto del pago" aria-label="Foto del pago" /> Foto del pago
                  <input type="file" accept="image/*" class="sr-only" (change)="elegirFoto(i, $event)" [attr.aria-label]="'Foto del pago por ' + etiqueta(l.metodo)" />
                </label>
              }
            </div>
          }
        </div>
      }

      <div class="flex flex-wrap items-center gap-x-5 gap-y-2">
        @if (lineas().length < 4) {
          <button type="button" class="btn-text -ml-2" (click)="dividir()">
            <app-icon name="nuevo" [size]="14" /> Dividir en otro método
          </button>
        }
        @if (efectivo() > 0) {
          <div class="flex items-center gap-2">
            <label class="text-[14px] text-muted" for="pagaCon">Paga con</label>
            <div class="relative">
              <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">S/</span>
              <input
                id="pagaCon"
                type="number"
                min="0"
                class="input w-28 py-2 pl-8 text-right tabular"
                [value]="pagaCon() ?? ''"
                (input)="pagaCon.set(numero($any($event.target).value))"
                placeholder="—"
              />
            </div>
            @if (vuelto() !== null) {
              <span class="text-[14px]" [class.text-red-700]="vuelto()! < 0">
                {{ vuelto()! < 0 ? "Faltan " + soles(-vuelto()!) : "Vuelto " + soles(vuelto()!) }}
              </span>
            }
          </div>
        }
      </div>
      @if (estado().error; as e) {
        <p class="text-[13px] text-red-700">{{ e }}</p>
      }
      @if (errorFoto(); as e) {
        <p class="text-[13px] text-red-700">{{ e }}</p>
      }
      @if (monto() > 0) {
        <app-aviso-caja />
      }
    </div>
  `,
})
export class CobroComponent {
  /** Cuánto se cobra en total (lo que se reparte entre los métodos). */
  readonly monto = input.required<number>();
  /** Método con el que arranca (p. ej. efectivo en tienda). */
  readonly metodoInicial = input<MetodoCobroDirecto>("efectivo");
  readonly cambio = output<EstadoCobro>();

  readonly soles = soles;
  readonly metodos = METODOS_COBRO;
  readonly lineas = signal<Linea[]>([nuevaLinea("efectivo")]);
  readonly pagaCon = signal<number | null>(null);
  readonly errorFoto = signal<string | null>(null);

  constructor() {
    effect(() => {
      const m = this.metodoInicial();
      untracked(() => this.lineas.update((ls) => (ls.length === 1 ? [this.conMetodo(ls[0], m)] : ls)));
    });
    effect(() => {
      const e = this.estado();
      untracked(() => this.cambio.emit(e));
    });
    inject(DestroyRef).onDestroy(() => this.lineas().forEach((l) => l.fotoUrl && URL.revokeObjectURL(l.fotoUrl)));
  }

  /**
   * Monto de cada línea. En S/, la primera se lleva lo que falta. En %, se
   * calcula sobre el total y, si todo va en %, la última línea en % absorbe
   * la diferencia de redondeo para que sumen exacto.
   */
  readonly montos = computed<number[]>(() => {
    const total = this.monto();
    const ls = this.lineas();
    const m = ls.map((l, i) => {
      if (l.modo === "pct") return r2((total * (l.pct ?? 0)) / 100);
      return i === 0 ? 0 : r2(l.monto ?? 0);
    });
    if (ls[0].modo === "soles") {
      m[0] = r2(total - m.slice(1).reduce((a, x) => a + x, 0));
      return m;
    }
    const enPct = ls.map((l, i) => (l.modo === "pct" ? i : -1)).filter((i) => i >= 0);
    const diff = r2(total - m.reduce((a, x) => a + x, 0));
    if (diff !== 0 && Math.abs(diff) <= 0.005 * enPct.length + 1e-9) {
      const ultima = enPct[enPct.length - 1];
      m[ultima] = r2(m[ultima] + diff);
    }
    return m;
  });

  readonly estado = computed<EstadoCobro>(() => {
    const ls = this.lineas();
    const montos = this.montos();
    const total = this.monto();
    const partes: ParteCobroUi[] = ls
      .map((l, i) => ({
        metodo: l.metodo,
        monto: montos[i],
        referencia: l.referencia.trim() || undefined,
        foto: l.metodo !== "efectivo" ? (l.foto ?? undefined) : undefined,
      }))
      .filter((p) => p.monto > 0);
    const suma = r2(montos.reduce((a, x) => a + x, 0));
    let error: string | null = null;
    if (ls.some((l) => l.modo === "pct" && (l.pct ?? 0) > 100)) error = "Un porcentaje no puede pasar de 100 %.";
    else if (ls.some((l, i) => (l.modo === "pct" ? !l.pct : i > 0 && !l.monto)))
      error = "Escribe el monto de cada método o quítalo.";
    else if (ls[0].modo === "soles" && montos[0] < 0) error = `Los montos suman más de ${soles(total)}.`;
    else if (ls[0].modo === "pct" && Math.abs(suma - total) > 0.001) {
      const pct = r2(ls.reduce((a, l) => a + (l.modo === "pct" ? (l.pct ?? 0) : 0), 0));
      const soloPct = ls.every((l) => l.modo === "pct");
      error = soloPct
        ? `Los porcentajes suman ${pct} %: deben sumar 100 %.`
        : `Los montos suman ${soles(suma)} de ${soles(total)}.`;
    }
    return { partes, error, vuelto: this.vuelto() };
  });

  /** Lo que se recibe en efectivo (para el vuelto). */
  readonly efectivo = computed(() =>
    this.lineas().reduce((acc, l, i) => acc + (l.metodo === "efectivo" ? Math.max(0, this.montos()[i]) : 0), 0),
  );

  readonly vuelto = computed(() => {
    const c = this.pagaCon();
    return c && this.efectivo() > 0 ? r2(c - this.efectivo()) : null;
  });

  cambiar(i: number, cambio: Partial<Linea>): void {
    this.lineas.update((ls) => ls.map((l, j) => (j === i ? { ...l, ...cambio } : l)));
  }

  elegirMetodo(i: number, metodo: MetodoCobroDirecto): void {
    this.lineas.update((ls) => ls.map((l, j) => (j === i ? this.conMetodo(l, metodo) : l)));
  }

  /** Al pasar a efectivo, la foto ya no aplica. */
  private conMetodo(l: Linea, metodo: MetodoCobroDirecto): Linea {
    if (metodo === "efectivo" && l.fotoUrl) URL.revokeObjectURL(l.fotoUrl);
    return metodo === "efectivo" ? { ...l, metodo, foto: null, fotoUrl: null } : { ...l, metodo };
  }

  /** S/ ↔ %: convierte lo que ya tenía para no perderlo. */
  cambiarModo(i: number, modo: Modo): void {
    const l = this.lineas()[i];
    if (l.modo === modo) return;
    const actual = this.montos()[i];
    const total = this.monto();
    if (modo === "pct") {
      const pct = total > 0 && actual > 0 ? r2((actual / total) * 100) : null;
      this.cambiar(i, { modo, pct });
    } else {
      this.cambiar(i, { modo, monto: i === 0 ? null : actual > 0 ? actual : null });
    }
  }

  /** Agrega un método: el más común que aún no se usa. */
  dividir(): void {
    const usados = new Set(this.lineas().map((l) => l.metodo));
    const metodo = this.metodos.find((m) => !usados.has(m.valor))?.valor ?? "efectivo";
    // Si ya reparte en %, la nueva línea también va en %.
    const modo: Modo = this.lineas().some((l) => l.modo === "pct") ? "pct" : "soles";
    this.lineas.update((ls) => [...ls, { ...nuevaLinea(metodo), modo }]);
  }

  quitar(i: number): void {
    const l = this.lineas()[i];
    if (l?.fotoUrl) URL.revokeObjectURL(l.fotoUrl);
    this.lineas.update((ls) => {
      const quedan = ls.filter((_, j) => j !== i);
      // Con un solo método, se lleva todo: vuelve a soles.
      return quedan.length === 1 ? [{ ...quedan[0], modo: "soles", pct: null }] : quedan;
    });
  }

  elegirFoto(i: number, ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const archivo = input.files?.[0];
    input.value = "";
    if (!archivo) return;
    if (!archivo.type.startsWith("image/")) {
      this.errorFoto.set("La foto del pago debe ser una imagen (JPG, PNG o WebP).");
      return;
    }
    this.errorFoto.set(null);
    const anterior = this.lineas()[i]?.fotoUrl;
    if (anterior) URL.revokeObjectURL(anterior);
    this.cambiar(i, { foto: archivo, fotoUrl: URL.createObjectURL(archivo) });
  }

  quitarFoto(i: number): void {
    const url = this.lineas()[i]?.fotoUrl;
    if (url) URL.revokeObjectURL(url);
    this.cambiar(i, { foto: null, fotoUrl: null });
  }

  /** Vuelve a empezar (después de una venta). */
  reiniciar(): void {
    this.lineas().forEach((l) => l.fotoUrl && URL.revokeObjectURL(l.fotoUrl));
    this.lineas.set([nuevaLinea(this.metodoInicial())]);
    this.pagaCon.set(null);
    this.errorFoto.set(null);
  }

  numero(v: string): number | null {
    const n = Number(v);
    return v === "" || !Number.isFinite(n) || n < 0 ? null : n;
  }

  etiqueta(m: MetodoCobroDirecto): string {
    return this.metodos.find((x) => x.valor === m)?.etiqueta ?? m;
  }
}
