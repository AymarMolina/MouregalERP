import { Component, inject, OnInit, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { AuthService } from "../../core/auth/auth.service";
import { CajaService } from "../../core/caja/caja.service";

/** Roles que tienen caja: lo que cobran cuenta en su cuadre. */
const ROLES_CON_CAJA = new Set(["admin", "vendedora", "recepcion"]);

/**
 * Avisa, junto a un cobro, que la caja de quien cobra está cerrada. La caja solo
 * suma lo cobrado desde que se abre: un cobro con la caja cerrada no entra en
 * ningún cuadre. No bloquea (a veces se cobra igual), solo avisa.
 */
@Component({
  selector: "app-aviso-caja",
  imports: [RouterLink],
  template: `
    @if (cerrada()) {
      <p class="rounded-[10px] bg-saldo-bg px-3 py-2 text-[13px] text-saldo-fuerte" role="status">
        Tu caja está cerrada: este cobro no se sumará a ningún cuadre.
        <a routerLink="/caja" class="font-semibold underline">Abrir caja</a>
      </p>
    }
  `,
})
export class AvisoCajaComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly caja = inject(CajaService);
  readonly cerrada = signal(false);

  async ngOnInit(): Promise<void> {
    const rol = this.auth.user()?.rol;
    if (!rol || !ROLES_CON_CAJA.has(rol)) return;
    try {
      this.cerrada.set(!(await this.caja.actual()).abierta);
    } catch {
      // Sin red o sin permiso: no se avisa.
    }
  }
}
