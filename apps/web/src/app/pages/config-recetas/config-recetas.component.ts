import { revisarFormulario } from "../../core/formularios/faltantes";
import { AvisosService } from "../../core/avisos/avisos.service";
import { Component, HostListener, OnInit, computed, inject, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { IconComponent } from "../../shared/icon/icon.component";
import { RowMenuComponent } from "../../shared/tabla/row-menu.component";
import { Tabla } from "../../shared/tabla/tabla";
import { TABLA_CONTROLES } from "../../shared/tabla/tabla-controles.component";
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule, Validators } from "@angular/forms";
import type { RecetaLineaInput, RolRecetaLinea, Talla } from "@erp/shared";
import { ROL_RECETA_LINEA, TALLA, esUnidadEntera } from "@erp/shared";
import { AuthService } from "../../core/auth/auth.service";
import type { Insumo, Producto, RecetaLinea } from "../../core/catalogo/catalogo.types";
import { InsumosService } from "../../core/catalogo/insumos.service";
import { ProductosService } from "../../core/catalogo/productos.service";
import { soles } from "../../core/util/formato";
import { FotoProductoComponent } from "./foto-producto.component";

type Pestana = "datos" | "receta" | "flores";

@Component({
  selector: "app-config-recetas",
  imports: [ReactiveFormsModule, IconComponent, RowMenuComponent, FotoProductoComponent, ...TABLA_CONTROLES],
  templateUrl: "./config-recetas.component.html",
})
export class ConfigRecetasComponent implements OnInit {
  private readonly productosService = inject(ProductosService);
  private readonly avisosForm = inject(AvisosService);
  private readonly insumosService = inject(InsumosService);
  private readonly auth = inject(AuthService);
  private readonly fb = inject(FormBuilder);

  readonly tallas: Talla[] = [...TALLA];
  readonly roles: RolRecetaLinea[] = [...ROL_RECETA_LINEA];
  readonly esAdmin = computed(() => this.auth.user()?.rol === "admin");

  readonly productos = signal<Producto[]>([]);
  readonly tabla = new Tabla(() => this.productos(), {
    id: (p) => p.id,
    porPagina: 10,
    nombreCsv: "productos",
    placeholderBusqueda: "Buscar producto",
    titulo: "Productos y precios",
    formatos: { margenS: "cantidad", margenM: "cantidad", margenL: "cantidad" },
    csv: (p) => ({
      producto: p.nombre,
      precioS: this.tallaDe(p, "S")?.precioBase,
      margenS: this.tallaDe(p, "S")?.margen,
      precioM: this.tallaDe(p, "M")?.precioBase,
      margenM: this.tallaDe(p, "M")?.margen,
      precioL: this.tallaDe(p, "L")?.precioBase,
      margenL: this.tallaDe(p, "L")?.margen,
    }),
  });
  readonly insumos = signal<Insumo[]>([]);

  /** Unidad del insumo de una línea de receta (tallo, g, hoja, m, und). */
  unidadDe(insumoId: string): string {
    return this.insumos().find((i) => i.id === insumoId)?.unidadBase ?? "";
  }

  /** Tallos, hojas y unidades se cargan enteros; gramos y metros admiten decimales. */
  pasoDe(insumoId: string): number {
    return esUnidadEntera(this.unidadDe(insumoId)) ? 1 : 0.001;
  }
  readonly loading = signal(true);
  readonly mostrarFormNuevo = signal(false);

  readonly seleccionado = signal<Producto | null>(null);
  readonly tallaActiva = signal<Talla>("S");
  /** Pestaña del modal "Editar producto". */
  readonly pestana = signal<Pestana>("datos");
  readonly soles = soles;
  readonly guardandoReceta = signal(false);
  readonly recetaMensaje = signal<string | null>(null);
  readonly floresPermitidas = signal<Set<string>>(new Set());

  readonly nuevoForm = this.fb.nonNullable.group({
    nombre: ["", Validators.required],
    slug: ["", Validators.required],
    descripcion: [""],
    florPrincipalId: ["", Validators.required],
    usaPapel: [true],
    papelDefaultId: [""],
    precioS: [0, [Validators.required, Validators.min(0)]],
    precioM: [0, [Validators.required, Validators.min(0)]],
    precioL: [0, [Validators.required, Validators.min(0)]],
  });

  readonly detalleForm = this.fb.nonNullable.group({
    nombre: ["", Validators.required],
    descripcion: [""],
    florPrincipalId: ["", Validators.required],
    usaPapel: [true],
    papelDefaultId: [""],
    precioS: [0, [Validators.required, Validators.min(0)]],
    precioM: [0, [Validators.required, Validators.min(0)]],
    precioL: [0, [Validators.required, Validators.min(0)]],
  });

  readonly recetaForm: FormGroup<{ lineas: FormArray<FormGroup> }> = this.fb.group({
    lineas: this.fb.array<FormGroup>([]),
  });

  get lineas(): FormArray<FormGroup> {
    return this.recetaForm.get("lineas") as FormArray<FormGroup>;
  }

  /** true cuando el admin escribió el slug a mano: desde ahí el nombre ya no lo pisa. */
  readonly slugManual = signal(false);

  constructor() {
    // El slug se sugiere desde el nombre mientras no lo hayan editado a mano.
    this.nuevoForm.controls.nombre.valueChanges.pipe(takeUntilDestroyed()).subscribe((nombre) => {
      if (!this.slugManual()) this.nuevoForm.controls.slug.setValue(this.sugerirSlug(nombre));
    });
  }

  /** "Ramo Clásico de Rosas" → "ramo-clasico-de-rosas"; si ya existe, agrega -2, -3… */
  sugerirSlug(nombre: string): string {
    const base = nombre
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/ñ/g, "n")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (!base) return "";
    const usados = new Set(this.productos().map((p) => p.slug));
    let slug = base;
    for (let n = 2; usados.has(slug); n++) slug = `${base}-${n}`;
    return slug;
  }

  editarSlug(valor: string): void {
    // Si lo dejan vacío, vuelve a sugerirse desde el nombre.
    this.slugManual.set(valor.trim() !== "");
    if (!valor.trim()) this.nuevoForm.controls.slug.setValue(this.sugerirSlug(this.nuevoForm.controls.nombre.value));
  }

  async ngOnInit(): Promise<void> {
    this.loading.set(true);
    await this.cargarProductos();
    this.insumos.set(await this.insumosService.list());
    this.loading.set(false);
  }

  private async cargarProductos(): Promise<void> {
    const productos = await this.productosService.list();
    this.productos.set(productos.filter((p) => p.activo));
  }

  async desactivar(id: string): Promise<void> {
    await this.productosService.remove(id);
    if (this.seleccionado()?.id === id) this.cerrarDetalle();
    await this.cargarProductos();
  }

  insumosFlor(): Insumo[] {
    return this.insumos().filter((i) => i.esFlor);
  }

  insumosPapel(): Insumo[] {
    return this.insumos().filter((i) => i.categoria === "papel");
  }

  nombreInsumo(id: string): string {
    return this.insumos().find((i) => i.id === id)?.nombre ?? "—";
  }

  tallaDe(producto: Producto, talla: Talla) {
    return producto.tallas.find((t) => t.talla === talla);
  }

  async crearProducto(): Promise<void> {
    if (!revisarFormulario(this.nuevoForm, this.avisosForm)) return;
    const v = this.nuevoForm.getRawValue();
    await this.productosService.create({
      nombre: v.nombre,
      slug: v.slug,
      descripcion: v.descripcion || undefined,
      florPrincipalId: v.florPrincipalId,
      usaPapel: v.usaPapel,
      papelDefaultId: v.papelDefaultId || null,
      // Una talla en 0 no se crea (p. ej. un ramo que solo se vende en una talla).
      tallas: (
        [
          { talla: "S", precioBase: v.precioS },
          { talla: "M", precioBase: v.precioM },
          { talla: "L", precioBase: v.precioL },
        ] as const
      ).filter((t) => t.precioBase > 0),
    });
    this.nuevoForm.reset({ usaPapel: true, precioS: 0, precioM: 0, precioL: 0 });
    this.slugManual.set(false);
    this.mostrarFormNuevo.set(false);
    await this.cargarProductos();
  }

  /** Abre el modal "Editar producto" en la pestaña de datos y en la primera talla que tenga el producto. */
  async seleccionar(producto: Producto): Promise<void> {
    this.lineas.clear();
    this.floresPermitidas.set(new Set());
    this.pestana.set("datos");
    this.recetaMensaje.set(null);
    this.seleccionado.set(producto);
    this.setDetalleForm(producto);
    const [actualizado, permitidas] = await Promise.all([
      this.productosService.get(producto.id),
      this.productosService.getFloresPermitidas(producto.id),
    ]);
    if (this.seleccionado()?.id !== producto.id) return;
    this.seleccionado.set(actualizado);
    this.setDetalleForm(actualizado);
    this.floresPermitidas.set(new Set(permitidas.map((p) => p.insumoId)));
    const primera = this.tallasDe(actualizado)[0]?.talla;
    if (primera) await this.cambiarTalla(primera);
  }

  cerrarDetalle(): void {
    this.seleccionado.set(null);
  }

  fondoDetalle(e: MouseEvent): void {
    if (e.target === e.currentTarget) this.cerrarDetalle();
  }

  /** Esc cierra el modal de edición, salvo que el de la foto esté abierto encima (ese se cierra primero). */
  @HostListener("document:keydown.escape")
  escape(): void {
    if (!this.fotoDe() && this.seleccionado()) this.cerrarDetalle();
  }

  /** Tallas activas del producto, en orden S, M, L. */
  tallasDe(producto: Producto) {
    return this.tallas
      .map((t) => producto.tallas.find((pt) => pt.talla === t && pt.activo))
      .filter((t): t is NonNullable<typeof t> => !!t);
  }

  resumenTallas(producto: Producto): string {
    const tallas = this.tallasDe(producto);
    if (!tallas.length) return "Sin tallas con precio";
    return tallas.map((t) => `Talla ${t.talla} ${soles(t.precioBase)}`).join(" · ");
  }

  private setDetalleForm(p: Producto): void {
    const porTalla = (talla: Talla): number => Number(p.tallas.find((t) => t.talla === talla)?.precioBase ?? 0);
    this.detalleForm.setValue({
      nombre: p.nombre,
      descripcion: p.descripcion ?? "",
      florPrincipalId: p.florPrincipalId,
      usaPapel: p.usaPapel,
      papelDefaultId: p.papelDefaultId ?? "",
      precioS: porTalla("S"),
      precioM: porTalla("M"),
      precioL: porTalla("L"),
    });
  }

  /** Producto cuya foto se está editando en el modal (null: cerrado). */
  readonly fotoDe = signal<Producto | null>(null);

  abrirFoto(producto: Producto): void {
    if (this.esAdmin()) this.fotoDe.set(producto);
  }

  fotoGuardada(imagenUrl: string | null): void {
    const producto = this.fotoDe();
    this.fotoDe.set(null);
    if (producto) this.actualizarImagen(producto.id, imagenUrl);
  }

  private actualizarImagen(id: string, imagenUrl: string | null): void {
    this.seleccionado.update((p) => (p && p.id === id ? { ...p, imagenUrl } : p));
    this.productos.update((ps) => ps.map((p) => (p.id === id ? { ...p, imagenUrl } : p)));
  }

  async guardarDetalle(): Promise<void> {
    const producto = this.seleccionado();
    if (!producto) return;
    if (!revisarFormulario(this.detalleForm, this.avisosForm)) return;
    const v = this.detalleForm.getRawValue();
    const actualizado = await this.productosService.update(producto.id, {
      nombre: v.nombre,
      descripcion: v.descripcion || undefined,
      florPrincipalId: v.florPrincipalId,
      usaPapel: v.usaPapel,
      papelDefaultId: v.papelDefaultId || null,
      // Solo las tallas que el producto ya tiene o que ahora llevan precio:
      // un producto de una sola talla no debe ganar S o L a S/ 0.
      tallas: (
        [
          { talla: "S", precioBase: v.precioS },
          { talla: "M", precioBase: v.precioM },
          { talla: "L", precioBase: v.precioL },
        ] as const
      ).filter((t) => t.precioBase > 0 || producto.tallas.some((pt) => pt.talla === t.talla)),
    });
    this.seleccionado.set(actualizado);
    this.avisosForm.exito(`"${actualizado.nombre}" actualizado`);
    await this.cargarProductos();
  }

  async cambiarTalla(talla: Talla): Promise<void> {
    this.tallaActiva.set(talla);
    const producto = this.seleccionado();
    if (!producto) return;
    const lineas = await this.productosService.getReceta(producto.id, talla);
    // Si mientras cargaba se cambió de producto o de talla, no pisar lo nuevo.
    if (this.seleccionado()?.id !== producto.id || this.tallaActiva() !== talla) return;
    this.cargarLineasEnForm(lineas);
  }

  private cargarLineasEnForm(lineas: RecetaLinea[]): void {
    this.lineas.clear();
    for (const l of lineas) {
      this.lineas.push(
        this.fb.group({
          insumoId: [l.insumoId, Validators.required],
          cantidad: [Number(l.cantidad), [Validators.required, Validators.min(0)]],
          rol: [l.rol as RolRecetaLinea, Validators.required],
        }),
      );
    }
  }

  agregarLinea(): void {
    this.lineas.push(
      this.fb.group({
        insumoId: ["", Validators.required],
        cantidad: [0, [Validators.required, Validators.min(0)]],
        rol: ["otro" as RolRecetaLinea, Validators.required],
      }),
    );
  }

  quitarLinea(index: number): void {
    this.lineas.removeAt(index);
  }

  async guardarReceta(): Promise<void> {
    const producto = this.seleccionado();
    if (!producto) return;
    if (!revisarFormulario(this.recetaForm, this.avisosForm)) return;
    this.guardandoReceta.set(true);
    try {
      await this.productosService.replaceReceta(
        producto.id,
        this.tallaActiva(),
        this.lineas.getRawValue() as RecetaLineaInput[],
      );
      const actualizado = await this.productosService.get(producto.id);
      this.seleccionado.set(actualizado);
      await this.cargarProductos();
      this.recetaMensaje.set("Receta guardada.");
      setTimeout(() => this.recetaMensaje.set(null), 3000);
    } finally {
      this.guardandoReceta.set(false);
    }
  }

  async copiarA(destino: Talla): Promise<void> {
    const producto = this.seleccionado();
    if (!producto) return;
    const actualizado = await this.productosService.copiarReceta(producto.id, this.tallaActiva(), [destino]);
    this.seleccionado.set(actualizado);
    await this.cargarProductos();
    if (this.tallaActiva() === destino) await this.cambiarTalla(destino);
  }

  toggleFlorPermitida(insumoId: string): void {
    const actual = new Set(this.floresPermitidas());
    if (actual.has(insumoId)) actual.delete(insumoId);
    else actual.add(insumoId);
    this.floresPermitidas.set(actual);
  }

  async guardarFloresPermitidas(): Promise<void> {
    const producto = this.seleccionado();
    if (!producto) return;
    await this.productosService.replaceFloresPermitidas(producto.id, [...this.floresPermitidas()]);
    this.avisosForm.exito(`Flores permitidas de "${producto.nombre}" guardadas`);
  }
}
