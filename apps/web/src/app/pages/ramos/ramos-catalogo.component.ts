import { Component, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import {
  FORMA_FLOR,
  ICONO_EXTRA,
  TIPO_ENVOLTURA,
  type ColorRamo,
  type EnvolturaRamo,
  type ExtraRamo,
  type FlorRamo,
} from "@erp/shared";
import { AvisosService } from "../../core/avisos/avisos.service";
import { DialogoService } from "../../core/dialogo/dialogo.service";
import { mensajeError } from "../../core/http/errores";
import { RamosService, type CatalogoRamosAdmin, type EstiloRamo, type InsumoParaRamo } from "../../core/ramos/ramos.service";
import { cantidad, soles } from "../../core/util/formato";
import { IconComponent } from "../../shared/icon/icon.component";

type Seccion = "flores" | "envolturas" | "extras" | "estilos";

/** Borrador del editor: flor o envoltura (con colores), extra o estilo. */
interface BorradorConColores {
  tipo: "flor" | "envoltura";
  nuevo: boolean;
  id: string;
  nombre: string;
  precio: string;
  forma: string;
  imagen: string;
  nota: string;
  activo: boolean;
  orden: number;
  colores: (ColorRamo & { clave: number })[];
}
interface BorradorExtra {
  tipo: "extra";
  nuevo: boolean;
  id: string;
  nombre: string;
  precio: string;
  icono: string;
  imagen: string;
  activo: boolean;
  orden: number;
  insumoId: string | null;
  insumoCantidad: number;
}
interface BorradorEstilo {
  tipo: "estilo";
  id: string | null;
  nombre: string;
  descripcion: string;
  imagen: string;
  activo: boolean;
  orden: number;
  flores: { clave: number; flor_id: string; color: string; cantidad: number }[];
  envolturaId: string;
  envolturaColor: string;
  extras: string[];
}
type Borrador = BorradorConColores | BorradorExtra | BorradorEstilo;

const FORMA_ETIQUETA: Record<string, string> = {
  rosa: "Rosa",
  girasol: "Girasol",
  tulipan: "Tulipán",
  lirio: "Lirio",
  gerbera: "Gerbera",
  hortensia: "Hortensia",
  peonia: "Peonía",
  clavel: "Clavel",
  paniculata: "Paniculata",
  follaje: "Follaje",
  papel: "Papel",
  caja: "Caja",
  sombrerera: "Sombrerera",
  canasta: "Canasta",
  peluche: "Peluche",
  globo: "Globo",
  chocolate: "Chocolate",
  luces: "Luces",
  tarjeta: "Tarjeta",
  mariposa: "Mariposa",
  vino: "Vino",
  otro: "Otro",
};

/** "Rosa Roja " → "rosa-roja": ids del catálogo (los usa la web). */
function slug(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

let claves = 0;

/** Catálogo de "Arma tu ramo" (solo admin): flores, envolturas, extras y estilos. */
@Component({
  selector: "app-ramos-catalogo",
  imports: [RouterLink, IconComponent],
  template: `
    <div class="px-4 pb-14 pt-6 sm:px-10">
      <a routerLink="/ramos" class="btn-text mb-3 inline-flex items-center gap-1 text-[14px]"><app-icon name="izquierda" [size]="16" /> Ramos personalizados</a>
      <div class="page-header">
        <div>
          <h1 class="page-title">Catálogo de ramos</h1>
          <p class="page-subtitle">Lo que la tienda muestra en «Arma tu ramo». Apaga lo que no hay hoy; un color con insumo y sin stock se oculta solo.</p>
        </div>
        <button type="button" class="btn-primary" (click)="nuevo()"><app-icon name="nuevo" [size]="16" /> {{ textoNuevo[seccion()] }}</button>
      </div>

      @if (error()) {
        <p class="mb-4 rounded-[10px] bg-[#FBE4E2] px-3.5 py-2.5 text-[14px] text-[#9B1C15]" role="alert">{{ error() }}</p>
      }

      <nav class="tabs mb-4" aria-label="Secciones del catálogo">
        @for (s of secciones; track s.valor) {
          <button type="button" class="tab" [class.tab-active]="seccion() === s.valor" (click)="seccion.set(s.valor)">{{ s.etiqueta }} <span class="tab-count">{{ cuenta(s.valor) }}</span></button>
        }
      </nav>

      @if (cat(); as c) {
        @if (sinInsumo() > 0) {
          <p class="mb-4 rounded-[10px] bg-[#FFF4DB] px-3.5 py-2.5 text-[14px] text-[#7A4B00]">
            {{ sinInsumo() }} {{ sinInsumo() === 1 ? "color o extra no tiene" : "colores o extras no tienen" }} insumo asignado: se venden sin reservar ni descontar stock. Asígnalos al editar.
          </p>
        }

        <div class="table-wrap">
          <div class="overflow-x-auto">
            <table class="table">
              <thead>
                <tr>
                  <th class="w-16">Activo</th>
                  <th>Nombre</th>
                  <th>{{ seccion() === "estilos" ? "Receta" : seccion() === "extras" ? "Insumo" : "Colores" }}</th>
                  <th class="text-right">{{ seccion() === "estilos" ? "Total base" : "Precio" }}</th>
                  <th class="w-10"><span class="sr-only">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                @switch (seccion()) {
                  @case ("flores") {
                    @for (f of c.flores; track f.id) {
                      <tr [class.opacity-60]="!f.activo">
                        <td><input type="checkbox" class="h-5 w-5 accent-[#C2185B]" [checked]="f.activo" (change)="alternarFlor(f)" [attr.aria-label]="'Activo: ' + f.nombre" /></td>
                        <td><div class="font-medium">{{ f.nombre }}</div><div class="text-[12px] text-muted">id: {{ f.id }} · {{ etiquetaForma[f.forma] }}{{ f.nota ? " · " + f.nota : "" }}</div></td>
                        <td>
                          <div class="flex flex-wrap gap-1.5">
                            @for (col of f.colores; track col.id) {
                              <span class="inline-flex items-center gap-1 rounded-full border border-brand-line px-2 py-0.5 text-[12px]" [class.line-through]="!col.activo" [title]="tituloColor(col)">
                                <span class="h-3 w-3 rounded-full border border-black/10" [style.background]="col.hex"></span>{{ col.nombre }}
                                @if (!col.insumoId) {<span class="text-saldo" title="Sin insumo">•</span>}
                              </span>
                            }
                          </div>
                        </td>
                        <td class="text-right tabular-nums">{{ soles(f.precio) }}<div class="text-[12px] text-muted">por tallo</div></td>
                        <td><button type="button" class="btn-action" (click)="editarFlor(f)" title="Editar" aria-label="Editar"><app-icon name="editar" [size]="16" /></button></td>
                      </tr>
                    }
                  }
                  @case ("envolturas") {
                    @for (e of c.envolturas; track e.id) {
                      <tr [class.opacity-60]="!e.activo">
                        <td><input type="checkbox" class="h-5 w-5 accent-[#C2185B]" [checked]="e.activo" (change)="alternarEnvoltura(e)" [attr.aria-label]="'Activo: ' + e.nombre" /></td>
                        <td><div class="font-medium">{{ e.nombre }}</div><div class="text-[12px] text-muted">id: {{ e.id }} · {{ etiquetaForma[e.tipo] }}</div></td>
                        <td>
                          <div class="flex flex-wrap gap-1.5">
                            @for (col of e.colores; track col.id) {
                              <span class="inline-flex items-center gap-1 rounded-full border border-brand-line px-2 py-0.5 text-[12px]" [class.line-through]="!col.activo" [title]="tituloColor(col)">
                                <span class="h-3 w-3 rounded-full border border-black/10" [style.background]="col.hex"></span>{{ col.nombre }}
                                @if (!col.insumoId) {<span class="text-saldo" title="Sin insumo">•</span>}
                              </span>
                            }
                          </div>
                        </td>
                        <td class="text-right tabular-nums">{{ soles(e.precio) }}</td>
                        <td><button type="button" class="btn-action" (click)="editarEnvoltura(e)" title="Editar" aria-label="Editar"><app-icon name="editar" [size]="16" /></button></td>
                      </tr>
                    }
                  }
                  @case ("extras") {
                    @for (x of c.extras; track x.id) {
                      <tr [class.opacity-60]="!x.activo">
                        <td><input type="checkbox" class="h-5 w-5 accent-[#C2185B]" [checked]="x.activo" (change)="alternarExtra(x)" [attr.aria-label]="'Activo: ' + x.nombre" /></td>
                        <td><div class="font-medium">{{ x.nombre }}</div><div class="text-[12px] text-muted">id: {{ x.id }} · ícono {{ etiquetaForma[x.icono] }}</div></td>
                        <td>
                          @if (x.insumoId) {
                            {{ nombreInsumo(x.insumoId) }} <span class="text-[12px] text-muted">× {{ x.insumoCantidad }}</span>
                          } @else {
                            <span class="text-saldo">Sin insumo</span>
                          }
                        </td>
                        <td class="text-right tabular-nums">{{ soles(x.precio) }}</td>
                        <td><button type="button" class="btn-action" (click)="editarExtra(x)" title="Editar" aria-label="Editar"><app-icon name="editar" [size]="16" /></button></td>
                      </tr>
                    }
                  }
                  @case ("estilos") {
                    @for (s of c.estilos; track s.id) {
                      <tr [class.opacity-60]="!s.activo">
                        <td><input type="checkbox" class="h-5 w-5 accent-[#C2185B]" [checked]="s.activo" (change)="alternarEstilo(s)" [attr.aria-label]="'Activo: ' + s.nombre" /></td>
                        <td><div class="font-medium">{{ s.nombre }}</div><div class="text-[12px] text-muted">{{ s.descripcion }}</div></td>
                        <td class="text-[13px]">{{ resumenEstilo(s) }}</td>
                        <td class="text-right tabular-nums">{{ soles(precioEstilo(s)) }}<div class="text-[12px] text-muted">sin envío</div></td>
                        <td><button type="button" class="btn-action" (click)="editarEstilo(s)" title="Editar" aria-label="Editar"><app-icon name="editar" [size]="16" /></button></td>
                      </tr>
                    } @empty {
                      <tr><td colspan="5" class="py-8 text-center text-muted">Sin estilos sugeridos.</td></tr>
                    }
                  }
                }
              </tbody>
            </table>
          </div>
        </div>
      } @else if (!error()) {
        <div class="skeleton h-40"></div>
      }
    </div>

    @if (borrador(); as b) {
      <div class="modal-fondo" (click)="$event.target === $event.currentTarget && cerrar()">
        <div class="modal max-w-[760px]" role="dialog" aria-modal="true" aria-labelledby="editor-ramo-titulo">
          <div class="modal-cabecera items-center">
            <h2 id="editor-ramo-titulo" class="text-[22px] font-bold text-brand-darker">{{ tituloEditor(b) }}</h2>
            <button type="button" class="flex h-11 w-11 items-center justify-center rounded-[10px] hover:bg-brand-soft" (click)="cerrar()" aria-label="Cerrar" title="Cerrar"><app-icon name="cerrar" [size]="20" /></button>
          </div>
          <div class="modal-cuerpo max-h-[70vh] overflow-y-auto">
            @if (b.tipo !== "estilo") {
              <div class="grid gap-3 sm:grid-cols-2">
                <label class="block">
                  <span class="field-label">Nombre</span>
                  <input class="input" maxlength="60" [value]="b.nombre" (input)="b.nombre = $any($event.target).value; b.nuevo && (b.id = slug(b.nombre))" />
                </label>
                <label class="block">
                  <span class="field-label">Id para la web</span>
                  <input class="input font-mono" maxlength="40" [value]="b.id" [readonly]="!b.nuevo" (input)="b.id = $any($event.target).value" />
                  <span class="text-[12px] text-muted">{{ b.nuevo ? "Minúsculas, sin tildes. La web lo usa tal cual." : "No se cambia: la web lo tiene escrito." }}</span>
                </label>
                <label class="block">
                  <span class="field-label">Precio (S/){{ b.tipo === "flor" ? " por tallo" : "" }}</span>
                  <input type="number" min="0" step="0.10" class="input" [value]="b.precio" (input)="b.precio = $any($event.target).value" />
                </label>
                <label class="block">
                  <span class="field-label">{{ b.tipo === "flor" ? "Forma (dibujo en la web)" : b.tipo === "envoltura" ? "Tipo" : "Ícono" }}</span>
                  <select class="input" [value]="b.tipo === 'extra' ? b.icono : b.forma" (change)="cambiarForma(b, $any($event.target).value)">
                    @for (o of opcionesForma(b); track o) {
                      <option [value]="o">{{ etiquetaForma[o] }}</option>
                    }
                  </select>
                </label>
                <label class="block sm:col-span-2">
                  <span class="field-label">Imagen (URL, opcional)</span>
                  <input class="input" maxlength="1000" [value]="b.imagen" (input)="b.imagen = $any($event.target).value" placeholder="https://cdn.shopify.com/…" />
                </label>
                @if (b.tipo === "flor") {
                  <label class="block">
                    <span class="field-label">Nota (opcional)</span>
                    <input class="input" maxlength="120" [value]="b.nota" (input)="b.nota = $any($event.target).value" placeholder="Precio por tallo" />
                  </label>
                }
                <label class="block">
                  <span class="field-label">Orden</span>
                  <input type="number" min="0" class="input" [value]="b.orden" (input)="b.orden = +$any($event.target).value" />
                </label>
                <label class="flex items-center gap-2 sm:col-span-2">
                  <input type="checkbox" class="h-5 w-5 accent-[#C2185B]" [checked]="b.activo" (change)="b.activo = $any($event.target).checked" /> Activo (se muestra en la tienda)
                </label>
              </div>

              @if (b.tipo === "extra") {
                <div class="mt-4 grid gap-3 sm:grid-cols-[1fr_140px]">
                  <label class="block">
                    <span class="field-label">Insumo que descuenta</span>
                    <select class="input" [value]="b.insumoId ?? ''" (change)="b.insumoId = $any($event.target).value || null">
                      <option value="">Sin insumo (no toca stock)</option>
                      @for (i of insumos(); track i.id) {
                        <option [value]="i.id">{{ etiquetaInsumo(i) }}</option>
                      }
                    </select>
                  </label>
                  <label class="block">
                    <span class="field-label">Cantidad por ramo</span>
                    <input type="number" min="0.001" step="any" class="input" [value]="b.insumoCantidad" (input)="b.insumoCantidad = +$any($event.target).value" />
                  </label>
                </div>
              } @else {
                <h3 class="mb-2 mt-5 font-semibold">Colores</h3>
                <p class="mb-2 text-[13px] text-muted">{{ b.tipo === "flor" ? "Cada color descuenta su insumo por tallo (p. ej. Rojo → Rosa roja)." : "Cada color descuenta su insumo por ramo (p. ej. 2 hojas de papel)." }}</p>
                <div class="space-y-2">
                  @for (col of b.colores; track col.clave) {
                    <div class="grid items-end gap-2 rounded-[10px] border border-brand-line p-2 sm:grid-cols-[1fr_56px_1.6fr_90px_auto]">
                      <label class="block">
                        <span class="text-[12px] text-muted">Color</span>
                        <input class="input" maxlength="40" [value]="col.nombre" (input)="col.nombre = $any($event.target).value; esColorNuevo(col) && (col.id = slug(col.nombre))" />
                        <span class="text-[11px] text-muted">id: {{ col.id || "—" }}</span>
                      </label>
                      <label class="block">
                        <span class="text-[12px] text-muted">Tono</span>
                        <input type="color" class="h-11 w-full cursor-pointer rounded-[10px] border border-brand-input" [value]="col.hex" (input)="col.hex = $any($event.target).value" />
                      </label>
                      <label class="block">
                        <span class="text-[12px] text-muted">Insumo</span>
                        <select class="input" [value]="col.insumoId ?? ''" (change)="col.insumoId = $any($event.target).value || null">
                          <option value="">Sin insumo</option>
                          @for (i of insumos(); track i.id) {
                            <option [value]="i.id">{{ etiquetaInsumo(i) }}</option>
                          }
                        </select>
                      </label>
                      <label class="block">
                        <span class="text-[12px] text-muted">{{ b.tipo === "flor" ? "Por tallo" : "Por ramo" }}</span>
                        <input type="number" min="0.001" step="any" class="input" [value]="col.insumoCantidad" (input)="col.insumoCantidad = +$any($event.target).value" />
                      </label>
                      <div class="flex items-center gap-1 pb-1">
                        <label class="flex items-center gap-1 text-[13px]"><input type="checkbox" class="h-5 w-5 accent-[#C2185B]" [checked]="col.activo" (change)="col.activo = $any($event.target).checked" /> Activo</label>
                        <button type="button" class="btn-action" (click)="quitarColor(b, col.clave)" title="Quitar color" aria-label="Quitar color"><app-icon name="eliminar" [size]="16" /></button>
                      </div>
                    </div>
                  }
                </div>
                <button type="button" class="btn-text mt-2" (click)="agregarColor(b)">+ Agregar color</button>
              }
            } @else {
              <div class="grid gap-3 sm:grid-cols-2">
                <label class="block">
                  <span class="field-label">Nombre</span>
                  <input class="input" maxlength="60" [value]="b.nombre" (input)="b.nombre = $any($event.target).value" />
                </label>
                <label class="block">
                  <span class="field-label">Descripción</span>
                  <input class="input" maxlength="200" [value]="b.descripcion" (input)="b.descripcion = $any($event.target).value" />
                </label>
                <label class="block sm:col-span-2">
                  <span class="field-label">Imagen (URL, opcional)</span>
                  <input class="input" maxlength="1000" [value]="b.imagen" (input)="b.imagen = $any($event.target).value" />
                </label>
              </div>
              <h3 class="mb-2 mt-5 font-semibold">Flores</h3>
              <div class="space-y-2">
                @for (l of b.flores; track l.clave) {
                  <div class="grid items-end gap-2 sm:grid-cols-[1.2fr_1fr_90px_auto]">
                    <select class="input" [value]="l.flor_id" (change)="l.flor_id = $any($event.target).value; l.color = primerColor(coloresDe(l.flor_id))" aria-label="Flor">
                      @for (f of cat()?.flores ?? []; track f.id) {
                        <option [value]="f.id">{{ f.nombre }}</option>
                      }
                    </select>
                    <select class="input" [value]="l.color" (change)="l.color = $any($event.target).value" aria-label="Color">
                      @for (col of coloresDe(l.flor_id); track col.id) {
                        <option [value]="col.nombre">{{ col.nombre }}</option>
                      }
                    </select>
                    <input type="number" min="1" class="input" [value]="l.cantidad" (input)="l.cantidad = +$any($event.target).value" aria-label="Cantidad" />
                    <button type="button" class="btn-action" (click)="quitarFlorEstilo(b, l.clave)" title="Quitar" aria-label="Quitar"><app-icon name="eliminar" [size]="16" /></button>
                  </div>
                }
              </div>
              <button type="button" class="btn-text mt-2" (click)="agregarFlorEstilo(b)">+ Agregar flor</button>
              <h3 class="mb-2 mt-5 font-semibold">Envoltura</h3>
              <div class="grid gap-2 sm:grid-cols-2">
                <select class="input" [value]="b.envolturaId" (change)="b.envolturaId = $any($event.target).value; b.envolturaColor = primerColor(coloresEnvoltura(b.envolturaId))" aria-label="Envoltura">
                  <option value="">Sin envoltura</option>
                  @for (e of cat()?.envolturas ?? []; track e.id) {
                    <option [value]="e.id">{{ e.nombre }}</option>
                  }
                </select>
                @if (b.envolturaId) {
                  <select class="input" [value]="b.envolturaColor" (change)="b.envolturaColor = $any($event.target).value" aria-label="Color de la envoltura">
                    @for (col of coloresEnvoltura(b.envolturaId); track col.id) {
                      <option [value]="col.nombre">{{ col.nombre }}</option>
                    }
                  </select>
                }
              </div>
              <h3 class="mb-2 mt-5 font-semibold">Extras</h3>
              <div class="flex flex-wrap gap-2">
                @for (x of cat()?.extras ?? []; track x.id) {
                  <button type="button" class="chip" [class.chip-sel]="b.extras.includes(x.id)" [attr.aria-pressed]="b.extras.includes(x.id)" (click)="alternarExtraEstilo(b, x.id)">{{ x.nombre }}</button>
                }
              </div>
              <label class="mt-4 flex items-center gap-2">
                <input type="checkbox" class="h-5 w-5 accent-[#C2185B]" [checked]="b.activo" (change)="b.activo = $any($event.target).checked" /> Activo (se sugiere en la tienda)
              </label>
            }
            @if (errorEditor()) {
              <p class="mt-3 text-[14px] font-semibold text-error" role="alert">{{ errorEditor() }}</p>
            }
          </div>
          <div class="modal-pie">
            @if (puedeBorrar(b)) {
              <button type="button" class="btn-peligro mr-auto" [disabled]="guardando()" (click)="borrar(b)">Eliminar</button>
            }
            <button type="button" class="btn-secondary" (click)="cerrar()">Cancelar</button>
            <button type="button" class="btn-primary" [disabled]="guardando()" (click)="guardar(b)">{{ guardando() ? "Guardando..." : "Guardar" }}</button>
          </div>
        </div>
      </div>
    }
  `,
})
export class RamosCatalogoComponent {
  private readonly api = inject(RamosService);
  private readonly avisos = inject(AvisosService);
  private readonly dialogo = inject(DialogoService);

  readonly soles = soles;
  readonly slug = slug;
  readonly etiquetaForma = FORMA_ETIQUETA;
  readonly secciones: { valor: Seccion; etiqueta: string }[] = [
    { valor: "flores", etiqueta: "Flores" },
    { valor: "envolturas", etiqueta: "Envolturas" },
    { valor: "extras", etiqueta: "Extras" },
    { valor: "estilos", etiqueta: "Estilos sugeridos" },
  ];
  readonly textoNuevo: Record<Seccion, string> = {
    flores: "Nueva flor",
    envolturas: "Nueva envoltura",
    extras: "Nuevo extra",
    estilos: "Nuevo estilo",
  };

  readonly cat = signal<CatalogoRamosAdmin | null>(null);
  readonly error = signal<string | null>(null);
  readonly seccion = signal<Seccion>("flores");
  readonly borrador = signal<Borrador | null>(null);
  readonly errorEditor = signal<string | null>(null);
  readonly guardando = signal(false);
  /** Claves de los colores agregados en este editor (su id se arma del nombre). */
  private readonly coloresNuevos = new Set<number>();

  readonly insumos = computed(() => this.cat()?.insumos ?? []);
  readonly sinInsumo = computed(() => {
    const c = this.cat();
    if (!c) return 0;
    const colores = [...c.flores, ...c.envolturas].filter((x) => x.activo).flatMap((x) => x.colores.filter((col) => col.activo));
    return colores.filter((col) => !col.insumoId).length + c.extras.filter((x) => x.activo && !x.insumoId).length;
  });

  constructor() {
    void this.cargar();
  }

  async cargar(): Promise<void> {
    try {
      this.cat.set(await this.api.catalogo());
      this.error.set(null);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo cargar el catálogo"));
    }
  }

  cuenta(s: Seccion): number {
    return this.cat()?.[s].length ?? 0;
  }

  nombreInsumo(id: string): string {
    return this.insumos().find((i) => i.id === id)?.nombre ?? "Insumo";
  }

  etiquetaInsumo(i: InsumoParaRamo): string {
    return `${i.nombre} (${i.codigo}) · quedan ${cantidad(i.disponible)} ${i.unidad}`;
  }

  tituloColor(c: ColorRamo): string {
    return c.insumoId ? `Descuenta ${this.nombreInsumo(c.insumoId)} × ${c.insumoCantidad}` : "Sin insumo: no toca stock";
  }

  coloresDe(florId: string): ColorRamo[] {
    return this.cat()?.flores.find((f) => f.id === florId)?.colores ?? [];
  }

  primerColor(cs: ColorRamo[]): string {
    return cs.length ? cs[0].nombre : "";
  }

  coloresEnvoltura(id: string): ColorRamo[] {
    return this.cat()?.envolturas.find((e) => e.id === id)?.colores ?? [];
  }

  resumenEstilo(s: EstiloRamo): string {
    const c = this.cat();
    const flor = (id: string) => c?.flores.find((f) => f.id === id)?.nombre ?? id;
    const partes = s.flores.map((f) => `${f.cantidad} ${flor(f.flor_id).toLowerCase()} ${f.color.toLowerCase()}`.trim());
    if (s.envoltura) partes.push(`${c?.envolturas.find((e) => e.id === s.envoltura!.id)?.nombre ?? s.envoltura.id} ${s.envoltura.color.toLowerCase()}`);
    for (const x of s.extras) partes.push(c?.extras.find((e) => e.id === x)?.nombre ?? x);
    return partes.join(" · ");
  }

  precioEstilo(s: EstiloRamo): number {
    const c = this.cat();
    if (!c) return 0;
    const flores = s.flores.reduce((a, f) => a + f.cantidad * (c.flores.find((x) => x.id === f.flor_id)?.precio ?? 0), 0);
    const env = s.envoltura ? (c.envolturas.find((e) => e.id === s.envoltura!.id)?.precio ?? 0) : 0;
    const extras = s.extras.reduce((a, x) => a + (c.extras.find((e) => e.id === x)?.precio ?? 0), 0);
    return c.reglas.precioBase + flores + env + extras;
  }

  // ---------- Activar / desactivar en la lista ----------

  private async guardarRapido(p: Promise<CatalogoRamosAdmin>, nombre: string, activo: boolean): Promise<void> {
    try {
      this.cat.set(await p);
      this.avisos.exito(`${nombre} ${activo ? "activado" : "desactivado"}`);
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo guardar"));
      await this.cargar();
    }
  }

  alternarFlor(f: FlorRamo): void {
    void this.guardarRapido(this.api.guardarFlor({ ...f, activo: !f.activo }), f.nombre, !f.activo);
  }
  alternarEnvoltura(e: EnvolturaRamo): void {
    void this.guardarRapido(this.api.guardarEnvoltura({ ...e, activo: !e.activo }), e.nombre, !e.activo);
  }
  alternarExtra(x: ExtraRamo): void {
    void this.guardarRapido(this.api.guardarExtra({ ...x, activo: !x.activo }), x.nombre, !x.activo);
  }
  alternarEstilo(s: EstiloRamo): void {
    void this.guardarRapido(this.api.guardarEstilo(s.id, { ...this.estiloInput(s), activo: !s.activo }), s.nombre, !s.activo);
  }

  private estiloInput(s: EstiloRamo) {
    return {
      nombre: s.nombre,
      descripcion: s.descripcion,
      flores: s.flores,
      envoltura: s.envoltura,
      extras: s.extras,
      imagen: s.imagen,
      activo: s.activo,
      orden: s.orden,
    };
  }

  // ---------- Editor ----------

  private conClave(cs: ColorRamo[]) {
    return cs.map((c) => ({ ...c, clave: ++claves }));
  }

  nuevo(): void {
    this.coloresNuevos.clear();
    this.errorEditor.set(null);
    const orden = this.cuenta(this.seccion()) + 1;
    switch (this.seccion()) {
      case "flores":
        this.borrador.set({ tipo: "flor", nuevo: true, id: "", nombre: "", precio: "", forma: "rosa", imagen: "", nota: "Precio por tallo", activo: true, orden, colores: [] });
        break;
      case "envolturas":
        this.borrador.set({ tipo: "envoltura", nuevo: true, id: "", nombre: "", precio: "", forma: "papel", imagen: "", nota: "", activo: true, orden, colores: [] });
        break;
      case "extras":
        this.borrador.set({ tipo: "extra", nuevo: true, id: "", nombre: "", precio: "", icono: "otro", imagen: "", activo: true, orden, insumoId: null, insumoCantidad: 1 });
        break;
      case "estilos": {
        const f = this.cat()?.flores[0];
        this.borrador.set({
          tipo: "estilo",
          id: null,
          nombre: "",
          descripcion: "",
          imagen: "",
          activo: true,
          orden,
          flores: f ? [{ clave: ++claves, flor_id: f.id, color: f.colores[0]?.nombre ?? "", cantidad: 12 }] : [],
          envolturaId: "",
          envolturaColor: "",
          extras: [],
        });
      }
    }
  }

  editarFlor(f: FlorRamo): void {
    this.coloresNuevos.clear();
    this.errorEditor.set(null);
    this.borrador.set({ tipo: "flor", nuevo: false, id: f.id, nombre: f.nombre, precio: String(f.precio), forma: f.forma, imagen: f.imagen ?? "", nota: f.nota ?? "", activo: f.activo, orden: f.orden, colores: this.conClave(f.colores) });
  }

  editarEnvoltura(e: EnvolturaRamo): void {
    this.coloresNuevos.clear();
    this.errorEditor.set(null);
    this.borrador.set({ tipo: "envoltura", nuevo: false, id: e.id, nombre: e.nombre, precio: String(e.precio), forma: e.tipo, imagen: e.imagen ?? "", nota: "", activo: e.activo, orden: e.orden, colores: this.conClave(e.colores) });
  }

  editarExtra(x: ExtraRamo): void {
    this.errorEditor.set(null);
    this.borrador.set({ tipo: "extra", nuevo: false, id: x.id, nombre: x.nombre, precio: String(x.precio), icono: x.icono, imagen: x.imagen ?? "", activo: x.activo, orden: x.orden, insumoId: x.insumoId, insumoCantidad: x.insumoCantidad });
  }

  editarEstilo(s: EstiloRamo): void {
    this.errorEditor.set(null);
    this.borrador.set({
      tipo: "estilo",
      id: s.id,
      nombre: s.nombre,
      descripcion: s.descripcion,
      imagen: s.imagen ?? "",
      activo: s.activo,
      orden: s.orden,
      flores: s.flores.map((f) => ({ ...f, clave: ++claves })),
      envolturaId: s.envoltura?.id ?? "",
      envolturaColor: s.envoltura?.color ?? "",
      extras: [...s.extras],
    });
  }

  tituloEditor(b: Borrador): string {
    if (b.tipo === "estilo") return b.id ? `Editar estilo` : "Nuevo estilo";
    const n = { flor: "flor", envoltura: "envoltura", extra: "extra" }[b.tipo];
    return b.nuevo ? `Nueva ${n === "extra" ? "extra" : n}`.replace("Nueva extra", "Nuevo extra") : `Editar ${b.nombre || n}`;
  }

  opcionesForma(b: Borrador): readonly string[] {
    return b.tipo === "flor" ? FORMA_FLOR : b.tipo === "envoltura" ? TIPO_ENVOLTURA : ICONO_EXTRA;
  }

  cambiarForma(b: Borrador, v: string): void {
    if (b.tipo === "extra") b.icono = v;
    else if (b.tipo !== "estilo") b.forma = v;
  }

  esColorNuevo(c: { clave: number }): boolean {
    return this.coloresNuevos.has(c.clave);
  }

  agregarColor(b: BorradorConColores): void {
    const clave = ++claves;
    this.coloresNuevos.add(clave);
    b.colores = [...b.colores, { clave, id: "", nombre: "", hex: "#c8102e", activo: true, insumoId: null, insumoCantidad: 1 }];
  }

  quitarColor(b: BorradorConColores, clave: number): void {
    b.colores = b.colores.filter((c) => c.clave !== clave);
  }

  agregarFlorEstilo(b: BorradorEstilo): void {
    const f = this.cat()?.flores[0];
    if (f) b.flores = [...b.flores, { clave: ++claves, flor_id: f.id, color: f.colores[0]?.nombre ?? "", cantidad: 6 }];
  }

  quitarFlorEstilo(b: BorradorEstilo, clave: number): void {
    b.flores = b.flores.filter((x) => x.clave !== clave);
  }

  alternarExtraEstilo(b: BorradorEstilo, id: string): void {
    b.extras = b.extras.includes(id) ? b.extras.filter((x) => x !== id) : [...b.extras, id];
  }

  puedeBorrar(b: Borrador): boolean {
    return b.tipo === "estilo" ? !!b.id : !b.nuevo;
  }

  cerrar(): void {
    this.borrador.set(null);
  }

  async guardar(b: Borrador): Promise<void> {
    this.guardando.set(true);
    this.errorEditor.set(null);
    try {
      let r: CatalogoRamosAdmin;
      const imagen = b.imagen.trim() || null;
      if (b.tipo === "flor" || b.tipo === "envoltura") {
        const colores = b.colores.map(({ clave: _c, ...c }) => ({ ...c, id: c.id || slug(c.nombre) }));
        const base = { id: b.id.trim(), nombre: b.nombre.trim(), precio: Number(b.precio), imagen, activo: b.activo, orden: b.orden, colores };
        r =
          b.tipo === "flor"
            ? await this.api.guardarFlor({ ...base, forma: b.forma as FlorRamo["forma"], nota: b.nota.trim() || null })
            : await this.api.guardarEnvoltura({ ...base, tipo: b.forma as EnvolturaRamo["tipo"] });
      } else if (b.tipo === "extra") {
        r = await this.api.guardarExtra({
          id: b.id.trim(),
          nombre: b.nombre.trim(),
          precio: Number(b.precio),
          icono: b.icono as ExtraRamo["icono"],
          imagen,
          activo: b.activo,
          orden: b.orden,
          insumoId: b.insumoId,
          insumoCantidad: b.insumoCantidad,
        });
      } else if (b.tipo === "estilo") {
        r = await this.api.guardarEstilo(b.id, {
          nombre: b.nombre.trim(),
          descripcion: b.descripcion.trim(),
          imagen,
          activo: b.activo,
          orden: b.orden,
          flores: b.flores.map((f) => ({ flor_id: f.flor_id, color: f.color, cantidad: f.cantidad })),
          envoltura: b.envolturaId ? { id: b.envolturaId, color: b.envolturaColor } : null,
          extras: b.extras,
        });
      } else return;
      this.cat.set(r);
      this.borrador.set(null);
      this.avisos.exito(`${b.nombre.trim()} guardado`);
    } catch (err) {
      this.errorEditor.set(mensajeError(err, "No se pudo guardar"));
    } finally {
      this.guardando.set(false);
    }
  }

  async borrar(b: Borrador): Promise<void> {
    const ok = await this.dialogo.confirmar({
      titulo: `¿Eliminar ${b.nombre}?`,
      detalle:
        b.tipo === "estilo"
          ? "Deja de sugerirse en la tienda."
          : "Desaparece de la tienda. Si la web tiene este id escrito, mejor desactívalo. Los pedidos ya hechos guardan su copia.",
      aceptar: "Eliminar",
      peligro: true,
    });
    if (!ok) return;
    this.guardando.set(true);
    try {
      const r =
        b.tipo === "estilo"
          ? await this.api.eliminarEstilo(b.id!)
          : await this.api.eliminar(b.tipo === "flor" ? "flores" : b.tipo === "envoltura" ? "envolturas" : "extras", b.id);
      this.cat.set(r);
      this.borrador.set(null);
      this.avisos.exito(`${b.nombre} eliminado`);
    } catch (err) {
      this.errorEditor.set(mensajeError(err, "No se pudo eliminar"));
    } finally {
      this.guardando.set(false);
    }
  }
}
