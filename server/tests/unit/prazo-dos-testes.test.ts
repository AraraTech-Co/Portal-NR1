import { describe, expect, it } from "vitest";
import { diaNoAviso, prazoDaqui } from "../helpers/prazo";

/** O prazo dos testes de ação é contado de hoje, no dia de Brasília. */
describe("prazo dos testes de ação", () => {
  it("conta os dias a partir de hoje", () => {
    expect(prazoDaqui(20, new Date("2026-12-28T15:00:00Z"))).toBe("2027-01-17");
    expect(prazoDaqui(1, new Date("2026-12-31T15:00:00Z"))).toBe("2027-01-01");
  });

  it("usa o dia de Brasília: 23h do dia 27 ainda é dia 27", () => {
    expect(prazoDaqui(1, new Date("2026-12-28T02:00:00Z"))).toBe("2026-12-28");
    expect(prazoDaqui(1, new Date("2026-12-28T03:00:00Z"))).toBe("2026-12-29");
  });

  it("nunca cai no passado com o padrão", () => {
    expect(prazoDaqui() > new Date().toISOString().slice(0, 10)).toBe(true);
  });

  it("escreve o dia como o aviso", () => {
    expect(diaNoAviso("2027-01-17")).toBe("17/01/2027");
  });
});
