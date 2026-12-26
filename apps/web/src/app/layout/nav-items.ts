import type { RolUsuario } from "@erp/shared";
import type { NombreIcono } from "../shared/icon/icon.component";

export interface NavItem {
  path: string;
  label: string;
  icon: NombreIcono;
  roles: RolUsuario[];
  /** Muestra al lado el número de pendientes (Club, ramos nuevos o reclamos abiertos). */
  contador?: "club" | "ramos" | "reclamos";
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

const TODOS: RolUsuario[] = ["admin", "vendedora", "produccion", "almacen", "delivery", "recepcion"];

// Mismo alcance por rol que la tabla de la sección 8 del spec, agrupado
// visualmente siguiendo las 7 partes del flujo (sección 1).
export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Principal",
    items: [
      { path: "/mapa", label: "Mapa del flujo", icon: "mapa", roles: TODOS },
      { path: "/hoy", label: "Hoy", icon: "hoy", roles: ["admin", "vendedora", "produccion", "recepcion"] },
    ],
  },
  {
    label: "Pedidos",
    items: [
      { path: "/pedidos/nuevo", label: "Nuevo pedido", icon: "nuevo", roles: ["admin", "vendedora"] },
      { path: "/venta-rapida", label: "Venta rápida", icon: "tienda", roles: ["admin", "vendedora"] },
      { path: "/pedidos", label: "Todos los pedidos", icon: "pedido", roles: ["admin", "vendedora", "recepcion"] },
      { path: "/clientes", label: "Clientes", icon: "usuario", roles: ["admin", "vendedora"] },
      { path: "/reclamos", label: "Reclamos", icon: "alerta", roles: ["admin", "vendedora", "recepcion", "produccion"], contador: "reclamos" },
      { path: "/pagos", label: "Pagos", icon: "pagos", roles: ["admin", "vendedora", "recepcion"] },
      { path: "/caja", label: "Caja", icon: "pagos", roles: ["admin", "vendedora", "recepcion"] },
      { path: "/comprobantes", label: "Comprobantes", icon: "ticket", roles: ["admin", "vendedora", "recepcion"] },
      { path: "/delivery", label: "Delivery", icon: "delivery", roles: ["admin", "delivery", "vendedora", "recepcion"] },
    ],
  },
  {
    label: "Club",
    items: [
      { path: "/club", label: "Suscripciones", icon: "flor", roles: ["admin", "vendedora", "recepcion"], contador: "club" },
      { path: "/club/entregas", label: "Entregas del sábado", icon: "calendario", roles: ["admin", "vendedora", "delivery", "recepcion"] },
      { path: "/club/configuracion", label: "Configuración del club", icon: "tarifario", roles: ["admin"] },
    ],
  },
  {
    label: "Ramos personalizados",
    items: [
      { path: "/ramos", label: "Pedidos de ramos", icon: "flor", roles: ["admin", "vendedora", "produccion"], contador: "ramos" },
      { path: "/ramos/catalogo", label: "Catálogo de ramos", icon: "regalo", roles: ["admin"] },
      { path: "/ramos/reglas", label: "Reglas de ramos", icon: "reglas", roles: ["admin"] },
    ],
  },
  {
    label: "Operación",
    items: [
      { path: "/produccion", label: "Producción", icon: "produccion", roles: ["admin", "produccion"] },
      { path: "/inventario", label: "Inventario", icon: "inventario", roles: ["admin", "almacen", "recepcion"] },
      { path: "/compras", label: "Compras", icon: "compras", roles: ["admin", "almacen", "recepcion"] },
    ],
  },
  {
    label: "Configuración",
    items: [
      { path: "/config/recetas", label: "Recetas", icon: "recetas", roles: ["admin", "produccion", "almacen"] },
      { path: "/config/reglas", label: "Reglas de cambio", icon: "reglas", roles: ["admin"] },
      { path: "/config/tarifario", label: "Tarifario", icon: "tarifario", roles: ["admin"] },
      { path: "/config/impresoras", label: "Impresoras", icon: "imprimir", roles: ["admin", "vendedora", "produccion", "recepcion", "almacen"] },
      { path: "/config/usuarios", label: "Usuarios y permisos", icon: "usuario", roles: ["admin"] },
      { path: "/config/facturacion", label: "Facturación electrónica", icon: "ticket", roles: ["admin"] },
      { path: "/config/integraciones", label: "Integraciones", icon: "integraciones", roles: ["admin"] },
    ],
  },
  {
    label: "Análisis",
    items: [
      { path: "/reportes", label: "Reportes", icon: "reportes", roles: ["admin"] },
      { path: "/gastos", label: "Gastos", icon: "ticket", roles: ["admin"] },
    ],
  },
];

// Mantiene compatibilidad con quien espere la lista plana.
export const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);
