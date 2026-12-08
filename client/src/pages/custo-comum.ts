import type { Dispatch, SetStateAction } from "react";
import type { EmployeeRow } from "@/api/people";
import type { Entradas } from "@/lib/custo-funcionario";

/**
 * O que a calculadora de custo e a simulação de rescisão dividem: a pessoa,
 * o regime e os valores digitados. Vive só na memória da tela. [F1A-2]
 */
export const REGIME: Record<string, string> = { SIMPLES: "Simples Nacional", PRESUMIDO: "Lucro Presumido", REAL: "Lucro Real" };

export type TextoDasEntradas = Record<keyof Entradas, string>;

/** Benefício acrescentado na tela; o id é só da tela, para dois com o mesmo nome. [U2] */
export type BeneficioNaTela = { id: number; nome: string; valor: string };

export type Comum = {
  pessoas: EmployeeRow[];
  pessoaId: string;
  setPessoaId: (id: string) => void;
  regime: string;
  setRegime: (r: string) => void;
  texto: TextoDasEntradas;
  setTexto: Dispatch<SetStateAction<TextoDasEntradas>>;
  /* Mora no pai, como o texto: trocar de aba não perde os benefícios. [U2] */
  outros: BeneficioNaTela[];
  setOutros: Dispatch<SetStateAction<BeneficioNaTela[]>>;
};

/** "2026-12-04" → "04/12/2026". */
export const dataBr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

/** "8", "8,5" → número; "1/12" → fração; vazio → null; inválido → undefined. */
export function numeroDoTexto(t: string): number | null | undefined {
  const v = t.trim();
  if (v === "") return null;
  const fracao = /^(\d+)\s*\/\s*(\d+)$/.exec(v);
  if (fracao) return Number(fracao[2]) > 0 ? Number(fracao[1]) / Number(fracao[2]) : undefined;
  if (!/^\d+(,\d+)?$/.test(v)) return undefined;
  return Number(v.replace(",", "."));
}
export const numeroParaTexto = (n: number | null) => (n === null ? "" : String(n).replace(".", ","));
