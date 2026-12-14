import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Respuesta de Nubefact (generar / consultar comprobante o anulación). */
export interface RespuestaNubefact {
  tipo_de_comprobante?: number;
  serie?: string;
  numero?: number;
  enlace?: string;
  enlace_del_pdf?: string;
  enlace_del_xml?: string;
  enlace_del_cdr?: string;
  aceptada_por_sunat?: boolean;
  sunat_description?: string | null;
  sunat_note?: string | null;
  sunat_responsecode?: string | null;
  sunat_soap_error?: string | null;
  cadena_para_codigo_qr?: string;
  codigo_hash?: string;
  anulado?: boolean;
  sunat_ticket_numero?: string;
  /** Error de Nubefact: el documento no se generó. */
  errors?: string;
  codigo?: number;
}

export type ResultadoNubefact =
  | { ok: true; respuesta: RespuestaNubefact }
  /**
   * `red`: no hubo respuesta (o fue 5xx / error interno 40): el comprobante
   * queda pendiente y se reintenta igual. Si no, Nubefact lo rechazó por datos.
   */
  | {
      ok: false;
      red: boolean;
      error: string;
      codigo?: number;
      respuesta?: RespuestaNubefact;
    };

/** Campos en base64 que no se guardan (pesan y ya hay enlaces). */
const PESADOS = ['pdf_zip_base64', 'xml_zip_base64', 'cdr_zip_base64'];

/**
 * Cliente del API JSON de Nubefact. Un solo POST a NUBEFACT_RUTA con
 * `Authorization: Token token="…"`. El token nunca se escribe en el log ni
 * en lo que se guarda.
 */
@Injectable()
export class NubefactClient {
  private readonly logger = new Logger('Nubefact');

  constructor(private readonly config: ConfigService) {}

  get configurado(): boolean {
    return !!(
      this.config.get('NUBEFACT_RUTA') && this.config.get('NUBEFACT_TOKEN')
    );
  }

  get modo(): 'demo' | 'produccion' {
    return this.config.get('NUBEFACT_MODO') === 'produccion'
      ? 'produccion'
      : 'demo';
  }

  generar(documento: Record<string, unknown>) {
    return this.enviar({ operacion: 'generar_comprobante', ...documento });
  }

  consultar(tipo: number, serie: string, numero: number) {
    return this.enviar({
      operacion: 'consultar_comprobante',
      tipo_de_comprobante: tipo,
      serie,
      numero,
    });
  }

  anular(tipo: number, serie: string, numero: number, motivo: string) {
    return this.enviar({
      operacion: 'generar_anulacion',
      tipo_de_comprobante: tipo,
      serie,
      numero,
      motivo: motivo.slice(0, 100),
    });
  }

  private async enviar(
    cuerpo: Record<string, unknown>,
  ): Promise<ResultadoNubefact> {
    const ruta = this.config.get<string>('NUBEFACT_RUTA');
    const token = this.config.get<string>('NUBEFACT_TOKEN');
    if (!ruta || !token)
      return {
        ok: false,
        red: true,
        error:
          'Nubefact no está configurado (faltan NUBEFACT_RUTA y NUBEFACT_TOKEN)',
      };
    const etiqueta = `${String(cuerpo.operacion)} ${String(cuerpo.serie ?? '')}-${String(cuerpo.numero ?? '')}`;
    let http: Response;
    try {
      http = await fetch(ruta, {
        method: 'POST',
        headers: {
          Authorization: `Token token="${token}"`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.logger.warn(`${etiqueta}: sin respuesta (${msg})`);
      return {
        ok: false,
        red: true,
        error: `No se pudo conectar con Nubefact: ${msg}`,
      };
    }
    let datos: RespuestaNubefact & Record<string, unknown>;
    try {
      datos = (await http.json()) as RespuestaNubefact &
        Record<string, unknown>;
    } catch {
      this.logger.warn(`${etiqueta}: HTTP ${http.status} sin JSON`);
      return {
        ok: false,
        red: true,
        error: `Nubefact respondió HTTP ${http.status} sin datos`,
      };
    }
    for (const k of PESADOS) delete datos[k];
    if (datos.errors) {
      const red = http.status >= 500 || datos.codigo === 40;
      this.logger.warn(
        `${etiqueta}: error ${datos.codigo ?? http.status}: ${datos.errors}`,
      );
      return {
        ok: false,
        red,
        error: datos.errors,
        codigo: datos.codigo,
        respuesta: datos,
      };
    }
    this.logger.log(
      `${etiqueta}: aceptada_por_sunat=${String(datos.aceptada_por_sunat)}`,
    );
    return { ok: true, respuesta: datos };
  }
}
