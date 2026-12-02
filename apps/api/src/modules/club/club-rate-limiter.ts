import { Injectable } from '@nestjs/common';

const VENTANA_MS = 60_000;
/** Envíos permitidos por IP dentro de la ventana. */
export const MAX_ENVIOS_POR_MINUTO = 5;

/**
 * Límite del formulario público del club: 5 envíos por minuto por IP (cuenta
 * todos los intentos, válidos o no). En memoria, como el del login: alcanza
 * con una sola instancia del API.
 */
@Injectable()
export class ClubRateLimiter {
  private readonly envios = new Map<string, number[]>();

  /** Registra el intento y dice si está dentro del límite. */
  permitir(ip: string, ahora = Date.now()): boolean {
    const recientes = (this.envios.get(ip) ?? []).filter(
      (t) => ahora - t < VENTANA_MS,
    );
    if (recientes.length >= MAX_ENVIOS_POR_MINUTO) {
      this.envios.set(ip, recientes);
      return false;
    }
    recientes.push(ahora);
    this.envios.set(ip, recientes);
    if (this.envios.size > 10_000) this.limpiar(ahora);
    return true;
  }

  private limpiar(ahora: number): void {
    for (const [ip, ts] of this.envios)
      if (ts.every((t) => ahora - t >= VENTANA_MS)) this.envios.delete(ip);
  }
}
