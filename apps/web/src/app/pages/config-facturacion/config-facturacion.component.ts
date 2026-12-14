import { Component, OnInit, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import type { ConfigFacturacionInput } from "@erp/shared";
import { AvisosService } from "../../core/avisos/avisos.service";
import { FacturacionService, type ConfigFacturacion } from "../../core/facturacion/facturacion.service";
import { mensajeError } from "../../core/http/errores";

type Campo = keyof ConfigFacturacionInput;

/** Configuración → Facturación electrónica (Nubefact). Solo el admin la cambia. */
@Component({
  selector: "app-config-facturacion",
  imports: [RouterLink],
  template: `
    <div class="px-4 pb-14 pt-6 sm:px-10">
      <div class="page-header">
        <div>
          <h1 class="page-title">Facturación electrónica</h1>
          <p class="page-subtitle">Boletas, facturas y notas de crédito con Nubefact. El ERP lleva el correlativo de cada serie.</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <a routerLink="/comprobantes" class="btn-secondary">Ver comprobantes</a>
          <button type="button" class="btn-primary" [disabled]="guardando() || !form()" (click)="guardar()">
            @if (guardando()) { <span class="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true"></span> Guardando… } @else { Guardar configuración }
          </button>
        </div>
      </div>

      @if (error()) {
        <p class="mb-4 rounded-[10px] bg-[#FBE4E2] px-3.5 py-2.5 text-[14px] text-[#9B1C15]" role="alert">{{ error() }}</p>
      }

      @if (form(); as f) {
        <div class="grid gap-4 lg:grid-cols-2">
          <section class="card space-y-3">
            <h2 class="panel-title">Conexión</h2>
            <div class="flex flex-wrap items-center gap-2 text-[14px]">
              <span class="text-muted">Modo:</span>
              @if (info()?.modo === "produccion") {
                <span class="badge badge-success">Producción: va a SUNAT</span>
              } @else {
                <span class="badge badge-warn">Demo: RUC de prueba, no va a SUNAT</span>
              }
              <span class="text-muted">· Nubefact</span>
              @if (info()?.configurado) {
                <span class="badge badge-success">Conectado</span>
              } @else {
                <span class="badge bg-[#FBE4E2] text-[#9B1C15]">Faltan NUBEFACT_RUTA y NUBEFACT_TOKEN</span>
              }
            </div>
            <p class="text-[13px] text-muted">El modo sale de la variable NUBEFACT_MODO del servidor. Para pasar a producción se cambian la ruta, el token y el modo en Railway, y las series aquí.</p>
            <label class="block">
              <span class="field-label">RUC del emisor (informativo)</span>
              <input class="input tabular-nums" maxlength="11" inputmode="numeric" [value]="f.rucEmisor ?? ''" (input)="set('rucEmisor', $any($event.target).value.trim())" />
            </label>
            <p class="text-[13px] text-muted">IGV {{ info()?.igv }} % · moneda soles (PEN). Los precios del ERP incluyen IGV.</p>
          </section>

          <section class="card space-y-3">
            <h2 class="panel-title">Series y correlativos</h2>
            <p class="text-[13px] text-muted">Boletas empiezan con B y facturas con F (4 caracteres). Las notas de crédito usan la serie del comprobante que anulan, con su propio número. El siguiente número no puede ser uno ya usado.</p>
            <div class="grid grid-cols-2 gap-3">
              <label class="block">
                <span class="field-label">Serie de boletas</span>
                <input class="input uppercase" maxlength="4" [value]="f.serieBoleta" (input)="set('serieBoleta', $any($event.target).value.toUpperCase())" />
              </label>
              <label class="block">
                <span class="field-label">Siguiente boleta</span>
                <input class="input tabular-nums" type="number" min="1" [value]="f.siguienteBoleta" (input)="set('siguienteBoleta', +$any($event.target).value)" />
              </label>
              <label class="block">
                <span class="field-label">Serie de facturas</span>
                <input class="input uppercase" maxlength="4" [value]="f.serieFactura" (input)="set('serieFactura', $any($event.target).value.toUpperCase())" />
              </label>
              <label class="block">
                <span class="field-label">Siguiente factura</span>
                <input class="input tabular-nums" type="number" min="1" [value]="f.siguienteFactura" (input)="set('siguienteFactura', +$any($event.target).value)" />
              </label>
              <label class="block">
                <span class="field-label">Siguiente nota de crédito ({{ f.serieBoleta }})</span>
                <input class="input tabular-nums" type="number" min="1" [value]="f.siguienteNotaBoleta" (input)="set('siguienteNotaBoleta', +$any($event.target).value)" />
              </label>
              <label class="block">
                <span class="field-label">Siguiente nota de crédito ({{ f.serieFactura }})</span>
                <input class="input tabular-nums" type="number" min="1" [value]="f.siguienteNotaFactura" (input)="set('siguienteNotaFactura', +$any($event.target).value)" />
              </label>
            </div>
          </section>

          <section class="card space-y-3 lg:col-span-2">
            <h2 class="panel-title">Opciones</h2>
            <label class="flex items-center gap-2">
              <input type="checkbox" class="checkbox" [checked]="f.enviarSunat" (change)="set('enviarSunat', $any($event.target).checked)" />
              <span>Enviar automáticamente a SUNAT</span>
            </label>
            <label class="flex items-center gap-2">
              <input type="checkbox" class="checkbox" [checked]="f.enviarEmail" (change)="set('enviarEmail', $any($event.target).checked)" />
              <span>Enviar el PDF por correo al cliente (si se escribió su correo)</span>
            </label>
            <label class="flex items-center gap-2">
              <input type="checkbox" class="checkbox" [checked]="f.emitirShopify" (change)="set('emitirShopify', $any($event.target).checked)" />
              <span>Emitir solo al pagarse un pedido de Shopify (factura si la nota o un atributo trae RUC; si no, boleta)</span>
            </label>
            <label class="flex items-center gap-2">
              <input type="checkbox" class="checkbox" [checked]="f.notaCreditoAlCancelar" (change)="set('notaCreditoAlCancelar', $any($event.target).checked)" />
              <span>Al cancelar una venta con comprobante, emitir la nota de crédito</span>
            </label>
            <label class="block max-w-xs">
              <span class="field-label">Formato del PDF</span>
              <select class="input" [value]="f.formatoPdf" (change)="set('formatoPdf', $any($event.target).value)">
                <option value="TICKET">Ticket 80 mm</option>
                <option value="A4">A4</option>
              </select>
            </label>
          </section>
        </div>
      } @else if (!error()) {
        <div class="grid gap-4 lg:grid-cols-2" aria-busy="true" aria-label="Cargando la configuración">
          <section class="card space-y-3">
            <div class="skeleton h-6 w-28"></div>
            <div class="flex gap-2"><div class="skeleton h-6 w-52 rounded-md"></div><div class="skeleton h-6 w-24 rounded-md"></div></div>
            <div class="skeleton h-4 w-full"></div>
            <div class="skeleton h-4 w-3/4"></div>
            <div class="skeleton h-4 w-32"></div>
            <div class="skeleton h-11 w-full rounded-[10px]"></div>
          </section>
          <section class="card space-y-3">
            <div class="skeleton h-6 w-44"></div>
            <div class="skeleton h-4 w-full"></div>
            <div class="grid grid-cols-2 gap-3">
              @for (i of [1, 2, 3, 4, 5, 6]; track i) {
                <div class="space-y-1.5"><div class="skeleton h-4 w-28"></div><div class="skeleton h-11 w-full rounded-[10px]"></div></div>
              }
            </div>
          </section>
          <section class="card space-y-3 lg:col-span-2">
            <div class="skeleton h-6 w-24"></div>
            @for (i of [1, 2, 3, 4]; track i) {
              <div class="flex items-center gap-2"><div class="skeleton h-5 w-5"></div><div class="skeleton h-4 w-80 max-w-full"></div></div>
            }
            <div class="skeleton h-11 w-64 rounded-[10px]"></div>
          </section>
        </div>
      }
    </div>
  `,
})
export class ConfigFacturacionComponent implements OnInit {
  private readonly api = inject(FacturacionService);
  private readonly avisos = inject(AvisosService);

  readonly info = signal<ConfigFacturacion | null>(null);
  readonly form = signal<ConfigFacturacionInput | null>(null);
  readonly guardando = signal(false);
  readonly error = signal<string | null>(null);

  ngOnInit(): void {
    void this.cargar();
  }

  private aplicar(c: ConfigFacturacion): void {
    this.info.set(c);
    const { modo: _m, configurado: _c, igv: _i, moneda: _mo, ...form } = c;
    this.form.set(form);
  }

  async cargar(): Promise<void> {
    try {
      this.aplicar(await this.api.configuracion());
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo cargar la configuración"));
    }
  }

  set<K extends Campo>(campo: K, valor: ConfigFacturacionInput[K]): void {
    this.form.update((f) => (f ? { ...f, [campo]: valor } : f));
  }

  async guardar(): Promise<void> {
    const f = this.form();
    if (!f) return;
    this.guardando.set(true);
    this.error.set(null);
    try {
      this.aplicar(await this.api.guardarConfiguracion(f));
      this.avisos.exito("Configuración de facturación guardada");
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo guardar la configuración"));
    } finally {
      this.guardando.set(false);
    }
  }
}
