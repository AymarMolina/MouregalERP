import { Component, OnInit, inject, input, output, signal } from "@angular/core";
import { GRUPO_CLUB_ETIQUETA, type GrupoClub, type ModoEntregaClub } from "@erp/shared";
import { ClubService, ETIQUETA_MODO, type SuscripcionDetalle } from "../../core/club/club.service";
import { mensajeError } from "../../core/http/errores";
import { IconComponent } from "../../shared/icon/icon.component";

interface Dir {
  direccion: string;
  distrito: string;
  modo: ModoEntregaClub;
}

/** Modal para corregir los datos de una suscripción del club. */
@Component({
  selector: "app-club-editar",
  imports: [IconComponent],
  template: `
    <div class="modal-fondo" (click)="$event.target === $event.currentTarget && cerrar.emit()">
      <div class="modal max-w-[760px]" role="dialog" aria-modal="true" aria-labelledby="editar-club-titulo">
        <div class="modal-cabecera items-center">
          <div>
            <h2 id="editar-club-titulo" class="text-[22px] font-bold text-brand-darker">Editar {{ suscripcion().codigo }}</h2>
            <p class="text-[14px] text-muted">Cambiar el grupo mueve las entregas pendientes a los sábados del grupo nuevo.</p>
          </div>
          <button type="button" class="flex h-11 w-11 items-center justify-center rounded-[10px] hover:bg-brand-soft" (click)="cerrar.emit()" aria-label="Cerrar" title="Cerrar"><app-icon name="cerrar" [size]="20" /></button>
        </div>

        <div class="modal-cuerpo">
          <div class="grid gap-4 sm:grid-cols-2">
            <div class="sm:col-span-2">
              <span class="field-label">Grupo</span>
              <div class="flex flex-wrap gap-2">
                @for (g of grupos; track g) {
                  <button type="button" class="chip" [class.chip-sel]="grupo() === g" (click)="grupo.set(g)" [attr.aria-pressed]="grupo() === g">Grupo {{ g }} · {{ etiquetaGrupo[g] }}</button>
                }
              </div>
            </div>
            <label class="block">
              <span class="field-label">Precio mensual (S/)</span>
              <input type="number" min="0" step="0.10" class="input" [value]="precio()" (input)="precio.set($any($event.target).value)" />
            </label>
            <label class="block">
              <span class="field-label">Recargo por distrito (S/)</span>
              <input type="number" min="0" step="0.10" class="input" [value]="recargo()" (input)="recargo.set($any($event.target).value)" />
            </label>
            <label class="block">
              <span class="field-label">Nombre en el carnet</span>
              <input type="text" class="input" maxlength="30" [value]="carnet()" (input)="carnet.set($any($event.target).value)" />
            </label>
            <label class="flex items-center gap-2 self-end pb-2.5">
              <input type="checkbox" class="checkbox" [checked]="mascotas()" (change)="mascotas.set($any($event.target).checked)" />
              <span>Tiene perros o gatos en casa</span>
            </label>

            <label class="flex items-center gap-2 sm:col-span-2">
              <input type="checkbox" class="checkbox" [checked]="recibe()" (change)="recibe.set($any($event.target).checked)" />
              <span>Las flores las recibe el mismo cliente</span>
            </label>
            @if (!recibe()) {
              <label class="block">
                <span class="field-label">Quién recibe</span>
                <input type="text" class="input" maxlength="120" [value]="destNombre()" (input)="destNombre.set($any($event.target).value)" />
              </label>
              <label class="block">
                <span class="field-label">Teléfono de quien recibe</span>
                <input type="tel" class="input" maxlength="15" [value]="destTel()" (input)="destTel.set($any($event.target).value)" placeholder="9 dígitos" />
              </label>
            }
          </div>

          <fieldset class="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <legend class="field-label">{{ misma() ? "Dirección de las 2 entregas" : "Dirección de la 1.ª entrega" }}</legend>
            <input type="text" class="input" aria-label="Dirección" [value]="dir1().direccion" (input)="cambiarDir(1, 'direccion', $any($event.target).value)" />
            <select class="input" aria-label="Distrito" [value]="dir1().distrito" (change)="cambiarDir(1, 'distrito', $any($event.target).value)">
              @for (d of distritos(); track d) { <option [value]="d">{{ d }}</option> }
            </select>
            <select class="input" aria-label="Cómo recibe" [value]="dir1().modo" (change)="cambiarDir(1, 'modo', $any($event.target).value)">
              <option value="persona">{{ etiquetaModo.persona }}</option>
              <option value="recepcion">{{ etiquetaModo.recepcion }}</option>
            </select>
          </fieldset>
          <label class="flex items-center gap-2">
            <input type="checkbox" class="checkbox" [checked]="misma()" (change)="misma.set($any($event.target).checked)" />
            <span>La 2.ª entrega va a la misma dirección</span>
          </label>
          @if (!misma()) {
            <fieldset class="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <legend class="field-label">Dirección de la 2.ª entrega</legend>
              <input type="text" class="input" aria-label="Dirección de la 2.ª entrega" [value]="dir2().direccion" (input)="cambiarDir(2, 'direccion', $any($event.target).value)" />
              <select class="input" aria-label="Distrito de la 2.ª entrega" [value]="dir2().distrito" (change)="cambiarDir(2, 'distrito', $any($event.target).value)">
                @for (d of distritos(); track d) { <option [value]="d">{{ d }}</option> }
              </select>
              <select class="input" aria-label="Cómo recibe la 2.ª entrega" [value]="dir2().modo" (change)="cambiarDir(2, 'modo', $any($event.target).value)">
                <option value="persona">{{ etiquetaModo.persona }}</option>
                <option value="recepcion">{{ etiquetaModo.recepcion }}</option>
              </select>
            </fieldset>
          }

          <label class="block">
            <span class="field-label">Notas internas</span>
            <textarea class="input min-h-[80px]" maxlength="1000" [value]="notas()" (input)="notas.set($any($event.target).value)"></textarea>
          </label>
          @if (error()) {
            <p class="text-[14px] font-semibold text-error" role="alert">{{ error() }}</p>
          }
        </div>

        <div class="modal-pie">
          <button type="button" class="btn-secondary" (click)="cerrar.emit()">Cancelar</button>
          <button type="button" class="btn-primary" [disabled]="guardando()" (click)="guardar()">{{ guardando() ? "Guardando..." : "Guardar cambios" }}</button>
        </div>
      </div>
    </div>
  `,
})
export class ClubEditarComponent implements OnInit {
  readonly suscripcion = input.required<SuscripcionDetalle>();
  readonly cerrar = output<void>();
  readonly guardado = output<SuscripcionDetalle>();

  private readonly api = inject(ClubService);

  readonly grupos: GrupoClub[] = ["A", "B"];
  readonly etiquetaGrupo = GRUPO_CLUB_ETIQUETA;
  readonly etiquetaModo = ETIQUETA_MODO;

  readonly grupo = signal<GrupoClub>("A");
  readonly precio = signal("");
  readonly recargo = signal("");
  readonly carnet = signal("");
  readonly mascotas = signal(false);
  readonly recibe = signal(true);
  readonly destNombre = signal("");
  readonly destTel = signal("");
  readonly dir1 = signal<Dir>({ direccion: "", distrito: "", modo: "persona" });
  readonly dir2 = signal<Dir>({ direccion: "", distrito: "", modo: "persona" });
  readonly misma = signal(true);
  readonly notas = signal("");
  readonly distritos = signal<string[]>([]);
  readonly guardando = signal(false);
  readonly error = signal<string | null>(null);

  ngOnInit(): void {
    const s = this.suscripcion();
    this.grupo.set(s.grupo);
    this.precio.set(String(s.precioMensual));
    this.recargo.set(String(s.recargoEnvio));
    this.carnet.set(s.nombreCarnet);
    this.mascotas.set(s.mascotas);
    this.recibe.set(s.recibeElCliente);
    this.destNombre.set(s.destinatarioNombre ?? "");
    this.destTel.set(s.destinatarioTelefono ?? "");
    this.notas.set(s.notas ?? "");
    const d1 = s.direcciones.find((d) => d.numeroEntrega === 1);
    const d2 = s.direcciones.find((d) => d.numeroEntrega === 2);
    if (d1) this.dir1.set({ direccion: d1.direccion, distrito: d1.distrito, modo: d1.modo });
    if (d2) this.dir2.set({ direccion: d2.direccion, distrito: d2.distrito, modo: d2.modo });
    else this.dir2.set({ ...this.dir1() });
    this.misma.set(!d2);
    void this.api.configuracion().then((c) => {
      // Incluye los distritos actuales aunque ya no estén en la lista del club.
      const nombres = new Set(c.distritos.map((d) => d.nombre));
      for (const d of s.direcciones) nombres.add(d.distrito);
      this.distritos.set([...nombres].sort((a, b) => a.localeCompare(b, "es")));
    });
  }

  cambiarDir(n: 1 | 2, campo: keyof Dir, valor: string): void {
    const dir = n === 1 ? this.dir1 : this.dir2;
    dir.set({ ...dir(), [campo]: valor });
  }

  async guardar(): Promise<void> {
    this.guardando.set(true);
    this.error.set(null);
    try {
      const d = await this.api.editar(this.suscripcion().id, {
        grupo: this.grupo(),
        precioMensual: Number(this.precio()),
        recargoEnvio: Number(this.recargo()) || 0,
        nombreCarnet: this.carnet().trim(),
        mascotas: this.mascotas(),
        recibeElCliente: this.recibe(),
        destinatarioNombre: this.recibe() ? null : this.destNombre().trim(),
        destinatarioTelefono: this.recibe() ? null : this.destTel().trim(),
        notas: this.notas().trim() || null,
        direccion1: { ...this.dir1(), direccion: this.dir1().direccion.trim() },
        direccion2: this.misma() ? null : { ...this.dir2(), direccion: this.dir2().direccion.trim() },
      });
      this.guardado.emit(d);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudieron guardar los cambios"));
    } finally {
      this.guardando.set(false);
    }
  }
}
