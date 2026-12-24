import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type { MetodoCobroDirecto } from "@erp/shared";
import { environment } from "../../../environments/environment";
import type { FichaCliente } from "../pedidos/clientes.service";

/** Crédito (fiado) de un cliente. Límite null = sin tope. */
export interface CreditoCliente {
  activo: boolean;
  limite: number | null;
  deuda: number;
}

/** La ficha del cliente con su crédito (GET /clientes/:id). */
export type FichaConCredito = FichaCliente & { credito?: CreditoCliente };

export interface DeudaCliente {
  clienteId: string;
  cliente: string;
  telefono: string | null;
  credito: boolean;
  limite: number | null;
  /** Trabajadora que compró a su nombre (modalidad deuda), si es el caso. */
  trabajadora: string | null;
  deuda: number;
  desde: string;
  pedidos: { id: string; codigo: string; estado: string; fecha: string; total: number; saldo: number }[];
}

export interface ResultadoPagoDeuda {
  cobrado: number;
  deudaAntes: number;
  deudaQueda: number;
  /** Códigos de los pedidos a los que fue el pago. */
  pedidos: string[];
  /** Pagos creados y de qué parte del cobro salió cada uno (para subir su foto). */
  pagos: { id: string; parte: number }[];
}

@Injectable({ providedIn: "root" })
export class CreditoService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/clientes`;

  /** Solo Administración. */
  fijar(clienteId: string, input: { activo: boolean; limite: number | null }): Promise<CreditoCliente> {
    return firstValueFrom(this.http.put<CreditoCliente>(`${this.base}/${clienteId}/credito`, input));
  }

  /** Sin `todos`: clientes con crédito y deudas de trabajadoras. Con `todos`: cualquier saldo. */
  deudas(todos = false): Promise<DeudaCliente[]> {
    return firstValueFrom(this.http.get<DeudaCliente[]>(`${this.base}/deudas`, { params: todos ? { todos: 1 } : {} }));
  }

  pagarDeuda(clienteId: string, partes: { metodo: MetodoCobroDirecto; monto: number; referencia?: string }[]): Promise<ResultadoPagoDeuda> {
    return firstValueFrom(this.http.post<ResultadoPagoDeuda>(`${this.base}/${clienteId}/pago-deuda`, { partes }));
  }
}
