import { Component, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { etiquetaHorario, type ReglasRamos } from "@erp/shared";
import { AvisosService } from "../../core/avisos/avisos.service";
import { mensajeError } from "../../core/http/errores";
import { RamosService } from "../../core/ramos/ramos.service";
import { fecha, hoyLima } from "../../core/util/formato";
import { IconComponent } from "../../shared/icon/icon.component";

let claves = 0;

interface Borrador {
  minTallos: number;
  maxTallos: number;
  precioBase: number;
  anticipacionHoras: number;
  horaCorte: number;
  recepcionAbierta: boolean;
  horarios: { clave: number; nombre: string; inicio: number; fin: number }[];
  distritos: { clave: number; nombre: string; costo: number; activo: boolean }[];
  fechasBloqueadas: string[];
}

/** Reglas de "Arma tu ramo" (solo admin): tallos, precio base, horarios, distritos y fechas. */
@Component({
  selector: "app-ramos-reglas",
  imports: [RouterLink, IconComponent],
  template: `
    <div class="px-4 pb-14 pt-6 sm:px-10">
      <a routerLink="/ramos" class="btn-text mb-3 inline-flex items-center gap-1 text-[14px]"><app-icon name="izquierda" [size]="16" /> Ramos personalizados</a>
      <div class="page-header">
        <div>
          <h1 class="page-title">Reglas de ramos</h1>
          <p class="page-subtitle">La tienda las lee del catálogo y el ERP las vuelve a validar al recibir cada pedido.</p>
        </div>
        @if (b()) {
          <button type="button" class="btn-primary" [disabled]="guardando()" (click)="guardar()">{{ guardando() ? "Guardando..." : "Guardar reglas" }}</button>
        }
      </div>

      @if (error()) {
        <p class="mb-4 rounded-[10px] bg-[#FBE4E2] px-3.5 py-2.5 text-[14px] text-[#9B1C15]" role="alert">{{ error() }}</p>
      }

      @if (b(); as r) {
        <section class="card mb-5 p-5">
          <label class="flex items-start gap-3">
            <input type="checkbox" class="mt-0.5 h-5 w-5 accent-[#C2185B]" [checked]="r.recepcionAbierta" (change)="r.recepcionAbierta = $any($event.target).checked" />
            <span>
              <span class="font-semibold">Recibir pedidos de la tienda</span>
              <span class="block text-[13px] text-muted">
                {{ r.recepcionAbierta ? "Abierto: la web puede registrar pedidos." : "Cerrado: la web recibe 409 y no se guarda nada. Ábrelo cuando el catálogo y los precios estén listos." }}
              </span>
            </span>
          </label>
        </section>

        <section class="card mb-5 p-5">
          <h2 class="panel-title mb-3">Ramo y precio</h2>
          <div class="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <label class="block">
              <span class="field-label">Mínimo de tallos</span>
              <input type="number" min="1" class="input" [value]="r.minTallos" (input)="r.minTallos = +$any($event.target).value" />
            </label>
            <label class="block">
              <span class="field-label">Máximo de tallos</span>
              <input type="number" min="1" class="input" [value]="r.maxTallos" (input)="r.maxTallos = +$any($event.target).value" />
            </label>
            <label class="block">
              <span class="field-label">Precio base (S/)</span>
              <input type="number" min="0" step="0.10" class="input" [value]="r.precioBase" (input)="r.precioBase = +$any($event.target).value" />
              <span class="text-[12px] text-muted">Armado, se suma a todo ramo</span>
            </label>
            <label class="block">
              <span class="field-label">Anticipación (horas)</span>
              <input type="number" min="0" max="72" class="input" [value]="r.anticipacionHoras" (input)="r.anticipacionHoras = +$any($event.target).value" />
              <span class="text-[12px] text-muted">Para entregas del mismo día</span>
            </label>
            <label class="block">
              <span class="field-label">Corte del día (hora)</span>
              <input type="number" min="0" max="24" class="input" [value]="r.horaCorte" (input)="r.horaCorte = +$any($event.target).value" />
              <span class="text-[12px] text-muted">Después, solo para mañana</span>
            </label>
          </div>
        </section>

        <section class="card mb-5 p-5">
          <h2 class="panel-title mb-1">Horarios de entrega</h2>
          <p class="mb-3 text-[13px] text-muted">La web manda el texto tal cual, p. ej. «{{ ejemploHorario(r) }}». Horas de 0 a 24, hora de Lima.</p>
          <div class="space-y-2">
            @for (h of r.horarios; track h.clave) {
              <div class="grid items-center gap-2 sm:grid-cols-[1.5fr_100px_100px_1.5fr_auto]">
                <input class="input" maxlength="40" [value]="h.nombre" (input)="h.nombre = $any($event.target).value" aria-label="Nombre del horario" />
                <input type="number" min="0" max="23" class="input" [value]="h.inicio" (input)="h.inicio = +$any($event.target).value" aria-label="Desde (hora)" title="Desde" />
                <input type="number" min="1" max="24" class="input" [value]="h.fin" (input)="h.fin = +$any($event.target).value" aria-label="Hasta (hora)" title="Hasta" />
                <span class="text-[13px] text-muted">{{ etiqueta(h) }}</span>
                <button type="button" class="btn-action" (click)="quitarHorario(r, h.clave)" title="Quitar horario" aria-label="Quitar horario"><app-icon name="eliminar" [size]="16" /></button>
              </div>
            }
          </div>
          <button type="button" class="btn-text mt-2" (click)="agregarHorario(r)">+ Agregar horario</button>
        </section>

        <section class="card mb-5 p-5">
          <h2 class="panel-title mb-1">Distritos y costo de envío</h2>
          <p class="mb-3 text-[13px] text-muted">Un distrito que no está aquí (o inactivo) queda fuera de cobertura.</p>
          <div class="space-y-2">
            @for (d of r.distritos; track d.clave) {
              <div class="grid items-center gap-2 sm:grid-cols-[2fr_140px_auto_auto]">
                <input class="input" maxlength="60" [value]="d.nombre" (input)="d.nombre = $any($event.target).value" aria-label="Distrito" />
                <input type="number" min="0" step="0.10" class="input" [value]="d.costo" (input)="d.costo = +$any($event.target).value" aria-label="Costo de envío (S/)" title="Costo de envío (S/)" />
                <label class="flex items-center gap-1 text-[13px]"><input type="checkbox" class="h-5 w-5 accent-[#C2185B]" [checked]="d.activo" (change)="d.activo = $any($event.target).checked" /> Activo</label>
                <button type="button" class="btn-action" (click)="quitarDistrito(r, d.clave)" title="Quitar distrito" aria-label="Quitar distrito"><app-icon name="eliminar" [size]="16" /></button>
              </div>
            }
          </div>
          <button type="button" class="btn-text mt-2" (click)="agregarDistrito(r)">+ Agregar distrito</button>
        </section>

        <section class="card p-5">
          <h2 class="panel-title mb-1">Fechas bloqueadas</h2>
          <p class="mb-3 text-[13px] text-muted">Días sin entregas de ramos personalizados (feriados, inventario, días de mucha demanda).</p>
          <div class="mb-3 flex flex-wrap gap-2">
            @for (f of r.fechasBloqueadas; track f) {
              <span class="chip inline-flex items-center gap-1">
                {{ fecha(f) }}
                <button type="button" class="ml-1" (click)="quitarFecha(r, f)" [attr.aria-label]="'Quitar ' + f" [title]="'Quitar ' + f"><app-icon name="cerrar" [size]="14" /></button>
              </span>
            } @empty {
              <span class="text-[13px] text-muted">Ninguna.</span>
            }
          </div>
          <div class="flex items-end gap-2">
            <label class="block">
              <span class="field-label">Agregar fecha</span>
              <input #nuevaFecha type="date" class="input" [min]="hoy" />
            </label>
            <button type="button" class="btn-secondary" (click)="agregarFecha(r, nuevaFecha.value); nuevaFecha.value = ''">Bloquear</button>
          </div>
        </section>
      } @else if (!error()) {
        <div class="skeleton h-40"></div>
      }
    </div>
  `,
})
export class RamosReglasComponent {
  private readonly api = inject(RamosService);
  private readonly avisos = inject(AvisosService);

  readonly fecha = fecha;
  readonly hoy = hoyLima();
  readonly b = signal<Borrador | null>(null);
  readonly error = signal<string | null>(null);
  readonly guardando = signal(false);

  constructor() {
    void this.cargar();
  }

  quitarHorario(r: Borrador, clave: number): void {
    r.horarios = r.horarios.filter((x) => x.clave !== clave);
  }

  agregarDistrito(r: Borrador): void {
    r.distritos = [...r.distritos, { clave: ++claves, nombre: "", costo: 0, activo: true }];
  }

  quitarDistrito(r: Borrador, clave: number): void {
    r.distritos = r.distritos.filter((x) => x.clave !== clave);
  }

  quitarFecha(r: Borrador, f: string): void {
    r.fechasBloqueadas = r.fechasBloqueadas.filter((x) => x !== f);
  }

  private aBorrador(r: ReglasRamos): Borrador {
    return {
      minTallos: r.minTallos,
      maxTallos: r.maxTallos,
      precioBase: r.precioBase,
      anticipacionHoras: r.anticipacionHoras,
      horaCorte: r.horaCorte,
      recepcionAbierta: r.recepcionAbierta,
      horarios: r.horarios.map((h) => ({ ...h, clave: ++claves })),
      distritos: r.distritos.map((d) => ({ ...d, clave: ++claves })),
      fechasBloqueadas: [...r.fechasBloqueadas].sort(),
    };
  }

  async cargar(): Promise<void> {
    try {
      const c = await this.api.catalogo();
      this.b.set(this.aBorrador(c.reglas));
      this.error.set(null);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudieron cargar las reglas"));
    }
  }

  etiqueta(h: { nombre: string; inicio: number; fin: number }): string {
    return h.nombre && h.fin > h.inicio ? etiquetaHorario(h) : "—";
  }

  ejemploHorario(r: Borrador): string {
    const h = r.horarios[0];
    return h ? this.etiqueta(h) : "Tarde (2 pm – 4 pm)";
  }

  agregarHorario(r: Borrador): void {
    const ultimo = r.horarios[r.horarios.length - 1];
    const inicio = ultimo ? Math.min(ultimo.fin, 22) : 10;
    r.horarios = [...r.horarios, { clave: ++claves, nombre: "", inicio, fin: inicio + 2 }];
  }

  agregarFecha(r: Borrador, f: string): void {
    if (!f || r.fechasBloqueadas.includes(f)) return;
    r.fechasBloqueadas = [...r.fechasBloqueadas, f].sort();
  }

  async guardar(): Promise<void> {
    const r = this.b();
    if (!r) return;
    this.guardando.set(true);
    this.error.set(null);
    try {
      const c = await this.api.guardarReglas({
        minTallos: r.minTallos,
        maxTallos: r.maxTallos,
        precioBase: r.precioBase,
        anticipacionHoras: r.anticipacionHoras,
        horaCorte: r.horaCorte,
        recepcionAbierta: r.recepcionAbierta,
        horarios: r.horarios.map((h) => ({ nombre: h.nombre.trim(), inicio: h.inicio, fin: h.fin })),
        distritos: r.distritos.map((d) => ({ nombre: d.nombre.trim(), costo: d.costo, activo: d.activo })),
        fechasBloqueadas: r.fechasBloqueadas,
      });
      this.b.set(this.aBorrador(c.reglas));
      this.avisos.exito(r.recepcionAbierta ? "Reglas guardadas. Recepción abierta" : "Reglas guardadas. Recepción cerrada");
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudieron guardar las reglas"));
      this.avisos.error("No se guardaron las reglas");
    } finally {
      this.guardando.set(false);
    }
  }
}
