import { afterEach, describe, expect, it, vi } from "vitest";
import type { Response } from "express";
import { responderErroInesperado } from "../../src/helper/falha";

type Falsa = { statusCode?: number; body?: unknown };

function resposta(req: Record<string, unknown>) {
  const r: Falsa & Record<string, unknown> = {
    req,
    status(n: number) {
      r.statusCode = n;
      return r;
    },
    json(b: unknown) {
      r.body = b;
      return r;
    },
  };
  return r as unknown as Response & Falsa;
}

let log: string[] = [];
afterEach(() => vi.restoreAllMocks());
function capturarLog() {
  log = [];
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => {
    log.push(a.map(String).join(" "));
  });
}

describe("responderErroInesperado", () => {
  it.each<[string, unknown]>([
    ["erro sem status", new Error("técnico /app/x.ts:1")],
    ["erro com status 404 de helper", Object.assign(new Error("texto do helper"), { status: 404 })],
    ["erro com status 400", Object.assign(new Error("texto do helper"), { status: 400 })],
    ["string", "falhou"],
  ])("%s: 500 com o corpo exato e uma linha no log", (_nome, err) => {
    capturarLog();
    const res = resposta({
      method: "PATCH",
      route: { path: "/api/ferramentas/escala/escalas/:id/celulas" },
      originalUrl: "/api/ferramentas/escala/escalas/ESCALA-ID-REAL/celulas?cpf=52998224725",
    });
    responderErroInesperado(res, err);
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ message: "Erro interno." });
    expect(log).toHaveLength(1);
    expect(log[0]).toContain("[erro inesperado]");
    expect(log[0]).toContain("PATCH /api/ferramentas/escala/escalas/:id/celulas");
    expect(log[0]).not.toContain("ESCALA-ID-REAL");
    expect(log[0]).not.toContain("52998224725");
  });
});
