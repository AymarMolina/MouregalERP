import { Component, computed, inject, OnInit, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { AuthService } from "../../core/auth/auth.service";
import { AvisosService } from "../../core/avisos/avisos.service";
import { CreditoService, type DeudaCliente, type FichaConCredito, type ResultadoPagoDeuda } from "../../core/clientes/credito.service";
import { DialogoService } from "../../core/dialogo/dialogo.service";
import { mensajeError } from "../../core/http/errores";
import { ClientesService, type ClienteLista, type FechaProxima, type FichaCliente, type FechaEspecial } from "../../core/pedidos/clientes.service";
import { CLASE_ESTADO_PEDIDO, ETIQUETA_ESTADO_PEDIDO, fecha, soles } from "../../core/util/formato";
import { IconComponent } from "../../shared/icon/icon.component";
import { RowMenuComponent } from "../../shared/tabla/row-menu.component";
import { Tabla } from "../../shared/tabla/tabla";
import { TABLA_CONTROLES } from "../../shared/tabla/tabla-controles.component";
import { PagoDeudaComponent } from "./pago-deuda.component";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Clientes (diseño Mouregal): lista con búsqueda y ficha con crédito, deuda, fechas especiales e historial; pestaña Deudas. */
@Component({
  selector: "app-clientes",
  imports: [FormsModule, RouterLink, IconComponent, RowMenuComponent, PagoDeudaComponent, ...TABLA_CONTROLES],
  templateUrl: "./clientes.component.html",
})
export class ClientesComponent implements OnInit {
  private readonly api = inject(ClientesService);
  private readonly avisos = inject(AvisosService);
  private readonly dialogo = inject(DialogoService);
  private readonly creditoApi = inject(CreditoService);
  private readonly auth = inject(AuthService);
  private readonly ruta = inject(ActivatedRoute);

  readonly soles = soles;
  readonly fechaIso = fecha;
  readonly claseEstado = CLASE_ESTADO_PEDIDO;
  readonly etiquetaEstado = ETIQUETA_ESTADO_PEDIDO;
  readonly esAdmin = computed(() => this.auth.user()?.rol === "admin");

  readonly q = signal("");
  readonly lista = signal<ClienteLista[]>([]);
  readonly cargando = signal(true);
  readonly sel = signal<string | null>(null);
  readonly ficha = signal<FichaConCredito | null>(null);
  readonly cargandoFicha = signal(false);
  readonly proximas = signal<FechaProxima[]>([]);
  readonly nuevaDesc = signal("");
  readonly nuevaFecha = signal("");
  private busquedaTimer: ReturnType<typeof setTimeout> | undefined;

  // ── Crédito y deudas ──
  readonly pestana = signal<"clientes" | "deudas">("clientes");
  /** Deudas de la tabla (según «Ver también otros saldos»). */
  readonly deudas = signal<DeudaCliente[]>([]);
  readonly cargandoDeudas = signal(false);
  readonly verTodas = signal(false);
  /**
   * Clientes con crédito activo que se conocen, para la marca «Crédito» de la
   * lista. El listado del API no trae el dato: sale de las deudas y de las
   * fichas que se abren.
   */
  readonly conCredito = signal<ReadonlySet<string>>(new Set());
  /** Panel de pago de deuda abierto. */
  readonly pagando = signal<{ clienteId: string; cliente: string; deuda: number } | null>(null);

  readonly creditoActivo = signal(false);
  readonly creditoLimite = signal("");
  readonly guardandoCredito = signal(false);
  /** «Pago de S/ 100.00 registrado · debe S/ 30.10» en la ficha tras pagar. */
  readonly ultimoPago = signal<string | null>(null);

  readonly totalDeudas = computed(() => this.deudas().reduce((a, d) => a + d.deuda, 0));

  readonly tablaDeudas = new Tabla<DeudaCliente>(this.deudas, {
    id: (d) => d.clienteId,
    nombreCsv: "deudas-clientes",
    titulo: "Deudas de clientes",
    totales: ["Deuda"],
    placeholderBusqueda: "Cliente, trabajadora o teléfono",
    csv: (d) => ({
      Cliente: d.cliente,
      Trabajadora: d.trabajadora ?? "",
      Teléfono: d.telefono ?? "",
      Deuda: d.deuda,
      Desde: fecha(d.desde),
      Pedidos: d.pedidos.length,
      Límite: d.credito ? (d.limite !== null ? soles(d.limite) : "Sin tope") : "Sin crédito",
    }),
  });

  readonly resumenSemana = computed(() => {
    const p = this.proximas();
    if (!p.length) return "Sin cumpleaños ni aniversarios en los próximos 7 días.";
    const partes = p.slice(0, 3).map((f) => `${f.cliente} (${f.descripcion.toLowerCase()}, ${f.enDias === 0 ? "hoy" : f.enDias === 1 ? "mañana" : `en ${f.enDias} días`})`);
    return `Esta semana: ${partes.join(", ")}${p.length > 3 ? ` y ${p.length - 3} más` : ""}.`;
  });

  async ngOnInit(): Promise<void> {
    if (this.ruta.snapshot.queryParamMap.get("ver") === "deudas") this.pestana.set("deudas");
    void this.cargarDeudas();
    void this.creditoApi
      .deudas(true)
      .then((ds) => this.marcarCredito(ds.filter((d) => d.credito).map((d) => d.clienteId), []))
      .catch(() => undefined);
    void this.api.proximas(7).then((p) => this.proximas.set(p)).catch(() => undefined);
    await this.cargar();
    const primero = this.lista()[0];
    if (primero) await this.elegir(primero.id);
  }

  buscar(v: string): void {
    this.q.set(v);
    clearTimeout(this.busquedaTimer);
    this.busquedaTimer = setTimeout(() => void this.cargar(), 250);
  }

  async cargar(): Promise<void> {
    try {
      this.lista.set(await this.api.list(this.q().trim()));
    } catch (err) {
      this.avisos.error("No se pudieron cargar los clientes", mensajeError(err, "Intenta de nuevo."));
    } finally {
      this.cargando.set(false);
    }
  }

  async elegir(id: string): Promise<void> {
    this.sel.set(id);
    this.cargandoFicha.set(true);
    try {
      const f = (await this.api.ficha(id)) as FichaConCredito;
      this.ficha.set(f);
      this.ultimoPago.set(null);
      this.creditoActivo.set(!!f.credito?.activo);
      this.creditoLimite.set(f.credito?.limite != null ? String(f.credito.limite) : "");
      if (f.credito) this.marcarCredito(f.credito.activo ? [id] : [], f.credito.activo ? [] : [id]);
    } catch (err) {
      this.avisos.error("No se pudo abrir la ficha", mensajeError(err, "Intenta de nuevo."));
    } finally {
      this.cargandoFicha.set(false);
    }
  }

  private marcarCredito(con: string[], sin: string[]): void {
    const s = new Set(this.conCredito());
    con.forEach((id) => s.add(id));
    sin.forEach((id) => s.delete(id));
    this.conCredito.set(s);
  }

  async cargarDeudas(): Promise<void> {
    this.cargandoDeudas.set(true);
    try {
      this.deudas.set(await this.creditoApi.deudas(this.verTodas()));
    } catch (err) {
      this.avisos.error("No se pudieron cargar las deudas", mensajeError(err, "Intenta de nuevo."));
    } finally {
      this.cargandoDeudas.set(false);
    }
  }

  cambiarVerTodas(v: boolean): void {
    this.verTodas.set(v);
    void this.cargarDeudas();
  }

  async abrirFicha(clienteId: string): Promise<void> {
    this.pestana.set("clientes");
    await this.elegir(clienteId);
  }

  /** Solo Administración da o quita crédito y fija el límite. */
  async guardarCredito(): Promise<void> {
    const f = this.ficha();
    if (!f) return;
    const texto = this.creditoLimite().trim();
    const limite = texto === "" ? null : Number(texto);
    if (limite !== null && (!Number.isFinite(limite) || limite <= 0)) {
      return this.avisos.error("Límite no válido", "Escribe un monto mayor que 0 o déjalo vacío para que no tenga tope.");
    }
    this.guardandoCredito.set(true);
    try {
      const c = await this.creditoApi.fijar(f.cliente.id, { activo: this.creditoActivo(), limite: this.creditoActivo() ? limite : null });
      this.ficha.set({ ...f, credito: c });
      this.creditoLimite.set(c.limite != null ? String(c.limite) : "");
      this.marcarCredito(c.activo ? [f.cliente.id] : [], c.activo ? [] : [f.cliente.id]);
      this.avisos.exito(
        c.activo ? `${f.cliente.nombre} puede comprar a crédito` : `${f.cliente.nombre} ya no compra a crédito`,
        c.activo ? (c.limite !== null ? `Límite ${soles(c.limite)}.` : "Sin tope.") : undefined,
      );
      void this.cargarDeudas();
    } catch (err) {
      this.avisos.error("No se guardó el crédito", mensajeError(err, "Intenta de nuevo."));
    } finally {
      this.guardandoCredito.set(false);
    }
  }

  /** Deuda que se cobra desde la ficha (la del crédito; si no viene, lo que debe). */
  deudaFicha(f: FichaConCredito): number {
    return f.credito?.deuda ?? f.debe;
  }

  pagarDeudaFicha(): void {
    const f = this.ficha();
    if (!f) return;
    this.pagando.set({ clienteId: f.cliente.id, cliente: f.cliente.nombre, deuda: this.deudaFicha(f) });
  }

  codigos(d: DeudaCliente): string {
    return d.pedidos.map((x) => x.codigo).join(", ");
  }

  pagarDeudaFila(d: DeudaCliente): void {
    this.pagando.set({ clienteId: d.clienteId, cliente: d.trabajadora ?? d.cliente, deuda: d.deuda });
  }

  async deudaPagada(r: ResultadoPagoDeuda): Promise<void> {
    const p = this.pagando();
    void this.cargarDeudas();
    void this.cargar();
    if (p && this.sel() === p.clienteId) {
      await this.elegir(p.clienteId);
      this.ultimoPago.set(
        r.deudaQueda > 0 ? `Pago de ${soles(r.cobrado)} registrado · debe ${soles(r.deudaQueda)}` : `Pago de ${soles(r.cobrado)} registrado · deuda saldada`,
      );
    }
  }

  fecha(f: Pick<FechaEspecial, "dia" | "mes">): string {
    return `${f.dia} de ${MESES[f.mes - 1]}`;
  }

  fechaCorta(f: string): string {
    const [a, m, d] = f.split("-");
    return `${d}/${m}/${a}`;
  }

  desde(iso: string): string {
    const d = new Date(iso);
    return `${MESES[d.getMonth()]} ${d.getFullYear()}`;
  }

  async agregarFecha(): Promise<void> {
    const id = this.sel();
    const m = /^(\d{1,2})\/(\d{1,2})$/.exec(this.nuevaFecha().trim());
    if (!id) return;
    if (this.nuevaDesc().trim().length < 2 || !m) return this.avisos.error("Falta un dato", "Escribe qué se celebra y la fecha como dd/mm.");
    try {
      await this.api.agregarFecha(id, { descripcion: this.nuevaDesc().trim(), dia: Number(m[1]), mes: Number(m[2]) });
      this.avisos.exito("Fecha agregada", `${this.nuevaDesc().trim()}, ${this.fecha({ dia: Number(m[1]), mes: Number(m[2]) })}.`);
      this.nuevaDesc.set("");
      this.nuevaFecha.set("");
      await this.elegir(id);
      void this.api.proximas(7).then((p) => this.proximas.set(p));
    } catch (err) {
      this.avisos.error("No se agregó la fecha", mensajeError(err, "Revisa el día y el mes."));
    }
  }

  async quitarFecha(f: FechaEspecial): Promise<void> {
    const ok = await this.dialogo.confirmar({ titulo: `Quitar «${f.descripcion}»`, detalle: "Ya no se mostrará como fecha especial del cliente.", aceptar: "Quitar fecha", peligro: true });
    if (!ok) return;
    try {
      await this.api.quitarFecha(f.clienteId, f.id);
      this.avisos.exito("Fecha quitada", f.descripcion);
      await this.elegir(f.clienteId);
      void this.api.proximas(7).then((p) => this.proximas.set(p));
    } catch (err) {
      this.avisos.error("No se quitó la fecha", mensajeError(err, "Intenta de nuevo."));
    }
  }

  /** Abre WhatsApp con un mensaje listo para recordarle la fecha al cliente. */
  linkWhatsapp(f: FechaEspecial, c: FichaCliente["cliente"]): string | null {
    const tel = (c.telefono ?? "").replace(/\D/g, "");
    if (!tel) return null;
    const texto = `Hola ${c.nombre.split(" ")[0]}, se acerca ${f.descripcion.toLowerCase()} (${this.fecha(f)}). ¿Te ayudamos con unas flores? Mouregal`;
    return `https://wa.me/51${tel.slice(-9)}?text=${encodeURIComponent(texto)}`;
  }
}
