import { Component, OnInit, inject, signal } from "@angular/core";
import { AvisosService } from "../../core/avisos/avisos.service";
import type { Producto } from "../../core/catalogo/catalogo.types";
import { ProductosService } from "../../core/catalogo/productos.service";
import { ClubService } from "../../core/club/club.service";
import { mensajeError } from "../../core/http/errores";
import { soles } from "../../core/util/formato";
import { environment } from "../../../environments/environment";
import { IconComponent } from "../../shared/icon/icon.component";

interface FilaDistrito {
  clave: number;
  nombre: string;
  recargo: string;
}

/** Configuración del club (solo admin): precio, horario, inscripciones, receta y distritos. */
@Component({
  selector: "app-club-config",
  imports: [IconComponent],
  template: `
    <div class="px-4 pb-14 pt-6 sm:px-10">
      <div class="page-header">
        <div>
          <h1 class="page-title">Configuración del club</h1>
          <p class="page-subtitle">Lo que se cobra y lo que muestra la página del club en la tienda. El precio que mande la tienda se ignora: manda este.</p>
        </div>
        <button type="button" class="btn-primary" [disabled]="guardando() || cargando()" (click)="guardar()">{{ guardando() ? "Guardando..." : "Guardar configuración" }}</button>
      </div>

      @if (error()) {
        <p class="mb-4 rounded-[10px] bg-[#FBE4E2] px-3.5 py-2.5 text-[14px] text-[#9B1C15]" role="alert">{{ error() }}</p>
      }

      @if (cargando()) {
        <div class="skeleton h-40"></div>
      } @else {
        <div class="grid gap-4 lg:grid-cols-2">
          <section class="card space-y-4">
            <h2 class="panel-title">Plan</h2>
            <label class="block">
              <span class="field-label">Precio mensual (S/)</span>
              <input type="number" min="0" step="0.10" class="input text-[20px] font-bold" [value]="precio()" (input)="precio.set($any($event.target).value)" />
            </label>
            <label class="block">
              <span class="field-label">Horario de entrega</span>
              <input type="text" class="input" maxlength="60" [value]="horario()" (input)="horario.set($any($event.target).value)" />
            </label>
            <label class="flex items-center gap-2">
              <input type="checkbox" class="checkbox" [checked]="abiertas()" (change)="abiertas.set($any($event.target).checked)" />
              <span>Inscripciones abiertas</span>
            </label>
            @if (!abiertas()) {
              <p class="text-[13px] text-muted">Con las inscripciones cerradas, la tienda recibe «Las inscripciones del club están cerradas por ahora».</p>
            }
            <label class="block">
              <span class="field-label">Receta de cada arreglo (descuenta stock al entregar)</span>
              <select class="input" [value]="productoTallaId() ?? ''" (change)="productoTallaId.set($any($event.target).value || null)">
                <option value="">Sin receta (no descuenta stock)</option>
                @for (p of productos(); track p.id) {
                  @for (t of p.tallas; track t.id) {
                    <option [value]="t.id">{{ p.nombre }} ({{ t.talla }})</option>
                  }
                }
              </select>
              <span class="mt-1 block text-[13px] text-muted">Crea en Recetas un producto «Arreglo del club» con sus flores e insumos y elígelo aquí. Las entregas de los próximos 7 días reservan esa receta.</span>
            </label>
          </section>

          <section class="card">
            <div class="mb-3 flex items-center justify-between">
              <h2 class="panel-title">Distritos y recargo mensual</h2>
              <button type="button" class="btn-secondary" (click)="agregar()"><app-icon name="nuevo" [size]="16" /> Agregar distrito</button>
            </div>
            <p class="mb-3 text-[13px] text-muted">Recargo 0 = envío incluido (cerca de Miraflores). Si las 2 entregas van a distritos distintos, se cobra el recargo mayor. Un distrito que no está aquí no puede inscribirse.</p>
            <table class="table">
              <thead>
                <tr>
                  <th>Distrito</th>
                  <th class="w-36 text-right">Recargo (S/)</th>
                  <th class="w-10"><span class="sr-only">Quitar</span></th>
                </tr>
              </thead>
              <tbody>
                @for (d of distritos(); track d.clave) {
                  <tr>
                    <td><input type="text" class="input" maxlength="60" aria-label="Distrito" [value]="d.nombre" (input)="cambiar(d.clave, 'nombre', $any($event.target).value)" /></td>
                    <td><input type="number" min="0" step="0.50" class="input text-right" aria-label="Recargo" [value]="d.recargo" (input)="cambiar(d.clave, 'recargo', $any($event.target).value)" /></td>
                    <td><button type="button" class="btn-action btn-action-danger" (click)="quitar(d.clave)" title="Quitar distrito" aria-label="Quitar distrito"><app-icon name="eliminar" [size]="16" /></button></td>
                  </tr>
                }
              </tbody>
            </table>
          </section>

          <section class="card lg:col-span-2">
            <h2 class="panel-title mb-2">Conexión con la tienda</h2>
            <p class="mb-2 text-[14px] text-muted">La página del club en Shopify usa estas direcciones. La de configuración muestra hoy: {{ soles(Number(precio()) || 0) }} al mes, {{ distritos().length }} distritos{{ abiertas() ? "" : ", inscripciones cerradas" }}.</p>
            <ul class="space-y-1 text-[14px]">
              <li><span class="text-muted">Planes:</span> <code class="break-all">GET {{ origen }}/api/public/club/planes</code></li>
              <li><span class="text-muted">Configuración:</span> <code class="break-all">GET {{ origen }}/api/public/club/config</code></li>
              <li><span class="text-muted">Inscripción:</span> <code class="break-all">POST {{ origen }}/api/public/club/inscripciones</code></li>
            </ul>
          </section>
        </div>
      }
    </div>
  `,
})
export class ClubConfigComponent implements OnInit {
  private readonly api = inject(ClubService);
  private readonly productosApi = inject(ProductosService);
  private readonly avisos = inject(AvisosService);

  readonly soles = soles;
  readonly Number = Number;
  readonly origen = new URL(environment.apiUrl, location.origin).origin;

  readonly precio = signal("");
  readonly horario = signal("");
  readonly abiertas = signal(true);
  readonly productoTallaId = signal<string | null>(null);
  readonly distritos = signal<FilaDistrito[]>([]);
  readonly productos = signal<Producto[]>([]);
  readonly cargando = signal(true);
  readonly guardando = signal(false);
  readonly error = signal<string | null>(null);
  private siguiente = 0;


  ngOnInit(): void {
    void this.cargar();
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      const [c, productos] = await Promise.all([this.api.configuracion(), this.productosApi.list()]);
      this.precio.set(String(c.precioMensual));
      this.horario.set(c.horarioEntrega);
      this.abiertas.set(c.inscripcionesAbiertas);
      this.productoTallaId.set(c.productoTallaId);
      this.distritos.set(c.distritos.map((d) => ({ clave: this.siguiente++, nombre: d.nombre, recargo: String(d.recargo) })));
      this.productos.set(productos.filter((p) => p.activo || p.tallas.some((t) => t.id === c.productoTallaId)));
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo cargar la configuración"));
    } finally {
      this.cargando.set(false);
    }
  }

  agregar(): void {
    this.distritos.update((ds) => [...ds, { clave: this.siguiente++, nombre: "", recargo: "0" }]);
  }

  quitar(clave: number): void {
    this.distritos.update((ds) => ds.filter((d) => d.clave !== clave));
  }

  cambiar(clave: number, campo: "nombre" | "recargo", valor: string): void {
    this.distritos.update((ds) => ds.map((d) => (d.clave === clave ? { ...d, [campo]: valor } : d)));
  }

  async guardar(): Promise<void> {
    this.guardando.set(true);
    this.error.set(null);
    try {
      await this.api.guardarConfiguracion({
        precioMensual: Number(this.precio()),
        horarioEntrega: this.horario().trim(),
        inscripcionesAbiertas: this.abiertas(),
        productoTallaId: this.productoTallaId(),
        distritos: this.distritos()
          .filter((d) => d.nombre.trim())
          .map((d) => ({ nombre: d.nombre.trim(), recargo: Number(d.recargo) || 0 })),
      });
      this.avisos.exito("Configuración del club guardada");
      await this.cargar();
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo guardar la configuración"));
    } finally {
      this.guardando.set(false);
    }
  }
}
