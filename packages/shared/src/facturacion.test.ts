import { describe, expect, it } from "vitest";
import { armarItems, clienteParaComprobante, detectarRuc, esRucValido, fechaNubefact } from "./facturacion";

describe("RUC", () => {
  it("valida el dígito verificador", () => {
    expect(esRucValido("20131312955")).toBe(true); // SUNAT
    expect(esRucValido("20100070970")).toBe(true); // Saga Falabella
    expect(esRucValido("20100070971")).toBe(false);
    expect(esRucValido("30131312955")).toBe(false);
    expect(esRucValido("2013131295")).toBe(false);
  });
  it("lo encuentra en la nota del pedido", () => {
    expect(detectarRuc("Factura a RUC 20131312955 por favor")).toBe("20131312955");
    expect(detectarRuc("RUC: 20100070971")).toBeNull();
    expect(detectarRuc("Tel 987654321")).toBeNull();
  });
});

describe("cliente del comprobante", () => {
  it("boleta sin documento va a VARIOS hasta S/ 700", () => {
    expect(clienteParaComprobante("boleta", {}, 700)).toMatchObject({
      ok: true,
      cliente: { cliente_tipo_de_documento: "-", cliente_numero_de_documento: "-", cliente_denominacion: "VARIOS" },
    });
    expect(clienteParaComprobante("boleta", {}, 700.01)).toMatchObject({ ok: false });
  });
  it("boleta sin documento con el nombre que da el cliente", () => {
    expect(clienteParaComprobante("boleta", { denominacion: "Ana Pérez" }, 120)).toMatchObject({
      ok: true,
      cliente: { cliente_tipo_de_documento: "-", cliente_numero_de_documento: "-", cliente_denominacion: "Ana Pérez" },
    });
    expect(clienteParaComprobante("boleta", { denominacion: "Ana Pérez" }, 800)).toMatchObject({ ok: false });
  });
  it("boleta con DNI", () => {
    expect(clienteParaComprobante("boleta", { tipoDoc: "dni", numero: "4567891", denominacion: "Ana" }, 750)).toMatchObject({ ok: false });
    expect(clienteParaComprobante("boleta", { tipoDoc: "dni", numero: "45678912", denominacion: "Ana" }, 750)).toMatchObject({
      ok: true,
      cliente: { cliente_tipo_de_documento: "1", cliente_numero_de_documento: "45678912" },
    });
  });
  it("factura exige RUC, razón social y dirección", () => {
    expect(clienteParaComprobante("factura", { tipoDoc: "dni", numero: "45678912", denominacion: "Ana" }, 50)).toMatchObject({ ok: false });
    expect(clienteParaComprobante("factura", { tipoDoc: "ruc", numero: "20131312955", denominacion: "SUNAT" }, 50)).toMatchObject({ ok: false });
    expect(
      clienteParaComprobante("factura", { tipoDoc: "ruc", numero: "20131312955", denominacion: "SUNAT", direccion: "Lima" }, 50),
    ).toMatchObject({ ok: true, cliente: { cliente_tipo_de_documento: "6" } });
  });
});

describe("armarItems (precios con IGV)", () => {
  const suma = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;

  it("una línea de S/ 89", () => {
    const { items, totales } = armarItems([{ descripcion: "Ramo", unidad: "NIU", cantidad: 1, precioUnitario: 89 }]);
    expect(totales).toEqual({ total_gravada: 75.42, total_igv: 13.58, total_descuento: "", total: 89 });
    expect(items[0]).toMatchObject({ valor_unitario: 75.4237288136, precio_unitario: 89, subtotal: 75.42, igv: 13.58, total: 89 });
  });

  it("las líneas siempre suman los totales, con delivery y descuento", () => {
    const { items, totales } = armarItems(
      [
        { descripcion: "Ramo", unidad: "NIU", cantidad: 3, precioUnitario: 33.33 },
        { descripcion: "Peluche", unidad: "NIU", cantidad: 1, precioUnitario: 19.9 },
        { descripcion: "Servicio de delivery", unidad: "ZZ", cantidad: 1, precioUnitario: 15, admiteDescuento: false },
      ],
      { descuento: 7.77, totalCobrado: 127.12 },
    );
    expect(totales.total).toBe(127.12);
    expect(suma(items.map((i) => i.subtotal))).toBe(totales.total_gravada);
    expect(suma(items.map((i) => i.igv))).toBe(totales.total_igv);
    expect(suma(items.map((i) => i.total))).toBe(totales.total);
    expect(items[2]).toMatchObject({ unidad_de_medida: "ZZ", descuento: "", total: 15 });
    expect(items[0].descuento).toBeGreaterThan(0);
  });

  it("ajusta el céntimo de redondeo en la última línea y rechaza diferencias grandes", () => {
    const l = [{ descripcion: "A", unidad: "NIU" as const, cantidad: 1, precioUnitario: 10 }];
    expect(armarItems(l, { totalCobrado: 10.01 }).totales.total).toBe(10.01);
    expect(armarItems(l, { totalCobrado: 9.99 }).totales.total).toBe(9.99);
    expect(() => armarItems(l, { totalCobrado: 12 })).toThrow(/diferencia/);
  });

  it("fecha en DD-MM-AAAA de Lima", () => {
    expect(fechaNubefact(new Date("2026-12-15T03:00:00Z"))).toBe("14-12-2026");
  });
});
