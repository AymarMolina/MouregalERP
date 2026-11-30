import { revisarFormulario } from "../../core/formularios/faltantes";
import { AvisosService } from "../../core/avisos/avisos.service";
import { Component, OnInit, computed, inject, signal } from "@angular/core";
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
import { mensajeError } from "../../core/http/errores";

/** Lado mayor de la foto de catálogo: nítida en las tarjetas y liviana (~80–150 KB). */
const LADO_MAX_CATALOGO = 1000;

/** Reduce la foto en el navegador (respeta la orientación EXIF). WebP si el navegador lo genera; si no, JPEG. */
async function comprimirFoto(archivo: File): Promise<Blob> {
  const bmp = await createImageBitmap(archivo, { imageOrientation: "from-image" });
  const escala = Math.min(1, LADO_MAX_CATALOGO / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * escala);
  canvas.height = Math.round(bmp.height * escala);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const aBlob = (tipo: string) =>
    new Promise<Blob | null>((ok) => canvas.toBlob(ok, tipo, 0.85));
  const webp = await aBlob("image/webp");
  if (webp?.type === "image/webp") return webp;
  const jpeg = await aBlob("image/jpeg");
  if (!jpeg) throw new Error("No se pudo procesar la foto");
  return jpeg;
}

@Component({
  selector: "app-config-recetas",
  imports: [ReactiveFormsModule, IconComponent, RowMenuComponent, ...TABLA_CONTROLES],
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

  async seleccionar(producto: Producto): Promise<void> {
    const actualizado = await this.productosService.get(producto.id);
    this.seleccionado.set(actualizado);
    this.setDetalleForm(actualizado);
    const permitidas = await this.productosService.getFloresPermitidas(actualizado.id);
    this.floresPermitidas.set(new Set(permitidas.map((p) => p.insumoId)));
    await this.cambiarTalla("S");
  }

  cerrarDetalle(): void {
    this.seleccionado.set(null);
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

  readonly subiendoImagen = signal(false);

  /** Sube o reemplaza la foto de catálogo del producto abierto. */
  async elegirImagen(evento: Event): Promise<void> {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0];
    entrada.value = "";
    const producto = this.seleccionado();
    if (!archivo || !producto) return;
    this.subiendoImagen.set(true);
    try {
      const imagenUrl = await this.productosService.subirImagen(producto.id, await comprimirFoto(archivo));
      this.actualizarImagen(producto.id, imagenUrl);
      this.avisosForm.exito(`Foto de "${producto.nombre}" actualizada`);
    } catch (err) {
      this.avisosForm.error(mensajeError(err, "No se pudo subir la foto. Usa una imagen JPG, PNG o WebP."));
    } finally {
      this.subiendoImagen.set(false);
    }
  }

  async quitarImagen(): Promise<void> {
    const producto = this.seleccionado();
    if (!producto) return;
    try {
      await this.productosService.quitarImagen(producto.id);
      this.actualizarImagen(producto.id, null);
    } catch (err) {
      this.avisosForm.error(mensajeError(err, "No se pudo quitar la foto"));
    }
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
    await this.cargarProductos();
  }

  async cambiarTalla(talla: Talla): Promise<void> {
    this.tallaActiva.set(talla);
    const producto = this.seleccionado();
    if (!producto) return;
    const lineas = await this.productosService.getReceta(producto.id, talla);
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
  }
}
