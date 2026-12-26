import { inject } from "@angular/core";
import { Routes } from "@angular/router";
import type { RolUsuario } from "@erp/shared";
import { authGuard } from "./core/auth/auth.guard";
import { AuthService } from "./core/auth/auth.service";
import { rutaInicio } from "./core/auth/inicio";
import { roleGuard } from "./core/auth/role.guard";
import { ShellComponent } from "./layout/shell/shell.component";
import { LoginComponent } from "./pages/login/login.component";

const TODOS: RolUsuario[] = ["admin", "vendedora", "produccion", "almacen", "delivery", "recepcion"];

export const routes: Routes = [
  { path: "login", component: LoginComponent },
  {
    path: "",
    component: ShellComponent,
    canActivate: [authGuard],
    children: [
      {
        path: "",
        pathMatch: "full",
        redirectTo: () => rutaInicio(inject(AuthService).user()?.rol),
      },
      {
        path: "mapa",
        loadComponent: () => import("./pages/mapa/mapa.component").then((m) => m.MapaComponent),
        canActivate: [roleGuard],
        data: { roles: TODOS },
      },
      {
        path: "hoy",
        loadComponent: () => import("./pages/hoy/hoy.component").then((m) => m.HoyComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "vendedora", "produccion", "recepcion"] },
      },
      {
        path: "pedidos",
        pathMatch: "full",
        loadComponent: () => import("./pages/pedidos/pedidos.component").then((m) => m.PedidosComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "vendedora", "recepcion"] },
      },
      {
        path: "venta-rapida",
        loadComponent: () => import("./pages/venta-rapida/venta-rapida.component").then((m) => m.VentaRapidaComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "vendedora"] },
      },
      {
        path: "clientes",
        loadComponent: () => import("./pages/clientes/clientes.component").then((m) => m.ClientesComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "vendedora"] },
      },
      {
        path: "reclamos",
        loadComponent: () => import("./pages/reclamos/reclamos.component").then((m) => m.ReclamosComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "vendedora", "recepcion", "produccion"] },
      },
      {
        path: "caja",
        loadComponent: () => import("./pages/caja/caja.component").then((m) => m.CajaComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "vendedora", "recepcion"] },
      },
      {
        path: "pedidos/nuevo",
        loadComponent: () => import("./pages/pedido-nuevo/pedido-nuevo.component").then((m) => m.PedidoNuevoComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "vendedora"] },
      },
      {
        path: "pedidos/:id",
        loadComponent: () => import("./pages/pedido-detalle/pedido-detalle.component").then((m) => m.PedidoDetalleComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "vendedora", "produccion", "delivery", "recepcion"] },
      },
      {
        path: "produccion",
        loadComponent: () => import("./pages/produccion/produccion.component").then((m) => m.ProduccionComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "produccion"] },
      },
      {
        path: "delivery",
        loadComponent: () => import("./pages/delivery/delivery.component").then((m) => m.DeliveryComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "delivery", "vendedora", "recepcion"] },
      },
      {
        path: "comprobantes",
        loadComponent: () => import("./pages/comprobantes/comprobantes.component").then((m) => m.ComprobantesComponent),
        canActivate: [roleGuard],
        data: { titulo: "Comprobantes", roles: ["admin", "vendedora", "recepcion"] },
      },
      {
        path: "config/facturacion",
        loadComponent: () => import("./pages/config-facturacion/config-facturacion.component").then((m) => m.ConfigFacturacionComponent),
        canActivate: [roleGuard],
        data: { titulo: "Facturación electrónica", roles: ["admin"] },
      },
      {
        path: "pagos",
        loadComponent: () => import("./pages/pagos/pagos.component").then((m) => m.PagosComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "vendedora", "recepcion"] },
      },
      {
        path: "inventario",
        loadComponent: () => import("./pages/inventario/inventario.component").then((m) => m.InventarioComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "almacen", "recepcion"] },
      },
      {
        path: "compras",
        loadComponent: () => import("./pages/compras/compras.component").then((m) => m.ComprasComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "almacen", "recepcion"] },
      },
      {
        path: "config/recetas",
        loadComponent: () => import("./pages/config-recetas/config-recetas.component").then((m) => m.ConfigRecetasComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "produccion", "almacen"] },
      },
      {
        path: "config/reglas",
        loadComponent: () => import("./pages/config-reglas/config-reglas.component").then((m) => m.ConfigReglasComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin"] },
      },
      {
        path: "config/tarifario",
        loadComponent: () => import("./pages/config-tarifario/config-tarifario.component").then((m) => m.ConfigTarifarioComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin"] },
      },
      {
        path: "config/impresoras",
        loadComponent: () => import("./pages/impresoras/impresoras.component").then((m) => m.ImpresorasComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "vendedora", "produccion", "recepcion", "almacen"] },
      },
      {
        path: "gastos",
        loadComponent: () => import("./pages/gastos/gastos.component").then((m) => m.GastosComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin"] },
      },
      {
        path: "club",
        loadComponent: () => import("./pages/club/club.component").then((m) => m.ClubComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "vendedora", "recepcion"] },
      },
      {
        path: "club/entregas",
        loadComponent: () => import("./pages/club/club-entregas.component").then((m) => m.ClubEntregasComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "vendedora", "delivery", "recepcion"] },
      },
      {
        path: "club/configuracion",
        loadComponent: () => import("./pages/club/club-config.component").then((m) => m.ClubConfigComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin"] },
      },
      {
        path: "club/:id",
        loadComponent: () => import("./pages/club/club-detalle.component").then((m) => m.ClubDetalleComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "vendedora", "recepcion"] },
      },
      {
        path: "ramos",
        loadComponent: () => import("./pages/ramos/ramos.component").then((m) => m.RamosComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "vendedora", "produccion"] },
      },
      {
        path: "ramos/catalogo",
        loadComponent: () => import("./pages/ramos/ramos-catalogo.component").then((m) => m.RamosCatalogoComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin"] },
      },
      {
        path: "ramos/reglas",
        loadComponent: () => import("./pages/ramos/ramos-reglas.component").then((m) => m.RamosReglasComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin"] },
      },
      {
        path: "ramos/:id",
        loadComponent: () => import("./pages/ramos/ramo-detalle.component").then((m) => m.RamoDetalleComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin", "vendedora", "produccion"] },
      },
      {
        path: "reportes",
        loadComponent: () => import("./pages/reportes/reportes.component").then((m) => m.ReportesComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin"] },
      },
      {
        path: "config/usuarios",
        loadComponent: () => import("./pages/config-usuarios/config-usuarios.component").then((m) => m.ConfigUsuariosComponent),
        canActivate: [roleGuard],
        data: { roles: ["admin"] },
      },
      {
        path: "config/integraciones",
        loadComponent: () => import("./pages/integraciones/integraciones.component").then((m) => m.IntegracionesComponent),
        canActivate: [roleGuard],
        data: { titulo: "Integraciones", roles: ["admin"] },
      },
    ],
  },
  { path: "**", redirectTo: "" },
];
