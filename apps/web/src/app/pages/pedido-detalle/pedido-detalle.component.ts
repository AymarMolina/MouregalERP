import { ComprobanteVentaComponent } from "../../shared/comprobante/comprobante-venta.component";
import { DialogoService } from "../../core/dialogo/dialogo.service";
import { DatePipe } from "@angular/common";
import { MapaComponent } from "../../shared/mapa/mapa.component";
import { Component, Input, OnInit, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { calcularSaldo, etiquetaTipoPago, sumaAdelantosVigentes, validarTransicion } from "@erp/shared";
import { CobroComponent, type EstadoCobro } from "../../shared/cobro/cobro.component";
import { AuthService } from "../../core/auth/auth.service";
import { mensajeError } from "../../core/http/errores";
import { PagosApi } from "../../core/operacion/operacion.service";
import type { Pago } from "../../core/operacion/operacion.types";
import { PedidosService } from "../../core/pedidos/pedidos.service";
import type { HistorialEstado, PedidoDetalle } from "../../core/pedidos/pedidos.types";
import { ComandaService } from "../../core/comanda/comanda.service";
import { IconComponent } from "../../shared/icon/icon.component";
import { VistaComandaComponent } from "../../shared/comanda/vista-comanda.component";
import { CostoEnvioComponent } from "../../shared/envio/costo-envio.component";
import { CLASE_ESTADO_PAGO, CLASE_ESTADO_PEDIDO, ETIQUETA_CANAL, ETIQUETA_ESTADO_PEDIDO, fecha, hora, soles } from "../../core/util/formato";

@Component({
  selector: "app-pedido-detalle",
  imports: [DatePipe, RouterLink, MapaComponent, CobroComponent, IconComponent, VistaComandaComponent, CostoEnvioComponent, ComprobanteVentaComponent],
  templateUrl: "./pedido-detalle.component.html",
})
export class PedidoDetalleComponent implements OnInit {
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
  readonly pagos = signal<Pago[]>([]);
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
        this.pagosApi.delPedido(this.id).catch(() => [] as Pago[]),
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
        await this.pagosApi.registrar(p.id, {
          partes: partes.map((x) => ({ metodo: x.metodo, monto: x.monto, referenciaExterna: x.referencia })),
        });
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

  num(v: string | number): number {
    return Number(v);
  }
}
