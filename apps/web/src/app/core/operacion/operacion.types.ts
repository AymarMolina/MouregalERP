import type { EstadoOc, EstadoPago, EstadoPedido, MetodoPago, TipoIdentidad, TipoPago, Talla, Vehiculo } from "@erp/shared";

// ---------- Pagos ----------

export interface Pago {
  id: string;
  pedidoId: string;
  tipo: TipoPago;
  metodo: MetodoPago;
  monto: string;
  estado: EstadoPago;
  linkUrl: string | null;
  referenciaExterna: string | null;
  pagadoAt: string | null;
  createdAt: string;
}

export interface PedidoConSaldo {
  id: string;
  numero: number;
  codigo: string;
  estado: EstadoPedido;
  canal: string;
  fechaEntrega: string;
  horaEntrega: string;
  total: string;
  totalPagado: string;
  saldo: number;
  clienteNombre: string;
  clienteTelefono: string | null;
  distrito: string | null;
  pagos: Pago[];
}

// ---------- Delivery ----------

export interface PedidoDelivery {
  id: string;
  numero: number;
  codigo: string;
  estado: EstadoPedido;
  fechaEntrega: string;
  horaEntrega: string;
  direccion: string;
  referencia: string | null;
  ubicacionLat: number | null;
  ubicacionLng: number | null;
  nombreReceptor: string;
  telefonoReceptor: string;
  /** Envío anónimo: al entregar no se dice quién lo envía. */
  anonimo: boolean;
  /** Tarifa de envío que pagó el cliente. */
  costoEnvio: string;
  /** Lo que de verdad se le pagó al taxi o motorizado (null: aún no se registra). */
  envioCostoReal: string | null;
  envioTransportista: string | null;
  tieneEvidencia: boolean;
  clienteNombre: string;
  clienteTelefono: string | null;
  vehiculo: Vehiculo;
  total: string;
  totalPagado: string;
  saldo: number;
  distrito: string;
  repartidorId: string | null;
  repartidor: string | null;
  linkSaldo: { url: string | null; estado: EstadoPago } | null;
  /** Fiado (cliente con crédito o deuda de trabajadora): se entrega con saldo. */
  aCredito?: boolean;
  /** Fotos del arreglo subidas por Producción (mínimo 1 para despachar). */
  fotos: number;
}

export interface TableroDelivery {
  fecha: string;
  permitirEntregaConSaldo: boolean;
  repartidores: { id: string; nombre: string }[];
  pedidos: PedidoDelivery[];
}

// ---------- Compras ----------

export interface Proveedor {
  id: string;
  nombre: string;
  tipoIdentidad: TipoIdentidad;
  numIdentidad: string | null;
  telefono: string | null;
  activo: boolean;
}

export interface CompraSugerida {
  insumoId: string;
  codigo: string;
  nombre: string;
  unidadBase: string;
  stockActual: number;
  stockMinimo: number;
  costoPromedio: number;
  reservado: number;
  demanda: number;
  sugerido: number;
  pendienteEnOrdenes: number;
  aComprar: number;
}

export interface OrdenCompraResumen {
  id: string;
  numero: number;
  estado: EstadoOc;
  fecha: string;
  total: string;
  nota: string | null;
  proveedorId: string;
  proveedor: string;
  lineas: number;
}

export interface OrdenCompraLinea {
  id: string;
  insumoId: string;
  codigo: string;
  nombre: string;
  unidadBase: string;
  paquetes: string;
  unidadesPorPaquete: string;
  cantidadBase: string;
  costoTotal: string;
  costoUnitario: string;
  cantidadRecibida: string;
}

export interface OrdenCompraDetalle extends Omit<OrdenCompraResumen, "lineas"> {
  lineas: OrdenCompraLinea[];
}

// ---------- Reportes ----------

export interface Rango {
  desde: string;
  hasta: string;
}

export interface ResumenPeriodo {
  ventas: number;
  pedidos: number;
  ticketPromedio: number;
  cobrado: number;
}

export interface GrupoVentas {
  clave: string;
  pedidos: number;
  ventas: number;
}

export interface ReporteVentas {
  rango: Rango;
  agrupacion: 'dia' | 'mes';
  kpis: ResumenPeriodo & {
    porCobrar: number;
    descuentos: number;
    unidades: number;
    cancelados: number;
    montoCancelado: number;
  };
  anterior: ResumenPeriodo & Rango;
  serie: { fecha: string; ventas: number; pedidos: number; cobrado: number }[];
  porCanal: GrupoVentas[];
  porEntrega: GrupoVentas[];
  porDistrito: GrupoVentas[];
  porDiaSemana: { dia: number; pedidos: number; ventas: number }[];
  porMetodo: { metodo: string; cobros: number; monto: number }[];
  topProductos: { producto: string; unidades: number; ingresos: number }[];
}

export interface ReporteMargen {
  rango: Rango;
  filas: {
    producto: string;
    talla: Talla;
    unidades: number;
    ingresos: number;
    costo: number;
    margen: number;
    margenPct: number;
  }[];
  totales: { ingresos: number; costo: number; margen: number; margenPct: number };
}

export interface ReporteMerma {
  rango: Rango;
  filas: {
    insumoId: string;
    codigo: string;
    nombre: string;
    unidadBase: string;
    cantidadProduccion: number;
    valorProduccion: number;
    cantidadAlmacen: number;
    valorAlmacen: number;
    cantidadCancelacion: number;
    valorCancelacion: number;
    valorTotal: number;
  }[];
  totales: { valorProduccion: number; valorAlmacen: number; valorCancelacion: number; valorTotal: number };
}

export interface ReporteMasVendidos {
  rango: Rango;
  filas: { producto: string; talla: Talla; unidades: number; pedidos: number; ingresos: number }[];
}

export interface ReporteEnvios {
  rango: Rango;
  /** Por distrito y vehículo. "costo" usa el costo real o, si falta, el estimado del vehículo. */
  filas: { distrito: string; vehiculo: Vehiculo; viajes: number; cobrado: number; costo: number; diferencia: number; sinCostoReal: number }[];
  /** Un renglón por envío, con lo cobrado al cliente y lo pagado al transportista. */
  detalle: {
    pedidoId: string;
    codigo: string;
    salida: string | null;
    distrito: string;
    vehiculo: Vehiculo;
    cobrado: number;
    costoReal: number | null;
    diferencia: number | null;
    estimado: number;
    transportista: string | null;
    tieneEvidencia: boolean;
    registradoPor: string | null;
    registradoAt: string | null;
  }[];
  totales: {
    viajes: number;
    cobrado: number;
    costo: number;
    diferencia: number;
    pagadoReal: number;
    cobradoConReal: number;
    conCostoReal: number;
    sinCostoReal: number;
  };
}

export interface ReporteCobros {
  rango: Rango;
  filas: {
    pagoId: string;
    pagadoAt: string | null;
    tipo: string;
    /** "Pago completo", "Adelanto", "Saldo", "Ramo personalizado" o "Club de flores". */
    etiquetaTipo?: string;
    metodo: string;
    monto: number;
    /** null en los pagos del Club (tipo "club") y de ramos personalizados (tipo "ramo"). */
    pedidoId: string | null;
    numero: number | null;
    codigo: string;
    estadoPedido: EstadoPedido | null;
    cliente: string;
    suscripcionId: string | null;
    ramoId: string | null;
  }[];
  porMetodo: { metodo: string; cobros: number; monto: number }[];
  totales: { cobros: number; monto: number };
}
