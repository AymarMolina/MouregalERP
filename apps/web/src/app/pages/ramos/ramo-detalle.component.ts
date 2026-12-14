import { ComprobanteVentaComponent } from "../../shared/comprobante/comprobante-venta.component";
import { Component, OnInit, computed, inject, input, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { ESTADO_PEDIDO_RAMO_ETIQUETA, type EstadoPedidoRamo, type MetodoPago } from "@erp/shared";
import { AuthService } from "../../core/auth/auth.service";
import { AvisosService } from "../../core/avisos/avisos.service";
import { DialogoService } from "../../core/dialogo/dialogo.service";
import { mensajeError } from "../../core/http/errores";
import {
  ACCION_ESTADO_RAMO,
  CLASE_ESTADO_RAMO,
  RamosService,
  whatsappRamo,
  type PedidoRamoDetalle,
} from "../../core/ramos/ramos.service";
import { cantidad, fecha, soles } from "../../core/util/formato";
import { IconComponent } from "../../shared/icon/icon.component";

const METODOS: { valor: MetodoPago; etiqueta: string }[] = [
  { valor: "yape", etiqueta: "Yape" },
  { valor: "plin", etiqueta: "Plin" },
  { valor: "transferencia", etiqueta: "Transferencia" },
  { valor: "efectivo", etiqueta: "Efectivo" },
  { valor: "tarjeta", etiqueta: "Tarjeta" },
];

/** Ficha de un ramo personalizado: receta, entrega, dedicatoria, total, pagos y estados. */
@Component({
  selector: "app-ramo-detalle",
  imports: [RouterLink, IconComponent, ComprobanteVentaComponent],
  template: `
    <div class="px-4 pb-14 pt-6 sm:px-10">
      <a routerLink="/ramos" class="btn-text mb-3 inline-flex items-center gap-1 text-[14px]"><app-icon name="izquierda" [size]="16" /> Ramos personalizados</a>

      @if (error()) {
        <p class="mb-4 rounded-[10px] bg-[#FBE4E2] px-3.5 py-2.5 text-[14px] text-[#9B1C15]" role="alert">{{ error() }}</p>
      }

      @if (p(); as p) {
        <div class="page-header">
          <div>
            <h1 class="page-title flex flex-wrap items-center gap-3">
              {{ p.codigo }}
              <span [class]="'badge ' + clase[p.estado]">{{ etiqueta[p.estado] }}</span>
            </h1>
            <p class="page-subtitle">{{ p.clienteNombre }} · {{ p.tallos }} tallos · llegó el {{ fecha(p.createdAt) }}{{ p.origen ? " desde " + p.origen : "" }}</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <a [href]="whatsapp(p)" target="_blank" rel="noopener" class="btn-secondary"><app-icon name="whatsapp" [size]="16" /> Abrir WhatsApp</a>
            @if (puedeCobrar() && p.saldo > 0 && p.estado !== "cancelado") {
              <button type="button" class="btn-secondary" (click)="abrirPago(p)"><app-icon name="pagos" [size]="16" /> Registrar pago</button>
            }
            @if (siguientes().includes("cancelado")) {
              <button type="button" class="btn-peligro" (click)="cancelar(p)">Cancelar</button>
            }
            @for (e of avances(); track e; let primero = $first) {
              <button type="button" [class]="primero ? 'btn-primary' : 'btn-secondary'" [disabled]="guardando()" (click)="avanzar(p, e)">{{ accion[e] }}</button>
            }
          </div>
        </div>

        <div class="mb-6 grid gap-4 lg:grid-cols-3">
          <section class="card">
            <h2 class="panel-title mb-3">Cliente</h2>
            <dl class="space-y-2 text-[14px]">
              <div><dt class="text-muted">Nombre</dt><dd class="font-medium">{{ p.clienteNombre }}</dd></div>
              <div><dt class="text-muted">Teléfono</dt><dd class="tabular-nums">{{ p.clienteTelefono }}</dd></div>
              <div>
                <dt class="text-muted">Recibe</dt>
                <dd>
                  @if (p.recibeNombre) {
                    <span class="font-medium">{{ p.recibeNombre }}</span>
                    @if (p.recibeTelefono) {
                      · <span class="tabular-nums">{{ p.recibeTelefono }}</span>
                    }
                  } @else {
                    El mismo cliente
                  }
                </dd>
              </div>
            </dl>
          </section>

          <section class="card">
            <h2 class="panel-title mb-3">Entrega</h2>
            <dl class="space-y-2 text-[14px]">
              <div><dt class="text-muted">Día</dt><dd class="font-medium first-letter:uppercase">{{ diaLargo(p.fechaEntrega) }}</dd></div>
              <div><dt class="text-muted">Horario</dt><dd>{{ p.horario }}</dd></div>
              <div><dt class="text-muted">Dirección</dt><dd class="font-medium">{{ p.direccion }}</dd><dd>{{ p.distrito }}</dd></div>
            </dl>
          </section>

          <section class="card">
            <h2 class="panel-title mb-3">Dedicatoria</h2>
            @if (p.dedicatoria) {
              <p class="dedicatoria text-[20px]">“{{ p.dedicatoria }}”</p>
            } @else {
              <p class="text-[14px] text-muted">Sin dedicatoria.</p>
            }
          </section>
        </div>

        <div class="mb-6 grid gap-4 lg:grid-cols-2">
          <div class="table-wrap">
            <div class="table-head"><h2 class="table-title">Receta del ramo</h2></div>
            <div class="overflow-x-auto">
              <table class="table">
                <thead>
                  <tr>
                    <th>Qué lleva</th>
                    <th class="text-right">Cantidad</th>
                    <th class="text-right">Precio</th>
                    <th class="text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  @for (f of p.cotizacion.flores; track f.florId + f.colorId) {
                    <tr>
                      <td><span class="font-medium">{{ f.flor }}</span>{{ f.color ? " " + f.color.toLowerCase() : "" }}</td>
                      <td class="text-right tabular-nums">{{ f.cantidad }}</td>
                      <td class="text-right tabular-nums">{{ soles(f.precioUnitario) }}</td>
                      <td class="text-right tabular-nums">{{ soles(f.subtotal) }}</td>
                    </tr>
                  }
                  @if (p.cotizacion.envoltura; as e) {
                    <tr>
                      <td><span class="font-medium">{{ e.nombre }}</span>{{ e.color ? " " + e.color.toLowerCase() : "" }}</td>
                      <td class="text-right tabular-nums">1</td>
                      <td class="text-right tabular-nums">{{ soles(e.precio) }}</td>
                      <td class="text-right tabular-nums">{{ soles(e.precio) }}</td>
                    </tr>
                  }
                  @for (x of p.cotizacion.extras; track $index) {
                    <tr>
                      <td><span class="font-medium">{{ x.nombre }}</span> <span class="text-muted">(extra)</span></td>
                      <td class="text-right tabular-nums">1</td>
                      <td class="text-right tabular-nums">{{ soles(x.precio) }}</td>
                      <td class="text-right tabular-nums">{{ soles(x.precio) }}</td>
                    </tr>
                  }
                  <tr>
                    <td colspan="3" class="text-muted">Precio base del ramo</td>
                    <td class="text-right tabular-nums">{{ soles(p.cotizacion.precioBase) }}</td>
                  </tr>
                  <tr>
                    <td colspan="3" class="text-muted">Envío a {{ p.distrito }}</td>
                    <td class="text-right tabular-nums">{{ p.cotizacion.costoEnvio ? soles(p.cotizacion.costoEnvio) : "Gratis" }}</td>
                  </tr>
                  <tr>
                    <td colspan="3" class="font-bold">Total (calculado por el ERP)</td>
                    <td class="text-right text-[18px] font-bold tabular-nums">{{ soles(p.total) }}</td>
                  </tr>
                  @if (p.totalEstimado !== null && p.totalEstimado !== p.total) {
                    <tr>
                      <td colspan="4" class="text-[13px] text-muted">La web mostró {{ soles(p.totalEstimado) }}; vale el total del ERP.</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>

          <div class="space-y-4">
            <section class="card">
              <h2 class="panel-title mb-3">Cobro</h2>
              <div class="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-[14px]">
                <div><span class="text-muted">Pagado</span> <span class="ml-1.5 font-semibold tabular-nums">{{ soles(p.totalPagado) }}</span></div>
                <div><span class="text-muted">Saldo</span> <span class="ml-1.5 font-semibold tabular-nums" [class.saldo]="p.saldo > 0">{{ soles(p.saldo) }}</span></div>
              </div>
              @if (p.pagos.length) {
                <ul class="mt-3 divide-y divide-brand-divisor text-[14px]">
                  @for (x of p.pagos; track x.id) {
                    <li class="flex items-center justify-between py-2">
                      <span><span class="capitalize">{{ x.metodo }}</span> · {{ fecha(x.pagadoAt) }}<span class="text-muted">{{ x.registradoPor ? " · " + x.registradoPor : "" }}{{ x.referencia ? " · " + x.referencia : "" }}</span></span>
                      <span class="font-medium tabular-nums">{{ soles(x.monto) }}</span>
                    </li>
                  }
                </ul>
              } @else {
                <p class="mt-2 text-[14px] text-muted">Sin pagos. Coordina el pago por WhatsApp y regístralo aquí.</p>
              }
            </section>

            @if (puedeFacturar()) {
              <app-comprobante-venta
                origen="ramo"
                [ventaId]="p.id"
                [telefono]="p.clienteTelefono"
                [puedeEmitir]="p.saldo <= 0 && p.estado !== 'cancelado'"
                [motivoNoEmitir]="p.estado === 'cancelado' ? 'Pedido cancelado: sin comprobante.' : 'Se emite cuando el ramo está pagado completo.'"
              />
            }

            <section class="card">
              <h2 class="panel-title mb-1">Stock</h2>
              <p class="mb-3 text-[13px] text-muted">
                {{ p.stockDescontadoAt ? "Descontado del inventario el " + fecha(p.stockDescontadoAt) + "." : p.estado === "cancelado" ? "Cancelado: ya no reserva nada." : "Reservado. Se descuenta al pasar a «En ruta» o «Entregado»." }}
              </p>
              @if (p.consumo.length) {
                <ul class="space-y-1 text-[14px]">
                  @for (c of p.consumo; track c.insumoId) {
                    <li class="flex justify-between"><span>{{ c.insumo }}</span><span class="tabular-nums">{{ cantidad(c.cantidad) }} {{ c.unidad }}</span></li>
                  }
                </ul>
              } @else {
                <p class="text-[14px] text-saldo">Ningún color ni extra de este ramo tiene insumo asignado: no toca el stock. Asígnalos en Ramos → Catálogo.</p>
              }
            </section>
          </div>
        </div>

        <div class="grid gap-4 lg:grid-cols-2">
          <section class="card">
            <h2 class="panel-title mb-3">Historial</h2>
            <ol class="space-y-2 text-[14px]">
              @for (h of p.historial; track h.id) {
                <li>
                  <span class="font-medium">{{ etiqueta[h.estadoNuevo] }}</span>
                  <span class="text-muted"> · {{ fecha(h.createdAt) }} {{ horaDe(h.createdAt) }}{{ h.usuario ? " · " + h.usuario : "" }}</span>
                  @if (h.nota) {
                    <div class="text-[13px] text-muted">{{ h.nota }}</div>
                  }
                </li>
              }
            </ol>
          </section>

          @if (puedeCobrar()) {
            <section class="card">
              <h2 class="panel-title mb-3">Notas internas</h2>
              <textarea class="input min-h-[96px]" maxlength="1000" [value]="notas()" (input)="notas.set($any($event.target).value)" placeholder="Solo las ve el equipo (no van a la tarjeta)"></textarea>
              <div class="mt-2 flex justify-end">
                <button type="button" class="btn-secondary" [disabled]="guardando() || notas() === (p.notas ?? '')" (click)="guardarNotas(p)">Guardar notas</button>
              </div>
            </section>
          }
        </div>
      } @else if (!error()) {
        <div class="skeleton h-40"></div>
      }
    </div>

    @if (pagando() && p(); as p) {
      <div class="modal-fondo" (click)="$event.target === $event.currentTarget && pagando.set(false)">
        <div class="modal max-w-[520px]" role="dialog" aria-modal="true" aria-labelledby="pago-ramo-titulo">
          <div class="modal-cabecera items-center">
            <div>
              <h2 id="pago-ramo-titulo" class="text-[22px] font-bold text-brand-darker">Registrar pago</h2>
              <p class="text-[14px] text-muted">{{ p.codigo }} · saldo {{ soles(p.saldo) }}. Si queda pagado, pasa a «Pagado».</p>
            </div>
            <button type="button" class="flex h-11 w-11 items-center justify-center rounded-[10px] hover:bg-brand-soft" (click)="pagando.set(false)" aria-label="Cerrar" title="Cerrar"><app-icon name="cerrar" [size]="20" /></button>
          </div>
          <div class="modal-cuerpo">
            <div>
              <span class="field-label">¿Cómo pagó?</span>
              <div class="grid grid-cols-3 gap-2 sm:grid-cols-5">
                @for (m of metodos; track m.valor) {
                  <button type="button" class="chip" [class.chip-sel]="metodo() === m.valor" (click)="metodo.set(m.valor)" [attr.aria-pressed]="metodo() === m.valor">{{ m.etiqueta }}</button>
                }
              </div>
            </div>
            <label class="block">
              <span class="field-label">Monto (S/)</span>
              <input type="number" inputmode="decimal" min="0" step="0.10" class="input text-[22px] font-bold" [value]="monto()" (input)="monto.set($any($event.target).value)" />
            </label>
            <label class="block">
              <span class="field-label">Referencia (opcional)</span>
              <input type="text" class="input" maxlength="200" [value]="referencia()" (input)="referencia.set($any($event.target).value)" placeholder="N.º de operación de Yape o transferencia" />
            </label>
            @if (errorPago()) {
              <p class="text-[14px] font-semibold text-error" role="alert">{{ errorPago() }}</p>
            }
          </div>
          <div class="modal-pie">
            <button type="button" class="btn-secondary" (click)="pagando.set(false)">Cancelar</button>
            <button type="button" class="btn-primary" [disabled]="guardando() || !montoValido()" (click)="guardarPago(p)">
              {{ guardando() ? "Guardando..." : "Registrar " + soles(montoNumero()) }}
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class RamoDetalleComponent implements OnInit {
  /** Parámetro de ruta. */
  readonly id = input.required<string>();

  private readonly api = inject(RamosService);
  private readonly auth = inject(AuthService);
  private readonly avisos = inject(AvisosService);
  private readonly dialogo = inject(DialogoService);

  readonly etiqueta = ESTADO_PEDIDO_RAMO_ETIQUETA;
  readonly clase = CLASE_ESTADO_RAMO;
  readonly accion = ACCION_ESTADO_RAMO;
  readonly metodos = METODOS;
  readonly soles = soles;
  readonly fecha = fecha;
  readonly cantidad = cantidad;

  readonly p = signal<PedidoRamoDetalle | null>(null);
  readonly error = signal<string | null>(null);
  readonly guardando = signal(false);
  readonly notas = signal("");

  readonly pagando = signal(false);
  readonly metodo = signal<MetodoPago>("yape");
  readonly monto = signal("");
  readonly referencia = signal("");
  readonly errorPago = signal<string | null>(null);
  readonly montoNumero = computed(() => Number(this.monto()) || 0);
  readonly montoValido = computed(() => this.montoNumero() > 0);

  private readonly rol = computed(() => this.auth.user()?.rol);
  readonly puedeCobrar = computed(() => this.rol() === "admin" || this.rol() === "vendedora");
  readonly puedeFacturar = computed(() => ["admin", "vendedora", "recepcion"].includes(this.rol() ?? ""));

  /** Estados a los que este usuario puede pasar el pedido (producción: preparar y despachar). */
  readonly siguientes = computed<EstadoPedidoRamo[]>(() => {
    const p = this.p();
    if (!p) return [];
    return this.rol() === "produccion" ? p.siguientes.filter((e) => e === "en_preparacion" || e === "en_ruta") : p.siguientes;
  });
  readonly avances = computed(() => this.siguientes().filter((e) => e !== "cancelado"));

  ngOnInit(): void {
    void this.cargar();
  }

  async cargar(): Promise<void> {
    try {
      const p = await this.api.detalle(this.id());
      this.p.set(p);
      this.notas.set(p.notas ?? "");
      this.error.set(null);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo cargar el pedido"));
    }
  }

  whatsapp(p: PedidoRamoDetalle): string {
    return whatsappRamo(p);
  }

  diaLargo(f: string): string {
    return new Date(`${f}T12:00:00Z`).toLocaleDateString("es-PE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  }

  horaDe(iso: string): string {
    return new Date(iso).toLocaleTimeString("es-PE", { hour: "numeric", minute: "2-digit", timeZone: "America/Lima" });
  }

  private aplicar(p: PedidoRamoDetalle): void {
    this.p.set(p);
    this.notas.set(p.notas ?? "");
    void this.api.resumen().catch(() => undefined);
  }

  async avanzar(p: PedidoRamoDetalle, estado: EstadoPedidoRamo): Promise<void> {
    if (estado === "en_ruta" || estado === "entregado") {
      const ok = await this.dialogo.confirmar({
        titulo: `¿${this.accion[estado]}?`,
        detalle: p.stockDescontadoAt ? undefined : "Se descuentan del inventario las flores e insumos de este ramo.",
        aceptar: this.accion[estado],
      });
      if (!ok) return;
    }
    await this.cambiar(p, estado);
  }

  async cancelar(p: PedidoRamoDetalle): Promise<void> {
    const motivo = await this.dialogo.pedirTexto({
      titulo: `¿Cancelar ${p.codigo}?`,
      detalle: p.stockDescontadoAt ? "El stock ya se descontó y no se devuelve." : "Deja de reservar sus flores.",
      aviso: p.totalPagado > 0 ? `El cliente ya pagó ${soles(p.totalPagado)}: coordina la devolución.` : undefined,
      aceptar: "Cancelar pedido",
      cancelar: "Volver",
      peligro: true,
      campo: { etiqueta: "Motivo", opciones: ["No contestó", "El cliente desistió", "Sin stock", "Otro"] },
    });
    if (motivo === null) return;
    await this.cambiar(p, "cancelado", motivo);
  }

  private async cambiar(p: PedidoRamoDetalle, estado: EstadoPedidoRamo, nota?: string): Promise<void> {
    this.guardando.set(true);
    try {
      const r = await this.api.cambiarEstado(p.id, estado, nota);
      this.aplicar(r);
      this.avisos.exito(`${p.codigo}: ${this.etiqueta[estado].toLowerCase()}`);
      if (r.aviso) this.avisos.error(r.aviso);
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo cambiar el estado"));
    } finally {
      this.guardando.set(false);
    }
  }

  abrirPago(p: PedidoRamoDetalle): void {
    this.metodo.set("yape");
    this.monto.set(String(p.saldo));
    this.referencia.set("");
    this.errorPago.set(null);
    this.pagando.set(true);
  }

  async guardarPago(p: PedidoRamoDetalle): Promise<void> {
    if (!this.montoValido()) return;
    this.guardando.set(true);
    this.errorPago.set(null);
    try {
      const r = await this.api.registrarPago(p.id, {
        metodo: this.metodo(),
        monto: this.montoNumero(),
        referencia: this.referencia().trim() || undefined,
      });
      this.pagando.set(false);
      this.aplicar(r);
      this.avisos.exito(`Pago de ${soles(this.montoNumero())} registrado`);
    } catch (err) {
      this.errorPago.set(mensajeError(err, "No se pudo registrar el pago"));
    } finally {
      this.guardando.set(false);
    }
  }

  async guardarNotas(p: PedidoRamoDetalle): Promise<void> {
    this.guardando.set(true);
    try {
      this.aplicar(await this.api.guardarNotas(p.id, this.notas().trim()));
      this.avisos.exito("Notas guardadas");
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudieron guardar las notas"));
    } finally {
      this.guardando.set(false);
    }
  }
}
