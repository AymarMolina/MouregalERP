import type { LineaTicket } from "@erp/shared";
import type { ObservacionPedido } from "../pedidos/pausas.service";
import type { PedidoDetalle } from "../pedidos/pedidos.types";
import { hora, soles } from "../util/formato";
import { datosComanda, diaCorto, lineaCambio } from "./comanda";

const RAYA: LineaTicket = { tipo: "raya" };
const texto = (t: string, o: Partial<Extract<LineaTicket, { tipo: "texto" }>> = {}): LineaTicket => ({ tipo: "texto", texto: t, ...o });
const fila = (izquierda: string, derecha: string, negrita = false): LineaTicket => ({ tipo: "columnas", izquierda, derecha, negrita });

function ahora(): string {
  return new Date().toLocaleString("es-PE", { timeZone: "America/Lima", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}

function cabecera(p: PedidoDetalle): LineaTicket[] {
  return [texto("MOUREGAL", { centro: true, negrita: true }), texto(p.codigo, { centro: true, negrita: true, grande: true }), RAYA];
}

function detalleItem(i: PedidoDetalle["items"][number]): LineaTicket[] {
  const base = [i.flor, i.papel].filter(Boolean).join(" · ");
  const cambios = i.cambios.map((c) => lineaCambio(c.descripcion));
  return [
    ...(base ? [texto(`  ${base}`)] : []),
    ...cambios.filter((c) => !c.adicional).map((c) => texto(c.texto, { negrita: true })),
    ...i.extras.map((e) => texto(`+ ${e}`, { negrita: true })),
    ...cambios.filter((c) => c.adicional).map((c) => texto(c.texto, { negrita: true })),
  ];
}

/** La comanda (los mismos datos que `htmlComanda`) para una impresora térmica. */
export function lineasComanda(p: PedidoDetalle, observaciones: readonly ObservacionPedido[] = []): LineaTicket[] {
  const d = datosComanda(p);
  const l: LineaTicket[] = [
    ...cabecera(p),
    texto(`Entrega: ${d.dia} ${d.horaEntrega}`, { negrita: true, grande: true }),
    d.recojo
      ? texto("RECOGE EN TIENDA", { negrita: true })
      : texto(`Sale de tienda: ${d.salidaDiaAntes ? "día anterior " : ""}${d.horaSalida}`, { negrita: true }),
  ];
  if (p.anonimo) {
    l.push(
      texto(" ENVÍO ANÓNIMO ", { centro: true, negrita: true, grande: true, invertido: true }),
      texto("No decir quién lo envía · tarjeta sin firma", { centro: true }),
    );
  }
  l.push(RAYA);
  for (const i of p.items ?? []) l.push(texto(`${i.cantidad}× ${i.producto} ${i.talla}`, { negrita: true, grande: true }), ...detalleItem(i));
  if (observaciones.length) {
    l.push(RAYA, texto("OBSERVACIONES", { negrita: true }));
    for (const o of observaciones) {
      l.push(texto(o.descripcion));
      if (o.respuesta) l.push(texto(`${o.estado === "rechazada" ? "No va" : "Producción"}: ${o.respuesta}`, { negrita: true }));
      else if (o.estado === "abierta") l.push(texto("Sin respuesta de Producción", { negrita: true }));
    }
  }
  l.push(RAYA);
  if (d.recojo) {
    l.push(texto(`Recoge: ${p.cliente ?? "Cliente"}`, { negrita: true }));
    if (p.telefonoCliente) l.push(texto(p.telefonoCliente));
  } else {
    l.push(texto(`Para: ${p.nombreReceptor ?? ""}`, { negrita: true }));
    if (p.telefonoReceptor) l.push(texto(p.telefonoReceptor));
    if (p.distrito) l.push(texto(p.distrito.toUpperCase(), { negrita: true }));
    if (p.direccion) l.push(texto(p.direccion));
    if (p.referencia) l.push(texto(`Ref.: ${p.referencia}`));
    // Anónimo: la comanda va pegada al ramo; quien lo recibe no debe ver al cliente.
    if (p.cliente && !p.anonimo) l.push(texto(`Cliente: ${p.cliente}${p.telefonoCliente ? ` · ${p.telefonoCliente}` : ""}`));
  }
  l.push(RAYA);
  if (d.pagado) l.push(fila("PAGADO", soles(d.total), true));
  else l.push(texto(`COBRAR ${soles(d.saldo)}`, { negrita: true, grande: true }), texto(`Pagó ${soles(d.totalPagado)} de ${soles(d.total)}`));
  if (p.dedicatoria) l.push(RAYA, texto("DEDICATORIA", { negrita: true }), texto(`"${p.dedicatoria}"`));
  l.push(RAYA, texto(`Impreso ${ahora()}`, { centro: true }));
  return l;
}

export interface InsumoPorSacar {
  nombre: string;
  cantidad: number;
  unidad: string;
}

/** Lista de Almacén: lo que hay que sacar para un pedido y llevar a Producción. */
export function lineasAlmacen(p: { codigo: string; fechaEntrega: string; horaEntrega: string }, insumos: readonly InsumoPorSacar[]): LineaTicket[] {
  return [
    texto("ALMACÉN", { centro: true, negrita: true, invertido: true, grande: true }),
    texto(p.codigo, { centro: true, negrita: true, grande: true }),
    texto(`Entrega: ${diaCorto(p.fechaEntrega)} ${hora(p.horaEntrega)}`, { centro: true, negrita: true }),
    RAYA,
    texto("Sacar y llevar a Producción:"),
    ...insumos.map((i) => {
      const n = Math.round(i.cantidad * 1000) / 1000;
      return texto(`[ ] ${i.unidad === "und" ? `${n}×` : `${n} ${i.unidad} de`} ${i.nombre}`, { negrita: true, grande: true });
    }),
    RAYA,
    texto(`Impreso ${ahora()}`, { centro: true }),
  ];
}

/** Hoja de despacho: lo que Recepción necesita para pedir el inDrive (o entregar en el mostrador). */
export function lineasDespacho(p: PedidoDetalle): LineaTicket[] {
  const d = datosComanda(p);
  const l: LineaTicket[] = [
    texto("LISTO PARA SALIR", { centro: true, negrita: true, invertido: true, grande: true }),
    texto(p.codigo, { centro: true, negrita: true, grande: true }),
    RAYA,
  ];
  if (d.recojo) l.push(texto("RECOGE EN TIENDA", { negrita: true, grande: true }), texto(`${d.dia} ${d.horaEntrega}`, { negrita: true, grande: true }));
  else {
    l.push(
      texto(`Pedir: ${p.vehiculo === "carro" ? "CARRO" : p.vehiculo === "moto" ? "MOTO" : "por definir"}`, { negrita: true, grande: true }),
      texto(`Sale: ${d.salidaDiaAntes ? "día antes " : ""}${d.horaSalida}`, { negrita: true, grande: true }),
      texto(`Llega: ${d.dia} ${d.horaEntrega}`, { negrita: true, grande: true }),
    );
  }
  l.push(RAYA);
  if (p.distrito) l.push(texto(p.distrito.toUpperCase(), { negrita: true, grande: true }));
  if (p.direccion) l.push(texto(p.direccion, { negrita: true }));
  if (p.referencia) l.push(texto(`Ref.: ${p.referencia}`));
  l.push(texto(d.recojo ? `Recoge: ${p.cliente ?? "Cliente"}` : `Recibe: ${p.nombreReceptor ?? ""}`, { negrita: true }));
  const telefono = d.recojo ? p.telefonoCliente : p.telefonoReceptor;
  if (telefono) l.push(texto(`Tel.: ${telefono}`, { negrita: true }));
  if (p.anonimo) l.push(texto("ENVÍO ANÓNIMO: no decir quién lo envía", { negrita: true }));
  l.push(RAYA);
  for (const i of p.items ?? []) l.push(texto(`${i.cantidad}× ${i.producto} ${i.talla}`));
  l.push(RAYA);
  if (d.pagado) l.push(texto("PAGADO", { negrita: true, grande: true }));
  else l.push(texto(`COBRAR ${soles(d.saldo)}`, { negrita: true, grande: true }));
  l.push(RAYA, texto(`Impreso ${ahora()}`, { centro: true }));
  return l;
}

/** Ticket de la venta, con precios y lo pagado. No es un comprobante de SUNAT. */
export function lineasTicket(p: PedidoDetalle): LineaTicket[] {
  const d = datosComanda(p);
  const l: LineaTicket[] = [...cabecera(p)];
  if (p.cliente) l.push(texto(`Cliente: ${p.cliente}`));
  l.push(texto(`${d.recojo ? "Recojo en tienda" : "Entrega"}: ${d.dia} ${d.horaEntrega}`), RAYA);
  for (const i of p.items ?? []) l.push(fila(`${i.cantidad}× ${i.producto} ${i.talla}`, soles(i.subtotal)), ...detalleItem(i));
  l.push(RAYA);
  if (Number(p.costoEnvio) > 0) l.push(fila("Envío", soles(p.costoEnvio)));
  if (Number(p.descuento) > 0) l.push(fila("Descuento", `- ${soles(p.descuento)}`));
  l.push(fila("TOTAL", soles(d.total), true), fila("Pagado", soles(d.totalPagado)));
  if (!d.pagado) l.push(fila("SALDO", soles(d.saldo), true));
  l.push(RAYA, texto("Gracias por tu compra", { centro: true }), texto("No es comprobante de pago", { centro: true }), texto(`Impreso ${ahora()}`, { centro: true }));
  return l;
}
