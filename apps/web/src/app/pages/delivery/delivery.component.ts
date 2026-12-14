import { DialogoService } from "../../core/dialogo/dialogo.service";
import { AvisosService } from "../../core/avisos/avisos.service";
import { linkAbrirMaps } from "@erp/shared";
import { Component, OnInit, computed, inject, signal } from "@angular/core";
import { descargarExcel } from "../../shared/tabla/excel";
import { FotosPedidoComponent } from "../../shared/fotos/fotos-pedido.component";
import { IconComponent } from "../../shared/icon/icon.component";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { AuthService } from "../../core/auth/auth.service";
import { mensajeError } from "../../core/http/errores";
import { DeliveryApi } from "../../core/operacion/operacion.service";
import type { PedidoDelivery, TableroDelivery } from "../../core/operacion/operacion.types";
import { CLASE_ESTADO_PEDIDO, ETIQUETA_ESTADO_PEDIDO, cuando, hora, hoyLima, soles } from "../../core/util/formato";
import { BuscadorComponent } from "../../shared/buscador/buscador.component";
import { coincideBusqueda } from "../../shared/tabla/tabla";
import { CostoEnvioComponent } from "../../shared/envio/costo-envio.component";
import { usarPolling } from "../../core/util/polling";

type Columna = { titulo: string; vacio: string; pedidos: PedidoDelivery[] };

@Component({
  selector: "app-delivery",
  imports: [FormsModule, RouterLink, IconComponent, FotosPedidoComponent, BuscadorComponent, CostoEnvioComponent],
  templateUrl: "./delivery.component.html",
})
export class DeliveryComponent implements OnInit {
  private readonly dialogo = inject(DialogoService);
  private readonly avisosFlotantes = inject(AvisosService);
  private readonly api = inject(DeliveryApi);
  private readonly auth = inject(AuthService);

  readonly soles = soles;
  readonly hora = hora;
  readonly cuando = cuando;
  readonly claseEstado = CLASE_ESTADO_PEDIDO;
  readonly etiquetaEstado = ETIQUETA_ESTADO_PEDIDO;

  readonly fecha = signal(hoyLima());
  readonly tablero = signal<TableroDelivery | null>(null);
  /** Pedido cuyo costo real de envío se está registrando (modal abierto). */
  readonly costoDe = signal<PedidoDelivery | null>(null);

  /** Al guardar el costo, la tarjeta lo muestra sin esperar al siguiente refresco. */
  costoGuardado(id: string, r: { envioCostoReal: string; envioTransportista: string | null; tieneEvidencia: boolean }): void {
    this.costoDe.set(null);
    this.tablero.update((t) => (t ? { ...t, pedidos: t.pedidos.map((p) => (p.id === id ? { ...p, ...r } : p)) } : t));
  }
  /** Buscador del tablero: código, receptor, cliente, teléfono, distrito o dirección. */
  readonly busqueda = signal("");
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly trabajando = signal<string | null>(null);
  readonly soloMios = signal(false);
  /** Repartidor elegido por pedido (admin/vendedora). */
  readonly repartidorPorPedido = signal<Partial<Record<string, string>>>({});

  exportarExcel(): void {
    const pedidos = this.tablero()?.pedidos ?? [];
    void descargarExcel(
      "delivery",
      pedidos.map((p) => ({
        pedido: p.codigo,
        estado: ETIQUETA_ESTADO_PEDIDO[p.estado],
        fechaEntrega: p.fechaEntrega,
        hora: hora(p.horaEntrega),
        distrito: p.distrito,
        direccion: p.direccion,
        referencia: p.referencia,
        cliente: p.clienteNombre,
        telefonoCliente: p.clienteTelefono,
        recibe: p.nombreReceptor,
        telefono: p.telefonoReceptor,
        vehiculo: p.vehiculo,
        repartidor: p.repartidor ?? "Sin asignar",
        total: Number(p.total),
        pagado: Number(p.totalPagado),
        saldo: p.saldo,
      })),
      { titulo: "Hoja de reparto" },
    );
  }

  readonly esRepartidor = computed(() => this.auth.user()?.rol === "delivery");
  readonly puedeEntregar = computed(() => ["admin", "delivery", "recepcion"].includes(this.auth.user()?.rol ?? ""));

  readonly columnas = computed<Columna[]>(() => {
    const t = this.tablero();
    if (!t) return [];
    const uid = this.auth.user()?.id;
    const q = this.busqueda();
    const visibles = (this.soloMios() ? t.pedidos.filter((p) => !p.repartidorId || p.repartidorId === uid) : t.pedidos).filter((p) =>
      coincideBusqueda(q, p.codigo, p.nombreReceptor, p.telefonoReceptor, p.clienteNombre, p.clienteTelefono, p.distrito, p.direccion),
    );
    const vacio = (texto: string) => (q.trim() ? "Ningún pedido coincide con la búsqueda." : texto);
    return [
      {
        titulo: "Listos para despachar",
        vacio: vacio("No hay pedidos listos."),
        pedidos: visibles.filter((p) => p.estado === "listo"),
      },
      { titulo: "En camino", vacio: vacio("Nada en camino."), pedidos: visibles.filter((p) => p.estado === "en_camino") },
      {
        titulo: "Entregados del día",
        vacio: vacio("Aún no hay entregas."),
        pedidos: visibles.filter((p) => p.estado === "entregado"),
      },
    ];
  });

  constructor() {
    usarPolling(() => this.cargar(false));
  }

  async ngOnInit(): Promise<void> {
    this.soloMios.set(this.esRepartidor());
    await this.cargar(true);
  }

  async cargar(mostrarCarga: boolean): Promise<void> {
    if (mostrarCarga) this.loading.set(true);
    try {
      this.tablero.set(await this.api.tablero(this.fecha()));
      this.error.set(null);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo cargar el tablero de despacho."));
    } finally {
      this.loading.set(false);
    }
  }

  elegirRepartidor(pedidoId: string, repartidorId: string): void {
    this.repartidorPorPedido.update((m) => ({ ...m, [pedidoId]: repartidorId }));
  }

  async despachar(p: PedidoDelivery): Promise<void> {
    this.trabajando.set(p.id);
    this.error.set(null);
    this.aviso.set(null);
    try {
      const repartidorId = this.esRepartidor() ? undefined : this.repartidorPorPedido()[p.id] || undefined;
      await this.api.despachar(p.id, repartidorId);
      this.aviso.set(
        p.saldo > 0 && !p.linkSaldo
          ? `${p.codigo} despachado. Se envió al cliente el link del saldo (${soles(p.saldo)}).`
          : `${p.codigo} despachado.`,
      );
      await this.cargar(false);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo despachar el pedido."));
      this.avisosFlotantes.error(mensajeError(err, "No se pudo despachar el pedido."));
    } finally {
      this.trabajando.set(null);
    }
  }

  async entregar(p: PedidoDelivery): Promise<void> {
    if (
      p.saldo > 0 &&
      !(await this.dialogo.confirmar({
        titulo: `${p.codigo} aún debe ${soles(p.saldo)}`,
        detalle: "Si lo entregas así, el saldo queda pendiente en Pagos.",
        aceptar: "Entregar con saldo",
        cancelar: "Volver a cobrar",
      }))
    )
      return;
    this.trabajando.set(p.id);
    this.error.set(null);
    this.aviso.set(null);
    try {
      await this.api.entregar(p.id);
      this.aviso.set(`${p.codigo} entregado.`);
      this.avisosFlotantes.exito(`${p.codigo} entregado.`);
      await this.cargar(false);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo marcar como entregado."));
      this.avisosFlotantes.error(mensajeError(err, "No se pudo marcar como entregado."));
    } finally {
      this.trabajando.set(null);
    }
  }

  async copiarLink(url: string | null): Promise<void> {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      this.aviso.set("Link copiado al portapapeles.");
      this.avisosFlotantes.exito("Link copiado al portapapeles.");
    } catch {
      this.aviso.set(url);
      this.avisosFlotantes.exito(url);
    }
  }

  /** Abre la ubicación en la app de Google Maps del celular. */
  abrirMaps(lat: number, lng: number): string {
    return linkAbrirMaps({ lat, lng });
  }

  telefonoWhatsapp(tel: string): string {
    const digitos = tel.replace(/\D/g, "");
    return `https://wa.me/${digitos.length === 9 ? `51${digitos}` : digitos}`;
  }
}
