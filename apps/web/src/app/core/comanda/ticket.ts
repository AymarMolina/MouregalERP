import type { Casilla, LineaCasilla, LineaTicket } from "@erp/shared";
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
  return [texto(p.codigo, { centro: true, negrita: true, grande: true }), RAYA];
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

/**
 * La comanda para la ticketera: las mismas casillas y datos que `htmlComanda`,
 * pero dibujadas por la impresora. Pesa unos 2 KB; como imagen pesaba 93 KB y
 * por Bluetooth tardaba demasiado.
 */
export function lineasComanda(p: PedidoDetalle, observaciones: readonly ObservacionPedido[] = []): LineaTicket[] {
  const d = datosComanda(p);
  const n = (t: string): LineaCasilla => ({ texto: t });
  const negrita = (t: string): LineaCasilla => ({ texto: t, negrita: true });
  const alta = (t: string): LineaCasilla => ({ texto: t, negrita: true, alto: 2 });
  const grande = (t: string): LineaCasilla => ({ texto: t, negrita: true, ancho: 2, alto: 2 });
  const si = (t: string | null | undefined, f: (t: string) => LineaCasilla) => (t ? [f(t)] : []);

  const filas: Casilla[][] = [[{ titulo: "Pedido", centro: true, lineas: [{ texto: p.codigo, negrita: true, ancho: 3, alto: 3 }] }]];
  filas.push([
    { titulo: "Entrega", lineas: [negrita(d.dia), grande(d.horaEntrega)] },
    d.recojo
      ? { titulo: "Tipo", lineas: [alta("RECOGE EN TIENDA")] }
      : { titulo: "Sale de tienda", lineas: [negrita(d.salidaDiaAntes ? "Día anterior" : ""), grande(d.horaSalida)] },
  ]);
  if (p.anonimo) filas.push([{ centro: true, invertido: true, lineas: [grande("ENVÍO ANÓNIMO"), n("No decir quién lo envía"), n("Tarjeta sin firma")] }]);

  const items = p.items ?? [];
  const arreglos = items.flatMap((i, k): LineaCasilla[] => {
    const cambios = i.cambios.map((c) => lineaCambio(c.descripcion));
    return [
      ...(k ? [n("- ".repeat(14))] : []),
      alta(`${i.cantidad}× ${i.producto} [${i.talla}]`),
      ...si([i.flor, i.papel].filter(Boolean).join(" · "), n),
      ...cambios.filter((c) => !c.adicional).map((c) => negrita(c.texto)),
      ...i.extras.map((e) => negrita(`+ ${e}`)),
      ...cambios.filter((c) => c.adicional).map((c) => negrita(c.texto)),
    ];
  });
  filas.push([{ titulo: items.length > 1 ? "Arreglos" : "Arreglo", lineas: arreglos.length ? arreglos : si(p.resumen, alta) }]);

  if (observaciones.length)
    filas.push([
      {
        titulo: "Observaciones",
        lineas: observaciones.flatMap((o) => [
          negrita(o.descripcion),
          ...(o.respuesta
            ? [n(`${o.estado === "rechazada" ? "No va" : "Producción"}: ${o.respuesta}`)]
            : o.estado === "abierta"
              ? [n("Sin respuesta de Producción")]
              : []),
        ]),
      },
    ]);

  if (d.recojo) filas.push([{ titulo: "Recoge", lineas: [alta(p.cliente ?? "Cliente"), ...si(p.telefonoCliente, n)] }]);
  else {
    filas.push([{ titulo: "Para", lineas: [alta(p.nombreReceptor ?? ""), ...si(p.telefonoReceptor, n)] }]);
    filas.push([{ titulo: "Dirección", lineas: [...si(p.distrito?.toUpperCase(), negrita), ...si(p.direccion, n), ...si(p.referencia && `Ref.: ${p.referencia}`, n)] }]);
    // Anónimo: la comanda va pegada al ramo; quien lo recibe no debe ver al cliente.
    if (p.cliente && !p.anonimo) filas.push([{ titulo: "Cliente", lineas: [n([p.cliente, p.telefonoCliente].filter(Boolean).join(" · "))] }]);
  }

  filas.push(
    d.pagado
      ? [{ titulo: "Pago", lineas: [grande("PAGADO")] }, { titulo: "Total", lineas: [grande(soles(d.total))] }]
      : [
          { titulo: "Cobrar al entregar", invertido: true, lineas: [grande(soles(d.saldo))] },
          { titulo: "Pagó", lineas: [negrita(soles(d.totalPagado)), negrita(`de ${soles(d.total)}`)] },
        ],
  );
  if (p.dedicatoria) filas.push([{ titulo: "Dedicatoria", lineas: [n(`"${p.dedicatoria}"`)] }]);
  return [{ tipo: "casillas", filas }, texto(`Impreso ${ahora()}`, { centro: true })];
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
