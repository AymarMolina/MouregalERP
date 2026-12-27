import { HttpClient } from "@angular/common/http";
import { Injectable, computed, inject, signal } from "@angular/core";
import {
  ROLES_IMPRESORA,
  escPos,
  ticketEnTexto,
  type AnchoPapel,
  type DocumentoImpresora,
  type ImpresoraCambios,
  type ImpresoraInput,
  type InsumoCategoria,
  type LineaTicket,
} from "@erp/shared";
import { firstValueFrom } from "rxjs";
import { environment } from "../../../environments/environment";
import { AuthService } from "../auth/auth.service";
import { AvisosService } from "../avisos/avisos.service";
import { htmlComanda, imprimirHtml } from "../comanda/comanda";
import { LOGO_ALTO_MM, LOGO_ANCHO_MM, LOGO_TICKET } from "../comanda/logo-ticket";
import { ComandaService } from "../comanda/comanda.service";
import { lineasAlmacen, lineasComanda, lineasDespacho, lineasTicket, type InsumoPorSacar } from "../comanda/ticket";
import { DialogoService } from "../dialogo/dialogo.service";
import { mensajeError } from "../http/errores";
import { imagenLogo } from "./imagen-ticket";
import {
  ErrorImpresora,
  candidatasLibres,
  elegirImpresora,
  reabrirImpresora,
  type ConexionImpresora,
  type EnlaceImpresora,
  type LugarPuerto,
  type TipoConexion,
} from "./conexion-impresora";

export interface Impresora {
  id: string;
  nombre: string;
  /** Un papel por área; puede sacar varios. */
  documentos: DocumentoImpresora[];
  /** Lo que sale en la lista de Almacén. */
  categorias: InsumoCategoria[];
  ancho: AnchoPapel;
  copias: number;
  automatica: boolean;
  sinTildes: boolean;
  activo: boolean;
  /** Último equipo que la tuvo conectada. */
  equipo: string | null;
  /** Algún equipo la tuvo conectada en los últimos 2 minutos. */
  enLinea: boolean;
  pendientes: number;
}

export interface TrabajoReciente {
  id: string;
  impresora: string;
  documento: DocumentoImpresora;
  pedidoId: string;
  codigo: string;
  estado: "pendiente" | "tomado" | "impreso" | "error";
  error: string | null;
  createdAt: string;
  impresoAt: string | null;
}

interface Trabajo {
  id: string;
  impresoraId: string;
  pedidoId: string;
  codigo: string;
  fechaEntrega: string;
  horaEntrega: string;
  documento: DocumentoImpresora;
  insumos: InsumoPorSacar[];
  ancho: AnchoPapel;
  copias: number;
  sinTildes: boolean;
}

const CLAVE = "mouregal.impresoras";
/** Lugar de cada impresora entre las iguales; vale solo para la recarga inmediata. */
const CLAVE_LUGARES = "mouregal.impresoras.lugares";
const CADA_MS = 5_000;
/** Cada cuántas vueltas se reintenta conectar (15 s) y se refresca la lista (1 min). */
const VUELTAS_RECONECTAR = 3;
/** Al abrir, Windows tarda unos segundos en soltar el Bluetooth de la página anterior: se insiste en cada vuelta. */
const VUELTAS_INICIO = 4;
const VUELTAS_LISTA = 12;

/**
 * Impresoras conectadas a este equipo. Cada una se enlaza una vez en
 * Configuración → Impresoras; desde ahí, mientras el sistema esté abierto en
 * este equipo, toma del servidor lo que le toca y lo imprime solo.
 */
@Injectable({ providedIn: "root" })
export class ImpresionService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly avisos = inject(AvisosService);
  private readonly comanda = inject(ComandaService);
  private readonly dialogo = inject(DialogoService);
  private readonly url = `${environment.apiUrl}/impresoras`;

  readonly impresoras = signal<Impresora[]>([]);
  readonly activas = computed(() => this.impresoras().filter((i) => i.activo));
  /** Las que sacan la comanda solas: reemplazan «Imprimir comandas nuevas». */
  readonly automaticas = computed(() => this.activas().filter((i) => i.automatica && i.documentos.includes("comanda")));

  /** Impresoras enlazadas a este equipo (id → cómo se conecta). */
  readonly enlaces = signal<Record<string, EnlaceImpresora>>(leerEnlaces());
  /** Ids conectados ahora mismo en este equipo. */
  readonly conectadas = signal<ReadonlySet<string>>(new Set());
  /** Enlazadas a este equipo pero sin conexión: no están imprimiendo. */
  readonly caidas = computed(() => this.activas().filter((i) => this.enlaces()[i.id] && !this.conectadas().has(i.id)));
  /** true tras el primer intento de reconexión (antes no se avisa nada). */
  readonly listo = signal(false);

  private readonly conexiones = new Map<string, ConexionImpresora>();
  /** Ya salieron en papel, pero el servidor aún no lo sabe: no se repiten. */
  private readonly impresos = new Set<string>();
  private lugares: Record<string, LugarPuerto> = leerLugares();
  /** Mientras se pregunta cuál es cuál, no se reconecta nada por detrás. */
  private identificando = false;
  private iniciado = false;
  private ocupado = false;
  private vuelta = 0;

  /** Arranca una vez, desde el marco de la app. */
  iniciar(): void {
    if (this.iniciado) return;
    this.iniciado = true;
    window.addEventListener("pagehide", () => guardarLugares(this.lugares));
    cadaTanto(CADA_MS, () => void this.trabajar());
    void this.trabajar();
  }

  private puede(): boolean {
    return (ROLES_IMPRESORA as readonly string[]).includes(this.auth.user()?.rol ?? "");
  }

  private async trabajar(): Promise<void> {
    if (this.ocupado || !this.puede()) return;
    this.ocupado = true;
    const n = this.vuelta++;
    try {
      if (n % VUELTAS_LISTA === 0) await this.cargar();
      if (!this.identificando && (n < VUELTAS_INICIO || n % VUELTAS_RECONECTAR === 0)) {
        for (const i of this.caidas()) await this.reconectar(i.id).catch(() => false);
        if (n >= VUELTAS_INICIO - 1 || !this.caidas().length) this.listo.set(true);
      }
      await this.imprimirPendientes();
    } catch {
      // Sin red o el servidor reiniciando: la próxima vuelta lo intenta otra vez.
    } finally {
      this.ocupado = false;
    }
  }

  private async imprimirPendientes(): Promise<void> {
    const activas = new Set(this.activas().map((i) => i.id));
    const ids = [...this.conectadas()].filter((id) => activas.has(id));
    if (!ids.length) return;
    const trabajos = await firstValueFrom(this.http.post<Trabajo[]>(`${this.url}/tomar`, { impresoraIds: ids, equipo: this.equipo() }));
    // Cada impresora con su fila: una lenta no frena a la otra.
    await Promise.all(
      ids.map(async (id) => {
        for (const t of trabajos.filter((x) => x.impresoraId === id)) await this.atender(t);
      }),
    );
  }

  private async atender(t: Trabajo): Promise<void> {
    let error: string | undefined;
    if (!this.impresos.has(t.id)) {
      try {
        await this.imprimirTrabajo(t);
        this.impresos.add(t.id);
      } catch (e) {
        error = e instanceof ErrorImpresora ? e.message : mensajeError(e, "No se pudo imprimir");
        this.avisos.error(`No salió ${t.codigo} en ${this.nombre(t.impresoraId)}`, error);
      }
    }
    await firstValueFrom(this.http.post(`${this.url}/trabajos/${t.id}/resultado`, { ok: !error, error }))
      .then(() => this.impresos.delete(t.id))
      .catch(() => undefined);
  }

  private async imprimirTrabajo(t: Trabajo): Promise<void> {
    if (t.documento === "almacen") return this.enviar(t.impresoraId, lineasAlmacen(t, t.insumos), t);
    if (t.documento === "comanda") {
      const { detalle, observaciones } = await this.comanda.paraComanda({ id: t.pedidoId });
      return this.enviar(t.impresoraId, lineasComanda(detalle, observaciones), t, htmlComanda(detalle, observaciones, t.ancho));
    }
    const detalle = await this.comanda.conDetalle({ id: t.pedidoId });
    await this.enviar(t.impresoraId, t.documento === "despacho" ? lineasDespacho(detalle) : lineasTicket(detalle), t);
  }

  /** `html` es solo para la impresora predeterminada del equipo; la ticketera recibe las líneas. */
  private async enviar(id: string, lineas: LineaTicket[], o: Pick<Trabajo, "ancho" | "copias" | "sinTildes">, html?: string): Promise<void> {
    if (this.enlaces()[id]?.tipo === "sistema") {
      await imprimirHtml(html ?? htmlTexto(lineas, o.ancho), o.copias);
      return;
    }
    const c = this.conexiones.get(id);
    if (!c) throw new ErrorImpresora("La impresora está desconectada");
    const logo = await imagenLogo().catch(() => null);
    try {
      await c.escribir(escPos(logo ? lineas : [{ tipo: "texto", texto: "MOUREGAL", centro: true, negrita: true }, ...lineas], { ...o, logo: logo ?? undefined }));
    } catch (e) {
      this.caer(id);
      void c.cerrar();
      throw e instanceof ErrorImpresora ? e : new ErrorImpresora("Se perdió la conexión con la impresora");
    }
  }

  // --- Conexión de este equipo ---

  /** Conecta una impresora a este equipo. false si se cerró la lista sin elegir. */
  async conectar(id: string, tipo: TipoConexion): Promise<boolean> {
    if (tipo === "sistema") {
      await this.soltar(id);
      this.enlazar(id, { tipo, nombre: "Impresora predeterminada", clave: "" });
      this.marcar(id, true);
      return true;
    }
    this.identificando = true;
    try {
      await this.soltar(id);
      const c = await elegirImpresora(tipo, () => this.caer(id));
      if (!c) return false;
      if (!(await this.esEsta(id, c))) throw new ErrorImpresora(`Esa no era ${this.nombre(id)}. Vuelve a conectar y elige la otra de la lista.`);
      await this.tomar(id, c);
      return true;
    } finally {
      this.identificando = false;
    }
  }

  /** Saca un papel y pregunta si salió en la impresora correcta. Si no, la suelta. */
  private async esEsta(id: string, c: ConexionImpresora): Promise<boolean> {
    const nombre = this.nombre(id);
    try {
      await c.escribir(
        escPos(
          [
            { tipo: "texto", texto: "¿Esta es la impresora", centro: true },
            { tipo: "texto", texto: `${nombre}?`, centro: true, negrita: true, grande: true },
            { tipo: "texto", texto: "Responde en la pantalla", centro: true },
          ],
          { ancho: this.impresoras().find((i) => i.id === id)?.ancho ?? 80 },
        ),
      );
      const si = await this.dialogo.confirmar({
        titulo: `¿El papel salió en ${nombre}?`,
        detalle: `Acaba de salir un papel que dice «${nombre}». Mira en cuál de las impresoras salió.`,
        aceptar: `Sí, esa es ${nombre}`,
        cancelar: "No, salió en otra",
      });
      if (!si) await c.cerrar();
      return si;
    } catch (e) {
      await c.cerrar();
      throw e;
    }
  }

  private async tomar(id: string, c: ConexionImpresora): Promise<void> {
    this.conexiones.set(id, c);
    this.enlazar(id, c.enlace);
    this.marcar(id, true);
    await this.anotarLugares();
  }

  /** Se anotan todos otra vez: al autorizar una impresora nueva, el orden de las demás cambia. */
  private async anotarLugares(): Promise<void> {
    for (const [id, c] of this.conexiones) {
      const l = await c.lugar?.().catch(() => null);
      if (l && l.indice >= 0) this.lugares[id] = l;
      else delete this.lugares[id];
    }
  }

  /** Dos iguales y no se sabe cuál es: se prueba una por una. null si no hay ninguna para probar. */
  private async identificar(id: string, enlace: EnlaceImpresora): Promise<boolean | null> {
    const candidatas = await candidatasLibres(enlace);
    if (!candidatas.length) return null;
    this.identificando = true;
    let error: unknown = null;
    try {
      for (const abrir of candidatas) {
        try {
          const c = await abrir(() => this.caer(id));
          if (!(await this.esEsta(id, c))) continue;
          await this.tomar(id, c);
          // Con esta ubicada, la otra igual queda por descarte.
          for (const i of this.caidas()) await this.reconectar(i.id).catch(() => false);
          return true;
        } catch (e) {
          error = e;
        }
      }
    } finally {
      this.identificando = false;
    }
    if (error) throw error;
    return false;
  }

  /** Reconecta sin preguntar. false si hay que elegirla de nuevo. */
  async reconectar(id: string): Promise<boolean> {
    const enlace = this.enlaces()[id];
    if (!enlace) return false;
    if (enlace.tipo !== "sistema") {
      const iguales = this.activas().filter((i) => {
        const e = this.enlaces()[i.id];
        return e?.tipo === enlace.tipo && e.clave === enlace.clave;
      }).length;
      const c = await reabrirImpresora(enlace, () => this.caer(id), iguales, this.lugares[id]);
      if (!c) return false;
      this.conexiones.set(id, c);
      await this.anotarLugares();
    }
    this.marcar(id, true);
    return true;
  }

  /** Botón «Conectar» del aviso: primero sola; si hay dos iguales, pregunta cuál es; si no, abre la lista. */
  async volverAConectar(id: string): Promise<void> {
    try {
      const enlace = this.enlaces()[id];
      if (!enlace || this.identificando) return;
      const ok = (await this.reconectar(id)) || ((await this.identificar(id, enlace)) ?? (await this.conectar(id, enlace.tipo)));
      if (ok) this.avisos.exito(`${this.nombre(id)} conectada`);
      else this.avisos.error(`${this.nombre(id)} sigue sin conectar`, "Revisa que esté encendida y vuelve a intentar.");
    } catch (e) {
      this.avisos.error("No se pudo conectar", e instanceof Error ? e.message : undefined);
    }
  }

  async desconectar(id: string): Promise<void> {
    await this.soltar(id);
    this.enlaces.update(({ [id]: _, ...resto }) => resto);
    this.guardarEnlaces();
  }

  async probar(i: Impresora): Promise<void> {
    await this.enviar(
      i.id,
      [
        { tipo: "texto", texto: i.nombre, centro: true, negrita: true, grande: true },
        { tipo: "raya" },
        { tipo: "texto", texto: "Prueba de impresión. Si lees bien esto, la impresora está lista:" },
        { tipo: "texto", texto: "Ñandú, corazón, ¿mañana? ¡Sí!" },
        { tipo: "columnas", izquierda: "1× Ramo de rosas", derecha: "S/ 89.00" },
        { tipo: "raya" },
      ],
      { ...i, copias: 1 },
    );
  }

  private async soltar(id: string): Promise<void> {
    const c = this.conexiones.get(id);
    this.caer(id);
    // Si la sueltan a propósito, su lugar anterior ya no es de fiar.
    delete this.lugares[id];
    await c?.cerrar();
  }

  private caer(id: string): void {
    this.conexiones.delete(id);
    this.marcar(id, false);
  }

  private marcar(id: string, si: boolean): void {
    this.conectadas.update((s) => {
      const n = new Set(s);
      if (si) n.add(id);
      else n.delete(id);
      return n;
    });
  }

  private enlazar(id: string, e: EnlaceImpresora): void {
    this.enlaces.update((m) => ({ ...m, [id]: e }));
    this.guardarEnlaces();
  }

  private guardarEnlaces(): void {
    try {
      localStorage.setItem(CLAVE, JSON.stringify(this.enlaces()));
    } catch {
      /* sin almacenamiento: vale solo para esta sesión */
    }
  }

  private nombre(id: string): string {
    return this.impresoras().find((i) => i.id === id)?.nombre ?? "la impresora";
  }

  /** «Rosa · Windows»: para saber desde la pantalla qué equipo la tiene. */
  private equipo(): string {
    const ua = navigator.userAgent;
    const so = /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : "otro equipo";
    return `${this.auth.user()?.nombre ?? ""} · ${so}`.slice(0, 80);
  }

  // --- API ---

  async cargar(): Promise<Impresora[]> {
    const lista = await firstValueFrom(this.http.get<Impresora[]>(this.url));
    this.impresoras.set(lista);
    return lista;
  }

  crear(d: ImpresoraInput): Promise<unknown> {
    return firstValueFrom(this.http.post(this.url, d));
  }

  cambiar(id: string, d: ImpresoraCambios): Promise<unknown> {
    return firstValueFrom(this.http.patch(`${this.url}/${id}`, d));
  }

  recientes(): Promise<TrabajoReciente[]> {
    return firstValueFrom(this.http.get<TrabajoReciente[]>(`${this.url}/trabajos`));
  }

  reintentar(id: string): Promise<unknown> {
    return firstValueFrom(this.http.post(`${this.url}/trabajos/${id}/reintentar`, {}));
  }

  /** Manda un pedido a una impresora, aunque esté conectada a otro equipo. */
  async mandar(pedidoId: string, impresoraId: string): Promise<void> {
    await firstValueFrom(this.http.post(`${environment.apiUrl}/pedidos/${pedidoId}/imprimir`, { impresoraIds: [impresoraId] }));
    void this.trabajar();
  }
}

function leerEnlaces(): Record<string, EnlaceImpresora> {
  try {
    return JSON.parse(localStorage.getItem(CLAVE) ?? "{}") as Record<string, EnlaceImpresora>;
  } catch {
    return {};
  }
}

/**
 * El orden de los puertos solo vale mientras el navegador siga abierto. Por eso
 * se guarda al salir de la página y se usa solo si la nueva empezó enseguida
 * (recargar): si se cerró el navegador, hay que identificarlas otra vez.
 */
function leerLugares(): Record<string, LugarPuerto> {
  try {
    const g = JSON.parse(sessionStorage.getItem(CLAVE_LUGARES) ?? "null") as { salida: number; lugares: Record<string, LugarPuerto> } | null;
    sessionStorage.removeItem(CLAVE_LUGARES);
    const inicio = Date.now() - performance.now();
    return g && inicio - g.salida < 1_000 ? g.lugares : {};
  } catch {
    return {};
  }
}

function guardarLugares(lugares: Record<string, LugarPuerto>): void {
  try {
    sessionStorage.setItem(CLAVE_LUGARES, JSON.stringify({ salida: Date.now(), lugares }));
  } catch {
    /* sin almacenamiento: al recargar se pregunta cuál es cuál */
  }
}

/** El ticket como texto, para la impresora predeterminada del equipo. */
function htmlTexto(lineas: LineaTicket[], ancho: AnchoPapel): string {
  const t = ticketEnTexto(lineas, { ancho })
    .join("\n")
    .replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Ticket</title><style>@page{size:${ancho}mm auto;margin:0}body{margin:0;padding:3mm}pre{font:700 ${ancho === 80 ? 9.5 : 9}px/1.35 "Courier New",monospace;margin:0}img{display:block;width:${LOGO_ANCHO_MM}mm;height:${LOGO_ALTO_MM}mm;margin:0 auto 2.5mm}</style></head><body><img src="${LOGO_TICKET}" alt="Mouregal"><pre>${t}</pre></body></html>`;
}

/**
 * Reloj en un Worker: Chrome frena los temporizadores de una pestaña minimizada
 * (hasta 1 por minuto), y la impresora tiene que seguir sacando comandas.
 */
function cadaTanto(ms: number, fn: () => void): void {
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(()=>postMessage(0),${ms})`], { type: "text/javascript" }));
    const w = new Worker(url);
    w.onmessage = fn;
    w.onerror = () => {
      w.terminate();
      setInterval(fn, ms);
    };
  } catch {
    setInterval(fn, ms);
  }
}
