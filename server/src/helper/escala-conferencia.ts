import { createHash } from "node:crypto";
import { diaTexto, trabalha, type Alerta, type CelulaDaGrade } from "./escala";
import { FOLGAS_POR_SEMANA, semanasDoMes, trechoDoAlmoco } from "./escala-5x2-gerar";
import type { Ausencia, TrechoSemResponsavel } from "./escala-cobertura";

/**
 * A conferência antes de publicar (fatia 5x2-4A): separa o que impede a
 * publicação do que o RH libera com justificativa. Função pura, sem banco e
 * sem relógio. Os limites e os mínimos vêm do cadastro da empresa; nenhum
 * texto daqui diz o que a lei exige. [5x2-4A]
 */

export type Efeito = "IMPEDE" | "LIBERA";

export type ItemConferido = { pessoa: string | null; dia: string | null; mensagem: string };
export type GrupoConferido = { tipo: string; titulo: string; itens: ItemConferido[] };
export type Conferencia = {
  impede: GrupoConferido[];
  libera: GrupoConferido[];
  /** O que ajuda a resolver e não entra na conta, como outra escala da loja em rascunho. */
  avisos: string[];
  /** Da lista liberada: muda quando qualquer item muda. */
  assinatura: string;
};

/** A ordem daqui é a da tela. O tipo que não está aqui impede: alerta novo não passa sem decisão. */
const GRUPOS: Record<string, { efeito: Efeito; titulo: string }> = {
  LIMITE_VAZIO: { efeito: "IMPEDE", titulo: "Limites de jornada sem preencher" },
  DIAS_SEGUIDOS: { efeito: "IMPEDE", titulo: "Dias seguidos de trabalho acima do limite cadastrado" },
  DOMINGOS_SEGUIDOS: { efeito: "IMPEDE", titulo: "Domingos seguidos acima do limite cadastrado" },
  MINUTOS_NA_SEMANA: { efeito: "IMPEDE", titulo: "Horas na semana acima do limite cadastrado" },
  CARGA_SEMANAL: { efeito: "IMPEDE", titulo: "Horas na semana acima da carga da ficha" },
  DESCANSO_ENTRE_JORNADAS: { efeito: "IMPEDE", titulo: "Descanso entre jornadas abaixo do limite cadastrado" },
  DESCANSO_SEMANAL: { efeito: "IMPEDE", titulo: "Descanso semanal abaixo do limite cadastrado" },
  SEMANA_SEM_FOLGAS: { efeito: "IMPEDE", titulo: "Semana sem as duas folgas" },
  DIA_SEM_HORARIO: { efeito: "IMPEDE", titulo: "Dia de trabalho sem horário" },
  AUSENTE_TRABALHANDO: { efeito: "IMPEDE", titulo: "Ausência aprovada em dia de trabalho" },
  SEM_RESPONSAVEL: { efeito: "IMPEDE", titulo: "Loja sem responsável autorizado" },
  FALTA_NA_FAIXA: { efeito: "LIBERA", titulo: "Menos gente do que o mínimo da faixa" },
  FUNCAO_SEM_NINGUEM: { efeito: "LIBERA", titulo: "Função com mínimo e ninguém na escala" },
  COBERTURA: { efeito: "LIBERA", titulo: "Abaixo da cobertura mínima do dia" },
  LOJA_SEM_CADASTRO: { efeito: "LIBERA", titulo: "Cobertura da loja não conferida" },
  SEM_ALMOCO: { efeito: "LIBERA", titulo: "Almoço sem hora marcada" },
  SEM_HORAS: { efeito: "LIBERA", titulo: "Semana sem horas para conferir" },
  OUTRA_ESCALA: { efeito: "LIBERA", titulo: "Pessoa em outra escala do mês" },
  SEM_FICHA: { efeito: "LIBERA", titulo: "Sem ficha de escala" },
  SEM_CARGA: { efeito: "LIBERA", titulo: "Sem carga semanal na ficha" },
  SEM_REGRA: { efeito: "LIBERA", titulo: "Função sem regra de folga" },
  SEM_GRUPO: { efeito: "LIBERA", titulo: "Alterna domingos sem grupo A ou B" },
  SEM_ANCORA: { efeito: "LIBERA", titulo: "Sem domingo de referência" },
  TURMA_FORA_DO_TURNO: { efeito: "LIBERA", titulo: "Turma de almoço fora do turno" },
};
const DESCONHECIDO = { efeito: "IMPEDE" as const, titulo: "Outros pontos" };

/** Estes saem do cadastro; a publicação confere o mesmo na grade, e corrigir à mão resolve. */
const PELA_GRADE_NA_5X2 = ["FOLGA_INSUFICIENTE", "SEM_TURNO", "SEM_HORAS"];

const DIA_MS = 86_400_000;
const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const ddmm = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
const lista = (itens: string[]) => (itens.length < 2 ? itens.join("") : `${itens.slice(0, -1).join(", ")} e ${itens[itens.length - 1]}`);
const trechos = (t: { inicio: string; fim: string }[]) => lista(t.map((x) => `das ${x.inicio} às ${x.fim}`));

/** "02/03 a 05/03 e 09/03": dias vizinhos viram um intervalo. */
export function intervalosDeDias(dias: Date[]): string {
  const ordem = [...new Set(dias.map((d) => d.getTime()))].sort((a, b) => a - b);
  const grupos: [number, number][] = [];
  for (const t of ordem) {
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && t - ultimo[1] === DIA_MS) ultimo[1] = t;
    else grupos.push([t, t]);
  }
  const texto = (t: number) => ddmm(diaTexto(new Date(t)));
  return lista(grupos.map(([de, ate]) => (de === ate ? texto(de) : `${texto(de)} a ${texto(ate)}`)));
}

export type ParaConferir = {
  escala: string;
  mes: string;
  cincoPorDois: boolean;
  pessoas: { id: string; nome: string }[];
  /** Só as de dentro da escala de cada pessoa. */
  celulas: CelulaDaGrade[];
  vizinhas: CelulaDaGrade[];
  ausencias: Ausencia[];
  alertas: Alerta[];
  limitesVazios: string[];
  /** Quem tem ficha e não tem carga nela. */
  semCarga: string[];
  loja: {
    temFaixas: boolean;
    temMinimos: boolean;
    responsavel: "CONFERIDO" | "FORA_DA_ESCALA" | "NINGUEM_MARCADO";
    semResponsavel: { dia: string; trechos: TrechoSemResponsavel[] }[];
    faltas: { dia: string; faixa: string; funcao: string; setor: string; inicio: string; fim: string; faltam: number }[];
    funcoesSemNinguem: { funcao: string; setor: string }[];
    horariosSemFaixa: { inicio: string; fim: string; dias_da_semana: number[] }[];
    diasSemFaixa: number[];
  };
  /** As outras escalas da loja no mês que ainda não foram publicadas: não contam. */
  rascunhos: { nome: string; comResponsavel: boolean }[];
};

type Ponto = { tipo: string; pessoa: string | null; dia: string | null; mensagem: string };

export function conferirEscala(e: ParaConferir): Conferencia {
  const pontos: Ponto[] = [];
  const ponto = (tipo: string, mensagem: string, pessoa: string | null = null, dia: string | null = null) => pontos.push({ tipo, pessoa, dia, mensagem });

  for (const a of e.alertas) {
    if (e.cincoPorDois && PELA_GRADE_NA_5X2.includes(a.tipo)) continue;
    pontos.push(a);
  }

  if (e.cincoPorDois && e.limitesVazios.length > 0) ponto("LIMITE_VAZIO", `Preencha em Padrões e regras: ${lista(e.limitesVazios)}.`);
  for (const p of e.pessoas) {
    const trabalho = e.celulas.filter((c) => c.profileId === p.id && trabalha(c.tipo));
    const ausente = trabalho.filter((c) => e.ausencias.some((a) => a.profileId === p.id && a.inicio.getTime() <= c.dia.getTime() && c.dia.getTime() <= a.fim.getTime()));
    if (ausente.length) ponto("AUSENTE_TRABALHANDO", `Ausência aprovada e dia de trabalho na escala: ${intervalosDeDias(ausente.map((c) => c.dia))}.`, p.id);

    // Almoço zero é turno sem almoço; vazio é almoço que ninguém informou.
    const semAlmoco = trabalho.filter((c) => c.inicio && c.fim && c.intervalo !== 0 && trechoDoAlmoco(c) === null);
    if (semAlmoco.length) ponto("SEM_ALMOCO", `Sem hora de almoço: ${intervalosDeDias(semAlmoco.map((c) => c.dia))}.`, p.id);

    if (!e.cincoPorDois) continue;
    const semHorario = trabalho.filter((c) => !c.inicio || !c.fim);
    if (semHorario.length) ponto("DIA_SEM_HORARIO", `Sem horário, o descanso não é conferido: ${intervalosDeDias(semHorario.map((c) => c.dia))}.`, p.id);
    /* Trabalhar mais de cinco dos sete dias é não ter as duas folgas, mesmo que falte o mês vizinho. */
    const doMes = new Set(e.celulas.filter((c) => c.profileId === p.id).map((c) => c.dia.getTime()));
    const todos = new Set([...trabalho, ...e.vizinhas.filter((c) => c.profileId === p.id && trabalha(c.tipo) && !doMes.has(c.dia.getTime()))].map((c) => c.dia.getTime()));
    for (const domingo of semanasDoMes(e.mes)) {
      const dias = Array.from({ length: 7 }, (_, i) => domingo.getTime() + i * DIA_MS).filter((t) => todos.has(t)).length;
      if (dias > 7 - FOLGAS_POR_SEMANA) ponto("SEMANA_SEM_FOLGAS", `Semana de ${ddmm(diaTexto(domingo))}: ${dias} dias de trabalho.`, p.id, diaTexto(domingo));
    }
  }
  for (const id of e.semCarga) ponto("SEM_CARGA", "A carga da semana não foi conferida.", id);

  const { loja } = e;
  if (!loja.temFaixas) {
    ponto("LOJA_SEM_CADASTRO", "A loja não tem faixas de horário: nem a cobertura nem o responsável foram conferidos.");
  } else {
    if (loja.responsavel === "NINGUEM_MARCADO") {
      ponto("SEM_RESPONSAVEL", 'Ninguém da loja está marcado em "Pode responder pela loja", na ficha de escala.');
    } else if (loja.responsavel === "FORA_DA_ESCALA") {
      ponto("SEM_RESPONSAVEL", "Nenhuma pessoa autorizada a responder pela loja está nesta escala nem nas publicadas do mês.");
    }
    for (const d of loja.semResponsavel) ponto("SEM_RESPONSAVEL", `${ddmm(d.dia)}: ninguém autorizado ${trechos(d.trechos)}.`, null, d.dia);
    if (!loja.temMinimos) ponto("LOJA_SEM_CADASTRO", "A loja não tem mínimo de pessoas por função: a quantidade de gente não foi conferida.");
    for (const h of loja.horariosSemFaixa) ponto("LOJA_SEM_CADASTRO", `Das ${h.inicio} às ${h.fim} não há faixa (${lista(h.dias_da_semana.map((d) => DIAS[d]))}).`);
    if (loja.diasSemFaixa.length) ponto("LOJA_SEM_CADASTRO", `Dia com gente trabalhando e nenhuma faixa: ${lista(loja.diasSemFaixa.map((d) => DIAS[d]))}.`);
    for (const f of loja.funcoesSemNinguem) ponto("FUNCAO_SEM_NINGUEM", `${f.funcao} (${f.setor}).`);
    const porFaixa = new Map<string, typeof loja.faltas>();
    for (const f of loja.faltas) {
      const k = JSON.stringify([f.dia, f.faixa, f.funcao, f.setor]);
      porFaixa.set(k, [...(porFaixa.get(k) ?? []), f]);
    }
    for (const g of porFaixa.values()) {
      const quanto = g.map((t) => `${t.faltam === 1 ? "falta 1" : `faltam ${t.faltam}`} das ${t.inicio} às ${t.fim}`);
      ponto("FALTA_NA_FAIXA", `${ddmm(g[0].dia)}, ${g[0].faixa}, ${g[0].funcao} (${g[0].setor}): ${quanto.join("; ")}.`, null, g[0].dia);
    }
  }

  const nomeDe = new Map(e.pessoas.map((p) => [p.id, p.nome]));
  const ordem = Object.keys(GRUPOS);
  const lugar = (tipo: string) => (ordem.includes(tipo) ? ordem.indexOf(tipo) : ordem.length);
  const tipos = [...new Set(pontos.map((p) => p.tipo))].sort((a, b) => lugar(a) - lugar(b) || a.localeCompare(b));
  const grupos = (efeito: Efeito): GrupoConferido[] =>
    tipos
      .filter((t) => (GRUPOS[t] ?? DESCONHECIDO).efeito === efeito)
      .map((t) => ({
        tipo: t,
        titulo: (GRUPOS[t] ?? DESCONHECIDO).titulo,
        itens: pontos.filter((p) => p.tipo === t).map((p) => ({ pessoa: p.pessoa ? nomeDe.get(p.pessoa) ?? null : null, dia: p.dia, mensagem: p.mensagem })),
      }));

  const impede = grupos("IMPEDE");
  const libera = grupos("LIBERA");
  /* A assinatura leva o id da pessoa: duas com o mesmo nome não se confundem. A ordem das linhas não conta. */
  const assinados = pontos
    .filter((p) => (GRUPOS[p.tipo] ?? DESCONHECIDO).efeito === "LIBERA")
    .map((p) => JSON.stringify([p.tipo, p.pessoa, p.dia, p.mensagem]))
    .sort();
  const avisos: string[] = [];
  if (e.rascunhos.length > 0 && loja.temFaixas) {
    const nomes = e.rascunhos.map((r) => `${r.nome}${r.comResponsavel ? " (tem quem responda pela loja)" : ""}`);
    avisos.push(`Só contam esta escala e as já publicadas da loja. Ainda não publicadas neste mês: ${lista(nomes)}. Se uma delas completa a loja, publique-a antes.`);
  }
  return { impede, libera, avisos, assinatura: createHash("sha256").update(JSON.stringify([e.escala, assinados])).digest("hex") };
}
