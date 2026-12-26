import type { Tour } from "../tour.types";

export const TOUR_IMPRESORAS: Tour = {
  id: "impresoras",
  pasos: [
    {
      titulo: "Impresoras",
      texto:
        "<p>Las impresoras de la tienda, cada una con su nombre: Recepción, Producción…</p>" +
        "<p><strong>En el flujo:</strong> entra una venta → la comanda sale sola en cada impresora. Nadie tiene que llevar el papel.</p>",
    },
    {
      elemento: "impresoras-nueva",
      titulo: "Registrar",
      texto: "<p>Ponle nombre, elige si saca la <strong>comanda</strong> o el <strong>ticket de venta</strong>, y el ancho del papel.</p>",
      roles: ["admin"],
      lado: "bottom",
    },
    {
      elemento: "impresoras-lista",
      titulo: "Conectar",
      texto:
        "<p>En el equipo que está cerca de la impresora, pulsa <strong>Conectar a este equipo</strong> y haz una prueba.</p>" +
        "<p>Ese equipo debe quedarse encendido y con el sistema abierto. Si la impresora se desconecta, sale un aviso arriba.</p>",
      lado: "bottom",
    },
    {
      elemento: "impresoras-recientes",
      titulo: "Qué salió",
      texto: "<p>Si una impresión dice <strong>No salió</strong>, reinténtala desde los tres puntos. Para reimprimir un pedido, ábrelo y usa «Ver comanda».</p>",
      lado: "top",
    },
  ],
};
