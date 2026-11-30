import type { PedidoDetalle } from "../pedidos/pedidos.types";
import { hoyLima, diasDesdeHoy, hora, soles } from "../util/formato";

/**
 * Comanda impresa: el papelito que se pega al ramo para saber de quién es.
 * Ticket de 80 mm (impresora térmica); en una impresora común sale como una
 * tira angosta arriba de la hoja.
 *
 * Muestra el código del pedido, los arreglos, cuándo debe salir y a qué hora
 * debe llegar, a quién va y si ya está pagado o cuánto falta cobrar.
 */

/** Minutos antes de la hora de entrega en que el pedido debe salir de la tienda. */
export const MINUTOS_ANTES_DE_SALIR = 60;

const DIAS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

/** "Hoy", "Mañana" o "Lun 07/12". */
function dia(fechaIso: string): string {
  if (fechaIso === hoyLima()) return "Hoy";
  if (fechaIso === diasDesdeHoy(1)) return "Mañana";
  const [a, m, d] = fechaIso.split("-").map(Number);
  const semana = DIAS[new Date(Date.UTC(a, m - 1, d, 12)).getUTCDay()];
  return `${semana} ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}`;
}

/** Resta minutos a una hora "HH:MM" (y dice si cae el día anterior). */
function restarMinutos(h: string, minutos: number): { hora: string; diaAntes: boolean } {
  const [hh, mm] = hora(h).split(":").map(Number);
  let total = hh * 60 + mm - minutos;
  const diaAntes = total < 0;
  if (diaAntes) total += 24 * 60;
  return { hora: `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`, diaAntes };
}

function esc(texto: string | null | undefined): string {
  return (texto ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Datos de la comanda ya calculados (también los usa la vista previa en pantalla). */
export function datosComanda(p: PedidoDetalle) {
  const total = Number(p.total);
  const pagado = Number(p.totalPagado);
  const saldo = Math.max(0, Math.round((total - pagado) * 100) / 100);
  const recojo = p.tipoEntrega === "recojo";
  const salida = restarMinutos(p.horaEntrega, MINUTOS_ANTES_DE_SALIR);
  return {
    codigo: p.codigo,
    dia: dia(p.fechaEntrega),
    horaEntrega: hora(p.horaEntrega),
    recojo,
    horaSalida: salida.hora,
    salidaDiaAntes: salida.diaAntes,
    pagado: saldo === 0,
    saldo,
    totalPagado: pagado,
    total,
  };
}

/** HTML completo de la comanda (documento independiente, listo para imprimir). */
export function htmlComanda(p: PedidoDetalle): string {
  const d = datosComanda(p);
  const items = (p.items ?? [])
    .map((i) => {
      const detalle = [i.flor, i.papel, ...i.extras.map((e) => `+ ${e}`)].filter(Boolean).map(esc).join(" · ");
      const cambios = i.cambios.map((c) => `<div class="cambio">${esc(c.descripcion)}</div>`).join("");
      return `<div class="item"><div class="prod">${i.cantidad} × ${esc(i.producto)} <span class="talla">${esc(i.talla)}</span></div>${detalle ? `<div class="det">${detalle}</div>` : ""}${cambios}</div>`;
    })
    .join("");
  const resumen = !p.items?.length && p.resumen ? `<div class="item"><div class="prod">${esc(p.resumen)}</div></div>` : "";

  const cuandoSale = d.recojo
    ? `<div class="sale">RECOGE EN TIENDA</div>`
    : `<div class="sale">SALE A LAS ${d.horaSalida}${d.salidaDiaAntes ? " (día anterior)" : ""}</div>`;

  const destino = d.recojo
    ? `<div class="fila"><b>Recoge:</b> ${esc(p.cliente ?? "Cliente")}${p.telefonoCliente ? ` · ${esc(p.telefonoCliente)}` : ""}</div>`
    : `<div class="fila"><b>Para:</b> ${esc(p.nombreReceptor)}${p.telefonoReceptor ? ` · ${esc(p.telefonoReceptor)}` : ""}</div>` +
      `<div class="fila">${p.distrito ? `<b>${esc(p.distrito)}</b> · ` : ""}${esc(p.direccion)}</div>` +
      (p.referencia ? `<div class="fila ref">Ref.: ${esc(p.referencia)}</div>` : "") +
      // Anónimo: la comanda va pegada al ramo; quien lo recibe no debe ver al cliente.
      (p.cliente && !p.anonimo ? `<div class="fila"><b>Cliente:</b> ${esc(p.cliente)}${p.telefonoCliente ? ` · ${esc(p.telefonoCliente)}` : ""}</div>` : "");

  const anonimo = p.anonimo
    ? `<div class="anon">ENVÍO ANÓNIMO<div class="anon-sub">No decir quién lo envía · tarjeta sin firma</div></div>`
    : "";

  const pago = d.pagado
    ? `<div class="pago ok">PAGADO ${soles(d.total)}</div>`
    : `<div class="pago debe">SALDO POR COBRAR ${soles(d.saldo)}</div><div class="fila centro">Pagó ${soles(d.totalPagado)} de ${soles(d.total)}</div>`;

  const dedicatoria = p.dedicatoria ? `<div class="sep"></div><div class="etq">Dedicatoria</div><div class="dedi">“${esc(p.dedicatoria)}”</div>` : "";
  const impreso = new Date().toLocaleString("es-PE", { timeZone: "America/Lima", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Comanda ${esc(p.codigo)}</title><style>
@page{size:80mm auto;margin:0}
*{box-sizing:border-box;margin:0;padding:0}
body{width:80mm;padding:4mm 4mm 6mm;font:13px/1.3 Arial,Helvetica,sans-serif;color:#000;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.marca{text-align:center;font-size:11px;letter-spacing:.25em;font-weight:700}
.codigo{text-align:center;font-size:34px;font-weight:800;letter-spacing:.02em;margin:1mm 0}
.sep{border-top:1.5px dashed #000;margin:2.5mm 0}
.etq{font-size:10px;font-weight:700;letter-spacing:.15em;text-transform:uppercase}
.entrega{text-align:center;font-size:22px;font-weight:800}
.sale{text-align:center;font-size:15px;font-weight:700;border:2px solid #000;padding:1mm;margin-top:1.5mm}
.item{margin:1.5mm 0}
.prod{font-size:16px;font-weight:700}
.talla{border:1.5px solid #000;padding:0 1.5mm;font-size:13px}
.det{font-size:12px}
.cambio{font-size:12px;font-style:italic}
.fila{margin:.8mm 0}
.ref{font-size:12px}
.centro{text-align:center}
.pago{text-align:center;font-size:17px;font-weight:800;padding:1.5mm;margin-top:1mm}
.pago.ok{border:2px solid #000}
.pago.debe{background:#000;color:#fff}
.dedi{font-size:13px;font-style:italic;margin-top:1mm}
.anon{background:#000;color:#fff;text-align:center;font-size:17px;font-weight:800;padding:1.5mm;margin-top:1.5mm;letter-spacing:.04em}
.anon-sub{font-size:11px;font-weight:600;letter-spacing:0}
.pie{margin-top:3mm;text-align:center;font-size:10px}
</style></head><body>
<div class="marca">MOUREGAL</div>
<div class="codigo">${esc(p.codigo)}</div>
<div class="etq centro">Entrega</div>
<div class="entrega">${d.dia} · ${d.horaEntrega}</div>
${cuandoSale}
${anonimo}
<div class="sep"></div>
${items}${resumen}
<div class="sep"></div>
${destino}
<div class="sep"></div>
${pago}
${dedicatoria}
<div class="pie">Impreso ${impreso}</div>
</body></html>`;
}

let cola: Promise<void> = Promise.resolve();

/**
 * Imprime la comanda en un iframe oculto. Las impresiones se encolan: si llegan
 * varios pedidos juntos, salen uno detrás de otro y no se pisan.
 *
 * Para que salga sin el cuadro de diálogo, Chrome debe abrirse con
 * `--kiosk-printing` (imprime directo en la impresora predeterminada).
 */
export function imprimirComanda(p: PedidoDetalle): Promise<void> {
  cola = cola.then(() => imprimirUna(p)).catch(() => undefined);
  return cola;
}

function imprimirUna(p: PedidoDetalle): Promise<void> {
  return new Promise((listo) => {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument!;
    doc.open();
    doc.write(htmlComanda(p));
    doc.close();
    const win = iframe.contentWindow!;
    let terminado = false;
    const fin = () => {
      if (terminado) return;
      terminado = true;
      setTimeout(() => iframe.remove(), 500);
      listo();
    };
    win.addEventListener("afterprint", fin);
    // Si el navegador no avisa "afterprint", no trabar la cola.
    setTimeout(fin, 60_000);
    setTimeout(() => {
      win.focus();
      win.print();
      // En Chrome print() bloquea hasta cerrar el diálogo; al volver, ya terminó.
      fin();
    }, 150);
  });
}
