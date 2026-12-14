import { Component, computed, effect, inject, input, signal } from "@angular/core";
import {
  ETIQUETA_DOC_CLIENTE,
  ETIQUETA_ESTADO_COMPROBANTE,
  ETIQUETA_TIPO_COMPROBANTE,
  MONTO_BOLETA_CON_DOCUMENTO,
  type OrigenComprobante,
  type TipoDocCliente,
} from "@erp/shared";
import { AuthService } from "../../core/auth/auth.service";
import { AvisosService } from "../../core/avisos/avisos.service";
import { DialogoService } from "../../core/dialogo/dialogo.service";
import {
  FacturacionService,
  claseEstadoComprobante,
  textoComprobante,
  type Comprobante,
} from "../../core/facturacion/facturacion.service";
import { mensajeError } from "../../core/http/errores";
import { fecha, soles } from "../../core/util/formato";
import { IconComponent } from "../icon/icon.component";

/**
 * Comprobante electrónico de una venta (pedido, ramo o pago del club):
 * estado, número, PDF, reenviar, consultar, nota de crédito y el formulario
 * para emitir la boleta o factura.
 */
@Component({
  selector: "app-comprobante-venta",
  imports: [IconComponent],
  template: `
    <section class="card" data-tour="comprobante">
      <div class="mb-3 flex items-center justify-between gap-2">
        <h2 class="panel-title">Comprobante electrónico</h2>
      </div>

      @if (primeraCarga()) {
        <div class="rounded-[10px] border border-brand-line p-3" aria-busy="true" aria-label="Cargando el comprobante">
          <div class="flex items-center justify-between gap-2">
            <div class="space-y-2">
              <div class="skeleton h-5 w-40"></div>
              <div class="skeleton h-4 w-56"></div>
            </div>
            <div class="skeleton h-6 w-24 rounded-md"></div>
          </div>
          <div class="mt-3 flex flex-wrap gap-2">
            <div class="skeleton h-10 w-24 rounded-[10px]"></div>
            <div class="skeleton h-10 w-28 rounded-[10px]"></div>
            <div class="skeleton h-10 w-24 rounded-[10px]"></div>
          </div>
        </div>
      }

      @for (c of comprobantes(); track c.id) {
        <div class="mb-3 rounded-[10px] border border-brand-line p-3" [class.opacity-70]="c.estado === 'anulado'">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div class="text-[15px] font-semibold">{{ tipos[c.tipo] }} {{ c.numeroCompleto }}</div>
              <div class="text-[13px] text-muted">
                {{ c.cliente.denominacion }}{{ c.cliente.numero && c.cliente.numero !== "-" ? " · " + c.cliente.numero : "" }} · {{ soles(c.total) }} · {{ fecha(c.createdAt) }}
              </div>
            </div>
            <span class="badge" [class]="'badge ' + clase(c.estado)">{{ estados[c.estado] }}</span>
          </div>
          @if (c.sunatDescripcion) {
            <p class="mt-2 text-[13px]" [class.text-error]="c.estado === 'rechazado'">SUNAT: {{ c.sunatDescripcion }}</p>
          }
          @if (c.errores) {
            <p class="mt-2 text-[13px] text-error">{{ c.errores }}</p>
          }
          @if (c.motivo) {
            <p class="mt-1 text-[13px] text-muted">Motivo: {{ c.motivo }}</p>
          }
          <div class="mt-2 flex flex-wrap gap-2">
            @if (c.enlacePdf) {
              <a class="btn-secondary h-10" [href]="c.enlacePdf" target="_blank" rel="noopener"><app-icon name="descargar" [size]="16" /> Ver PDF</a>
              <a class="btn-secondary h-10" [href]="whatsapp(c)" target="_blank" rel="noopener"><app-icon name="whatsapp" [size]="16" /> WhatsApp</a>
              <a class="btn-secondary h-10" [href]="correo(c)"><app-icon name="enlace" [size]="16" /> Correo</a>
            }
            @if (c.estado === "pendiente" || c.estado === "error") {
              <button type="button" class="btn-secondary h-10" [disabled]="ocupado()" (click)="reintentar(c)">
                @if (procesando() === c.id + ":reintentar") { <span class="h-4 w-4 animate-spin rounded-full border-2 border-brand-line border-t-brand-darker" aria-hidden="true"></span> Enviando… } @else { <app-icon name="restaurar" [size]="16" /> Reintentar }
              </button>
            } @else {
              <button type="button" class="btn-secondary h-10" [disabled]="ocupado()" (click)="consultar(c)">
                @if (procesando() === c.id + ":consultar") { <span class="h-4 w-4 animate-spin rounded-full border-2 border-brand-line border-t-brand-darker" aria-hidden="true"></span> Consultando… } @else { <app-icon name="historial" [size]="16" /> Consultar estado }
              </button>
            }
            @if (esAdmin() && c.tipo !== "nota_credito" && (c.estado === "enviado" || c.estado === "aceptado" || c.estado === "rechazado")) {
              <button type="button" class="btn-peligro h-10" [disabled]="ocupado()" (click)="notaCredito(c)">
                @if (procesando() === c.id + ":nota") { <span class="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true"></span> Emitiendo nota… } @else { <app-icon name="anular" [size]="16" /> Nota de crédito }
              </button>
            }
          </div>
        </div>
      }

      @if (!cargando() && !vigente()) {
        @if (!puedeEmitir()) {
          <p class="text-[14px] text-muted">{{ motivoNoEmitir() || "Sin comprobante." }}</p>
        } @else if (!abierto()) {
          <p class="mb-3 text-[14px] text-muted">Esta venta aún no tiene boleta ni factura.</p>
          <button type="button" class="btn-secondary" (click)="abierto.set(true)"><app-icon name="ticket" [size]="16" /> Emitir comprobante</button>
        } @else {
          <div class="space-y-3">
            <div class="flex gap-2" role="radiogroup" aria-label="Tipo de comprobante">
              <button type="button" class="chip" [class.chip-sel]="tipo() === 'boleta'" (click)="elegirTipo('boleta')">Boleta</button>
              <button type="button" class="chip" [class.chip-sel]="tipo() === 'factura'" (click)="elegirTipo('factura')">Factura</button>
            </div>
            <div class="flex flex-wrap gap-3 [&>label]:min-w-[11rem] [&>label]:flex-1">
              <label class="block">
                <span class="field-label">Documento</span>
                <select class="input" aria-label="Documento del cliente" [value]="tipoDoc()" (change)="tipoDoc.set($any($event.target).value)" [disabled]="tipo() === 'factura'">
                  @for (d of documentos(); track d) {
                    <option [value]="d">{{ etiquetaDoc[d] }}</option>
                  }
                </select>
              </label>
              @if (tipoDoc() !== "ninguno") {
                <label class="block">
                  <span class="field-label">{{ tipoDoc() === "ruc" ? "RUC" : "Número" }}</span>
                  <input class="input tabular-nums" inputmode="numeric" maxlength="15" [attr.aria-label]="tipoDoc() === 'ruc' ? 'RUC' : 'Número de documento'" [value]="numero()" (input)="numero.set($any($event.target).value.trim())" />
                </label>
              }
            </div>
            <div>
              <label class="block">
                <span class="field-label">{{ tipo() === "factura" ? "Razón social" : tipoDoc() === "ninguno" ? "Nombre del cliente (opcional)" : "Nombre del cliente" }}</span>
                <input class="input" maxlength="100" [attr.aria-label]="tipo() === 'factura' ? 'Razón social' : 'Nombre del cliente'" [placeholder]="tipoDoc() === 'ninguno' ? 'VARIOS' : ''" [value]="denominacion()" (input)="denominacion.set($any($event.target).value)" />
              </label>
              <!-- El nombre de la persona no sirve como razón social de una factura. -->
              @if (tipo() === "boleta" && sugerido() && !denominacion().trim()) {
                <button type="button" class="btn-text mt-1 text-[13px]" (click)="denominacion.set(sugerido())">Usar «{{ sugerido() }}»</button>
              }
            </div>
            @if (tipo() === "factura") {
              <label class="block">
                <span class="field-label">Dirección fiscal</span>
                <input class="input" maxlength="100" aria-label="Dirección fiscal" [value]="direccion()" (input)="direccion.set($any($event.target).value)" />
              </label>
            }
            <label class="block">
              <span class="field-label">Correo del cliente (opcional)</span>
              <input class="input" type="email" maxlength="250" aria-label="Correo del cliente" [value]="email()" (input)="email.set($any($event.target).value.trim())" />
            </label>
            @if (tipo() === "boleta" && tipoDoc() === "ninguno") {
              <p class="text-[13px] text-muted">Sin documento sale con el nombre que escribas; si lo dejas vacío, a nombre de «VARIOS». Desde S/ {{ montoDoc }} SUNAT pide el DNI.</p>
            }
            @if (errorForm()) {
              <p class="text-[13px] text-error" role="alert">{{ errorForm() }}</p>
            }
            <div class="flex gap-2">
              <button type="button" class="btn-primary" [disabled]="ocupado()" (click)="emitir()">
                @if (ocupado()) { <span class="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true"></span> Enviando a Nubefact… } @else { Emitir {{ tipo() === "factura" ? "factura" : "boleta" }} }
              </button>
              <button type="button" class="btn-text" [disabled]="ocupado()" (click)="abierto.set(false)">Cancelar</button>
            </div>
            @if (ocupado()) {
              <p class="text-[13px] text-muted" role="status">Puede tardar unos segundos mientras Nubefact lo registra.</p>
            }
          </div>
        }
      }
    </section>
  `,
})
export class ComprobanteVentaComponent {
  private readonly api = inject(FacturacionService);
  private readonly avisos = inject(AvisosService);
  private readonly dialogo = inject(DialogoService);
  private readonly auth = inject(AuthService);

  readonly origen = input.required<OrigenComprobante>();
  readonly ventaId = input.required<string>();
  /** Si la venta ya se cobró completa (si no, no se emite). */
  readonly puedeEmitir = input(true);
  readonly motivoNoEmitir = input<string | null>(null);
  /** Teléfono para el botón de WhatsApp. */
  readonly telefono = input<string | null>(null);

  readonly tipos = ETIQUETA_TIPO_COMPROBANTE;
  readonly estados = ETIQUETA_ESTADO_COMPROBANTE;
  readonly etiquetaDoc = ETIQUETA_DOC_CLIENTE;
  readonly montoDoc = MONTO_BOLETA_CON_DOCUMENTO;
  readonly soles = soles;
  readonly fecha = fecha;
  readonly clase = claseEstadoComprobante;

  readonly comprobantes = signal<Comprobante[]>([]);
  readonly cargando = signal(true);
  readonly ocupado = signal(false);
  /** Acción en curso: "<id>:reintentar", "<id>:consultar" o "<id>:nota". */
  readonly procesando = signal<string | null>(null);
  /** Ya terminó la primera carga (después no vuelve el skeleton al refrescar). */
  private readonly cargado = signal(false);
  readonly primeraCarga = computed(() => this.cargando() && !this.cargado());
  readonly abierto = signal(false);
  readonly tipo = signal<"boleta" | "factura">("boleta");
  readonly tipoDoc = signal<TipoDocCliente>("ninguno");
  readonly numero = signal("");
  readonly denominacion = signal("");
  readonly direccion = signal("");
  readonly email = signal("");
  readonly errorForm = signal<string | null>(null);
  /** Nombre del cliente de la venta, para usarlo con un toque. */
  readonly sugerido = signal("");

  readonly esAdmin = computed(() => this.auth.user()?.rol === "admin");
  readonly vigente = computed(() => this.comprobantes().some((c) => c.tipo !== "nota_credito" && c.estado !== "anulado"));
  readonly documentos = computed<TipoDocCliente[]>(() => (this.tipo() === "factura" ? ["ruc"] : ["ninguno", "dni", "ce", "pasaporte", "ruc"]));

  constructor() {
    effect(() => {
      const [o, id] = [this.origen(), this.ventaId()];
      if (id) void this.cargar(o, id);
    });
  }

  async cargar(origen = this.origen(), id = this.ventaId()): Promise<void> {
    this.cargando.set(true);
    try {
      const r = await this.api.deVenta(origen, id);
      this.comprobantes.set(r.comprobantes);
      this.sugerido.set(esNombreReal(r.cliente.denominacion) ? r.cliente.denominacion : "");
      if (!this.email()) this.email.set(r.cliente.email ?? "");
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo cargar el comprobante"));
    } finally {
      this.cargando.set(false);
      this.cargado.set(true);
    }
  }

  elegirTipo(t: "boleta" | "factura"): void {
    this.tipo.set(t);
    if (t === "factura") this.tipoDoc.set("ruc");
    else if (this.tipoDoc() === "ruc") this.tipoDoc.set("ninguno");
    this.errorForm.set(null);
  }

  async emitir(): Promise<void> {
    this.ocupado.set(true);
    this.errorForm.set(null);
    try {
      const c = await this.api.emitir(this.origen(), this.ventaId(), {
        tipo: this.tipo(),
        cliente: {
          tipoDoc: this.tipoDoc(),
          numero: this.numero(),
          denominacion: this.denominacion().trim() || (this.tipo() === "boleta" && this.tipoDoc() !== "ninguno" ? this.sugerido() : ""),
          direccion: this.direccion().trim(),
          email: this.email(),
        },
      });
      this.avisarResultado(c, "emitida");
      this.abierto.set(false);
      await this.cargar();
    } catch (err) {
      this.errorForm.set(mensajeError(err, "No se pudo emitir el comprobante"));
    } finally {
      this.ocupado.set(false);
    }
  }

  async reintentar(c: Comprobante): Promise<void> {
    await this.accion(() => this.api.reintentar(c.id), "reenviada", `${c.id}:reintentar`);
  }

  async consultar(c: Comprobante): Promise<void> {
    await this.accion(() => this.api.consultar(c.id), "consultada", `${c.id}:consultar`);
  }

  async notaCredito(c: Comprobante): Promise<void> {
    const motivo = await this.dialogo.pedirTexto({
      titulo: `Nota de crédito de ${c.numeroCompleto}`,
      detalle: `Anula la ${this.tipos[c.tipo].toLowerCase()} por ${soles(c.total)} ante SUNAT. No se puede deshacer; la venta podrá tener otro comprobante.`,
      aceptar: "Emitir nota de crédito",
      peligro: true,
      campo: { etiqueta: "Motivo", opciones: ["Devolución del pedido", "Error en los datos del cliente", "Pedido cancelado", "Otro"] },
    });
    if (!motivo) return;
    await this.accion(() => this.api.notaCredito(c.id, motivo), "emitida", `${c.id}:nota`);
  }

  private async accion(fn: () => Promise<Comprobante>, verbo: string, clave: string): Promise<void> {
    this.ocupado.set(true);
    this.procesando.set(clave);
    try {
      this.avisarResultado(await fn(), verbo);
      await this.cargar();
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo completar la acción"));
    } finally {
      this.ocupado.set(false);
      this.procesando.set(null);
    }
  }

  private avisarResultado(c: Comprobante, verbo: string): void {
    const nombre = `${this.tipos[c.tipo]} ${c.numeroCompleto}`;
    if (c.estado === "error" || c.estado === "rechazado") this.avisos.error(`${nombre}: ${c.errores ?? c.sunatDescripcion ?? "rechazada"}`);
    else if (c.estado === "pendiente") this.avisos.error(`${nombre} quedó pendiente: ${c.errores ?? "sin conexión con Nubefact"}`);
    else this.avisos.exito(`${nombre} ${verbo}: ${this.estados[c.estado].toLowerCase()}`);
  }

  whatsapp(c: Comprobante): string {
    const tel = (this.telefono() ?? "").replace(/\D/g, "");
    const destino = tel.length === 9 ? `51${tel}` : tel;
    return `https://wa.me/${destino}?text=${encodeURIComponent(textoComprobante(c))}`;
  }

  correo(c: Comprobante): string {
    const asunto = `${this.tipos[c.tipo]} electrónica ${c.numeroCompleto} - Florería Mouregal`;
    return `mailto:${c.cliente.email ?? ""}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(textoComprobante(c))}`;
  }
}

/** "Cliente de mostrador" y similares no sirven como nombre en la boleta. */
function esNombreReal(nombre: string | null | undefined): boolean {
  const n = (nombre ?? "").trim().toLowerCase();
  return !!n && !n.includes("mostrador") && n !== "cliente" && n !== "varios";
}
