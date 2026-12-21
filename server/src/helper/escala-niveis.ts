import type { Alerta, Regras } from "./escala";
import type { Jornada } from "./escala-5x2-gerar";

/**
 * Os níveis dos alertas da escala (fatia 5x2-3B). Crítico é o que passa de um
 * limite cadastrado pela empresa; atenção é a falta de cobertura e o cadastro
 * incompleto. Nenhum nível diz o que a lei exige. O que
 * impede publicar é decidido em `escala-conferencia.ts`. [5x2-3B] [5x2-4A]
 */

export type NivelDoAlerta = "CRITICO" | "ATENCAO";

export const NIVEL_DO_ALERTA: Record<string, NivelDoAlerta> = {
  DIAS_SEGUIDOS: "CRITICO",
  DOMINGOS_SEGUIDOS: "CRITICO",
  MINUTOS_NA_SEMANA: "CRITICO",
  CARGA_SEMANAL: "CRITICO",
  DESCANSO_ENTRE_JORNADAS: "CRITICO",
  DESCANSO_SEMANAL: "CRITICO",
  COBERTURA: "ATENCAO",
  SEM_HORAS: "ATENCAO",
  OUTRA_ESCALA: "ATENCAO",
  SEM_FICHA: "ATENCAO",
  SEM_REGRA: "ATENCAO",
  SEM_GRUPO: "ATENCAO",
  SEM_TURNO: "ATENCAO",
  SEM_ANCORA: "ATENCAO",
  TURMA_FORA_DO_TURNO: "ATENCAO",
  FOLGA_INSUFICIENTE: "ATENCAO",
};

export const comNivel = (alertas: Alerta[]) => alertas.map((a) => ({ ...a, nivel: NIVEL_DO_ALERTA[a.tipo] ?? ("ATENCAO" as const) }));

/** Os limites vazios em Padrões e regras, com o nome de cada campo da tela: o que eles conferem não foi conferido. */
export function limitesVazios(regras: Regras, jornada: Jornada): string[] {
  const campos: [string, number | null][] = [
    ["Dias seguidos de trabalho", regras.maxDiasSeguidos],
    ["Domingos trabalhados seguidos", regras.maxDomingosSeguidos],
    ["Minutos na semana", regras.maxMinutosNaSemana],
    ["Descanso entre jornadas", jornada.descansoEntreJornadas],
    ["Descanso semanal", jornada.descansoSemanal],
  ];
  return campos.filter(([, valor]) => valor === null).map(([nome]) => nome);
}
