/**
 * "Aprenda como fazer": que módulos da trilha cada tela de ferramenta aponta.
 * Um teste confere que toda chave existe na pasta `server/config/trilha-base`.
 * O M7 (NR-1 na prática) não tem tela de ferramenta. [F4-2]
 */
export const MODULOS_POR_TELA = {
  escalas: ["m1-jornada", "m2-horas-extras"],
  custo: ["m3-admissao"],
  rescisao: ["m4-desligamento"],
  desligamento: ["m4-desligamento"],
  contratos: ["m3-admissao", "m5-documentos"],
  regimento: ["m5-documentos", "m6-assedio-e-canal"],
} as const satisfies Record<string, readonly string[]>;

export type TelaComTrilha = keyof typeof MODULOS_POR_TELA;

type CursoNaLista = {
  id: string;
  title: string;
  baseKey?: string | null;
  baseVersion?: number | null;
  archivedAt: string | null;
};

/**
 * Os cursos da empresa que a tela aponta: copiados de um módulo da tela, não
 * arquivados, na ordem do mapa. Da mesma chave, fica a versão mais nova.
 */
export function cursosDaTela(tela: TelaComTrilha, cursos: readonly CursoNaLista[]): { id: string; title: string }[] {
  const out: { id: string; title: string }[] = [];
  for (const chave of MODULOS_POR_TELA[tela]) {
    const curso = cursos
      .filter((c) => c.baseKey === chave && c.archivedAt === null)
      .reduce<CursoNaLista | null>((maior, c) => (!maior || (c.baseVersion ?? 0) > (maior.baseVersion ?? 0) ? c : maior), null);
    if (curso) out.push({ id: curso.id, title: curso.title });
  }
  return out;
}
