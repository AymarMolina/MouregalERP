import { descargarExcel, titulo, type FilaExcel, type FormatoColumna, type MetaReporte } from "./excel";
import { computed, signal } from "@angular/core";

export interface OpcionesTabla<T> {
  /** Identificador estable de cada fila (para la selección). */
  id: (fila: T) => string;
  /** Filas por página. */
  porPagina?: number;
  /** Columnas para "Exportar a Excel" (clave = encabezado de la columna). */
  csv?: (fila: T) => Record<string, string | number | null | undefined>;
  /** Nombre del archivo Excel, sin extensión ni fecha. */
  nombreCsv?: string;
  /** Título del documento (Excel / PDF); por defecto sale de `nombreCsv`. */
  titulo?: string;
  /** Columnas que se suman en la fila de totales del Excel y del PDF. */
  totales?: string[];
  /** Formato de columnas que el nombre no deja deducir (ej. un saldo en unidades). */
  formatos?: Record<string, FormatoColumna>;
  /**
   * Texto en el que busca el buscador de la tabla. Si no se da, busca en las
   * columnas de `csv` (lo mismo que se exporta). Sin ninguna de las dos, la
   * tabla no muestra buscador.
   */
  buscar?: (fila: T) => readonly (string | number | null | undefined)[];
  /** Texto de ayuda del buscador (ej. "Buscar producto"). */
  placeholderBusqueda?: string;
}

/** Minúsculas y sin tildes, para que "jardin" encuentre "Jardín". */
export function normalizarBusqueda(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** Palabras de una búsqueda, ya normalizadas. */
export function palabrasDeBusqueda(texto: string): string[] {
  return normalizarBusqueda(texto).split(/\s+/).filter(Boolean);
}

/** true si todas las palabras de la búsqueda aparecen en alguno de los campos (búsqueda vacía: siempre). */
export function coincideBusqueda(busqueda: string, ...campos: (string | number | null | undefined)[]): boolean {
  const palabras = palabrasDeBusqueda(busqueda);
  if (!palabras.length) return true;
  const texto = normalizarBusqueda(campos.filter((c) => c !== null && c !== undefined).join(" "));
  return palabras.every((p) => texto.includes(p));
}

/**
 * Estado de una tabla de datos: paginación y selección múltiple.
 * La fuente es una señal (o función que lee señales), así que la tabla se
 * recalcula sola al filtrar o al recargar. La selección sobrevive al cambio
 * de página y se limpia de ids que ya no existen en la fuente.
 */
export class Tabla<T> {
  readonly porPagina: number;
  readonly pagina = signal(1);
  /** Lo que se escribió en el buscador. */
  readonly busqueda = signal("");
  private readonly marcados = signal<ReadonlySet<string>>(new Set());

  constructor(
    private readonly fuente: () => readonly T[],
    private readonly opciones: OpcionesTabla<T>,
  ) {
    this.porPagina = opciones.porPagina ?? 10;
  }

  /** Filas de la fuente que coinciden con la búsqueda (todas las palabras, en cualquier columna). */
  readonly filtradas = computed(() => {
    const palabras = palabrasDeBusqueda(this.busqueda());
    const fuente = this.fuente();
    const texto = this.textoBuscable;
    if (!palabras.length || !texto) return fuente;
    return fuente.filter((f) => {
      const t = texto(f);
      return palabras.every((p) => t.includes(p));
    });
  });

  /** Total sin buscar, para "3 de 124". */
  readonly totalSinBuscar = computed(() => this.fuente().length);
  readonly total = computed(() => this.filtradas().length);
  readonly paginas = computed(() => Math.max(1, Math.ceil(this.total() / this.porPagina)));
  /** Página actual acotada (si un filtro reduce las filas, no queda en una página vacía). */
  readonly paginaActual = computed(() => Math.min(this.pagina(), this.paginas()));

  readonly filas = computed(() => {
    const inicio = (this.paginaActual() - 1) * this.porPagina;
    return this.filtradas().slice(inicio, inicio + this.porPagina);
  });

  /** Ids seleccionados que siguen existiendo en la fuente. */
  readonly seleccionados = computed(() => {
    const marcados = this.marcados();
    if (marcados.size === 0) return [] as T[];
    return this.fuente().filter((f) => marcados.has(this.opciones.id(f)));
  });
  readonly cantidadSeleccionada = computed(() => this.seleccionados().length);

  /** Estado del checkbox de la cabecera, sobre las filas de la página visible. */
  readonly todosMarcados = computed(() => {
    const filas = this.filas();
    const marcados = this.marcados();
    return filas.length > 0 && filas.every((f) => marcados.has(this.opciones.id(f)));
  });
  readonly algunosMarcados = computed(() => {
    const marcados = this.marcados();
    return !this.todosMarcados() && this.filas().some((f) => marcados.has(this.opciones.id(f)));
  });

  /** Hay buscador si la tabla sabe en qué texto buscar. */
  get buscable(): boolean {
    return !!this.textoBuscable;
  }

  get placeholderBusqueda(): string {
    return this.opciones.placeholderBusqueda ?? "Buscar en la tabla";
  }

  /** Cambia la búsqueda y vuelve a la página 1. */
  buscar(texto: string): void {
    this.busqueda.set(texto);
    this.pagina.set(1);
  }

  private get textoBuscable(): ((fila: T) => string) | null {
    const { buscar, csv } = this.opciones;
    const columnas = buscar ?? (csv ? (f: T) => Object.values(csv(f)) : null);
    if (!columnas) return null;
    return (f: T) => normalizarBusqueda(columnas(f).filter((v) => v !== null && v !== undefined).join(" "));
  }

  get exportable(): boolean {
    return !!this.opciones.csv;
  }

  marcado(fila: T): boolean {
    return this.marcados().has(this.opciones.id(fila));
  }

  alternar(fila: T): void {
    const id = this.opciones.id(fila);
    const nuevo = new Set(this.marcados());
    if (nuevo.has(id)) nuevo.delete(id);
    else nuevo.add(id);
    this.marcados.set(nuevo);
  }

  alternarPagina(): void {
    const nuevo = new Set(this.marcados());
    const ids = this.filas().map((f) => this.opciones.id(f));
    if (this.todosMarcados()) ids.forEach((id) => nuevo.delete(id));
    else ids.forEach((id) => nuevo.add(id));
    this.marcados.set(nuevo);
  }

  limpiar(): void {
    this.marcados.set(new Set());
  }

  anterior(): void {
    this.pagina.set(Math.max(1, this.paginaActual() - 1));
  }

  siguiente(): void {
    this.pagina.set(Math.min(this.paginas(), this.paginaActual() + 1));
  }

  /** Descarga a Excel las filas seleccionadas o, si no hay selección, todas las filtradas (incluida la búsqueda). */
  exportarExcel(meta: MetaReporte = {}): void {
    void descargarExcel(this.opciones.nombreCsv ?? "export", this.filasExportables(), { ...this.meta, ...meta });
  }

  /** Título del documento: el configurado o el del nombre del archivo. */
  get tituloDocumento(): string {
    return this.opciones.titulo ?? titulo(this.opciones.nombreCsv ?? "Reporte");
  }

  /** Título, totales y formatos configurados para esta tabla. */
  get meta(): MetaReporte {
    const { titulo, totales, formatos } = this.opciones;
    return { titulo, totales, formatos };
  }

  /** Lo que se exporta (selección o todo lo filtrado), ya mapeado a columnas. Lo usa la vista previa. */
  filasExportables(): FilaExcel[] {
    const mapear = this.opciones.csv;
    if (!mapear) return [];
    return (this.cantidadSeleccionada() ? this.seleccionados() : this.filtradas()).map(mapear);
  }
}
