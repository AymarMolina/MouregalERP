import { DatePipe } from "@angular/common";
import { Component, HostListener, OnInit, computed, inject, signal } from "@angular/core";
import {
  CATEGORIAS_ALMACEN,
  DETALLE_DOCUMENTO,
  DOCUMENTO_IMPRESORA,
  ETIQUETA_CATEGORIA_INSUMO,
  ETIQUETA_DOCUMENTO,
  INSUMO_CATEGORIA,
  type AnchoPapel,
  type DocumentoImpresora,
  type InsumoCategoria,
} from "@erp/shared";
import { AuthService } from "../../core/auth/auth.service";
import { AvisosService } from "../../core/avisos/avisos.service";
import { DialogoService } from "../../core/dialogo/dialogo.service";
import { mensajeError } from "../../core/http/errores";
import { hayBluetoothBle, hayBluetoothPc, type TipoConexion } from "../../core/impresion/conexion-impresora";
import { ImpresionService, type Impresora, type TrabajoReciente } from "../../core/impresion/impresion.service";
import { usarPolling } from "../../core/util/polling";
import { IconComponent } from "../../shared/icon/icon.component";
import { RowMenuComponent } from "../../shared/tabla/row-menu.component";
import { Tabla } from "../../shared/tabla/tabla";
import { TABLA_CONTROLES } from "../../shared/tabla/tabla-controles.component";

interface Formulario {
  /** null: impresora nueva. */
  id: string | null;
  nombre: string;
  documentos: DocumentoImpresora[];
  categorias: InsumoCategoria[];
  ancho: AnchoPapel;
  copias: number;
  automatica: boolean;
  sinTildes: boolean;
}

/** Lo que saca cada área si se registra con su nombre. Sin impresora en Almacén, su lista sale en Producción. */
const PROPUESTAS: Record<string, DocumentoImpresora[]> = {
  Producción: ["comanda", "almacen"],
  Recepción: ["despacho"],
};

const ETIQUETA_ESTADO: Record<TrabajoReciente["estado"], string> = { pendiente: "En espera", tomado: "Imprimiendo", impreso: "Impreso", error: "No salió" };

/**
 * Impresoras de la tienda: el admin las registra con su nombre y cada equipo
 * conecta la suya. Desde ahí la comanda de cada venta nueva sale sola.
 */
@Component({
  selector: "app-impresoras",
  imports: [DatePipe, IconComponent, RowMenuComponent, ...TABLA_CONTROLES],
  templateUrl: "./impresoras.component.html",
})
export class ImpresorasComponent implements OnInit {
  readonly api = inject(ImpresionService);
  private readonly avisos = inject(AvisosService);
  private readonly dialogo = inject(DialogoService);
  private readonly auth = inject(AuthService);

  readonly etiquetaDocumento = ETIQUETA_DOCUMENTO;
  readonly detalleDocumento = DETALLE_DOCUMENTO;
  readonly documentos = DOCUMENTO_IMPRESORA;
  readonly categorias = INSUMO_CATEGORIA;
  readonly etiquetaCategoria = ETIQUETA_CATEGORIA_INSUMO;
  readonly etiquetaEstado = ETIQUETA_ESTADO;
  readonly esAdmin = computed(() => this.auth.user()?.rol === "admin");
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly form = signal<Formulario | null>(null);
  readonly errorForm = signal<string | null>(null);
  readonly guardando = signal(false);
  readonly conectando = signal<Impresora | null>(null);
  readonly errorConexion = signal<string | null>(null);
  readonly ocupado = signal(false);
  readonly inactivas = computed(() => this.api.impresoras().filter((i) => !i.activo));
  /** Nombres propuestos que aún no se usan. */
  readonly sugeridas = computed(() =>
    Object.keys(PROPUESTAS).filter((n) => !this.api.impresoras().some((i) => i.nombre.toLowerCase() === n.toLowerCase())),
  );

  readonly opciones: { tipo: TipoConexion; titulo: string; texto: string; disponible: boolean; falta: string }[] = [
    {
      tipo: "serial",
      titulo: "Bluetooth en computadora",
      texto: "Primero empareja la impresora en el Bluetooth de Windows; después elígela en la lista. También sirve para algunas con cable USB.",
      disponible: hayBluetoothPc(),
      falta: "Necesita Chrome o Edge en una computadora.",
    },
    {
      tipo: "ble",
      titulo: "Bluetooth en tablet o celular Android",
      texto: "Solo para impresoras con Bluetooth de bajo consumo (BLE). Enciéndela y elígela en la lista.",
      disponible: hayBluetoothBle(),
      falta: "Necesita Chrome en Android o en computadora. No funciona en iPhone ni iPad.",
    },
    {
      tipo: "sistema",
      titulo: "Impresora predeterminada de este equipo",
      texto: "Para una impresora ya instalada en Windows. Solo una por equipo. El navegador pregunta antes de imprimir, salvo que Chrome se abra en modo de impresión directa.",
      disponible: true,
      falta: "",
    },
  ];

  readonly trabajos = signal<TrabajoReciente[]>([]);
  readonly tabla = new Tabla<TrabajoReciente>(this.trabajos, {
    id: (t) => t.id,
    nombreCsv: "impresiones",
    titulo: "Últimas impresiones",
    placeholderBusqueda: "Pedido o impresora",
    csv: (t) => ({
      Hora: new Date(t.createdAt).toLocaleString("es-PE", { timeZone: "America/Lima", dateStyle: "short", timeStyle: "short" }),
      Pedido: t.codigo,
      Impresora: t.impresora,
      Papel: ETIQUETA_DOCUMENTO[t.documento],
      Estado: ETIQUETA_ESTADO[t.estado],
      Detalle: t.error ?? "",
    }),
  });

  constructor() {
    usarPolling(() => this.cargar(), 10_000);
  }

  ngOnInit(): Promise<void> {
    return this.cargar();
  }

  async cargar(): Promise<void> {
    try {
      const [, t] = await Promise.all([this.api.cargar(), this.api.recientes()]);
      this.trabajos.set(t);
      this.error.set(null);
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudieron cargar las impresoras."));
    } finally {
      this.cargando.set(false);
    }
  }

  aqui(i: Impresora): boolean {
    return this.api.conectadas().has(i.id);
  }

  estado(i: Impresora): { texto: string; clase: string } {
    if (this.aqui(i)) return { texto: "Conectada a este equipo", clase: "badge-success" };
    if (this.api.enlaces()[i.id]) return { texto: "Desconectada de este equipo", clase: "badge-warn" };
    if (i.enLinea) return { texto: `Conectada en ${i.equipo ?? "otro equipo"}`, clase: "badge-success" };
    return { texto: "Sin conectar", clase: "badge-neutral" };
  }

  // --- Registro (admin) ---

  nueva(nombre = ""): void {
    this.errorForm.set(null);
    this.form.set({ id: null, nombre, documentos: PROPUESTAS[nombre] ?? ["comanda"], categorias: CATEGORIAS_ALMACEN, ancho: 80, copias: 1, automatica: true, sinTildes: false });
  }

  editar(i: Impresora): void {
    this.errorForm.set(null);
    this.form.set({ id: i.id, nombre: i.nombre, documentos: i.documentos, categorias: i.categorias, ancho: i.ancho, copias: i.copias, automatica: i.automatica, sinTildes: i.sinTildes });
  }

  poner(cambio: Partial<Formulario>): void {
    this.form.update((f) => (f ? { ...f, ...cambio } : f));
  }

  marcarDocumento(d: DocumentoImpresora, si: boolean): void {
    this.form.update((f) => (f ? { ...f, documentos: DOCUMENTO_IMPRESORA.filter((x) => (x === d ? si : f.documentos.includes(x))) } : f));
  }

  marcarCategoria(c: InsumoCategoria, si: boolean): void {
    this.form.update((f) => (f ? { ...f, categorias: INSUMO_CATEGORIA.filter((x) => (x === c ? si : f.categorias.includes(x))) } : f));
  }

  papeles(i: Impresora): string {
    return i.documentos.map((d) => ETIQUETA_DOCUMENTO[d]).join(" + ");
  }

  /** Papeles que ninguna impresora activa saca sola. */
  readonly sinImpresora = computed(() => {
    const con = new Set(this.api.activas().filter((i) => i.automatica).flatMap((i) => i.documentos));
    return (["comanda", "almacen", "despacho"] as const).filter((d) => !con.has(d)).map((d) => ETIQUETA_DOCUMENTO[d]);
  });

  async guardar(): Promise<void> {
    const f = this.form();
    if (!f) return;
    if (f.nombre.trim().length < 2) {
      this.errorForm.set("Escribe el nombre de la impresora");
      return;
    }
    if (!f.documentos.length) {
      this.errorForm.set("Elige al menos un papel");
      return;
    }
    if (!f.categorias.length) {
      this.errorForm.set("Elige qué saca Almacén");
      return;
    }
    const { id, ...datos } = f;
    this.guardando.set(true);
    try {
      await (id ? this.api.cambiar(id, datos) : this.api.crear(datos));
      this.form.set(null);
      this.avisos.exito(id ? "Impresora actualizada" : `Impresora ${datos.nombre.trim()} registrada`, id ? undefined : "Ahora conéctala en el equipo donde está.");
      await this.cargar();
    } catch (err) {
      this.errorForm.set(mensajeError(err, "No se pudo guardar la impresora"));
    } finally {
      this.guardando.set(false);
    }
  }

  async activar(i: Impresora, activo: boolean): Promise<void> {
    if (!activo) {
      const si = await this.dialogo.confirmar({ titulo: `Desactivar ${i.nombre}`, detalle: "Dejará de imprimir en todos los equipos. Puedes activarla otra vez cuando quieras.", aceptar: "Desactivar" });
      if (!si) return;
    }
    try {
      await this.api.cambiar(i.id, { activo });
      this.avisos.exito(`${i.nombre} ${activo ? "activada" : "desactivada"}`);
      await this.cargar();
    } catch (err) {
      this.avisos.error("No se pudo cambiar la impresora", mensajeError(err, ""));
    }
  }

  // --- Conexión de este equipo ---

  abrirConexion(i: Impresora): void {
    this.errorConexion.set(null);
    this.conectando.set(i);
  }

  async conectar(tipo: TipoConexion): Promise<void> {
    const i = this.conectando();
    if (!i) return;
    // La predeterminada es una sola: dos ahí saldrían por la misma impresora.
    const otra = this.api.activas().find((x) => x.id !== i.id && this.api.enlaces()[x.id]?.tipo === "sistema");
    if (tipo === "sistema" && otra) {
      this.errorConexion.set(`La impresora predeterminada de este equipo ya es ${otra.nombre}. Desconéctala primero.`);
      return;
    }
    this.ocupado.set(true);
    this.errorConexion.set(null);
    try {
      if (!(await this.api.conectar(i.id, tipo))) return;
      this.conectando.set(null);
      this.avisos.exito(`${i.nombre} conectada a este equipo`, "Haz una impresión de prueba.");
    } catch (err) {
      this.errorConexion.set(err instanceof Error ? err.message : "No se pudo conectar");
    } finally {
      this.ocupado.set(false);
    }
  }

  async probar(i: Impresora): Promise<void> {
    this.ocupado.set(true);
    try {
      await this.api.probar(i);
      this.avisos.exito(`Prueba enviada a ${i.nombre}`);
    } catch (err) {
      this.avisos.error("No salió la prueba", err instanceof Error ? err.message : undefined);
    } finally {
      this.ocupado.set(false);
    }
  }

  async desconectar(i: Impresora): Promise<void> {
    await this.api.desconectar(i.id);
    this.avisos.exito(`${i.nombre} desconectada de este equipo`);
  }

  async reintentar(t: TrabajoReciente): Promise<void> {
    try {
      await this.api.reintentar(t.id);
      this.avisos.exito(`${t.codigo} vuelve a la cola de ${t.impresora}`);
      await this.cargar();
    } catch (err) {
      this.avisos.error("No se pudo reintentar", mensajeError(err, ""));
    }
  }

  @HostListener("document:keydown.escape")
  cerrarModales(): void {
    if (this.guardando() || this.ocupado()) return;
    this.form.set(null);
    this.conectando.set(null);
  }
}
