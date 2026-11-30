import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type { CategoriaGasto, GastoInput } from "@erp/shared";
import { environment } from "../../../environments/environment";

export interface Gasto {
  id: string;
  fecha: string;
  periodo: string;
  categoria: CategoriaGasto;
  descripcion: string | null;
  beneficiario: string | null;
  metodo: string | null;
  monto: string;
  tieneComprobante: boolean;
  registradoPor: string | null;
  createdAt: string;
}

export interface FilaResultado {
  periodo: string;
  cobrado: number;
  insumos: number;
  mermaAlmacen: number;
  envios: number;
  enviosRegistrados: number;
  gastos: number;
  gastosPorCategoria: Partial<Record<CategoriaGasto, number>>;
  utilidad: number;
}

export interface EstadoResultados {
  desde: string;
  hasta: string;
  filas: FilaResultado[];
  totales: Omit<FilaResultado, "periodo" | "enviosRegistrados">;
}

/** Gastos operativos y estado de resultados (solo admin). */
@Injectable({ providedIn: "root" })
export class GastosService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gastos`;

  list(desde: string, hasta: string): Promise<Gasto[]> {
    return firstValueFrom(this.http.get<Gasto[]>(this.base, { params: { desde, hasta } }));
  }

  guardar(input: GastoInput, comprobante: Blob | null, id?: string): Promise<{ id: string }> {
    const form = new FormData();
    for (const [k, v] of Object.entries(input)) if (v !== undefined && v !== null && v !== "") form.append(k, String(v));
    if (comprobante) form.append("comprobante", comprobante, "comprobante.jpg");
    return firstValueFrom(
      id ? this.http.patch<{ id: string }>(`${this.base}/${id}`, form) : this.http.post<{ id: string }>(this.base, form),
    );
  }

  eliminar(id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.base}/${id}`));
  }

  comprobante(id: string): Promise<Blob> {
    return firstValueFrom(this.http.get(`${this.base}/${id}/comprobante`, { responseType: "blob" }));
  }

  resultados(desde: string, hasta: string): Promise<EstadoResultados> {
    return firstValueFrom(this.http.get<EstadoResultados>(`${this.base}/resultados`, { params: { desde, hasta } }));
  }
}
