import type {
  RespuestaNubefact,
  ResultadoNubefact,
} from '../modules/facturacion/nubefact.client';

/**
 * Nubefact de mentira para los tests: guarda lo que se le envía, valida que
 * las líneas sumen los totales (como Nubefact) y responde como el modo demo.
 */
export class NubefactFalso {
  configurado = true;
  modo = 'demo' as const;
  enviados: Record<string, unknown>[] = [];
  existentes = new Map<string, Record<string, unknown>>();
  /** Siguiente respuesta forzada (error de red o de datos). */
  forzar: ResultadoNubefact | null = null;

  async generar(doc: Record<string, unknown>): Promise<ResultadoNubefact> {
    this.enviados.push(doc);
    if (this.forzar) {
      const f = this.forzar;
      this.forzar = null;
      return f;
    }
    const clave = `${String(doc.tipo_de_comprobante)}|${String(doc.serie)}|${String(doc.numero)}`;
    if (this.existentes.has(clave))
      return {
        ok: false,
        red: false,
        error: 'Este documento ya existe en NubeFacT',
        codigo: 23,
      };
    const items = doc.items as {
      subtotal: number;
      igv: number;
      total: number;
    }[];
    const suma = (k: 'subtotal' | 'igv' | 'total') =>
      Math.round(items.reduce((a, i) => a + i[k], 0) * 100) / 100;
    if (
      suma('subtotal') !== doc.total_gravada ||
      suma('igv') !== doc.total_igv ||
      suma('total') !== doc.total
    )
      return {
        ok: false,
        red: false,
        error: 'Los totales no cuadran con las líneas',
        codigo: 20,
      };
    this.existentes.set(clave, doc);
    return { ok: true, respuesta: this.respuesta(doc) };
  }

  async consultar(
    tipo: number,
    serie: string,
    numero: number,
  ): Promise<ResultadoNubefact> {
    const doc = this.existentes.get(`${tipo}|${serie}|${numero}`);
    if (!doc)
      return {
        ok: false,
        red: false,
        error: 'Documento no existe',
        codigo: 24,
      };
    return {
      ok: true,
      respuesta: {
        ...this.respuesta(doc),
        aceptada_por_sunat: true,
        anulado: false,
      },
    };
  }

  async anular(): Promise<ResultadoNubefact> {
    return { ok: true, respuesta: { aceptada_por_sunat: false } };
  }

  private respuesta(doc: Record<string, unknown>): RespuestaNubefact {
    const id = `${String(doc.serie)}-${String(doc.numero)}`;
    return {
      tipo_de_comprobante: doc.tipo_de_comprobante as number,
      serie: doc.serie as string,
      numero: doc.numero as number,
      enlace: `https://demo.nubefact.test/cpe/${id}`,
      enlace_del_pdf: `https://demo.nubefact.test/cpe/${id}.pdf`,
      // Como en demo: las facturas se aceptan al instante; las boletas van en el resumen.
      aceptada_por_sunat: doc.tipo_de_comprobante !== 2,
      sunat_description: null,
      codigo_hash: 'hash',
      cadena_para_codigo_qr: 'qr',
    };
  }
}
