/**
 * Conexión directa del navegador con una impresora térmica.
 *
 * - `serial` (Web Serial): impresora Bluetooth ya emparejada en Windows/Mac, o
 *   por cable USB de tipo puerto serie. Chrome y Edge de computadora.
 * - `ble` (Web Bluetooth): impresora Bluetooth de bajo consumo. Chrome en
 *   Android, Windows y Mac.
 *
 * iPhone y iPad no permiten ninguna de las dos.
 */

export type TipoConexion = "serial" | "ble" | "sistema";

/** Lo que se recuerda en este equipo para volver a conectarla sola. */
export interface EnlaceImpresora {
  tipo: TipoConexion;
  nombre: string;
  /** Serial: datos del puerto. BLE: id del dispositivo. */
  clave: string;
}

export interface ConexionImpresora {
  enlace: EnlaceImpresora;
  escribir(datos: Uint8Array): Promise<void>;
  cerrar(): Promise<void>;
  /** Serial: qué lugar ocupa entre las impresoras iguales de este equipo. */
  lugar?(): Promise<LugarPuerto>;
}

/** Dos impresoras del mismo modelo solo se distinguen por su orden, que no cambia mientras el navegador siga abierto. */
export interface LugarPuerto {
  indice: number;
  total: number;
}

// TypeScript no trae los tipos de Web Serial ni Web Bluetooth: solo lo que se usa.
interface PuertoSerie extends EventTarget {
  readonly writable: WritableStream<Uint8Array> | null;
  open(o: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  getInfo(): { usbVendorId?: number; usbProductId?: number; bluetoothServiceClassId?: string | number };
}
interface Serie {
  requestPort(): Promise<PuertoSerie>;
  getPorts(): Promise<PuertoSerie[]>;
}
interface Caracteristica {
  properties: { write: boolean; writeWithoutResponse: boolean };
  writeValueWithResponse(d: BufferSource): Promise<void>;
  writeValueWithoutResponse(d: BufferSource): Promise<void>;
}
interface DispositivoBle extends EventTarget {
  id: string;
  name?: string;
  gatt?: {
    connected: boolean;
    connect(): Promise<{ getPrimaryServices(): Promise<{ getCharacteristics(): Promise<Caracteristica[]> }[]> }>;
    disconnect(): void;
  };
}
interface Ble {
  requestDevice(o: { acceptAllDevices: true; optionalServices: (string | number)[] }): Promise<DispositivoBle>;
  getDevices?(): Promise<DispositivoBle[]>;
}

const serie = () => (navigator as unknown as { serial?: Serie }).serial;
const ble = () => (navigator as unknown as { bluetooth?: Ble }).bluetooth;

export const hayBluetoothPc = () => !!serie();
export const hayBluetoothBle = () => !!ble();

/** Servicios que usan las ticketeras BLE más comunes. */
const SERVICIOS_BLE = [
  0x18f0,
  0xff00,
  0xffe0,
  0xfff0,
  "49535343-fe7d-4ae5-8fa9-9fafd205e455",
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
  "6e400001-b5a3-f393-e0a9-e50e24dcca9e",
];

const ESPERA_MS = 20_000;

/** El error se le muestra al usuario tal cual. */
export class ErrorImpresora extends Error {}

function conLimite<T>(p: Promise<T>, mensaje: string): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => (t = setTimeout(() => no(new ErrorImpresora(mensaje)), ESPERA_MS)))]).finally(() => clearTimeout(t));
}

const clavePuerto = (p: PuertoSerie) => {
  const i = p.getInfo();
  return [i.usbVendorId, i.usbProductId, i.bluetoothServiceClassId].map((x) => x ?? "").join(":");
};

/** Puertos ya tomados por una impresora de este equipo. */
const enUso = new Set<PuertoSerie>();

const puertosIguales = async (clave: string) => ((await serie()?.getPorts()) ?? []).filter((p) => clavePuerto(p) === clave);

async function abrirSerie(puerto: PuertoSerie, alCaer: () => void): Promise<ConexionImpresora> {
  if (enUso.has(puerto)) throw new ErrorImpresora("Esa ya está conectada con otro nombre. Elige la otra de la lista o, si están cambiadas, quita las dos de este equipo y vuelve a conectarlas.");
  enUso.add(puerto);
  try {
    return await abrirPuerto(puerto, () => {
      enUso.delete(puerto);
      alCaer();
    });
  } catch (e) {
    enUso.delete(puerto);
    throw e;
  }
}

async function abrirPuerto(puerto: PuertoSerie, alCaer: () => void): Promise<ConexionImpresora> {
  if (!puerto.writable) {
    try {
      await conLimite(puerto.open({ baudRate: 9600 }), "La impresora no respondió. Revisa que esté encendida y cerca.");
    } catch (e) {
      if (e instanceof ErrorImpresora) throw e;
      throw new ErrorImpresora("No se pudo abrir la impresora. Revisa que esté encendida y que no la use otra ventana o programa.");
    }
  }
  puerto.addEventListener("disconnect", alCaer, { once: true });
  return {
    enlace: { tipo: "serial", nombre: puerto.getInfo().bluetoothServiceClassId ? "Bluetooth" : "Bluetooth o cable", clave: clavePuerto(puerto) },
    async escribir(datos) {
      if (!puerto.writable) throw new ErrorImpresora("La impresora se desconectó");
      const w = puerto.writable.getWriter();
      try {
        // Por partes: la comanda es una imagen y el límite de espera es por cada una.
        for (let i = 0; i < datos.length; i += 4096) await conLimite(w.write(datos.slice(i, i + 4096)), "La impresora no respondió");
      } finally {
        w.releaseLock();
      }
    },
    async cerrar() {
      puerto.removeEventListener("disconnect", alCaer);
      await puerto.close().catch(() => undefined);
      enUso.delete(puerto);
    },
    async lugar() {
      const iguales = await puertosIguales(clavePuerto(puerto));
      return { indice: iguales.indexOf(puerto), total: iguales.length };
    },
  };
}

async function abrirBle(d: DispositivoBle, alCaer: () => void): Promise<ConexionImpresora> {
  if (!d.gatt) throw new ErrorImpresora("Ese dispositivo no se puede conectar");
  const servidor = await conLimite(d.gatt.connect(), "La impresora no respondió. Revisa que esté encendida y cerca.").catch((e) => {
    throw e instanceof ErrorImpresora ? e : new ErrorImpresora("No se pudo conectar. Revisa que esté encendida, cerca y sin otro equipo conectado.");
  });
  let salida: Caracteristica | undefined;
  for (const s of await servidor.getPrimaryServices().catch(() => [])) {
    const c = await s.getCharacteristics().catch(() => []);
    salida ??= c.find((x) => x.properties.write || x.properties.writeWithoutResponse);
  }
  if (!salida) {
    d.gatt.disconnect();
    throw new ErrorImpresora("Ese dispositivo no parece una impresora compatible con este tipo de conexión");
  }
  const destino = salida;
  d.addEventListener("gattserverdisconnected", alCaer, { once: true });
  return {
    enlace: { tipo: "ble", nombre: d.name || "Bluetooth", clave: d.id },
    async escribir(datos) {
      // De a pocos: es lo que aceptan todas (20 bytes cuando no confirman).
      const conRespuesta = destino.properties.write;
      const paso = conRespuesta ? 100 : 20;
      for (let i = 0; i < datos.length; i += paso) {
        const trozo = datos.slice(i, i + paso);
        await conLimite(conRespuesta ? destino.writeValueWithResponse(trozo) : destino.writeValueWithoutResponse(trozo), "La impresora no respondió");
        if (!conRespuesta) await new Promise((r) => setTimeout(r, 10));
      }
    },
    async cerrar() {
      d.removeEventListener("gattserverdisconnected", alCaer);
      d.gatt?.disconnect();
    },
  };
}

/** Abre la lista del navegador para elegir la impresora (exige un clic). null si se cancela. */
export async function elegirImpresora(tipo: "serial" | "ble", alCaer: () => void): Promise<ConexionImpresora | null> {
  try {
    if (tipo === "serial") return await abrirSerie(await serie()!.requestPort(), alCaer);
    return await abrirBle(await ble()!.requestDevice({ acceptAllDevices: true, optionalServices: SERVICIOS_BLE }), alCaer);
  } catch (e) {
    if (e instanceof DOMException && e.name === "NotFoundError") return null;
    throw e;
  }
}

/**
 * Cuál de los puertos iguales es la impresora, o -1 si no hay certeza.
 * `libres[i]`: el puerto i no lo usa otra. `enlazadas`: cuántas impresoras de
 * este equipo tienen esa misma clave (contando esta).
 */
export function elegirPuerto(libres: readonly boolean[], enlazadas: number, lugar?: LugarPuerto): number {
  if (lugar && lugar.total === libres.length) return libres[lugar.indice] ? lugar.indice : -1;
  // Por descarte: las demás ya se ubicaron y queda una sola.
  const quedan = libres.filter(Boolean).length;
  return quedan === 1 && libres.length === enlazadas ? libres.indexOf(true) : -1;
}

/**
 * Vuelve a abrir una impresora ya elegida antes, sin preguntar. null si el
 * navegador no la recuerda o si hay dos iguales y no se sabe cuál es: ahí hay
 * que identificarla, para no imprimir en la equivocada.
 */
export async function reabrirImpresora(enlace: EnlaceImpresora, alCaer: () => void, enlazadas = 1, lugar?: LugarPuerto): Promise<ConexionImpresora | null> {
  if (enlace.tipo === "serial") {
    const iguales = await puertosIguales(enlace.clave);
    const i = elegirPuerto(iguales.map((p) => !enUso.has(p)), enlazadas, lugar);
    return i < 0 ? null : abrirSerie(iguales[i], alCaer);
  }
  const d = (await ble()?.getDevices?.())?.find((x) => x.id === enlace.clave);
  return d ? abrirBle(d, alCaer) : null;
}

/** Las impresoras iguales que aún no usa nadie, para probar una por una cuál es. */
export async function candidatasLibres(enlace: EnlaceImpresora): Promise<((alCaer: () => void) => Promise<ConexionImpresora>)[]> {
  if (enlace.tipo !== "serial") return [];
  return (await puertosIguales(enlace.clave)).filter((p) => !enUso.has(p)).map((p) => (alCaer: () => void) => abrirSerie(p, alCaer));
}
