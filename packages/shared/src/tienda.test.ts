import { describe, expect, it } from "vitest";
import { descuentoTrabajadora, repartirPagoDeuda, validarCredito } from "./tienda";

describe("descuentoTrabajadora", () => {
  it("es el 10 % redondeado a céntimos", () => {
    expect(descuentoTrabajadora(125.9)).toBe(12.59);
    expect(descuentoTrabajadora(89)).toBe(8.9);
  });
});

describe("validarCredito", () => {
  it("sin crédito activo no deja fiar", () => {
    expect(validarCredito({ activo: false, limite: null, deudaActual: 0, saldoNuevo: 10 }).ok).toBe(false);
  });
  it("sin límite deja fiar cualquier monto", () => {
    expect(validarCredito({ activo: true, limite: null, deudaActual: 900, saldoNuevo: 500 }).ok).toBe(true);
  });
  it("respeta el límite contando lo que ya debe", () => {
    expect(validarCredito({ activo: true, limite: 200, deudaActual: 120, saldoNuevo: 80 }).ok).toBe(true);
    const r = validarCredito({ activo: true, limite: 200, deudaActual: 120, saldoNuevo: 80.01 });
    expect(r.ok).toBe(false);
  });
});

describe("repartirPagoDeuda", () => {
  const deudas = [
    { pedidoId: "a", saldo: 50 },
    { pedidoId: "b", saldo: 30 },
    { pedidoId: "c", saldo: 20 },
  ];

  it("paga de la más antigua a la más nueva", () => {
    const r = repartirPagoDeuda(deudas, [{ metodo: "efectivo", monto: 60 }]);
    expect(r.asignaciones).toEqual([
      { pedidoId: "a", metodo: "efectivo", monto: 50, referencia: undefined, parte: 0 },
      { pedidoId: "b", metodo: "efectivo", monto: 10, referencia: undefined, parte: 0 },
    ]);
    expect(r.sobrante).toBe(0);
  });

  it("una deuda puede quedar pagada con varios métodos", () => {
    const r = repartirPagoDeuda(deudas, [
      { metodo: "efectivo", monto: 30 },
      { metodo: "yape", monto: 40, referencia: "123" },
    ]);
    expect(r.asignaciones).toEqual([
      { pedidoId: "a", metodo: "efectivo", monto: 30, referencia: undefined, parte: 0 },
      { pedidoId: "a", metodo: "yape", monto: 20, referencia: "123", parte: 1 },
      { pedidoId: "b", metodo: "yape", monto: 20, referencia: "123", parte: 1 },
    ]);
  });

  it("no asigna más que la deuda total", () => {
    const r = repartirPagoDeuda(deudas, [{ metodo: "plin", monto: 130 }]);
    expect(r.asignaciones.reduce((a, x) => a + x.monto, 0)).toBe(100);
    expect(r.sobrante).toBe(30);
  });

  it("ignora deudas en cero", () => {
    const r = repartirPagoDeuda([{ pedidoId: "x", saldo: 0 }, { pedidoId: "y", saldo: 5 }], [{ metodo: "efectivo", monto: 5 }]);
    expect(r.asignaciones).toEqual([{ pedidoId: "y", metodo: "efectivo", monto: 5, referencia: undefined, parte: 0 }]);
  });
});
