import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type { ProductoInput, RecetaLineaInput, Talla } from "@erp/shared";
import { environment } from "../../../environments/environment";
import type { Producto, RecetaLinea } from "./catalogo.types";

/**
 * Las fotos subidas desde Recetas se guardan como "/api/productos/imagenes/…".
 * En desarrollo la web (:4200) y el API (:3000) están en orígenes distintos,
 * así que esa ruta se arma con environment.apiUrl. Las demás quedan igual.
 */
export function srcImagen(url: string | null): string | null {
  if (url?.startsWith("/api/")) return `${environment.apiUrl}${url.slice(4)}`;
  return url;
}

function conImagen(p: Producto): Producto {
  return { ...p, imagenUrl: srcImagen(p.imagenUrl) };
}

@Injectable({ providedIn: "root" })
export class ProductosService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/productos`;

  list(): Promise<Producto[]> {
    return firstValueFrom(this.http.get<Producto[]>(this.base)).then((ps) => ps.map(conImagen));
  }

  get(id: string): Promise<Producto> {
    return firstValueFrom(this.http.get<Producto>(`${this.base}/${id}`)).then(conImagen);
  }

  create(input: ProductoInput): Promise<Producto> {
    return firstValueFrom(this.http.post<Producto>(this.base, input));
  }

  update(id: string, input: Partial<ProductoInput>): Promise<Producto> {
    return firstValueFrom(this.http.patch<Producto>(`${this.base}/${id}`, input)).then(conImagen);
  }

  /** Sube o reemplaza la foto del producto. Devuelve la URL lista para <img>. */
  async subirImagen(id: string, archivo: Blob): Promise<string | null> {
    const form = new FormData();
    form.append("imagen", archivo, "imagen.jpg");
    const r = await firstValueFrom(this.http.post<{ imagenUrl: string }>(`${this.base}/${id}/imagen`, form));
    return srcImagen(r.imagenUrl);
  }

  quitarImagen(id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.base}/${id}/imagen`));
  }

  remove(id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.base}/${id}`));
  }

  getReceta(id: string, talla: Talla): Promise<RecetaLinea[]> {
    return firstValueFrom(this.http.get<RecetaLinea[]>(`${this.base}/${id}/tallas/${talla}/receta`));
  }

  replaceReceta(id: string, talla: Talla, lineas: RecetaLineaInput[]): Promise<RecetaLinea[]> {
    return firstValueFrom(
      this.http.put<RecetaLinea[]>(`${this.base}/${id}/tallas/${talla}/receta`, { lineas }),
    );
  }

  copiarReceta(id: string, talla: Talla, a: Talla[]): Promise<Producto> {
    return firstValueFrom(this.http.post<Producto>(`${this.base}/${id}/tallas/${talla}/copiar-receta`, { a }));
  }

  getFloresPermitidas(id: string): Promise<{ insumoId: string }[]> {
    return firstValueFrom(this.http.get<{ insumoId: string }[]>(`${this.base}/${id}/flores-permitidas`));
  }

  replaceFloresPermitidas(id: string, insumoIds: string[]): Promise<{ insumoId: string }[]> {
    return firstValueFrom(
      this.http.put<{ insumoId: string }[]>(`${this.base}/${id}/flores-permitidas`, { insumoIds }),
    );
  }
}
