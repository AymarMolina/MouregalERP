import { ComprobanteVentaComponent } from "../../shared/comprobante/comprobante-venta.component";
import { DialogoService } from "../../core/dialogo/dialogo.service";
import { DatePipe } from "@angular/common";
import { MapaComponent } from "../../shared/mapa/mapa.component";
import { Component, HostListener, Input, OnDestroy, OnInit, computed, inject, signal, viewChild } from "@angular/core";
import { RouterLink } from "@angular/router";
import { calcularSaldo, etiquetaTipoPago, sumaAdelantosVigentes, validarTransicion } from "@erp/shared";
import { CobroComponent, type EstadoCobro } from "../../shared/cobro/cobro.component";
import { FotosCobroService } from "../../shared/cobro/fotos-cobro";
import { AuthService } from "../../core/auth/auth.service";
import { mensajeError } from "../../core/http/errores";
import { PagosApi } from "../../core/operacion/operacion.service";
import type { Pago } from "../../core/operacion/operacion.types";
import { EvidenciasPagoService, comprimirFoto, type EvidenciaPago, type PagoConEvidencias } from "../../core/operacion/evidencias-pago.service";
import { AvisosService } from "../../core/avisos/avisos.service";
import { RegistrarReclamoComponent } from "../reclamos/registrar-reclamo.component";
import { ReclamosPedidoComponent } from "../reclamos/reclamos-pedido.component";
import { PedidosService } from "../../core/pedidos/pedidos.service";
import type { HistorialEstado, PedidoDetalle } from "../../core/pedidos/pedidos.types";
import { ComandaService } from "../../core/comanda/comanda.service";
import { IconComponent } from "../../shared/icon/icon.component";
import { VistaComandaComponent } from "../../shared/comanda/vista-comanda.component";
import { CostoEnvioComponent } from "../../shared/envio/costo-envio.component";
import { CLASE_ESTADO_PAGO, CLASE_ESTADO_PEDIDO, ETIQUETA_CANAL, ETIQUETA_ESTADO_PEDIDO, fecha, hora, soles } from "../../core/util/formato";

@Component({
  selector: "app-pedido-detalle",
  imports: [DatePipe, RouterLink, MapaComponent, CobroComponent, IconComponent, VistaComandaComponent, CostoEnvioComponent, ComprobanteVentaComponent, RegistrarReclamoComponent, ReclamosPedidoComponent],
  templateUrl: "./pedido-detalle.component.html",
})
export class PedidoDetalleComponent implements OnInit, OnDestroy {
  private readonly dialogo = inject(DialogoService);
  private readonly pedidosService = inject(PedidosService);
  readonly comanda = inject(ComandaService);
  /** Vista previa de la comanda (con su botón de imprimir). */
  readonly verComanda = signal(false);
  /** Costo real del envío: lo registran quien pide el taxi (vendedora o delivery) y el admin. */
  readonly puedeRegistrarEnvio = computed(() => ["admin", "vendedora", "delivery", "recepcion"].includes(this.auth.user()?.rol ?? ""));
  readonly costoEnvioAbierto = signal(false);

  costoEnvioGuardado(r: { envioCostoReal: string; envioTransportista: string | null; tieneEvidencia: boolean }): void {
    this.costoEnvioAbierto.set(false);
    this.pedido.update((p) =>
      p ? { ...p, envioCostoReal: r.envioCostoReal, envioTransportista: r.envioTransportista, envioEvidencia: p.envioEvidencia ?? "si" } : p,
    );
  }
  private readonly pagosApi = inject(PagosApi);
  private readonly fotosCobro = inject(FotosCobroService);
  private readonly auth = inject(AuthService);

  @Input() id = "";

  readonly soles = soles;
  readonly hora = hora;
  readonly fecha = fecha;
  readonly canales = ETIQUETA_CANAL;
  readonly claseEstado = CLASE_ESTADO_PEDIDO;
  readonly etiquetaEstado = ETIQUETA_ESTADO_PEDIDO;
  readonly clasePago = CLASE_ESTADO_PAGO;

  /** "Pago completo" si los adelantos cubren el total; si no, "Adelanto" o "Saldo". */
  etiquetaPago(p: Pago): string {
    return etiquetaTipoPago(p.tipo, sumaAdelantosVigentes(this.pagos()), Number(this.pedido()?.total ?? 0));
  }

  readonly pedido = signal<PedidoDetalle | null>(null);
  readonly historial = signal<HistorialEstado[]>([]);
  readonly pagos = signal<PagoConEvidencias[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly errorAccion = signal<string | null>(null);
  readonly cancelando = signal(false);
  readonly entregando = signal(false);
  /** Con qué paga el saldo al recoger (uno o varios métodos). */
  readonly cobroSaldo = signal<EstadoCobro>({ partes: [], error: null });

  /** Recojo listo: la vendedora lo entrega en el mostrador (y cobra lo que falte). */
  readonly puedeEntregarEnTienda = computed(() => {
    const p = this.pedido();
    const rol = this.auth.user()?.rol;
    return (
      !!p &&
      !!rol &&
      p.tipoEntrega === "recojo" &&
      validarTransicion(rol, p.estado, "entregado", "recojo").ok
    );
  });

  readonly saldo = computed(() => {
    const p = this.pedido();
    return p ? calcularSaldo(Number(p.total), Number(p.totalPagado)) : 0;
  });

  /** Recepción y Producción imprimen la comanda (el papel que va pegado al ramo). */
  readonly puedeImprimirComanda = computed(() => ["admin", "vendedora", "produccion"].includes(this.auth.user()?.rol ?? ""));
  readonly puedeVerPagos = computed(() => ["admin", "vendedora", "recepcion"].includes(this.auth.user()?.rol ?? ""));

  /** Misma regla que la API: quién puede cancelar y desde qué estado. */
  readonly puedeCancelar = computed(() => {
    const p = this.pedido();
    const rol = this.auth.user()?.rol;
    return !!p && !!rol && validarTransicion(rol, p.estado, "cancelado").ok;
  });

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  async cargar(): Promise<void> {
    this.loading.set(true);
    try {
      const [pedido, historial, pagos] = await Promise.all([
        this.pedidosService.get(this.id),
        this.pedidosService.historial(this.id),
        this.pagosApi.delPedido(this.id).catch(() => [] as PagoConEvidencias[]),
      ]);
      this.pedido.set(pedido);
      this.historial.set(historial);
      this.pagos.set(pagos);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo cargar el pedido."));
    } finally {
      this.loading.set(false);
    }
  }

  async cancelar(): Promise<void> {
    const p = this.pedido();
    if (!p) return;
    const pagado = Number(p.totalPagado);
    const motivo = await this.dialogo.pedirTexto({
      titulo: `Cancelar ${p.codigo}`,
      detalle: "El pedido deja de contar en ventas. Esto no se puede deshacer.",
      aviso: pagado > 0 ? `El cliente ya pagó ${soles(pagado)}. Registra aparte la devolución o el saldo a favor.` : undefined,
      aceptar: "Cancelar pedido",
      peligro: true,
      campo: {
        etiqueta: "¿Por qué se cancela?",
        opciones: ["El cliente se arrepintió", "No se pudo entregar", "Faltan flores o insumos", "Pedido duplicado o de prueba", "Otro motivo"],
        placeholder: "Escribe el motivo",
      },
    });
    if (motivo === null) return;
    this.cancelando.set(true);
    this.errorAccion.set(null);
    try {
      await this.pedidosService.transicion(p.id, "cancelado", motivo || undefined);
      await this.cargar();
    } catch (err) {
      this.errorAccion.set(mensajeError(err, "No se pudo cancelar el pedido."));
    } finally {
      this.cancelando.set(false);
    }
  }

  /** Cobra el saldo (si hay) y marca entregado, en un solo toque. */
  async entregarEnTienda(): Promise<void> {
    const p = this.pedido();
    if (!p) return;
    this.entregando.set(true);
    this.errorAccion.set(null);
    try {
      const saldo = this.saldo();
      if (saldo > 0) {
        const partes = this.cobroSaldo().partes;
        if (this.cobroSaldo().error || !partes.length) {
          this.errorAccion.set(this.cobroSaldo().error ?? "Elige cómo paga.");
          return;
        }
        const antes = this.pagos().map((x) => x.id);
        await this.pagosApi.registrar(p.id, {
          partes: partes.map((x) => ({ metodo: x.metodo, monto: x.monto, referenciaExterna: x.referencia })),
        });
        // La captura del Yape u otro comprobante va al pago recién creado.
        await this.fotosCobro.subirFotosDeCobro(p.id, partes, antes);
      }
      await this.pedidosService.transicion(p.id, "entregado", "Entregado en tienda");
      await this.cargar();
    } catch (err) {
      this.errorAccion.set(mensajeError(err, "No se pudo entregar el pedido."));
      await this.cargar();
    } finally {
      this.entregando.set(false);
    }
  }

  // ── Reclamos ──
  private readonly evidenciasApi = inject(EvidenciasPagoService);
  private readonly avisos = inject(AvisosService);
  private readonly reclamosPedido = viewChild(ReclamosPedidoComponent);
  /** Admin, vendedora y recepción registran y resuelven reclamos. */
  readonly puedeReclamar = this.puedeVerPagos;
  readonly registrandoReclamo = signal(false);

  reclamoRegistrado(): void {
    this.registrandoReclamo.set(false);
    void this.reclamosPedido()?.cargar();
  }

  /** "XX-0000" si este pedido es la reposición sin costo de otro (lo dice el motivo del descuento). */
  readonly reposicionDe = computed(() => {
    const m = /^Reposición sin costo por reclamo de\s+([A-Z0-9]+-\d+)/i.exec(this.pedido()?.motivoDescuento ?? "");
    return m ? m[1] : null;
  });

  // ── Fotos de los pagos ──
  readonly fotoAbierta = signal<{ url: string; titulo: string } | null>(null);
  readonly cargandoFoto = signal<string | null>(null);
  readonly subiendoFoto = signal<string | null>(null);

  /** Se puede agregar la foto del comprobante a un pago no en efectivo (máx. 3). */
  puedeAgregarFoto(pg: PagoConEvidencias): boolean {
    return this.puedeVerPagos() && pg.metodo !== "efectivo" && pg.estado !== "anulado" && (pg.evidencias?.length ?? 0) < 3;
  }

  async verFoto(pg: PagoConEvidencias, ev: EvidenciaPago, i: number): Promise<void> {
    this.cargandoFoto.set(ev.id);
    try {
      const blob = await this.evidenciasApi.ver(ev.id);
      this.cerrarFoto();
      const n = pg.evidencias?.length ?? 1;
      this.fotoAbierta.set({ url: URL.createObjectURL(blob), titulo: `Pago ${pg.metodo} de ${soles(pg.monto)}${n > 1 ? ` · foto ${i + 1} de ${n}` : ""}` });
    } catch (err) {
      this.avisos.error("No se pudo abrir la foto", mensajeError(err, "Intenta de nuevo."));
    } finally {
      this.cargandoFoto.set(null);
    }
  }

  cerrarFoto(): void {
    const f = this.fotoAbierta();
    if (f) URL.revokeObjectURL(f.url);
    this.fotoAbierta.set(null);
  }

  async agregarFoto(pg: PagoConEvidencias, evento: Event): Promise<void> {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0];
    entrada.value = "";
    if (!archivo) return;
    this.subiendoFoto.set(pg.id);
    try {
      const foto = await comprimirFoto(archivo);
      const ev = await this.evidenciasApi.subir(pg.id, foto);
      this.pagos.update((ps) => ps.map((x) => (x.id === pg.id ? { ...x, evidencias: [...(x.evidencias ?? []), ev] } : x)));
      this.avisos.exito("Foto del pago guardada", `Pago ${pg.metodo} de ${soles(pg.monto)}.`);
    } catch (err) {
      this.avisos.error("No se guardó la foto", mensajeError(err, "Prueba con otra foto."));
    } finally {
      this.subiendoFoto.set(null);
    }
  }

  @HostListener("document:keydown.escape")
  escapeFoto(): void {
    if (this.fotoAbierta()) this.cerrarFoto();
  }

  ngOnDestroy(): void {
    this.cerrarFoto();
  }

  num(v: string | number): number {
    return Number(v);
  }
}
