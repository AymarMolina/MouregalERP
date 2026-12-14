import { ComprobanteVentaComponent } from "../../shared/comprobante/comprobante-venta.component";
import { Component, OnInit, computed, inject, input, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { GRUPO_CLUB_ETIQUETA, type MetodoPago } from "@erp/shared";
import { AvisosService } from "../../core/avisos/avisos.service";
import {
  CLASE_ESTADO_SUSCRIPCION,
  ClubService,
  ETIQUETA_ESTADO_ENTREGA,
  ETIQUETA_ESTADO_SUSCRIPCION,
  ETIQUETA_MODO,
  nombreMesClub,
  sabadoLargo,
  type SuscripcionDetalle,
} from "../../core/club/club.service";
import { DialogoService } from "../../core/dialogo/dialogo.service";
import { mensajeError } from "../../core/http/errores";
import { fecha, soles } from "../../core/util/formato";
import { IconComponent } from "../../shared/icon/icon.component";
import { ClubEditarComponent } from "./club-editar.component";

const METODOS: { valor: MetodoPago; etiqueta: string }[] = [
  { valor: "yape", etiqueta: "Yape" },
  { valor: "plin", etiqueta: "Plin" },
  { valor: "transferencia", etiqueta: "Transferencia" },
  { valor: "efectivo", etiqueta: "Efectivo" },
  { valor: "tarjeta", etiqueta: "Tarjeta" },
];

/** Detalle de una suscripción del club: datos, direcciones, pagos y entregas. */
@Component({
  selector: "app-club-detalle",
  imports: [RouterLink, IconComponent, ClubEditarComponent, ComprobanteVentaComponent],
  template: `
    <div class="px-4 pb-14 pt-6 sm:px-10">
      <a routerLink="/club" class="btn-text mb-3 inline-flex items-center gap-1"><app-icon name="izquierda" [size]="16" /> Club de flores</a>

      @if (error()) {
        <p class="mb-4 rounded-[10px] bg-[#FBE4E2] px-3.5 py-2.5 text-[14px] text-[#9B1C15]" role="alert">{{ error() }}</p>
      }

      @if (s(); as s) {
        <div class="page-header">
          <div>
            <h1 class="page-title flex flex-wrap items-center gap-3">
              {{ s.codigo }}
              <span [class]="'badge ' + claseEstado[s.estado]">{{ etiquetaEstado[s.estado] }}</span>
              @if (s.porRenovar) {
                <span class="badge badge-warn">Por renovar</span>
              }
            </h1>
            <p class="page-subtitle">
              {{ s.cliente.nombre }} · Grupo {{ s.grupo }} ({{ etiquetaGrupo[s.grupo] }}) · inscrita el {{ fecha(s.createdAt) }}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            @if (s.cliente.telefono) {
              <a [href]="whatsapp(s)" target="_blank" rel="noopener" class="btn-secondary"><app-icon name="whatsapp" [size]="16" /> WhatsApp</a>
            }
            <button type="button" class="btn-secondary" (click)="editando.set(true)"><app-icon name="editar" [size]="16" /> Editar datos</button>
            @if (s.estado === "activa") {
              <button type="button" class="btn-secondary" (click)="pausar(s)">Pausar</button>
            }
            @if (s.estado === "pausada") {
              <button type="button" class="btn-secondary" (click)="reanudar(s)">Reanudar</button>
            }
            @if (s.estado !== "cancelada") {
              <button type="button" class="btn-peligro" (click)="cancelar(s)">Cancelar</button>
              <button type="button" class="btn-primary" (click)="abrirPago(s)">
                <app-icon name="pagos" [size]="16" /> {{ s.estado === "pendiente_pago" ? "Activar (registrar pago)" : "Registrar pago" }}
              </button>
            }
          </div>
        </div>

        <div class="mb-6 grid gap-4 lg:grid-cols-3">
          <section class="card">
            <h2 class="panel-title mb-3">Cliente</h2>
            <dl class="space-y-2 text-[14px]">
              <div><dt class="text-muted">Nombre</dt><dd class="font-medium">{{ s.cliente.nombre }}</dd></div>
              <div><dt class="text-muted">Teléfono</dt><dd class="tabular-nums">{{ s.cliente.telefono ?? "—" }}</dd></div>
              <div>
                <dt class="text-muted">Recibe las flores</dt>
                <dd>
                  @if (s.recibeElCliente) {
                    El mismo cliente
                  } @else {
                    <span class="font-medium">{{ s.destinatarioNombre }}</span> · <span class="tabular-nums">{{ s.destinatarioTelefono }}</span>
                  }
                </dd>
              </div>
              <div><dt class="text-muted">Nombre en el carnet</dt><dd class="font-medium">{{ s.nombreCarnet }}</dd></div>
              <div><dt class="text-muted">Perros o gatos en casa</dt><dd>{{ s.mascotas ? "Sí (evitar flores tóxicas para mascotas)" : "No" }}</dd></div>
            </dl>
          </section>

          <section class="card">
            <h2 class="panel-title mb-3">Plan</h2>
            <dl class="space-y-2 text-[14px]">
              <div>
                <dt class="text-muted">Mensual</dt>
                <dd class="text-[20px] font-bold tabular-nums">{{ soles(s.montoMensual) }}</dd>
                <dd class="text-[13px] text-muted">{{ soles(s.precioMensual) }}{{ s.recargoEnvio ? " + " + soles(s.recargoEnvio) + " de recargo por distrito" : ", envío incluido" }}</dd>
              </div>
              <div><dt class="text-muted">Primera entrega</dt><dd>{{ s.fechaInicio ? fecha(s.fechaInicio) : "Al activar" }}</dd></div>
              <div><dt class="text-muted">Pagado hasta</dt><dd class="tabular-nums" [class.saldo]="s.porRenovar">{{ s.fechaFinPeriodo ? fecha(s.fechaFinPeriodo) : "Sin pagos" }}</dd></div>
              <div><dt class="text-muted">Kit de bienvenida</dt><dd>{{ s.kitBienvenidaEntregado ? "Entregado" : "Pendiente (va en la 1.ª entrega)" }}</dd></div>
              @if (s.origen || s.pagina) {
                <div><dt class="text-muted">Origen</dt><dd class="break-all text-[13px]">{{ s.origen }} {{ s.pagina }}</dd></div>
              }
            </dl>
          </section>

          <section class="card">
            <h2 class="panel-title mb-3">Direcciones</h2>
            <ul class="space-y-3 text-[14px]">
              @for (d of s.direcciones; track d.id) {
                <li>
                  <div class="text-muted">{{ s.direcciones.length === 1 ? "Las 2 entregas" : d.numeroEntrega + ".ª entrega del mes" }}</div>
                  <div class="font-medium">{{ d.direccion }}</div>
                  <div>{{ d.distrito }} · {{ etiquetaModo[d.modo] }}</div>
                </li>
              }
            </ul>
            @if (s.notas) {
              <h3 class="mt-4 text-[13px] text-muted">Notas</h3>
              <p class="whitespace-pre-line text-[14px]">{{ s.notas }}</p>
            }
          </section>
        </div>

        <div class="grid gap-4 lg:grid-cols-2">
          <div class="table-wrap">
            <div class="table-head"><h2 class="table-title">Entregas</h2></div>
            <div class="overflow-x-auto">
              <table class="table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Dirección</th>
                    <th>Estado</th>
                    <th class="w-10"><span class="sr-only">Acciones</span></th>
                  </tr>
                </thead>
                <tbody>
                  @for (e of s.entregas; track e.id) {
                    <tr>
                      <td class="whitespace-nowrap">
                        <span class="inline-block first-letter:uppercase">{{ sabadoLargo(e.fecha) }}</span>
                        @if (e.incluyeKitBienvenida) {
                          <div><span class="badge badge-info">Con kit de bienvenida</span></div>
                        }
                      </td>
                      <td>{{ e.direccion ?? "—" }}<div class="text-[13px] text-muted">{{ e.distrito }}</div></td>
                      <td>
                        <span class="badge" [class.badge-success]="e.estado === 'entregada'" [class.badge-neutral]="e.estado !== 'entregada'">{{ etiquetaEntrega[e.estado] }}</span>
                        @if (e.notas) {
                          <div class="text-[12px] text-muted">{{ e.notas }}</div>
                        }
                      </td>
                      <td>
                        @if (e.estado === "programada" || e.estado === "reprogramada") {
                          <button type="button" class="btn-action" (click)="reprogramar(e.id, e.fecha)" title="Reprogramar" aria-label="Reprogramar"><app-icon name="calendario" [size]="16" /></button>
                        }
                      </td>
                    </tr>
                  } @empty {
                    <tr><td colspan="4" class="py-8 text-center text-muted">Las entregas se programan al registrar el pago del mes.</td></tr>
                  }
                </tbody>
              </table>
            </div>
          </div>

          <div class="table-wrap">
            <div class="table-head"><h2 class="table-title">Pagos</h2></div>
            <div class="overflow-x-auto">
              <table class="table">
                <thead>
                  <tr>
                    <th>Mes</th>
                    <th>Fecha de pago</th>
                    <th>Método</th>
                    <th class="text-right">Monto</th>
                    <th><span class="sr-only">Comprobante</span></th>
                  </tr>
                </thead>
                <tbody>
                  @for (p of s.pagos; track p.id) {
                    <tr>
                      <td class="first-letter:uppercase">{{ nombreMes(p.periodo) }}</td>
                      <td class="tabular-nums">{{ fecha(p.pagadoAt) }}<div class="text-[12px] text-muted">{{ p.registradoPor }}</div></td>
                      <td class="capitalize">{{ p.metodo }}@if (p.referencia) {<div class="text-[12px] text-muted">{{ p.referencia }}</div>}</td>
                      <td class="text-right font-medium tabular-nums">{{ soles(p.monto) }}</td>
                      <td class="text-right"><button type="button" class="btn-text whitespace-nowrap" (click)="comprobanteDe.set(p.id)">Comprobante</button></td>
                    </tr>
                  } @empty {
                    <tr><td colspan="5" class="py-8 text-center text-muted">Sin pagos. Coordina el pago por WhatsApp y regístralo con «Activar».</td></tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>
      } @else if (!error()) {
        <div class="skeleton h-40"></div>
      }
    </div>
    @if (comprobanteDe(); as pagoId) {
      <div class="modal-fondo" (click)="$event.target === $event.currentTarget && comprobanteDe.set(null)">
        <div class="modal max-w-[560px]" role="dialog" aria-modal="true" aria-label="Comprobante del pago">
          <div class="modal-cabecera items-center">
            <h2 class="text-[20px] font-bold text-brand-darker">Comprobante del pago</h2>
            <button type="button" class="flex h-11 w-11 items-center justify-center rounded-[10px] hover:bg-brand-soft" (click)="comprobanteDe.set(null)" aria-label="Cerrar" title="Cerrar"><app-icon name="cerrar" [size]="20" /></button>
          </div>
          <div class="modal-cuerpo">
            <app-comprobante-venta origen="club_pago" [ventaId]="pagoId" [telefono]="s()?.cliente?.telefono ?? null" />
          </div>
        </div>
      </div>
    }

    @if (pago(); as p) {
      <div class="modal-fondo" (click)="$event.target === $event.currentTarget && pago.set(null)">
        <div class="modal max-w-[520px]" role="dialog" aria-modal="true" aria-labelledby="pago-club-titulo">
          <div class="modal-cabecera items-center">
            <div>
              <h2 id="pago-club-titulo" class="text-[22px] font-bold text-brand-darker">{{ p.activar ? "Activar suscripción" : "Registrar pago" }}</h2>
              <p class="text-[14px] text-muted">Cubre <span class="font-semibold capitalize">{{ p.periodo ? nombreMes(p.periodo) : "" }}</span>: se programan sus 2 entregas{{ p.activar ? " (la 1.ª con kit de bienvenida)" : "" }}.</p>
            </div>
            <button type="button" class="flex h-11 w-11 items-center justify-center rounded-[10px] hover:bg-brand-soft" (click)="pago.set(null)" aria-label="Cerrar" title="Cerrar"><app-icon name="cerrar" [size]="20" /></button>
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
            <button type="button" class="btn-secondary" (click)="pago.set(null)">Cancelar</button>
            <button type="button" class="btn-primary" [disabled]="guardando() || !montoValido()" (click)="guardarPago()">
              {{ guardando() ? "Guardando..." : "Registrar " + soles(montoNumero()) }}
            </button>
          </div>
        </div>
      </div>
    }

    @if (editando() && s()) {
      <app-club-editar [suscripcion]="s()!" (cerrar)="editando.set(false)" (guardado)="alEditar($event)" />
    }
  `,
})
export class ClubDetalleComponent implements OnInit {
  /** Parámetro de ruta. */
  readonly id = input.required<string>();

  private readonly api = inject(ClubService);
  private readonly avisos = inject(AvisosService);
  private readonly dialogo = inject(DialogoService);
  /** Pago del club cuyo comprobante está abierto. */
  readonly comprobanteDe = signal<string | null>(null);

  readonly etiquetaEstado = ETIQUETA_ESTADO_SUSCRIPCION;
  readonly claseEstado = CLASE_ESTADO_SUSCRIPCION;
  readonly etiquetaEntrega = ETIQUETA_ESTADO_ENTREGA;
  readonly etiquetaModo = ETIQUETA_MODO;
  readonly etiquetaGrupo = GRUPO_CLUB_ETIQUETA;
  readonly metodos = METODOS;
  readonly soles = soles;
  readonly fecha = fecha;
  readonly nombreMes = nombreMesClub;
  readonly sabadoLargo = sabadoLargo;

  readonly s = signal<SuscripcionDetalle | null>(null);
  readonly error = signal<string | null>(null);
  readonly editando = signal(false);

  readonly pago = signal<{ activar: boolean; periodo: string | null } | null>(null);
  readonly metodo = signal<MetodoPago>("yape");
  readonly monto = signal("");
  readonly referencia = signal("");
  readonly guardando = signal(false);
  readonly errorPago = signal<string | null>(null);
  readonly montoNumero = computed(() => Number(this.monto()) || 0);
  readonly montoValido = computed(() => this.montoNumero() > 0);

  ngOnInit(): void {
    void this.cargar();
  }

  async cargar(): Promise<void> {
    try {
      this.s.set(await this.api.detalle(this.id()));
      this.error.set(null);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo cargar la suscripción"));
    }
  }

  whatsapp(s: SuscripcionDetalle): string {
    const tel = (s.cliente.telefono ?? "").replace(/\D/g, "").slice(-9);
    const texto = `Hola ${s.cliente.nombre.split(" ")[0]}, te escribimos de Mouregal por tu suscripción ${s.codigo} del Club de flores.`;
    return `https://wa.me/51${tel}?text=${encodeURIComponent(texto)}`;
  }

  abrirPago(s: SuscripcionDetalle): void {
    this.metodo.set("yape");
    this.monto.set(String(s.montoMensual));
    this.referencia.set("");
    this.errorPago.set(null);
    this.pago.set({ activar: s.estado === "pendiente_pago", periodo: s.siguientePeriodo });
  }

  async guardarPago(): Promise<void> {
    const s = this.s();
    if (!s || !this.montoValido()) return;
    this.guardando.set(true);
    this.errorPago.set(null);
    try {
      const r = await this.api.registrarPago(s.id, {
        metodo: this.metodo(),
        monto: this.montoNumero(),
        referencia: this.referencia().trim() || undefined,
      });
      this.pago.set(null);
      this.avisos.exito(`${s.codigo}: pago de ${nombreMesClub(r.periodo)} registrado`);
      await Promise.all([this.cargar(), this.api.resumen()]);
    } catch (err) {
      this.errorPago.set(mensajeError(err, "No se pudo registrar el pago"));
    } finally {
      this.guardando.set(false);
    }
  }

  async pausar(s: SuscripcionDetalle): Promise<void> {
    const motivo = await this.dialogo.pedirTexto({
      titulo: `¿Pausar ${s.codigo}?`,
      detalle: "No sale en las hojas de los sábados mientras esté pausada. Al reanudar, las entregas que pasaron quedan canceladas.",
      aceptar: "Pausar",
      campo: { etiqueta: "Motivo", opcional: true, opciones: ["De viaje", "Pidió una pausa", "Otro"] },
    });
    if (motivo === null) return;
    await this.accion(s, "pausar", "pausada", motivo);
  }

  async reanudar(s: SuscripcionDetalle): Promise<void> {
    await this.accion(s, "reanudar", "reanudada");
  }

  async cancelar(s: SuscripcionDetalle): Promise<void> {
    const motivo = await this.dialogo.pedirTexto({
      titulo: `¿Cancelar ${s.codigo}?`,
      detalle: "Se cancelan sus entregas pendientes desde hoy. Para volver tendría que inscribirse de nuevo.",
      aceptar: "Cancelar suscripción",
      cancelar: "Volver",
      peligro: true,
      campo: { etiqueta: "Motivo", opcional: true, opciones: ["Ya no desea continuar", "No respondió", "Otro"] },
    });
    if (motivo === null) return;
    await this.accion(s, "cancelar", "cancelada", motivo);
  }

  private async accion(s: SuscripcionDetalle, accion: "pausar" | "reanudar" | "cancelar", hecho: string, motivo?: string): Promise<void> {
    try {
      this.s.set(await this.api.cambiarEstado(s.id, accion, motivo || undefined));
      this.avisos.exito(`${s.codigo} ${hecho}`);
      void this.api.resumen();
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo cambiar el estado"));
    }
  }

  async reprogramar(entregaId: string, actual: string): Promise<void> {
    const nueva = await this.dialogo.pedirTexto({
      titulo: "Reprogramar entrega",
      detalle: `Hoy está para el ${sabadoLargo(actual)}. Escribe el nuevo sábado (AAAA-MM-DD).`,
      aceptar: "Reprogramar",
      campo: { etiqueta: "Nuevo sábado", placeholder: actual },
    });
    if (!nueva) return;
    try {
      await this.api.actualizarEntrega(entregaId, { fecha: nueva.trim() });
      this.avisos.exito(`Entrega reprogramada al ${sabadoLargo(nueva.trim())}`);
      await this.cargar();
    } catch (err) {
      this.avisos.error(mensajeError(err, "No se pudo reprogramar"));
    }
  }

  alEditar(d: SuscripcionDetalle): void {
    this.s.set(d);
    this.editando.set(false);
    this.avisos.exito(`${d.codigo} actualizada`);
  }

}
