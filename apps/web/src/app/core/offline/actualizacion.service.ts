import { Injectable, inject } from "@angular/core";
import { NavigationStart, Router } from "@angular/router";
import { SwUpdate } from "@angular/service-worker";
import { filter } from "rxjs";

/**
 * Mantiene la app instalada (PWA) en la última versión desplegada.
 *
 * Sin esto, el service worker sigue sirviendo la versión guardada hasta que se
 * cierran todas las pestañas. Revisa al abrir, cada 5 min y al volver a la
 * pestaña; cuando hay una nueva, la aplica en la siguiente navegación (así no se
 * pierde un formulario a medio llenar).
 */
@Injectable({ providedIn: "root" })
export class ActualizacionService {
  private readonly sw = inject(SwUpdate);
  private readonly router = inject(Router);
  private lista = false;

  iniciar(): void {
    if (!this.sw.isEnabled) return;
    this.sw.versionUpdates.pipe(filter((e) => e.type === "VERSION_READY")).subscribe(() => (this.lista = true));
    this.sw.unrecoverable.subscribe(() => location.reload());
    this.router.events.pipe(filter((e) => e instanceof NavigationStart)).subscribe((e) => {
      if (!this.lista) return;
      this.lista = false;
      void this.sw.activateUpdate().then(() => location.assign((e as NavigationStart).url));
    });
    const revisar = () => void this.sw.checkForUpdate().catch(() => undefined);
    revisar();
    setInterval(revisar, 5 * 60_000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") revisar();
    });
  }
}
