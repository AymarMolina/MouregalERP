# CLAUDE.md — ERP Florería Mouregal

Contexto para Claude Code. La especificación funcional completa está en [`ERP-Floreria-Especificacion-Claude-Code.md`](ERP-Floreria-Especificacion-Claude-Code.md) (no existe `SPEC.md`). El manual de usuario está en [`docs/Manual-de-usuario-ERP-Mouregal.pdf`](docs/Manual-de-usuario-ERP-Mouregal.pdf). Todo el código, la UI y los mensajes están en **español**.

## Estado del proyecto

- **Fases 1–5 del spec: hechas.** Base, catálogo e inventario, cotizador y pedidos (varios ítems), producción con Kardex y merma, delivery, pagos, compras y reportes.
- **Fase 6 (Shopify + WhatsApp): Shopify hecho (2026-12-07), WhatsApp pendiente.** Las notificaciones al cliente hoy son un stub que solo escribe en el log (`apps/api/src/modules/notificaciones`).

## Stack y comandos

pnpm workspaces: `apps/api` (NestJS 10 + Drizzle + Postgres/Neon), `apps/web` (Angular 19 standalone + signals + Tailwind 3 + Chart.js), `packages/shared` (zod, enums, reglas de negocio puras).

```bash
pnpm install
pnpm demo              # build shared + API (:3000) + web (:4200) juntos
pnpm build:shared      # OBLIGATORIO antes de compilar api/web si tocaste packages/shared
pnpm db:migrate        # aplica migraciones (usa DATABASE_URL_UNPOOLED)
pnpm db:seed           # usuarios dev + catálogo de la sección 11 (idempotente)
pnpm --filter @erp/shared test   # vitest, reglas puras
pnpm --filter api test           # jest: unitarios + integración + e2e HTTP sobre PGlite (sin DB ni .env)
                                 # src/test/flujos.e2e.spec.ts: flujos completos por rol (venta→armado→despacho→cobro→entrega,
                                 # entrega con saldo, 409 sin stock, consulta con ajustePrecio, cancelación y merma, compras)
pnpm --filter api lint           # eslint --fix (también formatea con prettier)
cd apps/web && npx ng build      # verifica plantillas y tipos de la web
```

**Producción (Railway + Neon):** guía en [`docs/DESPLIEGUE-RAILWAY.md`](docs/DESPLIEGUE-RAILWAY.md).
- Un solo servicio: `railway.json` corre `pnpm run build:prod` y `pnpm run start:prod`.
  - `start:prod` aplica las migraciones con `dist/db/migrar.js` (drizzle-orm, sin drizzle-kit) y levanta el API.
  - Con `NODE_ENV=production`, el API sirve la web compilada (`apps/web/dist/web/browser`) y responde `index.html` a toda ruta que no sea `/api`.
- Salud: `GET /api/salud` (pública).
- Producción **no** usa `db:seed`.
  - Los usuarios se crean con `pnpm --filter api usuario:crear --email … --nombre "…" --rol …`. Sin `--password`, genera una contraseña y la muestra una vez.
  - El catálogo de ejemplo, opcional, se carga con `pnpm --filter api db:seed:produccion`.
  - El catálogo real de WhatsApp (118 ramos) se importa con `pnpm --filter api catalogo:importar [--dry-run]`. Lee `src/db/catalogo-whatsapp.json`, que sale de `INFODEMOURGAL/Mouregal_productos.xlsx` (fuera de git).
    - Crea cada ramo con talla M, su precio y la foto `/productos/catalogo/<sku>.webp`, **sin receta**. Mientras no tenga receta, no se puede vender.
    - Es idempotente y no duplica nombres que ya existen.
  - El catálogo maestro (`INFODEMOURGAL/MORUEGAL_CATALOGOS.xlsx`, fuera de git) se carga con `pnpm --filter api maestros:importar [--dry-run]`.
    - Lee `src/db/maestro-insumos.json` (147 flores e insumos con nombre) y `src/db/catalogo-excel.json` (31 productos que no estaban). Es idempotente.
    - Los insumos llevan su código del Excel (FLO-xxx, INS-xxx), stock 0 y costo 0, porque el Excel aún no tiene precios de compra.
    - Si ya existe un insumo con el mismo nombre, no se crea: así pasó con 9 que coinciden con los de prueba (Rosa roja → ROS-ROJ…).
    - Se dejaron fuera las 4 bromelias sin nombre, las 4 flores "por clasificar", las 6 portadas de colección y 7 repetidos con otro nombre.
    - Box Amor de Mamá tiene precio por cantidad (S/ 34.90 desde 3 unidades, S/ 27.90 desde 6). Va en la descripción, porque el ERP no maneja escalas.
    - Rama de desarrollo de Neon (2026-11-30): 155 insumos y 155 productos.
  - **Limpiar ventas de prueba:** `pnpm --filter api ventas:limpiar [--produccion] [--confirmar]` (`src/db/limpiar-ventas.ts`). Sin `--confirmar` solo cuenta. Las tablas van en `src/db/tablas-ventas.ts`: agrega ahí toda tabla nueva ligada a pedidos, pagos o clientes.
    - Borra pedidos (con todo lo suyo y sus fotos), pagos, cajas, clientes, comprobantes del ERP (no los de Nubefact), ramos personalizados, suscripciones del club, pedidos de Shopify y gastos.
    - Devuelve el stock: borra el Kardex con referencia `pedido`, `ramo` y `club` y recalcula saldos y stock. Compras, ajustes, apertura y merma de almacén se quedan.
    - Reinicia los correlativos de pedidos, ramos y suscripciones. El de comprobantes **no**, para no chocar con números ya usados en Nubefact.
    - `--produccion` toma `DATABASE_URL` de `apps/api/.env.produccion` (ignorado por git). Las fotos de esa base están en el volumen de Railway y no se borran.
    - Se niega si corre con NODE_ENV=production.
  - **Bases separadas** (2026-12-14): el local usa la rama de desarrollo de Neon (`.env`, `ep-ancient-poetry…`) y producción la rama `production` (`ep-summer-darkness…`). Antes Railway usaba la de desarrollo.
    - La de producción se creó con las migraciones y `pnpm --filter api catalogo:copiar [--confirmar]` (`src/db/copiar-catalogo.ts`).
    - El script copia de `.env` a `.env.produccion` el catálogo y la configuración: insumos con stock 0, productos, recetas, reglas, extras, distritos, tarifario, club, ramos, Shopify, facturación y correlativos.
    - No copia usuarios, proveedores, compras, Kardex ni ventas. Se niega si el destino ya tiene pedidos o Kardex.
    - Para crear usuarios en producción desde local: `$env:DOTENV_CONFIG_PATH=".env.produccion"` y luego `pnpm usuario:crear …` en `apps/api`.
    - Se corrió en la rama de desarrollo el 2026-11-30: 0 pedidos, 0 clientes y stock cuadrado con el Kardex.
  - **Recetas de prueba** (no son reales): `pnpm --filter api recetas:prueba [--dry-run]` (`src/db/recetas-prueba.ts`).
    - Solo llena las tallas sin receta, y nunca pisa una existente.
    - Las flores salen de la descripción ("06 rosas rojas") o, si no lo dice, de la flor principal con una cantidad según el precio. La de mayor cantidad pasa a ser la flor principal del producto.
    - Suma papel, cinta, follaje y tarjeta, y un complemento por grupo (peluche, chocolate, globo…).
    - Usa primero los insumos de prueba que tienen stock (PAP-KRA, CIN-SAT, EUC-VER, CAJ-RED, PEL-OSS).
    - Rama de desarrollo de Neon (2026-11-30): 142 productos con receta de prueba. 72 se pueden vender. Los otros 83 dependen de insumos con stock 0.
    - Hay que reemplazarlas por las reales en Recetas.
- La lista de dependencias con scripts de instalación permitidos (`onlyBuiltDependencies`) está en `pnpm-workspace.yaml`. pnpm 10 ya no la lee desde `package.json`.

Usuarios dev (seed): `admin|vendedora|produccion|almacen|delivery|recepcion@mouregal.pe`, contraseña `dev12345`.

`apps/api/.env` **no está en git** (tiene la URL de Neon). Copia `apps/api/.env.example` y pide los valores. Variables nuevas además de las del spec: `CORS_ORIGIN`, `TRUST_PROXY`, `PAGOS_LINK_BASE` (stub de links de pago), `PERMITIR_ENTREGA_CON_SALDO`.

## App instalable y modo sin conexión (PWA)

- La web es una **PWA**: `@angular/service-worker` (`ngsw-config.json`, solo en el build de producción) y `public/manifest.webmanifest`. Se instala desde Chrome/Edge en PC, laptop o tablet y abre sin internet. Las fotos de `/productos` se guardan al verlas (`installMode: lazy`), no al instalar: sin conexión solo salen las ya vistas.
- **Actualización tras desplegar** (`core/offline/actualizacion.service.ts`): busca versión nueva al abrir, cada 5 min y al volver a la pestaña, y la aplica en la siguiente navegación (sin perder un formulario a medias). Antes, la app seguía en la versión vieja hasta cerrar todas las pestañas.
- **Lectura sin conexión** (`core/offline/`):
  - `offline.interceptor.ts` guarda cada GET del API en IndexedDB (`mouregal-erp`, clave `<userId>|<url>`). Si un GET falla por red, responde con la última copia.
  - `esFallaDeRed()` cuenta como "sin red" los estados 0, 502, 503 y **504**: sin red, el service worker de Angular devuelve 504, no 0.
  - `ConexionService` muestra el aviso "Sin conexión" en el marco y prueba `/api/salud` cada 15 s. Al volver, el aviso se quita solo.
  - Sin red, la sesión **no** se cierra: se entra con el usuario guardado (`erp_usuario`) y el token se renueva al volver. Logout borra la copia de ese usuario.
- **Lo que no es GET falla** con "Sin conexión… necesita conexión". No hay cola de escrituras: crear pedidos, cobrar o cambiar estados necesita al servidor (stock compartido). Una cola para acciones seguras (consumo, entregado, cobro en efectivo) es el siguiente paso posible.
- Probar el modo sin conexión exige el build de producción (`ng build` + API con `NODE_ENV=production`); con `ng serve` el service worker está apagado.

## Base de datos y migraciones

- Migraciones en `apps/api/drizzle/`. Nunca `drizzle-kit push`: `pnpm db:generate` → revisar el SQL → `pnpm db:migrate`.
- `drizzle-kit generate` no se conecta, pero el config exige la variable: `DATABASE_URL_UNPOOLED=postgres://x@localhost/x npx drizzle-kit generate --name <nombre>`.
- `0000` — esquema completo (sección 4 del spec).
- `0001_insumo_caja_token_version` — agrega `insumos.es_caja` (reemplaza la detección por prefijo `CAJ`; la migración marca las cajas existentes con un UPDATE) y `usuarios.token_version` (revocación de sesiones al hacer logout). Solo agrega columnas.
- `0008_caja_clientes_cobrador` (2026-11-26, diseño Mouregal) — agrega `cajas`, `caja_movimientos`, `cliente_fechas`, `pagos.registrado_por` y un índice único parcial (una caja abierta por usuario, escrito a mano al final del SQL). Solo agrega.
- `0009_pedido_comanda_impresa` (2026-11-30) — agrega `pedidos.comanda_impresa_at`. Aplicada en la rama de desarrollo de Neon.
- `0010_pedido_anonimo` (2026-11-30) — agrega `pedidos.anonimo` (boolean, por defecto false). Aplicada en la rama de desarrollo de Neon.
- `0011_pedido_costo_real_envio` (2026-11-30) — agrega `pedidos.envio_costo_real`, `envio_transportista`, `envio_evidencia`(+`_mime`), `envio_registrado_por` y `envio_registrado_at`. Aplicada en la rama de desarrollo de Neon.
- `0013_club_suscripciones` (2026-12-02) — crea `club_configuracion`, `club_distritos`, `suscripciones`, `suscripcion_direcciones`, `suscripcion_pagos` y `suscripcion_entregas` (y sus enums), y siembra la configuración (S/ 200) y 5 distritos. Solo crea; no altera tablas existentes. Reversa a mano en `drizzle-reversa/0013_club_suscripciones.down.sql`. **No aplicada aún** en Neon (se aplica sola al desplegar).
- `0012_gastos_operativos` (2026-11-30) — crea la tabla `gastos` (fecha, periodo AAAA-MM, categoría, monto, comprobante…). Aplicada en la rama de desarrollo de Neon.
- `0014_ramos_personalizados` (2026-12-07) — crea `ramo_flores`, `ramo_flor_colores`, `ramo_envolturas`, `ramo_envoltura_colores`, `ramo_extras`, `ramo_estilos`, `ramo_reglas` (una fila, id 1), `ramo_distritos`, `ramo_pedidos`, `ramo_pagos` y `ramo_pedido_historial` (y sus enums), y siembra el catálogo con los ids de la web (precios provisionales, sin insumos), 7 horarios, 12 distritos y la recepción **cerrada**. Solo crea. Reversa en `drizzle-reversa/0014_ramos_personalizados.down.sql`. Aplicada en la rama de desarrollo de Neon (2026-12-07).
- `0015_shopify_integracion` (2026-12-07) — crea `shopify_vinculos`, `shopify_config` (una fila, id 1), `shopify_pedidos` y `shopify_sync_log` (y su enum). Solo crea. Reversa en `drizzle-reversa/0015_shopify_integracion.down.sql`. **No aplicada aún.**
- `0016_shopify_stock_apagado` (2026-12-10) — `shopify_config.sincronizar_stock` pasa a `false` por defecto y apaga el valor actual (solo toca esa tabla). Reversa en `drizzle-reversa/0016_shopify_stock_apagado.down.sql`.
- `0017_shopify_envio_checkout` (2026-12-10) — agrega a `shopify_config` `tipos_perecibles`, `envio_gratis_desde` (220), `tarifa_shalom` (5) y `tarifa_fuera_cobertura` (false). Solo esa tabla. Reversa en `drizzle-reversa/0017_shopify_envio_checkout.down.sql`.
- `0019_facturacion_electronica` (2026-12-14) — crea `facturacion_config` (una fila, id 1, sembrada con BBB1/FFF1), `comprobante_correlativos` (tipo + serie → siguiente) y `comprobantes` (y los enums `tipo_comprobante`, `estado_comprobante`, `origen_comprobante`), con índices únicos parciales: un comprobante vigente por pedido, ramo o pago del club. Solo crea. Reversa en `drizzle-reversa/0019_facturacion_electronica.down.sql`.
- `0020_tienda_cobros_reclamos` (2026-12-21) — crea `pago_evidencias`, `pedido_pausas`, `reclamos`, `cliente_credito` y `pedido_trabajadora`. Solo crea; no altera tablas existentes. Reversa en `drizzle-reversa/0020_tienda_cobros_reclamos.down.sql`. Aplicada en la rama de desarrollo de Neon (2026-12-21).
- `0021_indices_velocidad` (2026-12-23) — 14 índices en columnas que se consultan por pedido, ítem, pago, cliente o fecha (`pagos`, `pedido_items`, `pedido_historial_estado`, `pedidos.cliente_id`/`created_at`…). Postgres no indexa solas las llaves foráneas: una tabla nueva que se consulte por su pedido lleva su índice. Solo crea índices. Reversa en `drizzle-reversa/0021_indices_velocidad.down.sql`. Aplicada en la rama de desarrollo de Neon (2026-12-23).
- `0023_impresoras_por_area` (2026-12-26) — agrega `impresoras.documentos` y `categorias`, e `impresion_trabajos.documento` (entra en el índice único). `impresoras.documento` queda sin uso. Reversa en `drizzle-reversa/0023_impresoras_por_area.down.sql`. Aplicada en la rama de desarrollo de Neon (2026-12-26).
- `0022_impresoras` (2026-12-26) — crea `impresoras` e `impresion_trabajos`. Solo crea. Reversa en `drizzle-reversa/0022_impresoras.down.sql`. Aplicada en la rama de desarrollo de Neon (2026-12-26).
- `0018_rol_recepcion` (2026-12-14) — agrega `recepcion` al enum `rol_usuario`. Solo eso. Reversa en `drizzle-reversa/0018_rol_recepcion.down.sql` (recrea el enum; falla si queda un usuario con ese rol).
- **Rama de desarrollo de Neon (estado al 2026-11-08):** tiene `0000` y `0001` aplicadas. Se vació (TRUNCATE de las tablas de la app, sin tocar `drizzle.__drizzle_migrations`) y se volvió a sembrar: 16 insumos que cuadran con su Kardex (solo apertura), 3 productos con receta S/M/L, 5 reglas, 3 extras, 8 distritos, 5 usuarios, **0 pedidos**. Antes tenía restos de una prueba vieja (consumos de un pedido borrado y un producto "Ramo de Prueba E2E"); ya no.

## Arquitectura y dónde vive cada regla

Todo cálculo de negocio está en el backend o en `packages/shared` como funciones puras con tests. El frontend solo muestra lo que devuelve la API.

| Regla (sección del spec) | Dónde |
|---|---|
| Receta efectiva, precio, vehículo, envío (5.1, 5.2, 5.5) | `packages/shared/src/pricing.ts` |
| Transiciones y permisos por rol, consumo/merma, repartos (5.6, 5.7) | `packages/shared/src/pedidos-reglas.ts` (`validarTransicion`, `desglosarConsumo`, `repartirUsado`, `faltantes`) |
| Costo promedio, compra sugerida, despacho y entrega con saldo (5.8–5.11) | `packages/shared/src/operacion-reglas.ts` |
| Resolver un ítem (reglas de cambio, flores permitidas, consultas, validaciones) | `apps/api/src/modules/pedidos/item-resolver.service.ts` — lo usan **el cotizador y la creación del pedido**, así el precio siempre coincide |
| Disponibilidad = stock − reservado (pendiente + en_armado) | `apps/api/src/modules/pedidos/disponibilidad.service.ts` |
| Único punto de escritura del stock (bloquea la fila del insumo, recalcula costo en compras) | `apps/api/src/modules/inventario/kardex.service.ts` |

**Velocidad con la base lejos:** desde Lima a Neon (us-east-2) cada consulta tarda ~110 ms, y dentro de una transacción se atienden **de a una** aunque se envíen en paralelo. Por eso:
- Fuera de transacciones, lo independiente va con `Promise.all` (cotizador, contexto del catálogo, recetas).
- Dentro de transacciones se reduce el **número** de consultas: `KardexService.registrarSalidas` bloquea, inserta y actualiza todos los insumos en 3 consultas.
- `DB_CONEXION_DIRECTA=true` usa `DATABASE_URL_UNPOOLED`: el pooler de Neon no reutiliza consultas preparadas (2 viajes por consulta en vez de 1). Recomendado en un servidor que corre siempre.
- `GET /dashboard/hoy` y `GET /productos` lanzan sus consultas a la vez.
- El tablero de Producción llega en una sola solicitud: `GET /pedidos/tablero/produccion` (`{pedidos, pausas}`).
- `main.ts` comprime las respuestas (`compression`): JSON, JS y CSS viajan en gzip.
- Lo que más ayuda: **servidor y base en la misma región** (o Postgres en el mismo VPS).

**Concurrencia:**
- Transiciones, consumo, pagos y recepciones bloquean la fila con `SELECT … FOR UPDATE` dentro de la transacción.
- Crear un pedido toma `pg_advisory_xact_lock` y revalida el stock, para que dos ventas simultáneas no reserven lo mismo.
- `pedidos.total_pagado` es un caché que solo recalcula `PagosService`.

## Decisiones ya tomadas (no revertir sin consultar)

- **Permisos por transición** (`validarTransicion`):
  - `en_armado`: produccion y admin.
  - `en_camino`: delivery, vendedora, recepcion y admin.
  - `entregado`: delivery, recepcion y admin; en **recojo**, vendedora, recepcion y admin (listo → entregado en el mostrador, sin en_camino ni foto).
- **Rol Recepción** (`recepcion`, 2026-12-14): pide el inDrive o el motorizado, despacha (sin repartidor de la tienda), registra el costo real del envío con la foto y marca la entrega, también de los envíos a provincia por agencia Shalom (entran como recojo; solo viajan no perecibles). Ve Hoy, Todos los pedidos, Delivery, Pagos, Caja, Club (sin su configuración), Inventario y Compras. No crea pedidos, no arma, no cancela, y no ve reportes, gastos ni configuración. Su inicio es `/delivery`. Prueba e2e en `flujos.e2e.spec.ts`.
  - `cancelado`: la vendedora solo antes de consumir (pendiente o en_armado); desde listo o en_camino solo el admin, porque lo consumido cuenta como merma.
- Producción **no** despacha: el botón solo aparece a quien la regla lo permite.
- **No se puede crear un pedido sin stock** (409 con el detalle de lo que falta).
- **Texto de "pedido especial"** (`cambioNoListado`): abre una consulta a Producción aunque no cambie flor ni papel.
- Una **consulta abierta** bloquea pasar a en_armado. Si se aprueba con `ajustePrecio`, ajusta el ítem, el total y el adelanto pendiente (que mantiene su porcentaje).
- **Flores permitidas sin regla** se aceptan sin recargo. Una regla específica del producto gana sobre la regla general.
- **Compras sugeridas:** demanda = consumo promedio diario de 28 días × N. No se usa la receta de pedidos con fecha en N días, porque esos ya están en "reservado" y se contarían dos veces. Se descuenta lo pendiente en órdenes abiertas.
- **Link de saldo:** anula los cobros pendientes anteriores y crea uno solo por todo lo que falta. "Despachar" lo genera si falta.
- **Pedido cancelado tras armarse:** su consumo aparece como "merma por cancelación" en el reporte, sin nuevo movimiento de Kardex (el Kardex es solo de inserción).
- **KPIs de `/hoy`:** comparan contra el mismo día de la semana pasada.
- **Reportes por fecha real del hecho** (2026-11-09), no por fecha de entrega programada:
  - Cobros: por `pagos.pagado_at`.
  - Margen: por el paso a `listo` en el historial.
  - Envíos: por el paso a `en_camino`.
  - Más vendidos: por `pedidos.created_at`.
  - Merma: por la fecha del movimiento de Kardex.
  - Un pedido para el 19 que se arma y despacha hoy cuenta hoy.
  - Resumen de ventas (`GET /reportes/ventas`): pedidos por `created_at` sin cancelados y cobros por `pagado_at`; compara con el período anterior de igual duración; serie por día hasta 62 días y por mes si es más largo.
- **PDF:** se genera con el diálogo de impresión del navegador ("Guardar como PDF"), no en el servidor. `shared/tabla/imprimir.ts` copia el documento a un iframe, convierte los `canvas` de Chart.js en imágenes y pone A4 horizontal, colores exactos y pie con marca y "Página X de Y". Membrete común en `shared/tabla/membrete.component.ts`.
  - Reportes → «Resumen de ventas»: documento de 2 páginas con gráficos (`pages/reportes/reporte-ventas.component.ts`). Botones «Descargar PDF» y «Excel».
  - Cualquier `Tabla` con `csv`: botón «PDF» junto a «Excel» que abre la vista previa con membrete. Las clases `print:` fijan el diseño impreso (los breakpoints de pantalla no aplican al ancho de la hoja).
  - Gráficos categóricos: paleta de marca validada para daltonismo en `reporte-ventas.component.ts` (orden fijo; más de 5 categorías se agrupan en «Otros»).
- **Excel con marca:** logo incrustado, membrete, cifras en tarjetas, cabecera morada, formatos S/ y %, fila de totales con `SUBTOTAL` (opciones `titulo`, `totales` y `formatos` de `Tabla`), listo para imprimir.
- **Costo real del envío** (`EnvioCostoService`, `POST /pedidos/:id/costo-envio` multipart y `GET …/costo-envio/evidencia`): quien pide el taxi o motorizado (vendedora, delivery o admin) registra cuánto le pagó, quién lo llevó y la foto de la evidencia.
  - La foto es obligatoria la primera vez y va en `<FOTOS_DIR>/envios`. Se puede corregir el monto sin volver a subir la foto.
  - Se registra con el pedido listo, en camino o entregado: en Delivery ("Falta el costo del envío" en ámbar) o en el detalle del pedido.
  - Reportes → Envíos usa el costo real (o el estimado del vehículo si falta) y muestra el detalle por envío con la foto.
- **Gastos operativos** (`/gastos`, módulo `gastos`): **solo admin**. Los demás roles reciben 403, incluido para sueldos.
  - Cada gasto tiene categoría (`CATEGORIA_GASTO` en shared), monto, fecha de pago, **mes al que corresponde** (`periodo`), a quién, método y foto de comprobante opcional (`<FOTOS_DIR>/gastos`).
  - `GET /gastos/resultados?desde=AAAA-MM&hasta=AAAA-MM` arma el estado de resultados por mes, en hora de Lima:
    - cobrado: pagos confirmados;
    - menos flores e insumos: salidas de Kardex de pedidos al costo;
    - menos merma de almacén;
    - menos envíos reales;
    - menos gastos por periodo;
    - igual a utilidad.
  - Se ve en Reportes → Utilidad. `/reportes?ver=resultados` abre esa pestaña.
  - Los insumos con costo 0 no suman al costo hasta que se registren compras.
- **Exportar a Excel:** `.xlsx` real generado sin dependencias en `shared/tabla/excel.ts`. Cada `Tabla` con `csv` muestra el botón "Excel" junto a la paginación (exporta lo seleccionado o, si no hay selección, todo lo filtrado). Delivery, Producción y Compras sugeridas tienen su propio botón.
- **Comanda impresa** (`core/comanda/`): ticket de 80 mm para pegar al ramo.
  - Muestra el código, el día y la hora de entrega, la hora de salida (entrega − `MINUTOS_ANTES_DE_SALIR` = 60) o "Recoge en tienda", los arreglos, el destino, el cliente, "PAGADO" o el saldo por cobrar, y la dedicatoria.
  - El botón "Ver comanda" está en el detalle del pedido y en el panel de Producción (admin, vendedora y producción). Abre `app-vista-comanda` (`shared/comanda/`): el ticket real en un iframe y el botón Imprimir.
  - **Envío anónimo** (`pedidos.anonimo`, casilla en Nuevo pedido, solo delivery). La comanda lleva una franja negra "ENVÍO ANÓNIMO" y **no muestra al cliente**, porque va pegada al ramo. Detalle, Producción y Delivery muestran la marca "Anónimo".
  - "Imprimir comandas nuevas" en Producción es un ajuste por computadora (`localStorage`). Al hacer polling, imprime los pedidos pendientes o en armado creados después de encenderlo.
  - `POST /pedidos/:id/comanda-impresa` marca la comanda con `UPDATE … WHERE comanda_impresa_at IS NULL`. Así, con dos computadoras en automático, solo una la imprime.
  - Para imprimir sin el cuadro de diálogo, Chrome se abre con `--kiosk-printing` y la térmica como impresora predeterminada.
- **Impresoras** (2026-12-26, módulo `impresoras`, web `core/impresion/` y `/config/impresoras`, pruebas en `src/test/impresoras.e2e.spec.ts`): una térmica en Recepción y otra en Producción, y cada una saca su comanda sola.
  - El admin las registra (nombre, papeles que saca, 58/80 mm, copias, automática, sin tildes). Cada equipo conecta la suya; el enlace se guarda en `localStorage` (`mouregal.impresoras`).
  - **Un papel por área** (`DOCUMENTO_IMPRESORA`); una impresora puede sacar varios: `comanda` (Producción, al vender), `almacen` (insumos de `categorias`, por defecto accesorio y peluche; sale de `recetasDeItems` y se omite, estado `vacio`, si no hay nada que sacar), `despacho` (vehículo, hora y dirección para pedir el inDrive; al pasar a `listo` según el historial) y `ticket` (la venta con precios).
  - Cola en el servidor: el equipo llama a `POST /impresoras/tomar` cada 5 s (reloj en un Worker, para que siga con la ventana minimizada). Ahí se encolan las ventas nuevas de **cualquier canal** (creadas después de `desde` y en las últimas 24 h); no hay que tocar el código de ventas. Índice único parcial: una venta sale sola una vez por papel e impresora. Un trabajo tomado sin respuesta en 2 min se vuelve a tomar; a los 5 fallos queda en error y se reintenta a mano.
  - Conexión (`conexion-impresora.ts`): Web Serial (Bluetooth emparejado en Windows/Mac, Chrome o Edge), Web Bluetooth (BLE, Chrome en Android o PC) o la predeterminada del equipo (`window.print`). **iPhone y iPad no pueden.** Dos impresoras idénticas en un mismo equipo solo se distinguen por su orden en `getPorts()`, estable mientras el navegador siga abierto: al recargar se reconectan solas y, al volver a abrir el navegador, «Conectar» saca un papel y pregunta en cuál salió (`identificar`). Nunca se adivina.
  - **La comanda sale en casillas dibujadas por la impresora** (`tipo: "casillas"` en `packages/shared/src/escpos.ts`, letras de borde de la página 850), con los mismos datos que «Ver comanda». No la mandes como imagen: pesaba 93 KB y por Bluetooth tardaba demasiado.
  - Los bytes salen de `escpos.ts` y las líneas de `core/comanda/ticket.ts`. Si cambias `htmlComanda` (vista previa e impresora predeterminada), cambia también `lineasComanda`.
  - **Todo papel lleva el logo arriba** (`core/comanda/logo-ticket.ts`, versión en líneas negras). En los de texto lo pone `ImpresionService.enviar`; no lo agregues en `ticket.ts`.
  - Los demás papeles van en texto: los bytes salen de `packages/shared/src/escpos.ts` (página de códigos 850) y las líneas de `core/comanda/ticket.ts`. `lineasComanda` queda de respaldo por si el equipo no puede dibujar la imagen: si cambias `htmlComanda`, cámbiala también.
  - Con una impresora automática de comandas registrada, «Imprimir comandas nuevas» de Producción se oculta y no imprime.
  - `POST /pedidos/:id/imprimir {impresoraIds}` manda o reimprime un pedido (botones «Mandar a» en Ver comanda).
  - El navegador no sabe si falta papel: la impresora acepta los datos igual. Se reimprime desde Ver comanda.
- **Venta en tienda** (2026-11-24, migración `0006_venta_mostrador`):
  - `pedidos.tipo_entrega`: `delivery` (por defecto) o `recojo`. En recojo no hay distrito, dirección, receptor ni vehículo, el envío es 0 y no aparece en Delivery ni en el reporte de envíos. El cliente puede ir vacío ("Cliente de mostrador").
  - En "Nuevo pedido", el canal En tienda propone **Recoge en tienda** y en el paso 3 marca **Se lo lleva ahora** (hoy, a esta hora) y **paga todo en efectivo**: no hay que escribir nada.
  - **pagos** al crear: lista de `{metodo, monto, referencia}` (`efectivo|yape|plin|tarjeta|transferencia`), se registran pagados, sin link. Un mismo cobro puede repartirse (10 en efectivo + 20 por Yape). Vacío: link pendiente por `montoAdelanto` (en soles, 127 de 250) o, si no llega, por `porcentajeAdelanto`. Nunca más que el total. `tarjeta` es método nuevo.
  - **Cobro manual** (`POST /pedidos/:id/pagos`): `metodo`+`monto` o `partes: [...]` (varios métodos en una transacción; la suma no pasa del saldo).
  - En la web, `shared/cobro` (`app-cobro`) es el bloque de cobro de Nuevo pedido, Pagos y "Cobrar y entregar": la primera línea se lleva lo que falta, "Dividir en otro método" agrega líneas, y en efectivo calcula el vuelto. En Nuevo pedido, "¿Cuánto paga ahora?" es Todo / La mitad / Otro monto (S/) / Nada ahora, no porcentaje.
  - **Personalizar un producto:** el color se cambia eligiendo otra flor ("Flor o color", con su regla de precio o flor permitida). Los extras del catálogo suman su precio y descuentan stock. Lo que no está en la lista va como **adicional** `{descripcion, precio, insumoId?, cantidad?}` del ítem: suma al precio, se guarda en `pedido_item_cambios` sin regla (migración `0007_adicional_insumo`: `insumo_id`, `cantidad`) y no abre consulta. Si es un **insumo del inventario** (la web lo reconoce al escribir su nombre: "3 Girasol" en un ramo de rosas), entra a la receta efectiva: **se reserva, se valida el stock (409) y se descuenta al confirmar consumo**. Sin insumo (texto libre) no toca stock. Si hace falta que Producción lo apruebe, se usa "¿Algo especial?" (consulta).
  - **Regla del usuario: el stock siempre al día.** Toda forma nueva de vender que use inventario debe pasar por `recetaEfectiva` / `DisponibilidadService.recetasDeItems`. Nuevo pedido vuelve a cotizar solo cada 20 s (`usarPolling`) para mostrar lo que vendieron otras vendedoras; crear el pedido revalida con lock.
  - **Descuento** en soles sobre los productos, con motivo obligatorio (queda en el historial). La vendedora hasta `DESCUENTO_MAX_VENDEDORA_PCT` (10 %); el admin sin tope.
  - **Registrar un pago a mano anula los links pendientes** (si no, el cliente podía pagar dos veces). El tipo (adelanto/saldo) lo deduce el API.
  - El teléfono reconoce al cliente; si se escribe otro nombre, se actualiza.
  - Producción: si quien empieza a armar no eligió encargada, queda como encargada.
  - Tutorial: solo el general (3 pasos) se abre solo; los de cada pantalla, con "?".
- **Tienda: cobros, trabajadoras, fiado, pausas y reclamos** (2026-12-21, migración `0020`, reglas puras en `packages/shared/src/tienda.ts`, pruebas en `src/test/tienda.e2e.spec.ts`, `pausas.e2e.spec.ts` y `caja-reporte.e2e.spec.ts`):
  - **Cobro combinado por %:** `app-cobro` reparte en S/ o en % (30 % efectivo, 60 % Yape, 10 % Plin); la última línea absorbe el redondeo. Venta rápida usa `app-cobro`.
  - **Foto del pago** (captura del Yape, voucher): `POST /pagos/:id/evidencias` (multipart `foto`, máx. 3 por pago, `<FOTOS_DIR>/pagos`) y `GET /pagos/evidencias/:id`. `GET /pedidos/:id/pagos` trae `evidencias`. La web sube las fotos después de crear el cobro, emparejando por método y monto.
  - **Compra de trabajadora** (`trabajadora: {usuarioId, modalidad}` en el pedido o la venta rápida): el API fija el 10 % (`DESCUENTO_TRABAJADORA_PCT`) sobre los productos, sin la validación de descuento por rol. `pagado`: paga en el momento. `deuda`: sin cobro ni link, sale y se entrega con saldo. Queda en `pedido_trabajadora`, y todas sus compras usan la misma ficha de cliente («Nombre (trabajadora)»).
  - **Fiado** (`aCredito: true` + `cliente.id`): solo clientes con `cliente_credito.activo` (lo marca el admin con `PUT /clientes/:id/credito`, con límite opcional). `validarCredito` compara la deuda actual más el saldo nuevo con el límite. Sin link de adelanto. `evaluarCredito()` (`pedidos/credito.ts`) deja despachar y entregar con saldo a crédito, sin depender de `PERMITIR_ENTREGA_CON_SALDO`, y vuelve a revisar el límite con lo que ya salió sin pagar (también en pedidos que no se vendieron como fiado).
  - **Pago de deuda:** `POST /clientes/:id/pago-deuda {partes}` reparte de la deuda más antigua a la más nueva (`repartirPagoDeuda`). Cada parte es un pago `saldo` pagado con `registradoPor` (el efectivo entra a la caja de quien cobra) y anula los links pendientes del pedido que queda sin saldo. No puede pasar la deuda. Devuelve `pagos: [{id, parte}]` para subir la foto de cada método, y emite la boleta de los pedidos de Shopify que quedan pagados. `GET /clientes/deudas[?todos=1]`.
  - **Pausa en Producción:** `POST /pedidos/:id/pausa {motivo}` / `reanudar` (admin y producción, solo `en_armado`) y `GET /pedidos/pausas/activas`. Con pausa activa no se puede confirmar el consumo (409). La tarjeta pausada va al final de la columna.
  - **Comanda:** casilla «Observaciones» con las consultas y su respuesta (`GET /pedidos/:id/observaciones`), y extras y adicionales en su propia línea con «+». Copias por computadora (1 o 2, `localStorage` `mouregal.comanda.copias`) en la impresión automática.
  - **Reclamos** (`/reclamos`, módulo `reclamos`): `POST /pedidos/:id/reclamos {motivo, descripcion}` (motivos en `MOTIVO_RECLAMO`). Para resolverlo:
    - **Rehacer y reenviar:** `POST /reclamos/:id/rehacer {fechaEntrega, horaEntrega}` crea una reposición con `crear(…, {reposicionDe})`: el mismo arreglo, destino y cliente, con descuento = productos, envío 0 y sin cobro. Reserva stock (409 si falta), pasa por Producción y descuenta al confirmar el consumo. Se crea y se cierra el reclamo en una sola transacción (`enTx`): dos clics a la vez dan una sola reposición.
    - **Cerrar sin rehacer:** `POST /reclamos/:id/cerrar {resolucion}`.
  - **Reporte de caja:** `GET /caja/historial` (el admin ve todas) y `GET /caja/:id/reporte` (cobros por método, detalle y movimientos). Cuenta solo lo cobrado entre la apertura y el cierre. Se descarga en PDF y Excel desde `/caja`.
- **Merma** (2026-11-26, sin migración):
  - Al confirmar el consumo, Producción anota «Usado» (todo lo que salió) y «Se perdió» (`merma` en cada línea de `POST /pedidos/:id/consumo`). Lo que pasa de la receta y no se perdió **va en el ramo** (a veces ponen flores de más para que luzca): cuenta como consumo, no como merma. Sin `merma` en la línea se mantiene lo anterior (todo lo de más es merma).
  - Merma fuera de un pedido: `POST /inventario/merma` `{insumoId, cantidad, motivo, nota?}` (admin, almacén y producción; motivos en `MOTIVO_MERMA`). Kardex tipo `merma` con `referencia_tipo = 'almacen'`; no deja el stock en negativo. Botón «Registrar merma» en Inventario y Producción. En «Ajustar por conteo», un faltante por «Flores marchitas» o «Rotura o daño» se registra como merma.
  - Reporte de merma: columnas producción, almacén y cancelación.
- **Club de flores** (2026-12-02, módulo `club`, reglas puras en `packages/shared/src/club.ts`):
  - Públicos (sin token, CORS propio por `CLUB_CORS_ORIGINS` en `common/cors.ts`): `GET /api/public/club/planes` (un solo plan, `club-mensual`; textos en `PLAN_CLUB` de shared, precio de la configuración), `GET /api/public/club/config` y `POST /api/public/club/inscripciones` (`plan_id` opcional) (5 por minuto por IP; honeypot `website` responde 200 falso sin guardar; ignora el precio que mande la tienda; 422 `{ok:false,errores}`; 403 con Origin no permitido; 409 con inscripciones cerradas).
  - Grupo A: 1.er y 3.er sábado; grupo B: 2.º y 4.º; el 5.º sábado no hay entrega. Si al activar ya pasó el primer sábado del grupo, empieza el mes siguiente.
  - Cada pago (`suscripcion_pagos`, uno por mes) programa las 2 entregas; la 1.ª del primer pago lleva el kit de bienvenida. "Por renovar": vence en ≤ 5 días. "Vencida": pasó su mes sin pago (se marca al consultar).
  - Recargo mensual = el mayor de los distritos de las 2 entregas. Un distrito fuera de la lista del club no puede inscribirse.
  - Stock: la receta del club (una talla de producto, en Configuración del club) se descuenta al marcar la entrega entregada (Kardex `consumo`, referencia `club`) y reserva las entregas de los próximos 7 días en `DisponibilidadService`.
  - Los pagos del club suman en Caja, Reportes (ventas y cobros) y Utilidad; `pagos.pedido_id` es NOT NULL, por eso viven en su tabla y se unen en las consultas.
  - Web: `/club`, `/club/:id`, `/club/entregas` (también delivery) y `/club/configuracion` (admin). El menú muestra pendientes de pago + por renovar.
- **Ramos personalizados** (2026-12-07, módulo `ramos`, reglas puras en `packages/shared/src/ramos.ts`): «Arma tu ramo» de la tienda.
  - Públicos (mismo CORS `CLUB_CORS_ORIGINS`, honeypot `website` y límite 429 que el Club): `GET /api/public/ramos/catalogo` (`Cache-Control: public, max-age=300`, solo lo activo y con stock) y `POST /api/public/ramos/pedidos` (201 `{ok, codigo: "RAM-000123", total, pago_url: null}`; 422 `{ok:false, errores}` con claves con punto; 409 con la recepción cerrada; 403 con Origin no permitido).
  - El total **siempre lo recalcula el ERP** (`cotizarRamo`: precio base + flores × precio + envoltura + extras + distrito). `total_estimado` solo se guarda como referencia.
  - Mismo día: antes de la hora de corte y con `anticipacion_horas` antes del inicio del horario. Hasta 90 días adelante. Fechas bloqueadas y distritos en Reglas.
  - Stock: cada color de flor/envoltura y cada extra puede llevar un insumo y cantidad. Reserva en `DisponibilidadService.reservadoRamos` (nuevo, confirmado, pagado, en preparación) y se descuenta una sola vez al pasar a en ruta o entregado (Kardex `consumo`, referencia `ramo`). Un color o extra con insumo sin stock se oculta del catálogo público; sin insumo no toca stock.
  - Estados: nuevo → confirmado → (pagado al cubrir el saldo) → en preparación → en ruta → entregado / cancelado. Producción solo pasa a en preparación y en ruta.
  - Pagos en `ramo_pagos`, unidos en Caja, Reportes (ventas y cobros, tipo `ramo`) y Utilidad.
  - Web: `/ramos` (bandeja, también producción), `/ramos/:id` (ficha con WhatsApp), `/ramos/catalogo` y `/ramos/reglas` (admin). El menú muestra los nuevos y el shell avisa cuando entra uno.
  - Los ramos **no** aparecen en los tableros de Producción ni Delivery.
- **Facturación electrónica** (2026-12-14, módulo `facturacion`, reglas puras en `packages/shared/src/facturacion.ts`): Nubefact API JSON (`NUBEFACT_RUTA`, `NUBEFACT_TOKEN`, `NUBEFACT_MODO`). Manual: goo.gl/WHMmSb. `NubefactClient` hace un POST con `Authorization: Token token="…"` y **nunca registra el token**.
  - Precios con IGV: `armarItems` saca cada línea de su total con IGV (subtotal = total/1.18 a 2 decimales, igv = total − subtotal), así la suma cuadra al céntimo. El descuento del pedido se reparte entre los productos (no el envío) y va sin IGV en `descuento` de cada línea. Si el total cobrado difiere hasta S/ 0.10, se ajusta en la última línea; más es error. Productos `NIU`, delivery `ZZ`, `tipo_de_igv` 1.
  - Cliente (`clienteParaComprobante`): boleta sin documento → con el nombre que dé el cliente o «VARIOS» (`-`) hasta S/ 700; **más de S/ 700 exige documento**. Factura solo con RUC válido (dígito verificador), razón social y dirección.
  - Correlativo del ERP por tipo y serie (`comprobante_correlativos`, fila bloqueada FOR UPDATE). Las notas de crédito usan la serie del comprobante que anulan (tipo 3, `tipo_de_nota_de_credito` 1) con su propio número. En Configuración no se puede bajar a un número ya usado.
  - Estados: pendiente (sin respuesta de Nubefact; se reintenta solo cada 5 min, mismo número), error (Nubefact rechazó un dato; «Reintentar» con el mismo número, se puede corregir el cliente), enviado (Nubefact lo tiene; **las boletas van a SUNAT en el resumen diario**, por eso quedan `aceptada_por_sunat=false` al emitir), aceptado, rechazado (código SUNAT 2000–3999), anulado (tiene nota de crédito).
  - Código 23 «ya existe»: en un reintento es nuestro documento (se consulta y se toma su estado); en el **primer envío** el número lo usó otro sistema (p. ej. pruebas en la cuenta demo) y se salta al siguiente libre.
  - Cuándo: pedidos, ramos y pagos del club con el bloque «Comprobante electrónico» (`shared/comprobante`, `POST /comprobantes/venta/:origen/:id`, solo con la venta pagada completa; admin, vendedora, recepción). Shopify: solo al pagarse (orders/paid o pago registrado en el ERP de un pedido canal shopify); factura si la nota, un atributo o la empresa de facturación trae un RUC válido (`datosFacturaShopify`). Cancelar un pedido o ramo con comprobante emite la nota de crédito (si no llegó a Nubefact, solo se marca anulado). Nunca se borra un comprobante. La nota de crédito manual es solo del admin.
  - Web: `/comprobantes` (filtros por fecha, tipo y estado, Excel) y `/config/facturacion` (admin: series, siguientes números, envío a SUNAT, correo, formato TICKET/A4, Shopify, nota al cancelar).
  - Tests: `src/test/facturacion.e2e.spec.ts` con `NubefactFalso`. Pruebas reales contra la cuenta demo (PGlite, no toca Neon): `NUBEFACT_DEMO=1 pnpm --filter api test -- nubefact-demo`.
- **Shopify** (2026-12-07, módulo `shopify`, reglas puras en `packages/shared/src/shopify.ts`): la tienda es la vitrina y el ERP manda. Se unen por SKU (`shopify_vinculos`: talla del ERP ↔ variante).
  - Variables: `SHOPIFY_SHOP`, `SHOPIFY_ADMIN_TOKEN` (o `SHOPIFY_CLIENT_ID` + `SHOPIFY_API_SECRET`, client credentials de 24 h), `SHOPIFY_API_SECRET` (firma de webhooks), `SHOPIFY_LOCATION_ID`, `SHOPIFY_API_VERSION` (por defecto `2026-10`).
  - Webhooks públicos `POST /api/webhooks/shopify/orders-create|orders-paid|orders-cancelled`: validan HMAC con el cuerpo crudo (`rawBody: true` en `main.ts`), se guardan en `integraciones_log` (idempotente) y responden 200; se procesan con `setImmediate`.
  - Un pedido de Shopify se vuelve un `pedidos` normal (canal `shopify`, `crearDesdeShopify`): aparece en Producción y Delivery y reserva stock. **Se crea aunque falte stock** (queda advertencia), porque el cliente ya compró. La entrega sale de `line_item.properties` / `note_attributes` (`extraerDatosEntrega`).
    - Nombres del tema (21/12): «Fecha de entrega», «Horario», «Distrito», «Quién recibe», «Teléfono de quien recibe», «De» y «Dedicatoria». También lee los del tema en vivo anterior: «Horario de entrega», «Para» y «_fecha_iso» (gana la fecha que se entienda; la legible viene sin año).
    - «De» (quién envía) va al final de la dedicatoria: «Feliz Navidad — De: Juan» (`dedicatoriaConRemitente`).
    - **Recojo en tienda física:** atributo del carrito «Tipo de entrega = Recojo en tienda» (o una tarifa con «Recoger/Retiro en tienda», `esRecojoEnTienda`). Entra como `recojo` sin distrito ni dirección, con fecha y horario de recojo; no va a revisión por falta de dirección. El tema aún no lo manda.
  - SKU sin vincular, o sin fecha, distrito o dirección: queda solo en `shopify_pedidos` como «Requiere revisión»; el admin vincula o completa y pulsa Reintentar. Si ya estaba pagado, Reintentar también emite la boleta (orders/paid pasó cuando aún no había pedido).
  - orders/create y orders/paid llegan casi juntos y se procesan en paralelo: el que pierde la carrera choca con `pedidos.shopify_order_id` (único) y toma el pedido del otro (`yaCreado`) en vez de marcarlo «Requiere revisión». Prueba en `shopify.e2e.spec.ts` con las dos llamadas en paralelo (por HTTP no se reproduce en PGlite).
  - Cancelación: cancela el pedido (libera la reserva); si ya se entregó, no lo toca y avisa.
  - **Publicar stock en Shopify** está **apagado por defecto** (Ajustes); al encenderlo se pide confirmación con el resumen. «Sincronizar ahora» muestra antes un resumen (`GET /shopify/sincronizar/resumen`): cuántas quedarían en 0, cambian, siguen igual y se saltan.
  - **Nunca se publica 0 por falta de datos:** una talla sin receta o con algún insumo nunca cargado (stock 0 y costo 0) se salta (`estadoStock`, motivos `sin_receta` / `insumos_sin_cargar`) y se marca en Vincular.
  - Auto-vincular por nombre (`GET/POST /shopify/vinculos/por-nombre`): para variantes sin SKU, mismo nombre normalizado + talla (`tallaDeVariante`: «Default Title» = M); vista previa y guarda solo al confirmar.
  - Escribir SKU del ERP en Shopify (`GET/POST /shopify/skus`): `productVariantsBulkUpdate` con `inventoryItem { sku }`, solo el SKU (`skuErp`: MOU-001-M o MOU-001 con una sola talla); queda en el Registro.
  - Stock: `ShopifyCambiosInterceptor` (global) pide sincronizar tras cada escritura (debounce 5 s, solo diferencias). Publica las unidades armables (tope `tope_stock`, 20), 0 si no se puede armar. Cada 15 min se reconcilia todo y se reprocesan los webhooks pendientes.
  - Precios: solo con el interruptor de Integraciones → Ajustes, y solo si el precio del ERP cambió desde el vínculo. Nunca toca títulos, fotos ni descripciones.
  - SKU del ERP: sale del nombre de la foto `/productos/catalogo/<sku>.webp` (`skusCandidatos`); el ERP no tiene columna SKU.
  - Conexión: `GET /shopify/conexion` pide el token y lee `shop { name }` y la ubicación (tarjetas «Token OK» y «Ubicación OK»).
  - Webhooks por API (`webhookSubscriptionCreate`, `uri` + JSON): `GET /shopify/webhooks`, `POST /shopify/webhooks/registrar` (crea solo los que faltan) y `DELETE /shopify/webhooks/:id`. La URL base sale del dominio por el que entró el admin, o de `SHOPIFY_WEBHOOK_BASE`.
  - **Envío calculado en el checkout** (Carrier Service, `ShopifyTarifasService`, reglas puras `calcularTarifasEnvio` en shared):
    - Público `POST /api/shopify/tarifas` (valida la firma si viene). Responde `{rates}` en céntimos PEN, todo desde memoria (tarifario y ajustes 1 min; tipos de producto de Shopify 30 min y en la reconciliación). El registro (tipo `tarifas`) se escribe después de responder.
    - Distrito: la propiedad «Distrito» del tema manda (si viene, solo ella); si no, ciudad, dirección 2 y dirección 1 (la ciudad «Lima» solo al final). «Provincia (agencia Shalom)» = provincia.
    - Lima/Callao con distrito → «Delivery en Lima – {Distrito}» con la tarifa Moto, gratis desde `envio_gratis_desde`. Fuera del tarifario: sin tarifa (o «Fuera de cobertura – coordina por WhatsApp» S/ 0 si `tarifa_fuera_cobertura`). Provincia: sin tarifas si hay perecibles (tipo de producto en `tipos_perecibles`, o el nombre si no tiene tipo); si no, «Agencia Shalom – flete se paga en destino» (`tarifa_shalom`).
    - `GET/POST /shopify/envio/servicio`: estado y `carrierServiceCreate`/`Update` (nombre «ERP Mouregal – envío», `supportsServiceDiscovery`). Necesita los permisos `read_shipping` y `write_shipping`, y que la tienda tenga tarifas calculadas.
    - Pedidos a provincia (atributo del carrito «Agencia Shalom», tarifa `MOUREGAL_SHALOM` o propiedad de provincia): se crean como `recojo` sin distrito ni vehículo, fecha = la propiedad o hoy, dirección «Agencia Shalom: …» y la dirección del cliente en la referencia; no van a revisión por falta de fecha, horario o distrito.
  - Web: `/config/integraciones` (admin): pedidos de la tienda, Vincular con Shopify, Webhooks, Registro con Reintentar, Ajustes y URLs de los webhooks. Tests en `src/test/shopify.e2e.spec.ts`.
- **Login:** máximo 5 fallos en 15 min por IP+email (en memoria; con varias instancias habría que pasarlo a Redis). Logout incrementa `token_version`.

## Guía de diseño (UI/UX) — obligatoria

**Diseño Mouregal** (2026-11-26, a pedido del usuario: "usa el diseño al 100%"). Reemplaza la paleta azul marino y la estructura NeuroLee. La especificación completa con tokens, componentes y pantallas está en [`docs/diseno/DISENO_MOUREGAL.md`](docs/diseno/DISENO_MOUREGAL.md). Las maquetas interactivas son el artefacto "Mouregal ERP — Dirección visual" en claude.ai.

- **Principios:**
  - El pedido se ve como una **etiqueta** (`.etiqueta-pedido`: agujero arriba a la derecha y pie punteado) en Hoy, Producción, Delivery, Pagos y Detalle.
  - La **dedicatoria** va en serif itálica (`.dedicatoria`).
  - El **saldo** siempre en ámbar (`.saldo`).
  - **Una sola acción rosada** por pantalla.
- **Colores** (tokens en `tailwind.config.js`):
  - Fondo blanco.
  - Morado del logo: `brand` / `brand-dark` `#4A2A55` en el menú lateral y en lo seleccionado, `brand-darker` / `text` `#3A1F45` en la tinta, `muted` `#6B5573`.
  - Lilas: `brand-soft` `#F4EBF7`, `brand-line` `#E3D8E7`, `brand-input` `#D6C8DC`, `brand-divisor` `#EEE7F1`, `brand-agujero` `#CDB6D6`.
  - **Acción principal `rosa` `#C2185B`**, también en el foco.
  - Estados `estado.*`, `saldo` (ámbar), `exito` `#1F8A4C` y `error` `#B3261E`.
  - `oro` quedó como alias del ámbar; no se usa dorado.
- **Tipografía:**
  - **Albert Sans** en toda la UI (`font-sans` y `font-display`).
  - **Cormorant Garamond** itálica (`font-serif`) solo para dedicatorias y notas.
  - **Comfortaa** (`font-marca`) solo para la marca.
  - Texto de 14 px. Los títulos de página (`.page-title`) van en 32 px bold, sin recuadro.
  - Nunca MAYÚSCULAS en etiquetas ni en cabeceras de tabla. Números tabulares.
- **Layout** (`layout/shell`):
  - Barra superior blanca: logo, buscador, "?" y usuario.
  - Menú lateral `#4A2A55`. El ítem activo usa `#64407A`, sin barra dorada.
  - Contenido sobre blanco con migas.
- **Botones:**
  - `btn-primary`: rosa, solo para la acción principal.
  - `btn-secondary`: borde de 1.5 px en la tinta.
  - `btn-peligro`: rojo, para cancelar o anular.
  - `btn-text`: subrayado al pasar.
  - Mínimo 40 a 44 px de alto.
- **Avisos flotantes** (`core/avisos/avisos.service.ts` + `<app-avisos>` en el shell):
  - Arriba a la derecha, blancos, con línea verde (`avisos.exito`) o roja (`avisos.error`). Se cierran solos a los 5 s.
  - Toda acción que cambie datos confirma con un aviso. Los errores también se muestran junto al campo.
  - Mensajes directos y sin emojis: "Pago registrado", "NO-0031 entregado".
- **Modales** (`core/dialogo/dialogo.service.ts` + `<app-dialogo>`): `dialogo.confirmar()` y `dialogo.pedirTexto()` (con opciones rápidas). **Prohibido** usar `confirm()`, `prompt()` y `alert()`.
- **Tablas de datos** (`shared/tabla/`): toda lista usa `Tabla<T>` (paginación + selección múltiple + export CSV) con `TABLA_CONTROLES`:
  - Primera columna checkbox (`app-check-todos` / `app-check-fila`), barra `app-seleccion-bar` al marcar.
  - Paginación `app-paginacion` arriba a la derecha ("Página 1 de 4" con flechas).
  - Cabeceras en mayúscula pequeña gris, filas con padding generoso y hover muy suave.
  - Acciones de fila dentro de `<app-row-menu>` (tres puntos a la derecha): se le pasan los mismos `.btn-action` con `aria-label`, que se muestra como texto. Las filas en edición inline mantienen guardar/cancelar visibles.
  - Las tablas que son formularios (líneas de receta, consumo, líneas de compra) no llevan checkbox ni paginación.
  - **Buscador en cada tabla:** `app-paginacion` incluye `app-buscador-tabla`.
    - Busca en las columnas de `csv` o en `buscar` de `OpcionesTabla`, sin importar tildes ni mayúsculas. Deben coincidir todas las palabras.
    - El texto de ayuda va en `placeholderBusqueda`. Excel y PDF exportan lo filtrado.
    - Las pantallas que ya tienen su propio buscador arriba (Hoy, Pagos, Todos los pedidos) usan `[buscador]="false"`.
    - Las listas sin `Tabla` usan `<app-buscador [(valor)]="busqueda" placeholder="…" />` (`shared/buscador/`) y filtran con `coincideBusqueda(busqueda, ...campos)` de `shared/tabla/tabla.ts`. Son:
      - la grilla de arreglos de Nuevo pedido y Venta rápida (nombre y descripción);
      - Compras sugeridas;
      - los tableros de Producción y Delivery;
      - Usuarios y Movimientos de caja.
- **Filtros por estado = pestañas** (`tabs`) con contador, no píldoras.
- **Íconos** en `shared/icon/icon.component.ts` (Lucide con nombres en español). Siempre con `title` y `aria-label`.
- **Gráficos con Chart.js** mediante `shared/charts/area-chart.component.ts` y `bar-chart.component.ts`, con plugins comunes en `chart-base.ts`.
  - Una serie: color `#9b73a1`, que da ≥ 3:1 sobre blanco. Los acentos más claros (`#b584b9`, `#b48dbb`) no llegan a 3:1 como color de datos.
  - Línea de 2 px monótona, degradado muy suave, cuadrícula hairline.
  - Etiqueta solo en el último valor o en el pico, tooltip blanco con el valor en negrita, y tabla `sr-only` accesible.
  - No hacer paletas multicolor sin validarlas para daltonismo.
- **Sin "fluff":** nada de emojis, toasts motivacionales ni loaders tipo "Pensando…". Mensajes directos ("Pedido #1041 actualizado"). Los errores se muestran con `mensajeError()` (`core/http/errores.ts`), que muestra el mensaje real del API.
- **Fechas y horas:** usar `cuando()`, `hora()`, `soles()` y `hoyLima()` de `core/util/formato.ts`. Zona horaria `America/Lima`.
- **Tableros en vivo** (`/hoy`, `/produccion`, `/delivery`): `usarPolling()` cada 15 s, que se pausa con la pestaña oculta.
- Todas las páginas cargan en diferido (`loadComponent` en `app.routes.ts`).
- **Filtros por estado = pestañas** (`tabs`) con contador. La pestaña activa se subraya en rosa.
- **Íconos** en `shared/icon/icon.component.ts` (Lucide con nombres en español). Siempre con `title` y `aria-label`.
- **Gráficos con Chart.js** mediante `shared/charts/*`:
  - Una serie: `#7E4E90`.
  - Categóricos: la paleta validada `COLORES_DONA` (la misma de `reporte-ventas`).
  - Tooltip blanco y tabla `sr-only` accesible.
- **Fechas y horas:** `cuando()`, `hora()`, `soles()` y `hoyLima()` de `core/util/formato.ts`. Zona `America/Lima`.
- **Tableros en vivo** (`/hoy`, `/produccion`, `/delivery`): `usarPolling()` cada 15 s.
- Todas las páginas cargan en diferido (`loadComponent` en `app.routes.ts`).
- **Tutorial interactivo** (driver.js, `core/tour/`):
  - Ilumina secciones marcadas con `data-tour="<clave>"` y las explica.
  - Se abre solo la primera vez que cada usuario entra a una pantalla. La primera de todas agrega antes el recorrido general del menú.
  - El botón "?" de la barra superior lo repite.
  - Lo visto se guarda en `localStorage` (`erp_tours_vistos:<userId>`).
  - Los pasos de cada pantalla están en `core/tour/tours/<pantalla>.ts` y se pueden filtrar por `roles`. Un paso cuya sección no existe en ese momento se omite.
  - Si cambias o quitas una sección marcada, actualiza su tour.

## Trampas conocidas

- Fin de línea: **LF en todo el repo**, forzado por `.gitattributes` (`* text=auto eol=lf`), `endOfLine: "lf"` en Prettier y `.editorconfig`. Si un clon viejo de Windows aún tiene CRLF, se corrige una vez con `git rm --cached -r -q . && git reset --hard` (con el árbol limpio).
- **Angular:** `@else if (x(); as y)` no compila (el alias solo va en el `@if` principal). Usa `@else if (x()) { @let y = x()!; … }`.
- **zod + TS 5.5:** un `.refine((m) => m !== "link")` estrecha el tipo inferido, así que los formularios deben usar el tipo estrecho.
- **`@erp/shared`** se publica en CJS (`dist/`, para Nest y Jest) y ESM (`dist/esm/`, para Angular). Siempre `pnpm build:shared` tras cambiarlo.
- **Tests del API** usan PGlite (Postgres en WASM), por eso el script `test` corre Jest con `--experimental-vm-modules`. `src/test/db-test.ts` crea una base nueva por test con las migraciones reales y el seed.
- **`tsconfig.build.json` del API** excluye `drizzle.config.ts` y `src/test/**`. Si no, `dist/main.js` queda en `dist/src/` y `start:prod` falla.
- **Menú lateral fijo solo desde 1280 px** (`xl:` en `layout/shell`). Debajo, en tablet horizontal o vertical y en celular, es un cajón que se abre con ☰. Así las tablas usan todo el ancho en 1024 px. El tutorial omite los pasos cuya sección está fuera de la pantalla y, en ese caso, explica el botón ☰ (`data-tour="nav-boton"`).
- **Texto `sr-only` dentro de una tabla con scroll:** las celdas `.table th/td` son `relative`, y las tablas accesibles de los gráficos van dentro de un `div.sr-only`. Sin eso, el elemento absoluto ensancha la página entera.
- **Sidebar:** la clase `w-60` mide 195 px reales porque la base de rem es 13 px. Lleva el logo completo `public/logo-mouregal.png` (el mismo del login).
- **`ng serve` en Windows** a veces no detecta cambios de archivos y sigue sirviendo la versión vieja. Si la UI no refleja un cambio que sí compila con `npx ng build`, reinicia `pnpm demo`.
- **Heredocs en Git Bash:** un heredoc grande con comillas simples dentro puede fallar con "unexpected EOF". Usa Edit/Write o un script en archivo.

## Pendientes conocidos

1. **Fase 6:** fulfillments de Shopify (marcar entregado en la tienda) y API para el chatbot de WhatsApp.
2. Revisar en Excel de escritorio los `.xlsx` exportados (se validó la estructura del ZIP y el XML, pero no se abrieron en Excel).
3. **Producción:** la UI de resolver consultas no tiene campo para `ajustePrecio` (el API sí lo acepta).
4. **Rate limit en memoria** (pasar a Redis si hay varias instancias) y **notificaciones reales** (hoy son stub).
5. **Imágenes del catálogo:** hay dos orígenes.
   - Las fotos que vienen con la web son `.webp` optimizados en `apps/web/public/productos/`. Las del catálogo de WhatsApp están en `catalogo/`, a 720 px, convertidas con ffmpeg desde `INFODEMOURGAL/Mouregal_fotos`.
   - Las que se suben en **Recetas → Foto del producto** (admin) se reducen en el navegador, se guardan en `<FOTOS_DIR>/productos` y se sirven en la ruta pública `GET /api/productos/imagenes/:archivo` (sin token, porque las usa `<img>`).
   - `srcImagen()` del `ProductosService` web les antepone `apiUrl`, porque en desarrollo la web y el API están en orígenes distintos. Los originales (`FOTOS/`, ~1 GB de .DNG/.MOV) **no están en git**: un archivo pasa el límite de 100 MB de GitHub. Se guardan fuera del repo (Drive o disco).
6. **Diseño Mouregal, pantallas nuevas** (ver `docs/diseno/DISENO_MOUREGAL.md`, sección 4): ya están Todos los pedidos (`/pedidos`), ajuste por conteo (Inventario) y Usuarios y permisos (`/config/usuarios`, endpoints `GET /usuarios/todos`, `POST /usuarios`, `PATCH /usuarios/:id`, `POST /usuarios/:id/clave`). También Venta rápida (`POST /pedidos/venta-rapida`), Caja (`/caja`) y Clientes (`/clientes`), con tests en `src/test/diseno.e2e.spec.ts`. Los comprobantes SUNAT ya están (Nubefact, ver «Facturación electrónica»); falta pasar la cuenta a producción.
