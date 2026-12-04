import { request } from "./client";
import type { Aliquotas } from "@/lib/custo-funcionario";

/**
 * Só as tabelas de alíquotas vão e vêm. O salário e o resultado da conta
 * nunca passam por aqui: a calculadora roda na tela. [F1A]
 */
export type TabelaDeCusto = {
  id: string;
  nome: string;
  regime: "SIMPLES" | "PRESUMIDO" | "REAL";
  vale_desde: string;
  aliquotas: Aliquotas;
  vigente: boolean;
  atualizada_em: string;
};

export function fetchTabelasDeCusto() {
  return request<{ hoje: string; regimes: string[]; tabela_vazia: Aliquotas; tabelas: TabelaDeCusto[] }>(
    "/api/ferramentas/custo/tabelas",
  );
}

export function criarTabelaDeCusto(input: { nome: string; regime: string; vale_desde: string; aliquotas?: Aliquotas }) {
  return request<{ tabela: TabelaDeCusto }>("/api/ferramentas/custo/tabelas", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function atualizarTabelaDeCusto(id: string, input: { nome?: string; vale_desde?: string; aliquotas?: Aliquotas }) {
  return request<{ tabela: TabelaDeCusto }>(`/api/ferramentas/custo/tabelas/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function apagarTabelaDeCusto(id: string) {
  return request<{ ok: boolean }>(`/api/ferramentas/custo/tabelas/${encodeURIComponent(id)}`, { method: "DELETE" });
}
