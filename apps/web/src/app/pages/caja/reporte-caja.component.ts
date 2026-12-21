import { Component, ElementRef, HostListener, OnInit, computed, inject, input, output, signal, viewChild } from "@angular/core";
import { CajaService, type ReporteCaja } from "../../core/caja/caja.service";
import { mensajeError } from "../../core/http/errores";
import { soles } from "../../core/util/formato";
import { IconComponent } from "../../shared/icon/icon.component";
import { descargarExcel, MARCA, type FilaExcel } from "../../shared/tabla/excel";
import { imprimirElemento } from "../../shared/tabla/imprimir";
import { MembreteComponent } from "../../shared/tabla/membrete.component";

const ETIQUETA_METODO: Record<string, string> = {
  efectivo: "Efectivo",
  yape: "Yape",
  plin: "Plin",
  tarjeta: "Tarjeta",
  transferencia: "Transferencia",
  link: "Link de pago",
  shopify: "Shopify",
};
export const etiquetaMetodo = (m: string) => ETIQUETA_METODO[m] ?? m.charAt(0).toUpperCase() + m.slice(1);

const ETIQUETA_ORIGEN: Record<string, string> = { pedido: "Pedido", club: "Club", ramo: "Ramo" };

/** "21/12/2026" en hora de Lima. */
export const fechaLima = (iso: string) => new Date(iso).toLocaleDateString("es-PE", { timeZone: "America/Lima", day: "2-digit", month: "2-digit", year: "numeric" });
/** "14:05" en hora de Lima. */
export const horaLima = (iso: string) => new Date(iso).toLocaleTimeString("es-PE", { timeZone: "America/Lima", hour: "2-digit", minute: "2-digit", hour12: false });
/** "21/12/2026 14:05". */
export const fechaHoraLima = (iso: string) => `${fechaLima(iso)} ${horaLima(iso)}`;

/**
 * Reporte de una caja como documento: membrete, cifras, cobros por método,
 * detalle de cobros y movimientos. Se descarga en PDF (diálogo de impresión,
 * A4 vertical) o en Excel con la marca.
 */
@Component({
  selector: "app-reporte-caja",
  imports: [IconComponent, MembreteComponent],
  template: `
    <div class="fixed inset-0 z-50 flex justify-center overflow-y-auto bg-gray-900/40 p-3 backdrop-blur-[2px] sm:p-8" (click)="cerrar.emit()">
      <div role="dialog" aria-modal="true" aria-label="Reporte de caja" class="flex h-fit w-full max-w-4xl flex-col" (click)="$event.stopPropagation()">
        <div class="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-line/80 bg-white px-4 py-2.5">
          <p class="font-medium text-text">Reporte de caja</p>
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" class="btn-secondary" [disabled]="!reporte()" (click)="excel()">
              <app-icon name="excel" [size]="15" class="text-green-700" /> Excel
            </button>
            <button type="button" class="btn-primary" [disabled]="!reporte()" (click)="pdf()">
              <app-icon name="descargar" [size]="15" /> Descargar PDF
            </button>
            <button type="button" class="btn-action" (click)="cerrar.emit()" title="Cerrar (Esc)" aria-label="Cerrar"><app-icon name="cerrar" [size]="18" /></button>
          </div>
        </div>

        <article #hoja class="hoja rounded-xl border border-brand-line/80 bg-white px-5 py-6 text-[#3A1F45] sm:px-10 sm:py-9">
          @if (error()) {
            <p class="rounded-[10px] bg-[#FBE4E2] px-3.5 py-2.5 text-[14px] text-[#9B1C15]" role="alert">{{ error() }}</p>
          } @else if (!reporte()) {
            <div class="skeleton mb-4 h-20" aria-label="Cargando reporte"></div>
            <div class="skeleton h-60"></div>
          } @else {
            @let r = reporte()!;
            <app-membrete [titulo]="'Reporte de caja · ' + r.usuarioNombre" [periodo]="periodo()" />

            @if (r.abierta) {
              <p class="mb-5 rounded-[10px] bg-saldo-bg px-3.5 py-2.5 text-[13px] text-saldo-fg no-cortar">
                La caja sigue abierta: las cifras son hasta ahora y el efectivo esperado puede cambiar.
              </p>
            }

            <div class="mb-7 grid grid-cols-2 gap-3 sm:grid-cols-4 print:grid-cols-4 no-cortar">
              @for (d of tarjetas(); track d.etiqueta) {
                <div class="rounded-r-lg border-l-[3px] border-[#b584b9] bg-[#F4EBF7] px-4 py-2.5">
                  <p class="text-[10px] font-medium uppercase tracking-[0.14em] text-[#73607c]">{{ d.etiqueta }}</p>
                  <p class="mt-0.5 font-display text-[18px] font-semibold tabular-nums text-[#4e345a]" [class.text-error]="d.alerta">{{ d.valor }}</p>
                </div>
              }
            </div>

            @if (r.nota) {
              <p class="mb-6 text-[13px] no-cortar"><span class="font-semibold">Nota del cierre:</span> <span class="font-serif text-[16px] italic">{{ r.nota }}</span></p>
            }

            <h2 class="mb-2 text-[14px] font-semibold text-[#4e345a]">Cobros por método</h2>
            <table class="mb-8 w-full border-collapse text-[12px] no-cortar">
              <thead>
                <tr class="bg-[#4e345a] text-white">
                  <th class="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.08em]">Método</th>
                  <th class="px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-[0.08em]">Cobros</th>
                  <th class="px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-[0.08em]">Monto</th>
                </tr>
              </thead>
              <tbody>
                @for (m of r.porMetodo; track m.metodo) {
                  <tr class="border-b border-[#ece4ee] even:bg-[#faf6fb]">
                    <td class="px-3 py-2">{{ metodo(m.metodo) }}</td>
                    <td class="px-3 py-2 text-right tabular-nums">{{ m.cantidad }}</td>
                    <td class="whitespace-nowrap px-3 py-2 text-right tabular-nums">{{ soles(m.monto) }}</td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr class="border-t-2 border-[#4e345a] font-semibold text-[#4e345a]">
                  <td class="px-3 py-2.5">Total</td>
                  <td class="px-3 py-2.5 text-right tabular-nums">{{ r.cantidadCobros }}</td>
                  <td class="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{{ soles(r.totalCobrado) }}</td>
                </tr>
              </tfoot>
            </table>

            <h2 class="mb-2 text-[14px] font-semibold text-[#4e345a]">Detalle de cobros</h2>
            @if (r.cobros.length) {
              <div class="mb-8 overflow-x-auto">
                <table class="w-full border-collapse text-[11.5px]">
                  <thead>
                    <tr class="bg-[#4e345a] text-white">
                      <th class="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.08em]">Hora</th>
                      <th class="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.08em]">Venta</th>
                      <th class="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.08em]">Cliente</th>
                      <th class="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.08em]">Método</th>
                      <th class="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.08em]">Referencia</th>
                      <th class="px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-[0.08em]">Monto</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (c of r.cobros; track c.id) {
                      <tr class="border-b border-[#ece4ee] even:bg-[#faf6fb]">
                        <td class="whitespace-nowrap px-3 py-2 tabular-nums">{{ hora(c.pagadoAt) }}</td>
                        <td class="whitespace-nowrap px-3 py-2">{{ c.codigo }} <span class="text-[#73607c]">· {{ origen(c.origen) }}</span></td>
                        <td class="px-3 py-2">{{ c.cliente || "Cliente de mostrador" }}</td>
                        <td class="px-3 py-2">{{ metodo(c.metodo) }}</td>
                        <td class="px-3 py-2 text-[#73607c]">{{ c.referencia || "—" }}</td>
                        <td class="whitespace-nowrap px-3 py-2 text-right tabular-nums">{{ soles(c.monto) }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else {
              <p class="mb-8 text-[13px] text-muted">No hubo cobros en esta caja.</p>
            }

            <h2 class="mb-2 text-[14px] font-semibold text-[#4e345a]">Movimientos de efectivo</h2>
            @if (r.movimientos.length) {
              <table class="w-full border-collapse text-[11.5px]">
                <thead>
                  <tr class="bg-[#4e345a] text-white">
                    <th class="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.08em]">Hora</th>
                    <th class="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.08em]">Tipo</th>
                    <th class="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.08em]">Motivo</th>
                    <th class="px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-[0.08em]">Monto</th>
                  </tr>
                </thead>
                <tbody>
                  @for (m of r.movimientos; track m.id) {
                    <tr class="border-b border-[#ece4ee] even:bg-[#faf6fb]">
                      <td class="whitespace-nowrap px-3 py-2 tabular-nums">{{ hora(m.createdAt) }}</td>
                      <td class="px-3 py-2">{{ m.tipo === "egreso" ? "Sale dinero" : "Entra dinero" }}</td>
                      <td class="px-3 py-2">{{ m.motivo }}</td>
                      <td class="whitespace-nowrap px-3 py-2 text-right tabular-nums" [class.text-error]="m.tipo === 'egreso'">{{ m.tipo === "egreso" ? "−" : "+" }}{{ soles(m.monto) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            } @else {
              <p class="text-[13px] text-muted">Sin ingresos ni egresos manuales.</p>
            }

            <footer class="mt-10 flex items-center justify-between gap-4 border-t border-[#ece4ee] pt-3 text-[10px] text-[#987f9c]">
              <span class="font-semibold uppercase tracking-[0.18em] text-[#9b73a1]">{{ marca }}</span>
              <span>Documento generado por el ERP</span>
            </footer>
          }
        </article>
      </div>
    </div>
  `,
})
export class ReporteCajaComponent implements OnInit {
  private readonly api = inject(CajaService);

  readonly cajaId = input.required<string>();
  readonly cerrar = output<void>();

  private readonly hoja = viewChild<ElementRef<HTMLElement>>("hoja");

  readonly marca = MARCA;
  readonly soles = soles;
  readonly metodo = etiquetaMetodo;
  readonly origen = (o: string) => ETIQUETA_ORIGEN[o] ?? o;

  readonly reporte = signal<ReporteCaja | null>(null);
  readonly error = signal<string | null>(null);

  /** Si la caja cubre más de un día, la hora lleva la fecha. */
  private readonly variosDias = computed(() => {
    const r = this.reporte();
    return !!r && fechaLima(r.abiertaAt) !== fechaLima(r.cerradaAt ?? new Date().toISOString());
  });
  readonly hora = (iso: string) => (this.variosDias() ? fechaHoraLima(iso) : horaLima(iso));

  readonly periodo = computed(() => {
    const r = this.reporte();
    if (!r) return "";
    const abre = `Abierta el ${fechaHoraLima(r.abiertaAt)}`;
    return r.cerradaAt ? `${abre} · cerrada el ${fechaHoraLima(r.cerradaAt)}` : `${abre} · sigue abierta`;
  });

  readonly tarjetas = computed(() => {
    const r = this.reporte();
    if (!r) return [];
    const t: { etiqueta: string; valor: string; alerta?: boolean }[] = [
      { etiqueta: "Fondo inicial", valor: soles(r.fondo) },
      { etiqueta: "Efectivo cobrado", valor: soles(r.efectivoCobrado) },
      { etiqueta: "Ingresos", valor: soles(r.ingresos) },
      { etiqueta: "Egresos", valor: soles(r.egresos) },
      { etiqueta: r.abierta ? "Efectivo esperado ahora" : "Efectivo esperado", valor: soles(r.esperado) },
      { etiqueta: "Efectivo contado", valor: r.contado === null ? "Sin cerrar" : soles(r.contado) },
      { etiqueta: "Diferencia", valor: r.diferencia === null ? "—" : this.textoDiferencia(r.diferencia), alerta: !!r.diferencia && r.diferencia < 0 },
      { etiqueta: "Total cobrado", valor: soles(r.totalCobrado) },
    ];
    return t;
  });

  async ngOnInit(): Promise<void> {
    try {
      this.reporte.set(await this.api.reporte(this.cajaId()));
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo cargar el reporte de la caja."));
    }
  }

  textoDiferencia(d: number): string {
    return d === 0 ? "Cuadra" : d < 0 ? `Faltan ${soles(-d)}` : `Sobran ${soles(d)}`;
  }

  private nombreArchivo(r: ReporteCaja): string {
    const dia = new Date(r.abiertaAt).toLocaleDateString("en-CA", { timeZone: "America/Lima" });
    const persona = r.usuarioNombre
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    return `caja-${persona}-${dia}`;
  }

  pdf(): void {
    const r = this.reporte();
    const hoja = this.hoja()?.nativeElement;
    if (!r || !hoja) return;
    imprimirElemento(hoja, `Reporte de caja ${r.usuarioNombre} ${fechaLima(r.abiertaAt)}`, "portrait");
  }

  /** Excel: cobros y movimientos en una sola tabla, con las cifras de la caja y los métodos arriba. */
  excel(): void {
    const r = this.reporte();
    if (!r) return;
    const filas: FilaExcel[] = [
      ...r.cobros.map((c) => ({
        Hora: fechaHoraLima(c.pagadoAt),
        Tipo: `Cobro de ${origenMinuscula(c.origen)}`,
        Venta: c.codigo,
        Cliente: c.cliente || "Cliente de mostrador",
        "Método": etiquetaMetodo(c.metodo),
        Referencia: c.referencia ?? "",
        Monto: c.monto,
      })),
      ...r.movimientos.map((m) => ({
        Hora: fechaHoraLima(m.createdAt),
        Tipo: m.tipo === "egreso" ? "Sale dinero" : "Entra dinero",
        Venta: "",
        Cliente: m.motivo,
        "Método": "Efectivo",
        Referencia: "",
        Monto: m.tipo === "egreso" ? -m.monto : m.monto,
      })),
    ];
    if (!filas.length)
      filas.push({ Hora: fechaHoraLima(r.abiertaAt), Tipo: "Apertura", Venta: "", Cliente: "", "Método": "Efectivo", Referencia: "", Monto: r.fondo });
    const resumen = [
      ...this.tarjetas().map((t) => ({ etiqueta: t.etiqueta, valor: t.valor })),
      ...r.porMetodo.map((m) => ({ etiqueta: `${etiquetaMetodo(m.metodo)} (${m.cantidad})`, valor: soles(m.monto) })),
    ];
    void descargarExcel(this.nombreArchivo(r), filas, {
      titulo: `Reporte de caja · ${r.usuarioNombre}`,
      periodo: this.periodo(),
      resumen,
      formatos: { Monto: "moneda" },
    });
  }

  @HostListener("document:keydown.escape")
  onEsc(): void {
    this.cerrar.emit();
  }
}

const origenMinuscula = (o: string) => (o === "club" ? "club" : o === "ramo" ? "ramo" : "pedido");
