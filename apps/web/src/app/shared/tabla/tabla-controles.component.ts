import { ChangeDetectionStrategy, Component, Input, signal } from "@angular/core";
import { IconComponent } from "../icon/icon.component";
import type { Tabla } from "./tabla";
import { VistaPreviaComponent } from "./vista-previa.component";

/**
 * Buscador de la tabla: filtra por todas las columnas (sin importar tildes ni
 * mayúsculas) y vuelve a la página 1. Esc o la X lo limpian.
 */
@Component({
  selector: "app-buscador-tabla",
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: "contents" },
  template: `
    <label class="search !min-w-[14rem] sm:!max-w-[18rem]">
      <app-icon name="buscar" [size]="16" class="pointer-events-none absolute left-2.5 text-muted" />
      <input
        type="text"
        [value]="tabla.busqueda()"
        (input)="tabla.buscar($any($event.target).value)"
        (keydown.escape)="tabla.buscar('')"
        [placeholder]="tabla.placeholderBusqueda"
        [attr.aria-label]="tabla.placeholderBusqueda"
        class="!pr-8"
      />
      @if (tabla.busqueda()) {
        <button
          type="button"
          class="absolute right-1.5 flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-brand-soft hover:text-text"
          (click)="tabla.buscar('')"
          title="Limpiar búsqueda"
          aria-label="Limpiar búsqueda"
        >
          <app-icon name="cerrar" [size]="14" />
        </button>
      }
    </label>
  `,
})
export class BuscadorTablaComponent {
  @Input({ required: true }) tabla!: Tabla<any>;
}

/** "Página 1 de 4" con flechas, para la esquina superior derecha de la tabla. Incluye el buscador. */
@Component({
  selector: "app-paginacion",
  imports: [IconComponent, VistaPreviaComponent, BuscadorTablaComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: "ml-auto flex flex-wrap items-center justify-end gap-2 text-[12px] text-muted" },
  template: `
    @if (buscador && tabla.buscable) {
      <app-buscador-tabla [tabla]="tabla" />
    }
    @if (tabla.exportable) {
      <button
        type="button"
        class="btn-secondary mr-1 px-2.5 py-1 text-[12px] shadow-none"
        (click)="tabla.exportarExcel()"
        [disabled]="tabla.total() === 0"
        [title]="tabla.cantidadSeleccionada() ? 'Descargar las filas seleccionadas en Excel' : 'Descargar todas las filas en Excel'"
      >
        <app-icon name="excel" [size]="14" class="text-green-700" /> Excel
      </button>
      <button
        type="button"
        class="btn-secondary mr-1 px-2.5 py-1 text-[12px] shadow-none"
        (click)="previa.set(true)"
        [disabled]="tabla.total() === 0"
        [title]="tabla.cantidadSeleccionada() ? 'Ver e imprimir en PDF las filas seleccionadas' : 'Ver e imprimir en PDF todas las filas'"
      >
        <app-icon name="descargar" [size]="14" class="text-[#9b73a1]" /> PDF
      </button>
      @if (previa()) {
        <app-vista-previa [tabla]="tabla" [titulo]="tabla.tituloDocumento" (cerrar)="previa.set(false)" />
      }
    }
    <span class="tabular">{{ rango() }}</span>
    <span class="hidden text-gray-300 sm:inline">·</span>
    <span class="hidden tabular sm:inline">Página {{ tabla.paginaActual() }} de {{ tabla.paginas() }}</span>
    <div class="flex items-center">
      <button
        type="button"
        class="btn-action h-7 w-7 rounded-md border border-brand-line bg-white"
        (click)="tabla.anterior()"
        [disabled]="tabla.paginaActual() <= 1"
        title="Página anterior"
        aria-label="Página anterior"
      >
        <app-icon name="izquierda" [size]="15" />
      </button>
      <button
        type="button"
        class="btn-action ml-1 h-7 w-7 rounded-md border border-brand-line bg-white"
        (click)="tabla.siguiente()"
        [disabled]="tabla.paginaActual() >= tabla.paginas()"
        title="Página siguiente"
        aria-label="Página siguiente"
      >
        <app-icon name="derecha" [size]="15" />
      </button>
    </div>
  `,
})
export class PaginacionComponent {
  @Input({ required: true }) tabla!: Tabla<any>;
  /** false en las tablas que ya tienen su propio buscador arriba. */
  @Input() buscador = true;
  /** Vista previa del documento (PDF / Excel con formato). */
  readonly previa = signal(false);

  rango(): string {
    const total = this.tabla.total();
    const buscando = !!this.tabla.busqueda().trim();
    if (total === 0) return buscando ? "Sin resultados" : "0 resultados";
    const desde = (this.tabla.paginaActual() - 1) * this.tabla.porPagina + 1;
    const hasta = Math.min(total, desde + this.tabla.porPagina - 1);
    const rango = `${desde}–${hasta} de ${total}`;
    return buscando ? `${rango} (de ${this.tabla.totalSinBuscar()})` : rango;
  }
}

/** Barra que aparece al marcar filas: cuántas hay, exportar y limpiar. */
@Component({
  selector: "app-seleccion-bar",
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (tabla.cantidadSeleccionada() > 0) {
      <div class="seleccion-bar" role="status">
        <span class="font-medium text-text tabular">{{ tabla.cantidadSeleccionada() }} {{ tabla.cantidadSeleccionada() === 1 ? "seleccionado" : "seleccionados" }}</span>
        <span class="text-gray-300">·</span>
        @if (tabla.exportable) {
          <button type="button" class="btn-text py-0.5 text-[12px]" (click)="tabla.exportarExcel()">
            <app-icon name="excel" [size]="14" /> Exportar selección a Excel
          </button>
        }
        <ng-content />
        <button type="button" class="btn-text ml-auto py-0.5 text-[12px]" (click)="tabla.limpiar()">Quitar selección</button>
      </div>
    }
  `,
})
export class SeleccionBarComponent {
  @Input({ required: true }) tabla!: Tabla<any>;
}

/** Checkbox de la cabecera: marca o desmarca la página visible. */
@Component({
  selector: "app-check-todos",
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<input
    type="checkbox"
    class="checkbox"
    [checked]="tabla.todosMarcados()"
    [indeterminate]="tabla.algunosMarcados()"
    (change)="tabla.alternarPagina()"
    aria-label="Seleccionar todas las filas de la página"
  />`,
  host: { class: "inline-flex" },
})
export class CheckTodosComponent {
  @Input({ required: true }) tabla!: Tabla<any>;
}

/** Checkbox de una fila. */
@Component({
  selector: "app-check-fila",
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<input
    type="checkbox"
    class="checkbox"
    [checked]="tabla.marcado(fila)"
    (change)="tabla.alternar(fila)"
    (click)="$event.stopPropagation()"
    [attr.aria-label]="etiqueta"
  />`,
  host: { class: "inline-flex" },
})
export class CheckFilaComponent {
  @Input({ required: true }) tabla!: Tabla<any>;
  @Input({ required: true }) fila: unknown;
  @Input() etiqueta = "Seleccionar fila";
}

export const TABLA_CONTROLES = [BuscadorTablaComponent, PaginacionComponent, SeleccionBarComponent, CheckTodosComponent, CheckFilaComponent] as const;
