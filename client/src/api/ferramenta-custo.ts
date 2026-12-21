import { request } from "./client";
import type { Aliquotas } from "@/lib/custo-funcionario";
import type { RegrasDeRescisao } from "@/lib/rescisao";

/**
 * Só as tabelas de alíquotas e as regras de rescisão vão e vêm. O salário, o
 * saldo do FGTS e o resultado das contas nunca passam por aqui: a calculadora
 * e a simulação rodam na tela. [F1A] [F1A-2]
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

export type ConjuntoDeRegras = {
  id: string;
  nome: string;
  vale_desde: string;
  regras: RegrasDeRescisao;
  vigente: boolean;
  atualizada_em: string;
};

export function fetchRegrasDeRescisao() {
  return request<{ hoje: string; regras_vazias: RegrasDeRescisao; regras: ConjuntoDeRegras[] }>(
    "/api/ferramentas/custo/regras-de-rescisao",
  );
}

export function criarRegrasDeRescisao(input: { nome: string; vale_desde: string; regras?: RegrasDeRescisao }) {
  return request<{ regras: ConjuntoDeRegras }>("/api/ferramentas/custo/regras-de-rescisao", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function atualizarRegrasDeRescisao(id: string, input: { nome?: string; vale_desde?: string; regras?: RegrasDeRescisao }) {
  return request<{ regras: ConjuntoDeRegras }>(`/api/ferramentas/custo/regras-de-rescisao/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function apagarRegrasDeRescisao(id: string) {
  return request<{ ok: boolean }>(`/api/ferramentas/custo/regras-de-rescisao/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
