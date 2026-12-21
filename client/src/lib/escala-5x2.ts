/**
 * Escala 5x2, cadastro (fatia 5x2-1): rótulos, horas em texto e as
 * referências do PRD do cliente. As referências só preenchem o formulário;
 * nada é gravado sem o RH salvar. Nenhuma é número legal: são os valores
 * que o cliente mandou, A VALIDAR PELO RH. [5x2-1]
 */

export type ModoDeDomingo = "FIXED_OFF" | "ALTERNATE" | "WORKS";

/** Segunda (1) a sábado (6). */
export const DIAS_DA_FOLGA = [
  { id: 1, rotulo: "Segunda", curto: "Seg" },
  { id: 2, rotulo: "Terça", curto: "Ter" },
  { id: 3, rotulo: "Quarta", curto: "Qua" },
  { id: 4, rotulo: "Quinta", curto: "Qui" },
  { id: 5, rotulo: "Sexta", curto: "Sex" },
  { id: 6, rotulo: "Sábado", curto: "Sáb" },
] as const;

export const rotuloDoDia = (d: number | null) => DIAS_DA_FOLGA.find((x) => x.id === d)?.rotulo ?? null;

export const MODOS_DE_DOMINGO: { id: ModoDeDomingo; rotulo: string; noMeio: string }[] = [
  { id: "FIXED_OFF", rotulo: "Folga todo domingo", noMeio: "folga todo domingo" },
  { id: "ALTERNATE", rotulo: "Domingos alternados (A/B)", noMeio: "domingos alternados (A/B)" },
  { id: "WORKS", rotulo: "Trabalha todo domingo", noMeio: "trabalha todo domingo" },
];

export const rotuloDoDomingo = (m: ModoDeDomingo | null) => MODOS_DE_DOMINGO.find((x) => x.id === m)?.rotulo ?? null;
/** O rótulo para o meio de uma frase. */
export const domingoNoMeio = (m: ModoDeDomingo) => MODOS_DE_DOMINGO.find((x) => x.id === m)?.noMeio ?? "";

export const AVISO_DA_JORNADA =
  "Parâmetros A VALIDAR PELO RH, conforme legislação, contrato e convenção coletiva. Os descansos viram alertas na escala; o domingo de referência decide quem é o grupo A e o B na 5x2.";

/** "42", "42:00" ou "8:24" em minutos; vazio = null; inválido = undefined. */
export function minutosDoTexto(texto: string): number | null | undefined {
  const t = texto.trim();
  if (t === "") return null;
  const m = /^(\d{1,3})(?::([0-5]\d))?$/.exec(t);
  if (!m) return undefined;
  const total = Number(m[1]) * 60 + Number(m[2] ?? 0);
  return total > 0 ? total : undefined;
}

/** Minutos como "42:00"; null vira "". */
export const textoDosMinutos = (m: number | null) => (m === null ? "" : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`);

export type RegraDeFolgaDeReferencia = {
  nome: string;
  folga_fixa: number | null;
  domingo: ModoDeDomingo;
  dias_complementares: number[];
};

/** A tabela de folgas do PRD. "Líder de frente de caixa" fica de fora: o PRD deixa para configuração. */
export const FOLGAS_DE_REFERENCIA: RegraDeFolgaDeReferencia[] = [
  { nome: "Gerente", folga_fixa: 4, domingo: "FIXED_OFF", dias_complementares: [] },
  { nome: "Subgerente", folga_fixa: 2, domingo: "ALTERNATE", dias_complementares: [1, 3, 4, 5] },
  { nome: "Encarregado de loja", folga_fixa: 6, domingo: "ALTERNATE", dias_complementares: [1, 2, 3, 4, 5] },
  { nome: "Líder de loja", folga_fixa: 6, domingo: "ALTERNATE", dias_complementares: [1, 2, 3, 4, 5] },
  { nome: "Administrativo e estoque", folga_fixa: 6, domingo: "FIXED_OFF", dias_complementares: [] },
  { nome: "Demais funções operacionais", folga_fixa: null, domingo: "ALTERNATE", dias_complementares: [1, 2, 3, 4, 5] },
];

/** Os parâmetros de jornada do PRD, em minutos, e a âncora provisória. Só preenchem o formulário. */
export const JORNADA_DE_REFERENCIA = {
  descanso_entre_jornadas_minutos: 11 * 60,
  descanso_semanal_minutos: 24 * 60,
  minutos_por_dia: 8 * 60 + 24,
  domingo_ancora: "2026-12-13",
};

/** O problema da regra antes de mandar, com as mesmas recusas do servidor; senão null. */
export function problemaDaRegra(r: { folga_fixa: number | null; domingo: ModoDeDomingo; dias_complementares: number[] }): string | null {
  if (r.domingo === "ALTERNATE" && r.folga_fixa === 1) return "A segunda-feira não pode ser a folga fixa de quem alterna domingos.";
  if (r.domingo === "FIXED_OFF" && r.dias_complementares.length > 0) return "Quem folga todo domingo não tem folga complementar.";
  if (r.domingo !== "FIXED_OFF" && r.dias_complementares.length === 0) return "Escolha ao menos um dia para a folga complementar.";
  if (r.folga_fixa !== null && r.dias_complementares.includes(r.folga_fixa)) return "A folga complementar não pode cair no dia da folga fixa.";
  return null;
}
