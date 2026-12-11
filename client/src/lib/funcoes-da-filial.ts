import { chaveDoCargo } from "./chave-do-cargo";

/** Uma função da filial, como `GET /api/job-roles/da-filial` devolve. */
export type FuncaoDaFilial = {
  id: string;
  name: string;
  cbo2002: string | null;
  sector_id: string;
  sector_name: string;
  sector_archived: boolean;
  people: number;
  activities: number;
  aliases: string[];
};

/** Funções da mesma chave do cargo, uma embaixo da outra. */
export type GrupoDeFuncoes = {
  chave: string;
  funcoes: FuncaoDaFilial[];
  /** Duas ou mais com a mesma chave: o "Conferir" da planilha recusa a linha. */
  repetida: boolean;
};

/**
 * Agrupa pela chave do cargo — a mesma regra do "Conferir" da importação —
 * para a tela e a planilha nunca discordarem sobre o que é repetido:
 * "CAIXA" e "Caixa", "REPOSITOR" e "REPOSITORA" caem no mesmo grupo.
 * A busca também vai pela chave: "repositora" acha "Repositor".
 */
export function agruparFuncoes(funcoes: FuncaoDaFilial[], busca = ""): GrupoDeFuncoes[] {
  const procurada = chaveDoCargo(busca);
  const porChave = new Map<string, FuncaoDaFilial[]>();
  for (const f of funcoes) {
    const chave = chaveDoCargo(f.name);
    porChave.set(chave, [...(porChave.get(chave) ?? []), f]);
  }
  return [...porChave.entries()]
    .filter(([chave]) => !procurada || chave.includes(procurada))
    .sort(([a], [b]) => a.localeCompare(b, "pt-BR"))
    .map(([chave, lista]) => ({
      chave,
      funcoes: [...lista].sort(
        (a, b) => a.sector_name.localeCompare(b.sector_name, "pt-BR") || a.name.localeCompare(b.name, "pt-BR"),
      ),
      repetida: lista.length > 1,
    }));
}

/** Quantos grupos repetidos a filial tem (sem a busca). */
export function contarRepetidas(funcoes: FuncaoDaFilial[]): number {
  return agruparFuncoes(funcoes).filter((g) => g.repetida).length;
}
