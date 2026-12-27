import type { AnchoPapel } from "@erp/shared";
import type { ObservacionPedido } from "../pedidos/pausas.service";
import type { PedidoDetalle } from "../pedidos/pedidos.types";
import { LOGO_ALTO_MM, LOGO_ANCHO_MM, LOGO_TICKET } from "./logo-ticket";
import { hoyLima, diasDesdeHoy, hora, soles } from "../util/formato";

/**
 * Comanda impresa: el papelito que se pega al ramo para saber de quién es.
 * Ticket de 80 mm (impresora térmica); en una impresora común sale como una
 * tira angosta arriba de la hoja.
 *
 * Muestra el código del pedido, los arreglos, cuándo debe salir y a qué hora
 * debe llegar, a quién va y si ya está pagado o cuánto falta cobrar. Cada
 * arreglo lleva su flor y papel, y cada extra o adicional en su propia línea
 * con «+», para que en la mesa no se pase nada. Al final, «Observaciones»: las
 * consultas a Producción del pedido con su respuesta.
 */

/** Minutos antes de la hora de entrega en que el pedido debe salir de la tienda. */
export const MINUTOS_ANTES_DE_SALIR = 60;

const DIAS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

/** "Hoy", "Mañana" o "Lun 07/12". */
export function diaCorto(fechaIso: string): string {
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
    dia: diaCorto(p.fechaEntrega),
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

/**
 * Un cambio del ítem como línea de la comanda. Los adicionales («Adicional:
 * Peluche», «Adicional: Girasol ×3») van como «+ Peluche»; el cambio de flor o
 * papel, como «Flor: Girasol» (la flor original no se guarda en el pedido).
 */
export function lineaCambio(descripcion: string): { texto: string; adicional: boolean } {
  const adicional = /^Adicional:\s*(.+)$/i.exec(descripcion);
  if (adicional) return { texto: `+ ${adicional[1]}`, adicional: true };
  const cambio = /^Cambio de (flor|papel):\s*(.+)$/i.exec(descripcion);
  if (cambio) return { texto: `${cambio[1] === "papel" ? "Papel" : "Flor"} cambiada: ${cambio[2]}`, adicional: false };
  return { texto: descripcion, adicional: false };
}

/** HTML completo de la comanda (documento independiente, listo para imprimir). */
export function htmlComanda(p: PedidoDetalle, observaciones: readonly ObservacionPedido[] = [], ancho: AnchoPapel = 80): string {
  const d = datosComanda(p);
  // Etiqueta en cuadritos: cada dato en su casilla con un título pequeño arriba.
  const items =
    (p.items ?? [])
      .map((i) => {
        const base = [i.flor, i.papel].filter(Boolean).map(esc).join(" · ");
        const cambios = i.cambios.map((c) => lineaCambio(c.descripcion));
        const lineas = [
          ...cambios.filter((c) => !c.adicional).map((c) => `<div class="cambio">${esc(c.texto)}</div>`),
          ...i.extras.map((e) => `<div class="mas">+ ${esc(e)}</div>`),
          ...cambios.filter((c) => c.adicional).map((c) => `<div class="mas">${esc(c.texto)}</div>`),
        ].join("");
        return `<div class="item"><div class="prod"><span class="cant">${i.cantidad}×</span> ${esc(i.producto)} <span class="talla">${esc(i.talla)}</span></div>${base ? `<div class="det">${base}</div>` : ""}${lineas}</div>`;
      })
      .join("") || (p.resumen ? `<div class="item"><div class="prod">${esc(p.resumen)}</div></div>` : "");

  const casilla = (titulo: string, contenido: string, clase = "") =>
    `<div class="c ${clase}"><div class="etq">${titulo}</div>${contenido}</div>`;

  const filaEntrega =
    `<div class="r r2">` +
    casilla("Entrega", `<div class="dia">${d.dia}</div><div class="hora">${d.horaEntrega}</div>`) +
    (d.recojo
      ? casilla("Tipo", `<div class="recojo">RECOGE EN TIENDA</div>`)
      : casilla(
          "Sale de tienda",
          `<div class="dia">${d.salidaDiaAntes ? "Día anterior" : "&nbsp;"}</div><div class="hora">${d.horaSalida}</div>`,
        )) +
    `</div>`;

  const anonimo = p.anonimo
    ? `<div class="r c negro"><div class="anon">ENVÍO ANÓNIMO</div><div class="anon-sub">No decir quién lo envía · tarjeta sin firma</div></div>`
    : "";

  const destino = d.recojo
    ? `<div class="r">${casilla("Recoge", `<div class="nombre">${esc(p.cliente ?? "Cliente")}</div>${p.telefonoCliente ? `<div class="tel">${esc(p.telefonoCliente)}</div>` : ""}`)}</div>`
    : `<div class="r">${casilla(
        "Para",
        `<div class="nombre">${esc(p.nombreReceptor)}</div>${p.telefonoReceptor ? `<div class="tel">${esc(p.telefonoReceptor)}</div>` : ""}`,
      )}</div>` +
      `<div class="r">${casilla(
        "Dirección",
        `${p.distrito ? `<div class="distrito">${esc(p.distrito)}</div>` : ""}<div>${esc(p.direccion)}</div>${p.referencia ? `<div class="ref">Ref.: ${esc(p.referencia)}</div>` : ""}`,
      )}</div>` +
      // Anónimo: la comanda va pegada al ramo; quien lo recibe no debe ver al cliente.
      (p.cliente && !p.anonimo
        ? `<div class="r">${casilla("Cliente", `<div>${esc(p.cliente)}${p.telefonoCliente ? ` · ${esc(p.telefonoCliente)}` : ""}</div>`)}</div>`
        : "");

  const pago = d.pagado
    ? `<div class="r r2">${casilla("Pago", `<div class="estado-pago">PAGADO</div>`)}${casilla("Total", `<div class="monto">${soles(d.total)}</div>`)}</div>`
    : `<div class="r r2">${casilla("Cobrar al entregar", `<div class="monto">${soles(d.saldo)}</div>`, "negro")}${casilla("Pagó", `<div class="monto-chico">${soles(d.totalPagado)} de ${soles(d.total)}</div>`)}</div>`;

  // Lo que se pidió por «¿Algo especial?» y lo que respondió Producción.
  const obs = observaciones.length
    ? `<div class="r">${casilla(
        "Observaciones",
        observaciones
          .map(
            (o) =>
              `<div class="obs"><div class="obs-txt">${esc(o.descripcion)}</div>${
                o.respuesta
                  ? `<div class="obs-resp">${o.estado === "rechazada" ? "No va" : "Producción"}: ${esc(o.respuesta)}</div>`
                  : o.estado === "abierta"
                    ? `<div class="obs-resp">Sin respuesta de Producción</div>`
                    : ""
              }</div>`,
          )
          .join(""),
      )}</div>`
    : "";

  const dedicatoria = p.dedicatoria ? `<div class="r">${casilla("Dedicatoria", `<div class="dedi">“${esc(p.dedicatoria)}”</div>`)}</div>` : "";
  const impreso = new Date().toLocaleString("es-PE", { timeZone: "America/Lima", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Comanda ${esc(p.codigo)}</title><style>
@page{size:${ancho}mm auto;margin:0}
*{box-sizing:border-box;margin:0;padding:0}
body{width:${ancho}mm;padding:3mm 3mm 5mm;font:12.5px/1.3 Arial,Helvetica,sans-serif;color:#000;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.logo{display:block;width:${LOGO_ANCHO_MM}mm;height:${LOGO_ALTO_MM}mm;margin:0 auto 2.5mm}
.tabla{border:2px solid #000;border-radius:2mm;overflow:hidden}
.r{border-bottom:1.5px solid #000}
.r:last-child{border-bottom:0}
.r2{display:grid;grid-template-columns:1fr 1fr}
.r2>.c+.c{border-left:1.5px solid #000}
.c{padding:1.6mm 2.2mm 1.8mm}
.etq{font-size:8.5px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;margin-bottom:.6mm}
.cabecera{display:grid;grid-template-columns:auto 1fr;align-items:center}
.marca{padding:2mm 2.5mm;font-size:10px;font-weight:800;letter-spacing:.22em;border-right:1.5px solid #000;writing-mode:vertical-rl;transform:rotate(180deg);text-align:center}
.codigo{font-size:30px;font-weight:800;text-align:center;letter-spacing:.02em;line-height:1.1}
.dia{font-size:13px;font-weight:700}
.hora{font-size:24px;font-weight:800;line-height:1.05}
.recojo{font-size:15px;font-weight:800;line-height:1.15;margin-top:1mm}
.negro{background:#000;color:#fff}
.anon{text-align:center;font-size:16px;font-weight:800;letter-spacing:.05em}
.anon-sub{text-align:center;font-size:10.5px;font-weight:600}
.item+.item{margin-top:1.4mm;padding-top:1.4mm;border-top:1px dotted #000}
.prod{font-size:15px;font-weight:700;line-height:1.2}
.cant{font-weight:800}
.talla{display:inline-block;border:1.5px solid #000;border-radius:1mm;padding:0 1.4mm;font-size:12px;line-height:1.3}
.det{font-size:11.5px;margin-top:.4mm}
.cambio{font-size:12px;font-weight:700;margin-top:.4mm}
.mas{font-size:12.5px;font-weight:800;margin-top:.4mm}
.obs+.obs{margin-top:1.2mm;padding-top:1.2mm;border-top:1px dotted #000}
.obs-txt{font-size:12.5px;font-weight:700}
.obs-resp{font-size:11.5px;font-style:italic;margin-top:.3mm}
.nombre{font-size:15px;font-weight:700}
.tel{font-size:12.5px}
.distrito{font-weight:800;text-transform:uppercase;font-size:12px}
.ref{font-size:11px;margin-top:.4mm}
.estado-pago{font-size:17px;font-weight:800}
.monto{font-size:17px;font-weight:800}
.monto-chico{font-size:12.5px;font-weight:700}
.dedi{font-size:12.5px;font-style:italic}
.pie{margin-top:1.8mm;text-align:center;font-size:9.5px}
</style></head><body>
<img class="logo" src="${LOGO_TICKET}" alt="Mouregal">
<div class="tabla">
<div class="r cabecera"><div class="marca">MOUREGAL</div><div class="c"><div class="etq" style="text-align:center">Pedido</div><div class="codigo">${esc(p.codigo)}</div></div></div>
${filaEntrega}
${anonimo}
<div class="r">${casilla(`Arreglo${(p.items?.length ?? 0) > 1 ? "s" : ""}`, items)}</div>
${obs}
${destino}
${pago}
${dedicatoria}
</div>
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
export function imprimirComanda(p: PedidoDetalle, observaciones: readonly ObservacionPedido[] = [], copias = 1): Promise<void> {
  return imprimirHtml(htmlComanda(p, observaciones), copias);
}

/** Imprime un documento completo en la impresora predeterminada, en la misma cola. */
export function imprimirHtml(html: string, copias = 1): Promise<void> {
  for (let n = 0; n < Math.max(1, copias); n++) cola = cola.then(() => imprimirUna(html)).catch(() => undefined);
  return cola;
}

function imprimirUna(html: string): Promise<void> {
  return new Promise((listo) => {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument!;
    doc.open();
    doc.write(html);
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
