import {
  date,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { usuarios } from './usuarios';

/**
 * Gastos operativos de la tienda: sueldos, alquiler, luz, agua, internet,
 * movilidad, publicidad… Solo los registra y ve el admin. `periodo` es el mes
 * al que corresponde (AAAA-MM), que puede no ser el de la fecha de pago: el
 * estado de resultados los suma por periodo.
 */
export const gastos = pgTable(
  'gastos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    fecha: date('fecha').notNull(),
    periodo: text('periodo').notNull(),
    // Ver CATEGORIA_GASTO en @erp/shared.
    categoria: text('categoria').notNull(),
    descripcion: text('descripcion'),
    beneficiario: text('beneficiario'),
    metodo: text('metodo'),
    monto: numeric('monto', { precision: 12, scale: 2 }).notNull(),
    // Foto del comprobante (opcional), en <FOTOS_DIR>/gastos.
    comprobante: text('comprobante'),
    comprobanteMime: text('comprobante_mime'),
    registradoPor: uuid('registrado_por').references(() => usuarios.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('gastos_periodo_idx').on(t.periodo),
    index('gastos_fecha_idx').on(t.fecha),
  ],
);
