/**
 * Escala 5x2-6: as linhas da planilha de fichas, do jeito que o servidor
 * confere. Aqui só se acha o cabeçalho e se tira o texto de cada célula; o
 * que a célula quer dizer, quem casa com quem e o que pode ser gravado é o
 * servidor que decide. [5x2-6]
 */

import type { LinhaDeFicha } from "@/api/ferramenta-escala";

type Coluna = Exclude<keyof LinhaDeFicha, "linha">;

/** O cabeçalho do modelo, na ordem. */
export const CABECALHO_DO_MODELO = ["Matrícula", "Nome", "Cód. Empresa", "Carga semanal", "Turno", "Folga fixa", "Grupo de domingo", "Restrições"];

/** As grafias aceitas de cada coluna, já sem acento, caixa e pontuação. */
const GRAFIAS: Record<Coluna, string[]> = {
  matricula: ["matricula", "cod func", "codigo do funcionario", "codigo funcionario"],
  nome: ["nome", "nome completo", "colaborador"],
  codigo_empresa: ["cod empresa", "codigo da empresa", "codigo empresa", "codigo da folha"],
  carga: ["carga semanal", "carga", "carga horaria", "carga horaria semanal"],
  turno: ["turno"],
  folga: ["folga fixa", "folga"],
  grupo: ["grupo de domingo", "grupo domingo", "grupo"],
  restricoes: ["restricoes", "restricao", "restricoes de horario"],
};

const NOME_DA_COLUNA: Record<Coluna, string> = {
  matricula: "Matrícula",
  nome: "Nome",
  codigo_empresa: "Cód. Empresa",
  carga: "Carga semanal",
  turno: "Turno",
  folga: "Folga fixa",
  grupo: "Grupo de domingo",
  restricoes: "Restrições",
};

export function rotuloComparavel(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const colunaDoRotulo = (rotulo: string): Coluna | null => {
  const r = rotuloComparavel(rotulo);
  for (const [coluna, grafias] of Object.entries(GRAFIAS) as [Coluna, string[]][]) if (grafias.includes(r)) return coluna;
  return null;
};

export type Leitura = { linhas: LinhaDeFicha[]; colunas: Coluna[] } | { erro: string };

const LINHAS_PARA_ACHAR_O_CABECALHO = 10;

/**
 * As linhas da planilha a partir do cabeçalho (a primeira linha, entre as
 * dez primeiras, que tem a coluna da matrícula). Linha em branco fica de
 * fora; o número de cada uma é o do Excel.
 */
export function linhasDaPlanilhaDeFichas(celulas: string[][]): Leitura {
  let topo = -1;
  let mapa: (Coluna | null)[] = [];
  for (let i = 0; i < Math.min(celulas.length, LINHAS_PARA_ACHAR_O_CABECALHO); i++) {
    const m = (celulas[i] ?? []).map((c) => colunaDoRotulo(c ?? ""));
    if (m.includes("matricula")) {
      topo = i;
      mapa = m;
      break;
    }
  }
  if (topo < 0) return { erro: 'Não achei a coluna "Matrícula" nas primeiras linhas. Use o modelo ou a planilha da folha (Cód. Func.).' };
  const repetida = mapa.find((c, i) => c !== null && mapa.indexOf(c) !== i);
  if (repetida) return { erro: `A coluna "${NOME_DA_COLUNA[repetida]}" aparece duas vezes no cabeçalho.` };

  const linhas: LinhaDeFicha[] = [];
  for (let i = topo + 1; i < celulas.length; i++) {
    const r = celulas[i] ?? [];
    if (r.every((c) => !(c ?? "").trim())) continue;
    const linha: LinhaDeFicha = { linha: i + 1, matricula: "", nome: "", codigo_empresa: "", carga: "", turno: "", folga: "", grupo: "", restricoes: "" };
    mapa.forEach((coluna, j) => {
      if (coluna) linha[coluna] = (r[j] ?? "").trim();
    });
    linhas.push(linha);
  }
  if (linhas.length === 0) return { erro: "A planilha não tem linhas abaixo do cabeçalho." };
  return { linhas, colunas: mapa.filter((c): c is Coluna => c !== null) };
}

/** As linhas que a tela marca para gravar, de saída: as novas e as que completam a ficha. */
export const SITUACOES_QUE_GRAVAM = ["nova", "completa"] as const;

export const ROTULO_DA_SITUACAO: Record<string, string> = {
  revisao: "Para revisão",
  erro: "Com erro",
  nova: "Ficha nova",
  completa: "Completa a ficha",
  diverge: "Só divergência",
  igual: "Igual ao Portal",
  sem_dado: "Sem dado da ficha",
};

export const ROTULO_DO_CAMPO: Record<string, string> = {
  carga: "Carga semanal",
  turno: "Turno",
  folga: "Folga fixa",
  grupo: "Grupo de domingo",
  restricoes: "Restrições",
};
