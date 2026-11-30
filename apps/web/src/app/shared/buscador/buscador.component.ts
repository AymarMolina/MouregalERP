import { ChangeDetectionStrategy, Component, input, model } from "@angular/core";
import { IconComponent } from "../icon/icon.component";

/**
 * Campo de búsqueda con lupa, X para limpiar y Esc. Mismo estilo que el de las
 * tablas. Se usa en listas que no son `Tabla` (grilla de productos, tableros,
 * compras sugeridas). Filtrar con `coincideBusqueda()` de shared/tabla/tabla.ts.
 *
 *   <app-buscador [(valor)]="busqueda" placeholder="Buscar producto" />
 */
@Component({
  selector: "app-buscador",
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: "contents" },
  template: `
    <label class="search" [class]="ancho()">
      <app-icon name="buscar" [size]="16" class="pointer-events-none absolute left-2.5 text-muted" />
      <input
        type="text"
        [value]="valor()"
        (input)="valor.set($any($event.target).value)"
        (keydown.escape)="valor.set('')"
        [placeholder]="placeholder()"
        [attr.aria-label]="placeholder()"
        class="!pr-8"
      />
      @if (valor()) {
        <button
          type="button"
          class="absolute right-1.5 flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-brand-soft hover:text-text"
          (click)="valor.set('')"
          title="Limpiar búsqueda"
          aria-label="Limpiar búsqueda"
        >
          <app-icon name="cerrar" [size]="14" />
        </button>
      }
    </label>
  `,
})
export class BuscadorComponent {
  readonly valor = model("");
  readonly placeholder = input("Buscar");
  /** Clases de ancho del campo (por defecto, hasta 18rem). */
  readonly ancho = input("!min-w-[14rem] sm:!max-w-[18rem]");
}
