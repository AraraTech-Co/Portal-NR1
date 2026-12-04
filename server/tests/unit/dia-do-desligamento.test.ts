import { describe, expect, it } from "vitest";
import { formatDay } from "../../../client/src/lib/labels";
import { diaDoDesligamento, somarDias } from "../../src/helper/checklist-de-desligamento";

/**
 * O dia do desligamento no checklist é o mesmo que a ficha mostra
 * (`formatDay`, que usa o dia local do navegador fora da meia-noite UTC). O
 * navegador de quem usa o portal está em São Paulo; o servidor roda em UTC.
 * A ficha é calculada no fuso de São Paulo e o servidor no de UTC, e os dois
 * têm de dar o mesmo dia. [D4]
 */
function noFuso<T>(tz: string, f: () => T): T {
  const antes = process.env.TZ;
  process.env.TZ = tz;
  try {
    return f();
  } finally {
    if (antes === undefined) delete process.env.TZ;
    else process.env.TZ = antes;
  }
}

const br = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;

describe("dia do desligamento [D4]", () => {
  it("a troca de fuso do teste vale", () => {
    expect(noFuso("America/Sao_Paulo", () => new Date("2026-12-04T12:00:00Z").getTimezoneOffset())).toBe(180);
    expect(noFuso("UTC", () => new Date("2026-12-04T12:00:00Z").getTimezoneOffset())).toBe(0);
  });

  it("casos feitos à mão, com o servidor em UTC", () => noFuso("UTC", () => {
    expect(diaDoDesligamento(new Date("2026-12-05T00:00:00.000Z")).toISOString()).toBe("2026-12-05T00:00:00.000Z");
    expect(diaDoDesligamento(new Date("2026-12-05T02:30:00.000Z")).toISOString()).toBe("2026-12-04T00:00:00.000Z");
    expect(diaDoDesligamento(new Date("2026-12-05T02:59:59.999Z")).toISOString()).toBe("2026-12-04T00:00:00.000Z");
    expect(diaDoDesligamento(new Date("2026-12-05T03:00:00.000Z")).toISOString()).toBe("2026-12-05T00:00:00.000Z");
    // Um milissegundo depois da meia-noite UTC já é instante: 21h de 04/12 em São Paulo.
    expect(diaDoDesligamento(new Date("2026-12-05T00:00:00.001Z")).toISOString()).toBe("2026-12-04T00:00:00.000Z");
    expect(somarDias(diaDoDesligamento(new Date("2026-12-05T02:30:00Z")), 10).toISOString()).toBe("2026-12-14T00:00:00.000Z");
    expect(somarDias(new Date("2026-11-30T00:00:00Z"), 3).toISOString()).toBe("2026-12-03T00:00:00.000Z");
    expect(somarDias(new Date("2026-12-31T00:00:00Z"), 1).toISOString()).toBe("2027-01-01T00:00:00.000Z");
  }));

  it("dá o mesmo dia que a ficha em todo instante de 30 em 30 minutos, mais os de meia-noite UTC e ±1 ms, ao longo de 2026", () => {
    const instantes: Date[] = [];
    for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 1); t += 30 * 60 * 1000) {
      for (const x of [t, t + 1, t - 1]) instantes.push(new Date(x));
    }
    expect(instantes).toHaveLength(365 * 48 * 3);
    const naFicha = noFuso("America/Sao_Paulo", () => instantes.map((i) => formatDay(i)));
    const noServidor = noFuso("UTC", () => instantes.map((i) => br(diaDoDesligamento(i))));
    const divergentes = instantes.filter((_, n) => naFicha[n] !== noServidor[n]).map((i) => i.toISOString());
    expect(divergentes.slice(0, 5)).toEqual([]);
  });
});
