import type { Tour } from "../tour.types";

export const TOUR_RECLAMOS: Tour = {
  id: "reclamos",
  pasos: [
    {
      titulo: "Reclamos",
      texto:
        "<p>Los reclamos de los clientes: demora, arreglo mal hecho, flor equivocada o que llegó dañado.</p>" +
        "<p><strong>Quién la usa:</strong> vendedora, recepción y administrador. Producción solo los ve.</p>" +
        "<p><strong>En el flujo:</strong> se registran en el detalle del pedido → aquí se resuelven, rehaciendo el arreglo o cerrándolos con una nota.</p>",
    },
    {
      elemento: "reclamos-pestanas",
      titulo: "Por estado",
      texto:
        "<p><strong>Abiertos</strong> esperan una solución. <strong>Rehechos</strong> ya tienen su reposición. <strong>Cerrados</strong> se resolvieron sin rehacer el arreglo.</p>",
      lado: "bottom",
    },
    {
      elemento: "reclamos-tabla",
      titulo: "Resolver un reclamo",
      texto:
        "<ul>" +
        "<li><strong>Rehacer y reenviar:</strong> crea un pedido de reposición sin costo, con el mismo arreglo y destino. Pasa por Producción y descuenta stock.</li>" +
        "<li><strong>Cerrar sin rehacer:</strong> anota cómo se resolvió (por ejemplo, se le devolvió el envío).</li>" +
        "</ul>" +
        "<p>Las acciones están en los tres puntos de cada fila.</p>",
      roles: ["admin", "vendedora", "recepcion"],
      lado: "top",
    },
  ],
};
