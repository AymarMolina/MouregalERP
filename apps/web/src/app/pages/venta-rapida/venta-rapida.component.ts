import { Component, computed, DestroyRef, inject, OnInit, signal, viewChild } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { DESCUENTO_TRABAJADORA_PCT, descuentoTrabajadora, validarCredito, type ModalidadTrabajadora, type Talla } from "@erp/shared";
import { AvisosService } from "../../core/avisos/avisos.service";
import { ProductosService } from "../../core/catalogo/productos.service";
import type { Producto } from "../../core/catalogo/catalogo.types";
import { mensajeError } from "../../core/http/errores";
import { CotizacionesService, PedidosService, UsuariosService, type Usuario } from "../../core/pedidos/pedidos.service";
import { ClientesService, type ClienteLista, type FichaCliente } from "../../core/pedidos/clientes.service";
import type { ResultadoCotizacionPedido } from "../../core/pedidos/pedidos.types";
import { soles } from "../../core/util/formato";
import { BuscadorComponent } from "../../shared/buscador/buscador.component";
import { coincideBusqueda } from "../../shared/tabla/tabla";
import { IconComponent } from "../../shared/icon/icon.component";
import { CobroComponent, type EstadoCobro } from "../../shared/cobro/cobro.component";
import { FotosCobroService, partesParaApi } from "../../shared/cobro/fotos-cobro";

/** Quién compra: un cliente (paga todo), una trabajadora (10 %) o un cliente con crédito (fiado). */
type QuienCompra = "cliente" | "trabajadora" | "credito";

/** Crédito del cliente (`GET /clientes/:id` lo trae junto a la ficha). */
interface CreditoCliente {
  activo: boolean;
  limite: number | null;
  deuda: number;
}

interface ClienteConCredito {
  id: string;
  nombre: string;
  telefono: string | null;
  credito: CreditoCliente;
}

interface Linea {
  productoId: string;
  nombre: string;
  talla: Talla;
  precio: number;
  cantidad: number;
  florId: string;
  papelId: string | null;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Venta rápida de mostrador (diseño Mouregal): el arreglo ya está armado en la
 * vitrina. Se cobra y queda entregado; el stock se descuenta por receta. La
 * compra puede ser de un cliente, de una trabajadora (10 %, paga o queda como
 * deuda suya) o fiada a un cliente con crédito.
 */
@Component({
  selector: "app-venta-rapida",
  imports: [FormsModule, RouterLink, IconComponent, BuscadorComponent, CobroComponent],
  templateUrl: "./venta-rapida.component.html",
})
export class VentaRapidaComponent implements OnInit {
  private readonly productosApi = inject(ProductosService);
  private readonly pedidosApi = inject(PedidosService);
  private readonly cotizador = inject(CotizacionesService);
  private readonly avisos = inject(AvisosService);
  private readonly usuariosApi = inject(UsuariosService);
  private readonly clientesApi = inject(ClientesService);
  private readonly fotosCobro = inject(FotosCobroService);
  private readonly bloqueCobro = viewChild(CobroComponent);

  readonly soles = soles;
  readonly pctTrabajadora = DESCUENTO_TRABAJADORA_PCT;
  readonly opcionesQuien: { valor: QuienCompra; etiqueta: string }[] = [
    { valor: "cliente", etiqueta: "Cliente" },
    { valor: "trabajadora", etiqueta: "Trabajadora" },
    { valor: "credito", etiqueta: "Fiado" },
  ];

  readonly productos = signal<Producto[]>([]);
  readonly busquedaProducto = signal("");
  readonly productosVisibles = computed(() =>
    this.productos().filter((p) => coincideBusqueda(this.busquedaProducto(), p.nombre, p.descripcion)),
  );
  readonly cargando = signal(true);
  readonly carrito = signal<Linea[]>([]);
  readonly cotizacion = signal<ResultadoCotizacionPedido | null>(null);
  readonly cobro = signal<EstadoCobro>({ partes: [], error: null });
  readonly quien = signal<QuienCompra>("cliente");
  readonly clienteNombre = signal("");
  readonly clienteTelefono = signal("");
  readonly vendiendo = signal(false);
  readonly error = signal<string | null>(null);
  /** Talla elegida por producto en la vitrina (por defecto la primera activa). */
  readonly tallaDe = signal<Record<string, Talla>>({});

  // Trabajadora
  readonly usuarios = signal<Usuario[]>([]);
  readonly trabajadoraId = signal("");
  readonly modalidad = signal<ModalidadTrabajadora>("pagado");
  readonly trabajadora = computed(() => this.usuarios().find((u) => u.id === this.trabajadoraId()) ?? null);

  // Cliente con crédito (fiado)
  readonly busquedaCliente = signal("");
  readonly clientesEncontrados = signal<ClienteLista[]>([]);
  readonly buscandoCliente = signal(false);
  readonly clienteCredito = signal<ClienteConCredito | null>(null);
  /** Cuánto paga ahora del fiado (puede ser nada). */
  readonly pagaAhora = signal<number | null>(null);
  private temporizador: ReturnType<typeof setTimeout> | undefined;

  /** Lo que valen los productos (precio real del cotizador). */
  readonly subtotal = computed(() => this.cotizacion()?.total ?? this.carrito().reduce((a, l) => a + l.precio * l.cantidad, 0));
  /** 10 % de la trabajadora (el API lo calcula igual). */
  readonly descuento = computed(() => (this.quien() === "trabajadora" && this.subtotal() > 0 ? descuentoTrabajadora(this.subtotal()) : 0));
  readonly total = computed(() => r2(this.subtotal() - this.descuento()));
  /** Lo que queda como deuda del cliente fiado. */
  readonly deudaNueva = computed(() => r2(this.total() - Math.min(this.pagaAhora() ?? 0, this.total())));
  /** Lo que se cobra ahora con `app-cobro` (0 = no se muestra el cobro). */
  readonly montoCobro = computed(() => {
    switch (this.quien()) {
      case "trabajadora":
        return this.modalidad() === "deuda" ? 0 : this.total();
      case "credito":
        return this.clienteCredito()?.credito.activo ? r2(Math.min(this.pagaAhora() ?? 0, this.total())) : 0;
      default:
        return this.total();
    }
  });
  /** Por qué no se puede fiar a este cliente (null = sí se puede). */
  readonly errorCredito = computed(() => {
    const c = this.clienteCredito();
    if (this.quien() !== "credito" || !c) return null;
    if ((this.pagaAhora() ?? 0) > this.total() + 0.001) return `No puede pagar más de ${soles(this.total())}.`;
    const v = validarCredito({ activo: c.credito.activo, limite: c.credito.limite, deudaActual: c.credito.deuda, saldoNuevo: this.deudaNueva() });
    return v.ok ? null : v.motivo;
  });
  readonly textoBoton = computed(() => {
    if (this.vendiendo()) return "Registrando...";
    if (this.quien() === "trabajadora" && this.modalidad() === "deuda") return `Registrar deuda de ${soles(this.total())}`;
    if (this.quien() === "credito") return `Fiar ${soles(this.deudaNueva())}`;
    return `Cobrar ${soles(this.total())}`;
  });
  readonly faltan = computed(() => (this.cotizacion()?.faltantes ?? []).map((f) => f.nombre).join(", "));

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.temporizador));
  }

  async ngOnInit(): Promise<void> {
    try {
      this.productos.set((await this.productosApi.list()).filter((p) => p.activo && p.tallas.some((t) => t.activo)));
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo cargar el catálogo."));
    } finally {
      this.cargando.set(false);
    }
  }

  tallas(p: Producto) {
    return p.tallas.filter((t) => t.activo);
  }

  talla(p: Producto): Talla {
    return this.tallaDe()[p.id] ?? this.tallas(p)[0].talla;
  }

  precio(p: Producto): number {
    return Number(this.tallas(p).find((t) => t.talla === this.talla(p))?.precioBase ?? 0);
  }

  elegirTalla(p: Producto, t: Talla): void {
    this.tallaDe.update((m) => ({ ...m, [p.id]: t }));
  }

  agregar(p: Producto): void {
    const talla = this.talla(p);
    this.carrito.update((c) => {
      const i = c.findIndex((l) => l.productoId === p.id && l.talla === talla);
      if (i >= 0) return c.map((l, j) => (j === i ? { ...l, cantidad: l.cantidad + 1 } : l));
      return [...c, { productoId: p.id, nombre: p.nombre, talla, precio: this.precio(p), cantidad: 1, florId: p.florPrincipalId, papelId: p.papelDefaultId }];
    });
    this.error.set(null);
    void this.cotizar();
  }

  quitar(l: Linea): void {
    this.carrito.update((c) => c.flatMap((x) => (x === l ? (x.cantidad > 1 ? [{ ...x, cantidad: x.cantidad - 1 }] : []) : [x])));
    void this.cotizar();
  }

  /** Precio real y stock disponible (lo vendido por otras vendedoras incluido). */
  private async cotizar(): Promise<void> {
    const c = this.carrito();
    if (!c.length) return this.cotizacion.set(null);
    try {
      this.cotizacion.set(await this.cotizador.cotizarPedido({ items: this.items() } as never));
    } catch {
      this.cotizacion.set(null);
    }
  }

  private items() {
    return this.carrito().map((l) => ({ productoId: l.productoId, talla: l.talla, cantidad: l.cantidad, florId: l.florId, papelId: l.papelId, extraIds: [] as string[] }));
  }

  elegirQuien(q: QuienCompra): void {
    this.quien.set(q);
    this.error.set(null);
    if (q === "trabajadora" && !this.usuarios().length) void this.cargarUsuarios();
  }

  private async cargarUsuarios(): Promise<void> {
    try {
      this.usuarios.set((await this.usuariosApi.list()).sort((a, b) => a.nombre.localeCompare(b.nombre)));
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo cargar la lista de trabajadoras."));
    }
  }

  buscarCliente(q: string): void {
    this.busquedaCliente.set(q);
    clearTimeout(this.temporizador);
    if (q.trim().length < 2) return this.clientesEncontrados.set([]);
    this.temporizador = setTimeout(async () => {
      this.buscandoCliente.set(true);
      try {
        const lista = await this.clientesApi.list(q.trim());
        if (this.busquedaCliente() === q) this.clientesEncontrados.set(lista.slice(0, 6));
      } catch (err) {
        this.error.set(mensajeError(err, "No se pudo buscar al cliente."));
      } finally {
        this.buscandoCliente.set(false);
      }
    }, 300);
  }

  async elegirCliente(c: ClienteLista): Promise<void> {
    this.error.set(null);
    try {
      const f = (await this.clientesApi.ficha(c.id)) as FichaCliente & { credito?: CreditoCliente };
      this.clienteCredito.set({
        id: f.cliente.id,
        nombre: f.cliente.nombre,
        telefono: f.cliente.telefono,
        credito: {
          activo: !!f.credito?.activo,
          limite: f.credito?.limite == null ? null : Number(f.credito.limite),
          deuda: Number(f.credito?.deuda ?? 0),
        },
      });
      this.clientesEncontrados.set([]);
      this.busquedaCliente.set("");
      this.pagaAhora.set(null);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudo abrir la ficha del cliente."));
    }
  }

  cambiarCliente(): void {
    this.clienteCredito.set(null);
    this.pagaAhora.set(null);
  }

  numero(v: string): number | null {
    const n = Number(v);
    return v === "" || !Number.isFinite(n) || n < 0 ? null : n;
  }

  async vender(): Promise<void> {
    const total = this.total();
    const quien = this.quien();
    if (!this.carrito().length) return this.fallo("No hay nada para cobrar", "Agrega al menos un arreglo de la vitrina.");
    if (this.cotizacion() && !this.cotizacion()!.disponible) return this.fallo("Sin stock suficiente", this.cotizacion()!.faltantes.map((f) => f.nombre).join(", "));
    if (quien === "trabajadora" && !this.trabajadora()) return this.fallo("Falta la trabajadora", "Elige quién compra de la lista.");
    const fiado = this.clienteCredito();
    if (quien === "credito") {
      if (!fiado) return this.fallo("Falta el cliente", "Busca y elige al cliente con crédito.");
      if (this.errorCredito()) return this.fallo("No se puede fiar", this.errorCredito()!);
      if (this.deudaNueva() <= 0) return this.fallo("No queda nada por fiar", "Si paga todo, elige «Cliente».");
    }
    const cobra = this.montoCobro() > 0;
    const c = this.cobro();
    if (cobra) {
      if (c.error) return this.fallo("Revisa el cobro", c.error);
      if (!c.partes.length) return this.fallo("Falta el cobro", "Elige cómo paga.");
      if (c.vuelto != null && c.vuelto < 0) return this.fallo("No alcanza", `Faltan ${soles(-c.vuelto)}.`);
    }
    const partes = cobra ? c.partes : [];
    const vuelto = cobra ? (c.vuelto ?? null) : null;
    const deuda = this.deudaNueva();
    const nombreTrabajadora = this.trabajadora()?.nombre ?? "";
    const modalidad = this.modalidad();
    this.vendiendo.set(true);
    this.error.set(null);
    try {
      const p = await this.pedidosApi.ventaRapida({
        items: this.items(),
        pagos: partesParaApi(partes),
        cliente:
          quien === "credito"
            ? { id: fiado!.id }
            : quien === "cliente"
              ? { nombre: this.clienteNombre().trim() || undefined, telefono: this.clienteTelefono().trim() || undefined }
              : {},
        aCredito: quien === "credito" || undefined,
        trabajadora: quien === "trabajadora" ? { usuarioId: this.trabajadoraId(), modalidad } : undefined,
      });
      if (quien === "credito") {
        this.avisos.exito(`${p.codigo} fiado: debe ${soles(deuda)}`, fiado!.nombre);
      } else if (quien === "trabajadora" && modalidad === "deuda") {
        this.avisos.exito(`${p.codigo} registrado como deuda`, `${nombreTrabajadora} debe ${soles(total)}.`);
      } else {
        this.avisos.exito(`${p.codigo} vendido`, `${soles(total)}${vuelto !== null ? `, vuelto ${soles(vuelto)}` : ""}.`);
      }
      this.limpiar();
      // Las fotos de los pagos van después: si fallan, la venta ya quedó hecha.
      if (partes.length) await this.fotosCobro.subirFotosDeCobro(p.id, partes);
    } catch (err) {
      const m = mensajeError(err, "No se pudo registrar la venta.");
      this.error.set(m);
      this.avisos.error("No se registró la venta", m);
    } finally {
      this.vendiendo.set(false);
    }
  }

  private limpiar(): void {
    this.carrito.set([]);
    this.cotizacion.set(null);
    this.bloqueCobro()?.reiniciar();
    this.clienteNombre.set("");
    this.clienteTelefono.set("");
    this.quien.set("cliente");
    this.trabajadoraId.set("");
    this.modalidad.set("pagado");
    this.clienteCredito.set(null);
    this.pagaAhora.set(null);
  }

  private fallo(titulo: string, detalle: string): void {
    this.error.set(`${titulo}. ${detalle}`);
    this.avisos.error(titulo, detalle);
  }
}
