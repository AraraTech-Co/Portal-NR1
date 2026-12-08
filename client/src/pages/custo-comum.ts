import type { Dispatch, SetStateAction } from "react";
import type { EmployeeRow } from "@/api/people";
import { centavosDoTexto, type Entradas, type OutroBeneficio } from "../lib/custo-funcionario";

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

/** O que está inválido: os campos pela chave e os benefícios acrescentados pelo id, nunca pelo nome. [U2] */
export type Invalidos = { campos: (keyof Entradas)[]; outros: number[]; rotulos: string[] };
export type Leitura =
  | { valores: Entradas; outros: OutroBeneficio[]; invalidos: Invalidos }
  | { valores: null; outros: null; invalidos: Invalidos };

/**
 * Lê o que foi digitado. Qualquer valor inválido, nos campos ou nos
 * benefícios acrescentados, deixa a conta sem valores: a tela não mostra um
 * total como se estivesse certo. [U2]
 */
export function lerEntradas(
  texto: TextoDasEntradas,
  outros: BeneficioNaTela[],
  campos: { chave: keyof Entradas; rotulo: string }[],
): Leitura {
  const valores: Partial<Entradas> = {};
  const invalidos: Invalidos = { campos: [], outros: [], rotulos: [] };
  for (const c of campos) {
    const v = centavosDoTexto(texto[c.chave]);
    if (v === null) {
      invalidos.campos.push(c.chave);
      invalidos.rotulos.push(c.rotulo);
    }
    valores[c.chave] = v ?? 0;
  }
  const lista: OutroBeneficio[] = [];
  outros.forEach((o, i) => {
    const v = centavosDoTexto(o.valor);
    if (v === null) {
      invalidos.outros.push(o.id);
      invalidos.rotulos.push(o.nome.trim() || `benefício ${i + 1}`);
    }
    lista.push({ nome: o.nome, centavos: v ?? 0 });
  });
  if (invalidos.rotulos.length) return { valores: null, outros: null, invalidos };
  return { valores: valores as Entradas, outros: lista, invalidos };
}
