import { DatePipe } from "@angular/common";
import { Component, OnInit, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import type { EstadoReclamo } from "@erp/shared";
import { AuthService } from "../../core/auth/auth.service";
import { AvisosService } from "../../core/avisos/avisos.service";
import { DialogoService } from "../../core/dialogo/dialogo.service";
import { mensajeError } from "../../core/http/errores";
import { CLASE_ESTADO_RECLAMO, ETIQUETA_ESTADO_RECLAMO, ROLES_RECLAMO, ReclamosService, type Reclamo } from "../../core/reclamos/reclamos.service";
import { CLASE_ESTADO_PEDIDO, ETIQUETA_ESTADO_PEDIDO } from "../../core/util/formato";
import { IconComponent } from "../../shared/icon/icon.component";
import { RowMenuComponent } from "../../shared/tabla/row-menu.component";
import { Tabla } from "../../shared/tabla/tabla";
import { TABLA_CONTROLES } from "../../shared/tabla/tabla-controles.component";
import { cerrarReclamoConDialogo } from "./acciones-reclamo";
import { RehacerReclamoComponent } from "./rehacer-reclamo.component";

type Pestana = EstadoReclamo | "todos";

/** Reclamos de clientes: abiertos por resolver, rehechos (con su reposición) y cerrados. */
@Component({
  selector: "app-reclamos",
  imports: [DatePipe, RouterLink, IconComponent, RowMenuComponent, RehacerReclamoComponent, ...TABLA_CONTROLES],
  templateUrl: "./reclamos.component.html",
})
export class ReclamosComponent implements OnInit {
  private readonly api = inject(ReclamosService);
  private readonly avisos = inject(AvisosService);
  private readonly dialogo = inject(DialogoService);
  private readonly auth = inject(AuthService);

  readonly claseReclamo = CLASE_ESTADO_RECLAMO;
  readonly etiquetaReclamo = ETIQUETA_ESTADO_RECLAMO;
  readonly claseEstado = CLASE_ESTADO_PEDIDO;
  readonly etiquetaEstado = ETIQUETA_ESTADO_PEDIDO;

  /** Producción solo mira. */
  readonly puedeGestionar = computed(() => (ROLES_RECLAMO as readonly string[]).includes(this.auth.user()?.rol ?? ""));

  readonly pestanas: { id: Pestana; etiqueta: string }[] = [
    { id: "abierto", etiqueta: "Abiertos" },
    { id: "rehecho", etiqueta: "Rehechos" },
    { id: "cerrado", etiqueta: "Cerrados" },
    { id: "todos", etiqueta: "Todos" },
  ];
  readonly pestana = signal<Pestana>("abierto");
  readonly reclamos = signal<Reclamo[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly rehaciendo = signal<Reclamo | null>(null);

  readonly visibles = computed(() => {
    const p = this.pestana();
    return p === "todos" ? this.reclamos() : this.reclamos().filter((r) => r.estado === p);
  });

  readonly tabla = new Tabla<Reclamo>(this.visibles, {
    id: (r) => r.id,
    nombreCsv: "reclamos",
    titulo: "Reclamos",
    placeholderBusqueda: "Pedido, cliente o motivo",
    csv: (r) => ({
      Fecha: new Date(r.createdAt).toLocaleString("es-PE", { timeZone: "America/Lima", dateStyle: "short", timeStyle: "short" }),
      Pedido: r.codigo,
      Cliente: r.cliente ?? "",
      Teléfono: r.telefono ?? "",
      Motivo: r.motivoEtiqueta,
      Descripción: r.descripcion,
      Estado: ETIQUETA_ESTADO_RECLAMO[r.estado],
      Reposición: r.codigoReposicion ?? "",
      Resolución: r.resolucion ?? "",
      "Registrado por": r.registradoPor ?? "",
    }),
  });

  conteo(p: Pestana): number {
    return p === "todos" ? this.reclamos().length : this.reclamos().filter((r) => r.estado === p).length;
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  async cargar(): Promise<void> {
    try {
      this.reclamos.set(await this.api.listar());
      this.error.set(null);
      this.api.refrescar();
    } catch (err) {
      this.error.set(mensajeError(err, "No se pudieron cargar los reclamos."));
    } finally {
      this.cargando.set(false);
    }
  }

  cambiarPestana(p: Pestana): void {
    this.pestana.set(p);
    this.tabla.pagina.set(1);
  }

  async cerrar(r: Reclamo): Promise<void> {
    if (await cerrarReclamoConDialogo(r, { dialogo: this.dialogo, api: this.api, avisos: this.avisos })) await this.cargar();
  }
}
