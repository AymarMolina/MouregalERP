import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  lte,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import {
  DIAS_AVISO_RENOVACION,
  GRUPO_CLUB_ETIQUETA,
  PLAN_CLUB,
  PLAN_CLUB_ID,
  fechasEntregaClub,
  finDePeriodo,
  normalizarCelular,
  normalizarNombre,
  periodoDelPago,
  type ActualizarEntregaClubInput,
  type ConfiguracionClubInput,
  type EditarSuscripcionInput,
  type EstadoSuscripcion,
  type GrupoClub,
  type InscripcionClub,
  type PagoClubInput,
} from '@erp/shared';
import { DB } from '../../db/db.module';
import type { Db, Exec, Tx } from '../../db/client';
import {
  clientes,
  clubConfiguracion,
  clubDistritos,
  productoTallas,
  productos,
  recetaLineas,
  suscripcionDirecciones,
  suscripcionEntregas,
  suscripcionPagos,
  suscripciones,
  usuarios,
} from '../../db/schema';
import { KardexService } from '../inventario/kardex.service';

const r2 = (n: number) => Math.round(n * 100) / 100;

export function hoyLima(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
}

function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Error de la inscripción pública con los mensajes por campo (422). */
export class ErroresInscripcion extends Error {
  constructor(readonly errores: Record<string, string>) {
    super('Datos inválidos');
  }
}

/** Las inscripciones están cerradas en la configuración. */
export class InscripcionesCerradas extends Error {
  constructor() {
    super('Las inscripciones del club están cerradas por ahora');
  }
}

/** Estados en los que la suscripción ocupa un cupo de su grupo. */
const VIGENTES: EstadoSuscripcion[] = ['pendiente_pago', 'activa', 'pausada'];
const PENDIENTES = ['programada', 'reprogramada'] as const;

/**
 * Club de suscripción de flores: inscripción pública, pagos mensuales que
 * generan las 2 entregas del mes, hoja del sábado y configuración.
 *
 * - Stock: cada entrega marcada como entregada descuenta la receta de la
 *   talla configurada (Kardex tipo consumo, referencia `club`). Las entregas
 *   de los próximos 7 días se reservan en `DisponibilidadService`.
 * - Caja y reportes: `suscripcion_pagos` suma en la caja de quien cobró, en
 *   Cobros, en el Resumen de ventas y en el estado de resultados.
 */
@Injectable()
export class ClubService {
  /** Fecha de hoy en Lima (se reemplaza en los tests). */
  hoy: () => string = hoyLima;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly kardex: KardexService,
  ) {}

  // ---------- Configuración ----------

  async configuracion(exec: Exec = this.db) {
    const [[c], distritos] = await Promise.all([
      exec.select().from(clubConfiguracion).where(eq(clubConfiguracion.id, 1)),
      exec
        .select()
        .from(clubDistritos)
        .where(eq(clubDistritos.activo, true))
        .orderBy(asc(clubDistritos.recargo), asc(clubDistritos.nombre)),
    ]);
    if (!c) throw new NotFoundException('Falta la configuración del club');
    let producto: string | null = null;
    if (c.productoTallaId) {
      const [p] = await exec
        .select({ nombre: productos.nombre, talla: productoTallas.talla })
        .from(productoTallas)
        .innerJoin(productos, eq(productos.id, productoTallas.productoId))
        .where(eq(productoTallas.id, c.productoTallaId));
      producto = p ? `${p.nombre} (${p.talla})` : null;
    }
    return {
      precioMensual: Number(c.precioMensual),
      horarioEntrega: c.horarioEntrega,
      inscripcionesAbiertas: c.inscripcionesAbiertas,
      productoTallaId: c.productoTallaId,
      producto,
      distritos: distritos.map((d) => ({
        id: d.id,
        nombre: d.nombre,
        recargo: Number(d.recargo),
      })),
    };
  }

  /** Lo que muestra la página del club en la tienda. */
  async configuracionPublica() {
    const c = await this.configuracion();
    return {
      precio_mensual: c.precioMensual,
      moneda: 'PEN',
      horario_entrega: c.horarioEntrega,
      grupos: GRUPO_CLUB_ETIQUETA,
      distritos: c.distritos.map((d) => ({
        nombre: d.nombre,
        recargo: d.recargo,
      })),
      inscripciones_abiertas: c.inscripcionesAbiertas,
    };
  }

  /** Planes para la tienda (hoy uno solo, con el precio de la configuración). */
  async planesPublicos() {
    const c = await this.configuracion();
    return [
      {
        id: PLAN_CLUB_ID,
        nombre: PLAN_CLUB.nombre,
        descripcion: PLAN_CLUB.descripcion,
        precio: c.precioMensual,
        moneda: 'PEN',
        frecuencia: PLAN_CLUB.frecuencia,
        entregas_por_mes: PLAN_CLUB.entregasPorMes,
        incluye: [...PLAN_CLUB.incluye],
        imagen_url: null,
        destacado: true,
        activo: c.inscripcionesAbiertas,
      },
    ];
  }

  async guardarConfiguracion(input: ConfiguracionClubInput) {
    if (input.productoTallaId) {
      const [t] = await this.db
        .select({ id: productoTallas.id })
        .from(productoTallas)
        .where(eq(productoTallas.id, input.productoTallaId));
      if (!t) throw new BadRequestException('El producto elegido no existe');
    }
    await this.db.transaction(async (tx) => {
      await tx
        .update(clubConfiguracion)
        .set({
          precioMensual: String(input.precioMensual),
          horarioEntrega: input.horarioEntrega,
          inscripcionesAbiertas: input.inscripcionesAbiertas,
          productoTallaId: input.productoTallaId,
          updatedAt: new Date(),
        })
        .where(eq(clubConfiguracion.id, 1));
      // Distritos: los de la lista quedan activos con su recargo; los demás se
      // desactivan (no se borran: suscripciones viejas pueden nombrarlos).
      const existentes = await tx.select().from(clubDistritos);
      const porNombre = new Map(
        existentes.map((d) => [normalizarNombre(d.nombre), d]),
      );
      const enLista = new Set<string>();
      for (const d of input.distritos) {
        const clave = normalizarNombre(d.nombre);
        enLista.add(clave);
        const previo = porNombre.get(clave);
        if (previo)
          await tx
            .update(clubDistritos)
            .set({
              nombre: d.nombre,
              recargo: String(d.recargo),
              activo: true,
              updatedAt: new Date(),
            })
            .where(eq(clubDistritos.id, previo.id));
        else
          await tx
            .insert(clubDistritos)
            .values({ nombre: d.nombre, recargo: String(d.recargo) });
      }
      const quitar = existentes
        .filter((d) => d.activo && !enLista.has(normalizarNombre(d.nombre)))
        .map((d) => d.id);
      if (quitar.length)
        await tx
          .update(clubDistritos)
          .set({ activo: false, updatedAt: new Date() })
          .where(inArray(clubDistritos.id, quitar));
    });
    return this.configuracion();
  }

  // ---------- Inscripción pública ----------

  async inscribir(datos: InscripcionClub, original: unknown) {
    const config = await this.configuracion();
    if (!config.inscripcionesAbiertas) throw new InscripcionesCerradas();

    const porNombre = new Map(
      config.distritos.map((d) => [normalizarNombre(d.nombre), d]),
    );
    const errores: Record<string, string> = {};
    const distritos = datos.entregas.map((e, i) => {
      if (!e) return null;
      const d = porNombre.get(normalizarNombre(e.distrito));
      if (!d)
        errores[`entrega_${i + 1}.distrito`] =
          `Por ahora el club no llega a ${e.distrito}. Escríbenos por WhatsApp y lo vemos.`;
      return d ?? null;
    });
    if (Object.keys(errores).length) throw new ErroresInscripcion(errores);
    // Recargo mensual: el del distrito más lejano de las dos entregas.
    const recargo = Math.max(...distritos.map((d) => d?.recargo ?? 0));

    return this.db.transaction(async (tx) => {
      const clienteId = await this.clientePorTelefono(
        tx,
        datos.nombre,
        datos.telefono,
      );

      // Doble envío del mismo formulario: devuelve la inscripción de hace un momento.
      const [reciente] = await tx
        .select()
        .from(suscripciones)
        .where(
          and(
            eq(suscripciones.clienteId, clienteId),
            eq(suscripciones.estado, 'pendiente_pago'),
            gte(suscripciones.createdAt, new Date(Date.now() - 30 * 60_000)),
          ),
        )
        .orderBy(desc(suscripciones.createdAt))
        .limit(1);
      if (reciente)
        return {
          codigo: reciente.codigo,
          grupo: reciente.grupo,
          precioMensual: Number(reciente.precioMensual),
          recargoEnvio: Number(reciente.recargoEnvio),
          nueva: false,
        };

      const grupo = datos.grupoPreferido ?? (await this.grupoConMenos(tx));
      const [s] = await tx
        .insert(suscripciones)
        .values({
          clienteId,
          grupo,
          precioMensual: String(config.precioMensual),
          recargoEnvio: String(recargo),
          nombreCarnet: datos.nombreCarnet,
          mascotas: datos.mascotas,
          recibeElCliente: datos.recibeElCliente,
          destinatarioNombre: datos.destinatario?.nombre ?? null,
          destinatarioTelefono: datos.destinatario?.telefono ?? null,
          origen: datos.origen,
          pagina: datos.pagina,
          datosOriginales: original as object,
        })
        .returning();
      await tx.insert(suscripcionDirecciones).values(
        datos.entregas.flatMap((e, i) =>
          e
            ? [
                {
                  suscripcionId: s.id,
                  numeroEntrega: i + 1,
                  direccion: e.direccion,
                  distrito: distritos[i]!.nombre,
                  modo: e.modo,
                },
              ]
            : [],
        ),
      );
      return {
        codigo: s.codigo,
        grupo: s.grupo,
        precioMensual: config.precioMensual,
        recargoEnvio: recargo,
        nueva: true,
      };
    });
  }

  /**
   * Reutiliza el cliente con ese celular (comparando solo los 9 dígitos). No
   * le cambia el nombre: el formulario es público y cualquiera podría escribir
   * otro; el nombre enviado queda en `datos_originales`.
   */
  private async clientePorTelefono(
    tx: Tx,
    nombre: string,
    telefono: string,
  ): Promise<string> {
    const [existente] = await tx
      .select({ id: clientes.id })
      .from(clientes)
      .where(
        sql`right(regexp_replace(coalesce(${clientes.telefono}, ''), '[^0-9]', '', 'g'), 9) = ${telefono}`,
      )
      .orderBy(asc(clientes.createdAt))
      .limit(1);
    if (existente) return existente.id;
    const [nuevo] = await tx
      .insert(clientes)
      .values({ nombre, telefono })
      .returning({ id: clientes.id });
    return nuevo.id;
  }

  private async grupoConMenos(exec: Exec): Promise<GrupoClub> {
    const filas = await exec
      .select({ grupo: suscripciones.grupo, n: sql<number>`count(*)::int` })
      .from(suscripciones)
      .where(inArray(suscripciones.estado, VIGENTES))
      .groupBy(suscripciones.grupo);
    const n = (g: GrupoClub) =>
      Number(filas.find((f) => f.grupo === g)?.n ?? 0);
    return n('B') < n('A') ? 'B' : 'A';
  }

  // ---------- Panel ----------

  /** Activas cuyo periodo ya terminó sin pago nuevo → vencida. */
  async marcarVencidas(): Promise<void> {
    await this.db
      .update(suscripciones)
      .set({ estado: 'vencida', updatedAt: new Date() })
      .where(
        and(
          eq(suscripciones.estado, 'activa'),
          sql`${suscripciones.fechaFinPeriodo} < ${this.hoy()}`,
        ),
      );
  }

  /** Contadores para el aviso del menú y la cabecera del Club. */
  async resumen() {
    await this.marcarVencidas();
    const hoy = this.hoy();
    const [fila] = await this.db
      .select({
        pendientesPago: sql<number>`count(*) filter (where ${suscripciones.estado} = 'pendiente_pago')::int`,
        activas: sql<number>`count(*) filter (where ${suscripciones.estado} = 'activa')::int`,
        porRenovar: sql<number>`count(*) filter (where ${suscripciones.estado} = 'activa' and ${suscripciones.fechaFinPeriodo} <= ${sumarDias(hoy, DIAS_AVISO_RENOVACION)})::int`,
        vencidas: sql<number>`count(*) filter (where ${suscripciones.estado} = 'vencida')::int`,
        grupoA: sql<number>`count(*) filter (where ${suscripciones.estado} = 'activa' and ${suscripciones.grupo} = 'A')::int`,
        grupoB: sql<number>`count(*) filter (where ${suscripciones.estado} = 'activa' and ${suscripciones.grupo} = 'B')::int`,
      })
      .from(suscripciones);
    return {
      pendientesPago: Number(fila?.pendientesPago ?? 0),
      activas: Number(fila?.activas ?? 0),
      porRenovar: Number(fila?.porRenovar ?? 0),
      vencidas: Number(fila?.vencidas ?? 0),
      grupos: { A: Number(fila?.grupoA ?? 0), B: Number(fila?.grupoB ?? 0) },
    };
  }

  async listar(filtro: {
    estado?: string;
    grupo?: string;
    q?: string;
    porRenovar?: boolean;
  }) {
    await this.marcarVencidas();
    const hoy = this.hoy();
    const condiciones = [];
    if (filtro.estado)
      condiciones.push(
        eq(suscripciones.estado, filtro.estado as EstadoSuscripcion),
      );
    if (filtro.grupo === 'A' || filtro.grupo === 'B')
      condiciones.push(eq(suscripciones.grupo, filtro.grupo));
    if (filtro.porRenovar)
      condiciones.push(
        eq(suscripciones.estado, 'activa'),
        lte(
          suscripciones.fechaFinPeriodo,
          sumarDias(hoy, DIAS_AVISO_RENOVACION),
        ),
      );
    const q = filtro.q?.trim();
    if (q) {
      const patron = `%${q}%`;
      const digitos = q.replace(/\D/g, '');
      condiciones.push(
        or(
          sql`${suscripciones.codigo} ilike ${patron}`,
          sql`${clientes.nombre} ilike ${patron}`,
          sql`${suscripciones.destinatarioNombre} ilike ${patron}`,
          ...(digitos.length >= 3
            ? [
                sql`regexp_replace(coalesce(${clientes.telefono}, ''), '[^0-9]', '', 'g') like ${`%${digitos}%`}`,
                sql`${suscripciones.destinatarioTelefono} like ${`%${digitos}%`}`,
              ]
            : []),
        ),
      );
    }
    const filas = await this.db
      .select({
        id: suscripciones.id,
        codigo: suscripciones.codigo,
        estado: suscripciones.estado,
        grupo: suscripciones.grupo,
        cliente: clientes.nombre,
        telefono: clientes.telefono,
        precioMensual: suscripciones.precioMensual,
        recargoEnvio: suscripciones.recargoEnvio,
        fechaFinPeriodo: suscripciones.fechaFinPeriodo,
        distrito: sql<
          string | null
        >`(select d.distrito from ${suscripcionDirecciones} d where d.suscripcion_id = ${suscripciones.id} and d.numero_entrega = 1)`,
        proximaEntrega: sql<
          string | null
        >`(select min(e.fecha)::text from ${suscripcionEntregas} e where e.suscripcion_id = ${suscripciones.id} and e.estado in ('programada', 'reprogramada') and e.fecha >= ${hoy})`,
        createdAt: suscripciones.createdAt,
      })
      .from(suscripciones)
      .innerJoin(clientes, eq(clientes.id, suscripciones.clienteId))
      .where(condiciones.length ? and(...condiciones) : undefined)
      .orderBy(desc(suscripciones.createdAt))
      .limit(500);
    return filas.map((f) => ({
      ...f,
      precioMensual: Number(f.precioMensual),
      recargoEnvio: Number(f.recargoEnvio),
      porRenovar:
        f.estado === 'activa' &&
        !!f.fechaFinPeriodo &&
        f.fechaFinPeriodo <= sumarDias(hoy, DIAS_AVISO_RENOVACION),
    }));
  }

  async detalle(id: string) {
    await this.marcarVencidas();
    const [s] = await this.db
      .select({
        suscripcion: suscripciones,
        cliente: {
          id: clientes.id,
          nombre: clientes.nombre,
          telefono: clientes.telefono,
        },
      })
      .from(suscripciones)
      .innerJoin(clientes, eq(clientes.id, suscripciones.clienteId))
      .where(eq(suscripciones.id, id));
    if (!s) throw new NotFoundException('Suscripción no encontrada');
    const [direcciones, pagos, entregas] = await Promise.all([
      this.db
        .select()
        .from(suscripcionDirecciones)
        .where(eq(suscripcionDirecciones.suscripcionId, id))
        .orderBy(asc(suscripcionDirecciones.numeroEntrega)),
      this.db
        .select({
          id: suscripcionPagos.id,
          periodo: suscripcionPagos.periodo,
          monto: suscripcionPagos.monto,
          metodo: suscripcionPagos.metodo,
          referencia: suscripcionPagos.referencia,
          pagadoAt: suscripcionPagos.pagadoAt,
          registradoPor: usuarios.nombre,
        })
        .from(suscripcionPagos)
        .leftJoin(usuarios, eq(usuarios.id, suscripcionPagos.registradoPor))
        .where(eq(suscripcionPagos.suscripcionId, id))
        .orderBy(desc(suscripcionPagos.periodo)),
      this.db
        .select({
          id: suscripcionEntregas.id,
          fecha: suscripcionEntregas.fecha,
          numeroEntrega: suscripcionEntregas.numeroEntrega,
          estado: suscripcionEntregas.estado,
          incluyeKitBienvenida: suscripcionEntregas.incluyeKitBienvenida,
          notas: suscripcionEntregas.notas,
          entregadaAt: suscripcionEntregas.entregadaAt,
          direccion: suscripcionDirecciones.direccion,
          distrito: suscripcionDirecciones.distrito,
        })
        .from(suscripcionEntregas)
        .leftJoin(
          suscripcionDirecciones,
          eq(suscripcionDirecciones.id, suscripcionEntregas.direccionId),
        )
        .where(eq(suscripcionEntregas.suscripcionId, id))
        .orderBy(desc(suscripcionEntregas.fecha)),
    ]);
    const sus = s.suscripcion;
    const hoy = this.hoy();
    return {
      ...sus,
      precioMensual: Number(sus.precioMensual),
      recargoEnvio: Number(sus.recargoEnvio),
      montoMensual: r2(Number(sus.precioMensual) + Number(sus.recargoEnvio)),
      porRenovar:
        sus.estado === 'activa' &&
        !!sus.fechaFinPeriodo &&
        sus.fechaFinPeriodo <= sumarDias(hoy, DIAS_AVISO_RENOVACION),
      /** Mes que cubriría un pago registrado hoy. */
      siguientePeriodo:
        sus.estado === 'cancelada'
          ? null
          : periodoDelPago(hoy, sus.grupo, pagos[0]?.periodo ?? null),
      cliente: s.cliente,
      direcciones,
      pagos: pagos.map((p) => ({ ...p, monto: Number(p.monto) })),
      entregas,
    };
  }

  async editar(id: string, input: EditarSuscripcionInput) {
    const actual = await this.una(id);
    const recibe = input.recibeElCliente ?? actual.recibeElCliente;
    const destNombre =
      input.destinatarioNombre !== undefined
        ? input.destinatarioNombre || null
        : actual.destinatarioNombre;
    const destTel =
      input.destinatarioTelefono !== undefined
        ? normalizarCelular(input.destinatarioTelefono ?? '') || null
        : actual.destinatarioTelefono;
    if (!recibe && (!destNombre || !destTel))
      throw new BadRequestException(
        'Si no recibe el cliente, indica el nombre y el teléfono de quien recibe',
      );
    const hoy = this.hoy();
    await this.db.transaction(async (tx) => {
      await tx
        .update(suscripciones)
        .set({
          ...(input.grupo && { grupo: input.grupo }),
          ...(input.precioMensual !== undefined && {
            precioMensual: String(input.precioMensual),
          }),
          ...(input.recargoEnvio !== undefined && {
            recargoEnvio: String(input.recargoEnvio),
          }),
          ...(input.nombreCarnet !== undefined && {
            nombreCarnet: input.nombreCarnet,
          }),
          ...(input.mascotas !== undefined && { mascotas: input.mascotas }),
          ...(input.notas !== undefined && { notas: input.notas || null }),
          recibeElCliente: recibe,
          destinatarioNombre: recibe ? null : destNombre,
          destinatarioTelefono: recibe ? null : destTel,
          updatedAt: new Date(),
        })
        .where(eq(suscripciones.id, id));

      if (input.direccion1)
        await this.guardarDireccion(tx, id, 1, input.direccion1);
      if (input.direccion2 !== undefined) {
        if (input.direccion2)
          await this.guardarDireccion(tx, id, 2, input.direccion2);
        else {
          // Misma dirección: las entregas 2 pendientes pasan a la dirección 1.
          const [d1] = await tx
            .select()
            .from(suscripcionDirecciones)
            .where(
              and(
                eq(suscripcionDirecciones.suscripcionId, id),
                eq(suscripcionDirecciones.numeroEntrega, 1),
              ),
            );
          const [d2] = await tx
            .select()
            .from(suscripcionDirecciones)
            .where(
              and(
                eq(suscripcionDirecciones.suscripcionId, id),
                eq(suscripcionDirecciones.numeroEntrega, 2),
              ),
            );
          if (d2) {
            await tx
              .update(suscripcionEntregas)
              .set({ direccionId: d1?.id ?? null })
              .where(eq(suscripcionEntregas.direccionId, d2.id));
            await tx
              .delete(suscripcionDirecciones)
              .where(eq(suscripcionDirecciones.id, d2.id));
          }
        }
      }

      // Cambio de grupo: las entregas pendientes que vienen se mueven a los
      // sábados del grupo nuevo en su mismo mes (si esa fecha no pasó).
      if (input.grupo && input.grupo !== actual.grupo) {
        const pendientes = await tx
          .select()
          .from(suscripcionEntregas)
          .where(
            and(
              eq(suscripcionEntregas.suscripcionId, id),
              inArray(suscripcionEntregas.estado, [...PENDIENTES]),
              gte(suscripcionEntregas.fecha, hoy),
            ),
          );
        for (const e of pendientes) {
          const nueva = fechasEntregaClub(e.fecha.slice(0, 7), input.grupo)[
            e.numeroEntrega - 1
          ];
          if (nueva > hoy)
            await tx
              .update(suscripcionEntregas)
              .set({ fecha: nueva, updatedAt: new Date() })
              .where(eq(suscripcionEntregas.id, e.id));
        }
        // Si aún no recibió nada, la primera entrega es la nueva fecha.
        if (actual.fechaInicio && actual.fechaInicio >= hoy) {
          const [primera] = await tx
            .select({ fecha: sql<string>`min(${suscripcionEntregas.fecha})` })
            .from(suscripcionEntregas)
            .where(
              and(
                eq(suscripcionEntregas.suscripcionId, id),
                ne(suscripcionEntregas.estado, 'cancelada'),
              ),
            );
          if (primera?.fecha)
            await tx
              .update(suscripciones)
              .set({ fechaInicio: primera.fecha })
              .where(eq(suscripciones.id, id));
        }
      }
    });
    return this.detalle(id);
  }

  private async guardarDireccion(
    tx: Tx,
    suscripcionId: string,
    numero: 1 | 2,
    d: { direccion: string; distrito: string; modo: 'persona' | 'recepcion' },
  ) {
    const [previa] = await tx
      .select()
      .from(suscripcionDirecciones)
      .where(
        and(
          eq(suscripcionDirecciones.suscripcionId, suscripcionId),
          eq(suscripcionDirecciones.numeroEntrega, numero),
        ),
      );
    if (previa) {
      await tx
        .update(suscripcionDirecciones)
        .set(d)
        .where(eq(suscripcionDirecciones.id, previa.id));
      return;
    }
    const [nueva] = await tx
      .insert(suscripcionDirecciones)
      .values({ suscripcionId, numeroEntrega: numero, ...d })
      .returning();
    // Las 2.as entregas pendientes que iban a la dirección 1 pasan a la nueva.
    if (numero === 2)
      await tx
        .update(suscripcionEntregas)
        .set({ direccionId: nueva.id })
        .where(
          and(
            eq(suscripcionEntregas.suscripcionId, suscripcionId),
            eq(suscripcionEntregas.numeroEntrega, 2),
            inArray(suscripcionEntregas.estado, [...PENDIENTES]),
          ),
        );
  }

  /**
   * Registra el pago de un mes. El primero activa la suscripción; los
   * siguientes la renuevan. Cada pago genera las 2 entregas de su mes; la
   * primera del primer mes lleva el kit de bienvenida.
   */
  async registrarPago(id: string, input: PagoClubInput, usuarioId: string) {
    const hoy = this.hoy();
    const resultado = await this.db.transaction(async (tx) => {
      const [s] = await tx
        .select()
        .from(suscripciones)
        .where(eq(suscripciones.id, id))
        .for('update');
      if (!s) throw new NotFoundException('Suscripción no encontrada');
      if (s.estado === 'cancelada')
        throw new BadRequestException(
          'La suscripción está cancelada. Crea una nueva inscripción.',
        );
      const [ultimo] = await tx
        .select({ periodo: suscripcionPagos.periodo })
        .from(suscripcionPagos)
        .where(eq(suscripcionPagos.suscripcionId, id))
        .orderBy(desc(suscripcionPagos.periodo))
        .limit(1);
      const periodo = periodoDelPago(hoy, s.grupo, ultimo?.periodo ?? null);
      const monto =
        input.monto ?? r2(Number(s.precioMensual) + Number(s.recargoEnvio));

      const [pago] = await tx
        .insert(suscripcionPagos)
        .values({
          suscripcionId: id,
          periodo,
          monto: String(monto),
          metodo: input.metodo,
          referencia: input.referencia || null,
          registradoPor: usuarioId,
        })
        .returning();

      const direcciones = await tx
        .select()
        .from(suscripcionDirecciones)
        .where(eq(suscripcionDirecciones.suscripcionId, id));
      const dir = (n: number) =>
        direcciones.find((d) => d.numeroEntrega === n)?.id ??
        direcciones.find((d) => d.numeroEntrega === 1)?.id ??
        null;
      const fechas = fechasEntregaClub(periodo, s.grupo);
      await tx.insert(suscripcionEntregas).values(
        fechas.map((fecha, i) => ({
          suscripcionId: id,
          pagoId: pago.id,
          fecha,
          numeroEntrega: i + 1,
          direccionId: dir(i + 1),
          incluyeKitBienvenida: !ultimo && i === 0,
        })),
      );
      await tx
        .update(suscripciones)
        .set({
          estado: 'activa',
          fechaInicio: s.fechaInicio ?? fechas[0],
          fechaFinPeriodo: finDePeriodo(periodo),
          updatedAt: new Date(),
        })
        .where(eq(suscripciones.id, id));
      return { periodo, monto, fechas, codigo: s.codigo };
    });
    return resultado;
  }

  async pausar(id: string, motivo?: string) {
    const s = await this.una(id);
    if (s.estado !== 'activa')
      throw new BadRequestException('Solo se pausa una suscripción activa');
    await this.cambiarEstado(id, 'pausada', motivo, 'Pausada');
    return this.detalle(id);
  }

  /** Vuelve a activa. Las entregas que pasaron durante la pausa quedan canceladas. */
  async reanudar(id: string) {
    const s = await this.una(id);
    if (s.estado !== 'pausada')
      throw new BadRequestException('La suscripción no está pausada');
    const hoy = this.hoy();
    await this.db.transaction(async (tx) => {
      await tx
        .update(suscripcionEntregas)
        .set({
          estado: 'cancelada',
          notas: 'No se entregó: la suscripción estaba pausada',
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(suscripcionEntregas.suscripcionId, id),
            inArray(suscripcionEntregas.estado, [...PENDIENTES]),
            sql`${suscripcionEntregas.fecha} < ${hoy}`,
          ),
        );
      await tx
        .update(suscripciones)
        .set({
          estado:
            s.fechaFinPeriodo && s.fechaFinPeriodo >= hoy
              ? 'activa'
              : 'vencida',
          updatedAt: new Date(),
        })
        .where(eq(suscripciones.id, id));
    });
    return this.detalle(id);
  }

  /** Cancela la suscripción y sus entregas pendientes desde hoy. */
  async cancelar(id: string, motivo?: string) {
    const s = await this.una(id);
    if (s.estado === 'cancelada')
      throw new BadRequestException('La suscripción ya está cancelada');
    await this.db.transaction(async (tx) => {
      await tx
        .update(suscripcionEntregas)
        .set({
          estado: 'cancelada',
          notas: 'Suscripción cancelada',
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(suscripcionEntregas.suscripcionId, id),
            inArray(suscripcionEntregas.estado, [...PENDIENTES]),
            gte(suscripcionEntregas.fecha, this.hoy()),
          ),
        );
    });
    await this.cambiarEstado(id, 'cancelada', motivo, 'Cancelada');
    return this.detalle(id);
  }

  private async cambiarEstado(
    id: string,
    estado: EstadoSuscripcion,
    motivo: string | undefined,
    etiqueta: string,
  ) {
    const s = await this.una(id);
    const nota = `${etiqueta} el ${this.hoy()}${motivo ? `: ${motivo}` : ''}`;
    await this.db
      .update(suscripciones)
      .set({
        estado,
        notas: s.notas ? `${s.notas}\n${nota}` : nota,
        updatedAt: new Date(),
      })
      .where(eq(suscripciones.id, id));
  }

  private async una(id: string) {
    const [s] = await this.db
      .select()
      .from(suscripciones)
      .where(eq(suscripciones.id, id));
    if (!s) throw new NotFoundException('Suscripción no encontrada');
    return s;
  }

  // ---------- Entregas ----------

  /** Hoja de ruta de un día: las entregas de suscripciones activas (y las ya entregadas). */
  async entregasDelDia(fecha: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha))
      throw new BadRequestException('Fecha inválida (AAAA-MM-DD)');
    await this.marcarVencidas();
    const filas = await this.db
      .select({
        id: suscripcionEntregas.id,
        fecha: suscripcionEntregas.fecha,
        numeroEntrega: suscripcionEntregas.numeroEntrega,
        estado: suscripcionEntregas.estado,
        incluyeKitBienvenida: suscripcionEntregas.incluyeKitBienvenida,
        notas: suscripcionEntregas.notas,
        entregadaAt: suscripcionEntregas.entregadaAt,
        suscripcionId: suscripciones.id,
        codigo: suscripciones.codigo,
        grupo: suscripciones.grupo,
        estadoSuscripcion: suscripciones.estado,
        nombreCarnet: suscripciones.nombreCarnet,
        mascotas: suscripciones.mascotas,
        recibeElCliente: suscripciones.recibeElCliente,
        destinatarioNombre: suscripciones.destinatarioNombre,
        destinatarioTelefono: suscripciones.destinatarioTelefono,
        cliente: clientes.nombre,
        telefonoCliente: clientes.telefono,
        direccion: suscripcionDirecciones.direccion,
        distrito: suscripcionDirecciones.distrito,
        modo: suscripcionDirecciones.modo,
      })
      .from(suscripcionEntregas)
      .innerJoin(
        suscripciones,
        eq(suscripciones.id, suscripcionEntregas.suscripcionId),
      )
      .innerJoin(clientes, eq(clientes.id, suscripciones.clienteId))
      .leftJoin(
        suscripcionDirecciones,
        eq(suscripcionDirecciones.id, suscripcionEntregas.direccionId),
      )
      .where(
        and(
          eq(suscripcionEntregas.fecha, fecha),
          or(
            eq(suscripcionEntregas.estado, 'entregada'),
            eq(suscripciones.estado, 'activa'),
          ),
        ),
      )
      .orderBy(
        asc(suscripcionDirecciones.distrito),
        asc(suscripcionDirecciones.direccion),
      );
    return filas.map((f) => ({
      ...f,
      recibe: f.recibeElCliente ? f.cliente : f.destinatarioNombre,
      telefonoRecibe: f.recibeElCliente
        ? f.telefonoCliente
        : f.destinatarioTelefono,
    }));
  }

  /**
   * Cambia una entrega. "entregada" descuenta del stock la receta del club
   * (si está configurada) y marca el kit de bienvenida como entregado.
   */
  async actualizarEntrega(
    id: string,
    input: ActualizarEntregaClubInput,
    usuarioId: string,
  ) {
    return this.db.transaction(async (tx) => {
      const [e] = await tx
        .select()
        .from(suscripcionEntregas)
        .where(eq(suscripcionEntregas.id, id))
        .for('update');
      if (!e) throw new NotFoundException('Entrega no encontrada');
      if (e.estado === 'entregada')
        throw new BadRequestException(
          'Esta entrega ya figura como entregada y ya descontó su stock',
        );
      const [s] = await tx
        .select()
        .from(suscripciones)
        .where(eq(suscripciones.id, e.suscripcionId));

      let estado = input.estado ?? e.estado;
      if (input.fecha && input.fecha !== e.fecha) {
        if (new Date(`${input.fecha}T12:00:00Z`).getUTCDay() !== 6)
          throw new BadRequestException('Las entregas del club son en sábado');
        if (!input.estado) estado = 'reprogramada';
      }
      let aviso: string | null = null;
      if (estado === 'entregada') {
        if (s.estado !== 'activa')
          throw new BadRequestException(
            'La suscripción no está activa: revisa su estado antes de entregar',
          );
        aviso = await this.descontarStock(tx, e.id, s.codigo, usuarioId);
        if (e.incluyeKitBienvenida)
          await tx
            .update(suscripciones)
            .set({ kitBienvenidaEntregado: true, updatedAt: new Date() })
            .where(eq(suscripciones.id, s.id));
      }
      await tx
        .update(suscripcionEntregas)
        .set({
          estado,
          ...(input.fecha && { fecha: input.fecha }),
          ...(input.notas !== undefined && { notas: input.notas || null }),
          ...(estado === 'entregada' && {
            entregadaAt: new Date(),
            entregadaPor: usuarioId,
          }),
          updatedAt: new Date(),
        })
        .where(eq(suscripcionEntregas.id, id));
      return { id, estado, aviso };
    });
  }

  private async descontarStock(
    tx: Tx,
    entregaId: string,
    codigo: string,
    usuarioId: string,
  ): Promise<string | null> {
    const lineas = await this.recetaClub(tx);
    if (!lineas)
      return 'No descontó stock: falta elegir la receta del club en Configuración';
    await this.kardex.registrarSalidas(
      tx,
      lineas.map((l) => ({
        insumoId: l.insumoId,
        tipo: 'consumo' as const,
        salida: l.cantidad,
        referenciaTipo: 'club',
        referenciaId: entregaId,
        nota: `Club ${codigo}`,
        usuarioId,
      })),
    );
    return null;
  }

  /** Receta de un arreglo del club (null si no está configurada o está vacía). */
  async recetaClub(
    exec: Exec = this.db,
  ): Promise<{ insumoId: string; cantidad: number }[] | null> {
    const filas = await exec
      .select({
        insumoId: recetaLineas.insumoId,
        cantidad: recetaLineas.cantidad,
      })
      .from(clubConfiguracion)
      .innerJoin(
        productoTallas,
        eq(productoTallas.id, clubConfiguracion.productoTallaId),
      )
      .innerJoin(productos, eq(productos.id, productoTallas.productoId))
      .innerJoin(
        recetaLineas,
        eq(recetaLineas.productoTallaId, productoTallas.id),
      )
      .where(
        and(
          eq(clubConfiguracion.id, 1),
          or(sql`${recetaLineas.rol} <> 'papel'`, eq(productos.usaPapel, true)),
        ),
      );
    return filas.length
      ? filas.map((f) => ({
          insumoId: f.insumoId,
          cantidad: Number(f.cantidad),
        }))
      : null;
  }
}
