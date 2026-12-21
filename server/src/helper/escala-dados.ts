import { Prisma, type LeaveKind } from "@prisma/client";
import prisma from "../model/prisma";
import { chaveDoCargo } from "./chave-do-cargo";
import { diaDoDesligamento } from "./checklist-de-desligamento";
import { holidayCalendarFor } from "./ethics-deadline";
import {
  avaliarGrade,
  diaTexto,
  diasDoMes,
  feriadosDoMes,
  foraDaEscala,
  type CelulaDaGrade,
  type Padrao,
  type Regras,
  type TipoDeDia,
} from "./escala";
import { NOME_DO_5X2, alertasDaJornada, alertasDoCadastro, e5x2, type Jornada, type Padrao5x2, type Regra5x2DaPessoa } from "./escala-5x2-gerar";
import { MAX_FUNCOES, folgaFixaQueVale } from "./escala-5x2";
import { limitesVazios } from "./escala-niveis";
import { conferirEscala } from "./escala-conferencia";
import { cobertura, horariosSemFaixa, type FaixaDaLoja } from "./escala-cobertura";

/**
 * As leituras da escala que mais de um lugar usa: a tela da escala, a
 * cobertura da loja e a conferência antes de publicar fazem a mesma conta. Só
 * lê; a empresa vem sempre de quem chama. [5x2-4A]
 */

export type Db = Prisma.TransactionClient | typeof prisma;

const SEM_REGRAS: Regras = { maxDiasSeguidos: null, maxDomingosSeguidos: null, maxMinutosNaSemana: null };

/** Os limites dos alertas da empresa, vazios por padrão. [F2] */
export async function regrasDa(organizationId: string, db: Db = prisma): Promise<Regras> {
  const r = await db.scheduleRuleSet.findUnique({ where: { organizationId } });
  if (!r) return SEM_REGRAS;
  return {
    maxDiasSeguidos: r.maxConsecutiveWorkDays,
    maxDomingosSeguidos: r.maxConsecutiveSundaysWorked,
    maxMinutosNaSemana: r.maxWeeklyMinutes,
  };
}

/** O primeiro e o último dia do mês, à meia-noite UTC. */
function limitesDoMes(mes: string) {
  const dias = diasDoMes(mes);
  return { primeiro: dias[0], ultimo: dias[dias.length - 1] };
}

/**
 * Os afastamentos aprovados das pessoas, da empresa do ator: o pedido é achado
 * pelo usuário da ficha E pela empresa do pedido, porque a mesma pessoa pode
 * ter ficha em duas empresas. O dia de início e de fim segue o [D4]. [E7]
 */
export async function afastamentosAprovados(
  db: Db,
  organizationId: string,
  mes: string,
  fichas: { id: string; userId: string }[],
) {
  if (fichas.length === 0) return [];
  const { primeiro, ultimo } = limitesDoMes(mes);
  const DIA = 86_400_000;
  const pedidos = await db.leaveRequest.findMany({
    where: {
      organizationId,
      userId: { in: fichas.map((f) => f.userId) },
      status: "APPROVED",
      // Folga de um dia nas pontas: o [D4] pode mover o instante para o dia anterior ou o seguinte.
      startDate: { lte: new Date(ultimo.getTime() + 2 * DIA) },
      endDate: { gte: new Date(primeiro.getTime() - DIA) },
    },
    select: { userId: true, startDate: true, endDate: true, kind: true },
  });
  // Atestado aprovado com dias: do dia de início ao último dia coberto. Só de horas não tira o dia. [5x2-2]
  const atestados = await db.medicalCertificate.findMany({
    where: {
      organizationId,
      userId: { in: fichas.map((f) => f.userId) },
      status: "APPROVED",
      days: { gt: 0 },
      startDate: { lte: new Date(ultimo.getTime() + 2 * DIA), gte: new Date(primeiro.getTime() - 366 * DIA) },
    },
    select: { userId: true, startDate: true, days: true },
  });
  const deAtestado = atestados.map((c) => {
    const inicio = diaDoDesligamento(c.startDate);
    return { userId: c.userId, inicio, fim: new Date(inicio.getTime() + (c.days - 1) * DIA), tipo: "CERTIFICATE" as const };
  });
  return fichas.flatMap((f) => [
    ...pedidos
      .filter((p) => p.userId === f.userId)
      .map((p) => ({ profileId: f.id, inicio: diaDoDesligamento(p.startDate), fim: diaDoDesligamento(p.endDate), tipo: p.kind as LeaveKind | "CERTIFICATE" })),
    ...deAtestado.filter((c) => c.userId === f.userId && c.fim.getTime() >= primeiro.getTime()).map((c) => ({ profileId: f.id, inicio: c.inicio, fim: c.fim, tipo: c.tipo })),
  ]);
}

/** Os limites de descanso da empresa, vazios por padrão. [5x2-2] */
export async function jornadaDa(organizationId: string, db: Db = prisma): Promise<Jornada> {
  const r = await db.scheduleRuleSet.findUnique({
    where: { organizationId },
    select: { minRestBetweenShiftsMinutes: true, minWeeklyRestMinutes: true },
  });
  return { descansoEntreJornadas: r?.minRestBetweenShiftsMinutes ?? null, descansoSemanal: r?.minWeeklyRestMinutes ?? null };
}

/**
 * Os membros da escala com os dias de começo e de desligamento atuais. O
 * começo é o mais tarde entre a admissão da ficha e a entrada na escala; a
 * saída é o primeiro dia fora dela. [E4] [5x2-3] [5x2-4C]
 */
export async function membrosDa(tx: Db, scheduleId: string, organizationId: string) {
  const membros = await tx.scheduleMember.findMany({
    where: { scheduleId, profile: { organizationId } },
    orderBy: { order: "asc" },
    select: {
      profileId: true,
      cycleOffset: true,
      startsOn: true,
      leavesOn: true,
      profile: {
        select: {
          userId: true,
          admittedAt: true,
          dismissedAt: true,
          jobRoleId: true,
          user: { select: { name: true } },
          jobRole: { select: { name: true } },
        },
      },
    },
  });
  return membros.map((m) => ({
    profileId: m.profileId,
    userId: m.profile.userId,
    nome: m.profile.user.name,
    funcao: m.profile.jobRole?.name ?? null,
    jobRoleId: m.profile.jobRoleId,
    defasagem: m.cycleOffset,
    admitidoEm: maisTarde(m.profile.admittedAt ? diaDoDesligamento(m.profile.admittedAt) : null, m.startsOn),
    desligadoEm: m.profile.dismissedAt ? diaDoDesligamento(m.profile.dismissedAt) : null,
    saiEm: m.leavesOn,
  }));
}

const maisTarde = (a: Date | null, b: Date | null) => (a && b ? (a.getTime() > b.getTime() ? a : b) : (a ?? b));

/** Quem aparece em alguma versão guardada da escala: não sai mais dela. [5x2-4C] */
export async function pessoasNasVersoes(db: Db, scheduleId: string): Promise<Set<string>> {
  const linhas = await db.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT p->>'id' AS "id"
    FROM "ScheduleVersion" v, jsonb_array_elements(v."content"->'pessoas') p
    WHERE v."scheduleId" = ${scheduleId}`;
  return new Set(linhas.map((l) => l.id));
}

/** O snapshot guardado: o padrão semanal ou em ciclo, ou a 5x2 pelas regras de folga. [5x2-2] */
export type PadraoGuardado = Padrao | Padrao5x2;
export const padraoCongelado = (snapshot: Prisma.JsonValue): PadraoGuardado => snapshot as unknown as PadraoGuardado;

/**
 * O cadastro da 5x2 de agora, para as pessoas na ordem dada: ficha de
 * escala, regra de folga da função e o domingo de referência. Turno
 * desativado conta como sem turno. [5x2-2]
 */
export async function cadastro5x2(
  db: Db,
  organizationId: string,
  pessoas: { id: string; jobRoleId: string | null; funcao: string | null }[],
): Promise<Padrao5x2> {
  const funcoes = [...new Set(pessoas.map((p) => p.jobRoleId).filter((x): x is string => x !== null))];
  const [jornada, fichas, regras] = await Promise.all([
    db.scheduleRuleSet.findUnique({ where: { organizationId }, select: { sundayAnchor: true } }),
    db.scheduleProfile.findMany({
      where: { organizationId, profileId: { in: pessoas.map((p) => p.id) } },
      select: { profileId: true, weeklyMinutes: true, fixedDayOff: true, sundayGroup: true, breakStart: true, shift: true },
    }),
    db.dayOffRule.findMany({
      where: { organizationId, jobRoleId: { in: funcoes } },
      select: { jobRoleId: true, fixedDayOff: true, sundayMode: true, complementDays: true },
    }),
  ]);
  const porPessoa: Record<string, Regra5x2DaPessoa> = {};
  for (const p of pessoas) {
    const ficha = fichas.find((f) => f.profileId === p.id) ?? null;
    const regra = regras.find((r) => r.jobRoleId === p.jobRoleId) ?? null;
    const turno = ficha?.shift && ficha.shift.active && ficha.shift.organizationId === organizationId ? ficha.shift : null;
    porPessoa[p.id] = {
      funcao: p.jobRoleId,
      temFicha: ficha !== null,
      domingo: regra?.sundayMode ?? null,
      folgaFixa: folgaFixaQueVale(ficha, regra).dia,
      complementares: regra?.complementDays ?? [],
      grupo: ficha?.sundayGroup ?? null,
      turno: turno ? { nome: turno.name, entrada: turno.start, saida: turno.end, almocoMinutos: turno.breakMinutes, almocos: turno.breakStarts } : null,
      cargaSemanal: ficha?.weeklyMinutes ?? null,
      turma: ficha?.breakStart ?? null,
    };
  }
  return {
    nome: NOME_DO_5X2,
    tipo: "FIVE_TWO",
    diasDaSemana: [],
    ciclo: null,
    minutosPorDia: null,
    ancora: jornada?.sundayAnchor ? diaTexto(jornada.sundayAnchor) : null,
    pessoas: porPessoa,
  };
}

/** A escala para avaliar: a linha do banco, sem mais nada. */
export type EscalaParaAvaliar = { id: string; organizationId: string; establishmentId: string; month: string; patternSnapshot: Prisma.JsonValue; minCoverage: number | null };
export type Membro = Awaited<ReturnType<typeof membrosDa>>[number];

const daGrade = (c: { profileId: string; day: Date; type: string; startTime: string | null; endTime: string | null; breakMinutes: number | null }): CelulaDaGrade => ({
  profileId: c.profileId,
  dia: c.day,
  tipo: c.type as TipoDeDia,
  inicio: c.startTime,
  fim: c.endTime,
  intervalo: c.breakMinutes,
});

/**
 * As células, o resumo e os alertas da escala. `paraPublicar` confere com o
 * que vale agora: o cadastro 5x2 relido em vez do congelado, sem os rascunhos
 * dos meses vizinhos, e a virada do mês pelos dois lados. [5x2-4A]
 */
export async function avaliarEscala(db: Db, e: EscalaParaAvaliar, membros: Membro[], paraPublicar = false) {
  const ids = membros.map((m) => m.profileId);
  const padrao = padraoCongelado(e.patternSnapshot);
  const celulas = await db.scheduleAssignment.findMany({ where: { scheduleId: e.id }, orderBy: [{ day: "asc" }] });
  const { primeiro, ultimo } = limitesDoMes(e.month);
  const [regras, jornada] = await Promise.all([regrasDa(e.organizationId, db), jornadaDa(e.organizationId, db)]);
  const alcance = 14 * 86_400_000;
  const [outras, vizinhas] = await Promise.all([
    db.scheduleMember.findMany({
      where: { profileId: { in: ids }, scheduleId: { not: e.id }, schedule: { organizationId: e.organizationId, month: e.month } },
      select: { profileId: true, schedule: { select: { establishment: { select: { name: true } }, sector: { select: { name: true } } } } },
    }),
    // As células das outras escalas da mesma pessoa, até 14 dias antes e depois do mês: a conta atravessa o mês. [5x2-2]
    db.scheduleAssignment.findMany({
      where: {
        profileId: { in: ids },
        scheduleId: { not: e.id },
        member: { schedule: { organizationId: e.organizationId, ...(paraPublicar ? { status: "PUBLISHED" as const } : {}) } },
        OR: [{ day: { gte: new Date(primeiro.getTime() - alcance), lt: primeiro } }, { day: { gt: ultimo, lte: new Date(ultimo.getTime() + alcance) } }],
      },
      select: { profileId: true, day: true, type: true, startTime: true, endTime: true, breakMinutes: true },
    }),
  ]);
  const nomeDaEscala = (s: { establishment: { name: string }; sector: { name: string } | null }) => (s.sector ? `${s.establishment.name} — ${s.sector.name}` : s.establishment.name);
  const grade = celulas.map(daGrade);
  const daVizinha = vizinhas.map(daGrade);
  const { resumo, alertas } = avaliarGrade({
    mes: e.month,
    pessoas: membros.map((m) => ({ ...m, outrasEscalas: outras.filter((o) => o.profileId === m.profileId).map((o) => nomeDaEscala(o.schedule)) })),
    celulas: grade,
    minutosDoPadrao: padrao.minutosPorDia,
    regras,
    coberturaMinima: e.minCoverage,
    vizinhas: daVizinha,
  });
  const do5x2 = !e5x2(padrao)
    ? null
    : paraPublicar
      ? await cadastro5x2(db, e.organizationId, membros.map((m) => ({ id: m.profileId, jobRoleId: m.jobRoleId, funcao: m.funcao })))
      : (padrao as Padrao5x2);
  return {
    padrao,
    do5x2,
    celulas,
    grade,
    vizinhas: daVizinha,
    regras,
    jornada,
    resumo,
    /** Na 5x2, quem não tem carga na ficha usada: a carga não é conferida. [5x2-3B] */
    semCarga: do5x2 ? membros.filter((m) => (do5x2.pessoas?.[m.profileId]?.cargaSemanal ?? null) === null).map((m) => m.nome) : [],
    alertas: [
      ...alertas,
      ...(do5x2 ? alertasDoCadastro(e.month, ids, do5x2) : []),
      ...alertasDaJornada({
        mes: e.month,
        pessoas: membros,
        celulas: grade,
        vizinhas: daVizinha,
        jornada,
        cargaSemanal: (id) => do5x2?.pessoas?.[id]?.cargaSemanal ?? null,
        comSaida: paraPublicar,
      }),
    ],
  };
}

// ------------------------------------------------------- cobertura da loja

/** Os nomes de função ativa que aparecem mais de uma vez na loja, pela chave do cargo. */
export function repetidas(funcoes: { name: string }[]): string[] {
  const porChave = new Map<string, string[]>();
  for (const f of funcoes) porChave.set(chaveDoCargo(f.name), [...(porChave.get(chaveDoCargo(f.name)) ?? []), f.name]);
  return [...porChave.values()].filter((n) => n.length > 1).map((n) => n[0]);
}

export const FUNCAO = { id: true, name: true, archivedAt: true, sector: { select: { name: true, archivedAt: true, establishmentId: true } } } as const;
export const arquivada = (f: { archivedAt: Date | null; sector: { archivedAt: Date | null } }) => f.archivedAt !== null || f.sector.archivedAt !== null;

/**
 * A cobertura da loja no mês. Sem `soEstaEAsPublicadas`, soma todas as
 * escalas da loja, como na tela; com o id de uma escala, só ela e as já
 * publicadas, que é como a publicação confere: um rascunho ainda pode mudar.
 * O feriado em que ninguém trabalha não é conferido. [5x2-3] [5x2-4A]
 */
export async function coberturaDaLoja(
  db: Db,
  e: { organizationId: string; filial: { id: string; name: string }; mes: string; soEstaEAsPublicadas?: string },
) {
  const dias = diasDoMes(e.mes);
  const filial = e.filial.id;
  const daLoja = { organizationId: e.organizationId, establishmentId: filial };
  const contam: Prisma.ScheduleWhereInput = { ...daLoja, ...(e.soEstaEAsPublicadas ? { OR: [{ id: e.soEstaEAsPublicadas }, { status: "PUBLISHED" as const }] } : {}) };
  const [bandas, escalas, celulas, calendario, ativas] = await Promise.all([
    db.coverageBand.findMany({
      where: { ...daLoja, active: true },
      orderBy: [{ start: "asc" }, { name: "asc" }],
      include: { minimos: { select: { minimum: true, jobRoleId: true, jobRole: { select: FUNCAO } }, orderBy: { jobRole: { name: "asc" } } } },
    }),
    db.schedule.findMany({
      where: { ...contam, month: e.mes },
      orderBy: { createdAt: "asc" },
      select: { id: true, status: true, sector: { select: { name: true } }, members: { select: { profileId: true } } },
    }),
    // A véspera do mês entra pelo turno que vira a meia-noite.
    db.scheduleAssignment.findMany({
      where: { day: { gte: new Date(dias[0].getTime() - 86_400_000), lte: dias[dias.length - 1] }, member: { schedule: contam } },
      select: { profileId: true, day: true, type: true, startTime: true, endTime: true, breakMinutes: true, breakStart: true },
    }),
    holidayCalendarFor(e.organizationId, filial, db),
    db.jobRole.findMany({
      where: { organizationId: e.organizationId, archivedAt: null, sector: { establishmentId: filial, archivedAt: null } },
      select: { id: true, name: true },
      take: MAX_FUNCOES,
    }),
  ]);
  const doMes = new Set(escalas.flatMap((s) => s.members.map((m) => m.profileId)));
  const fichas = await db.employeeProfile.findMany({
    where: { organizationId: e.organizationId, id: { in: [...new Set([...doMes, ...celulas.map((c) => c.profileId)])] } },
    select: { id: true, userId: true, jobRoleId: true, admittedAt: true, dismissedAt: true, user: { select: { name: true } }, fichaDeEscala: { select: { leadsStoreId: true } } },
  });
  const ausencias = await afastamentosAprovados(db, e.organizationId, e.mes, fichas);

  const funcaoDe = new Map(bandas.flatMap((b) => b.minimos.map((m) => [m.jobRoleId, m.jobRole])));
  const faixas: FaixaDaLoja[] = bandas.map((b) => ({
    id: b.id,
    nome: b.name,
    inicio: b.start,
    fim: b.end,
    diasDaSemana: b.weekDays,
    minimos: b.minimos.filter((m) => !arquivada(m.jobRole)).map((m) => ({ funcao: m.jobRoleId, minimo: m.minimum })),
  }));
  const conta = cobertura({
    faixas,
    pessoas: fichas.map((f) => ({
      profileId: f.id,
      funcao: f.jobRoleId,
      responde: f.fichaDeEscala?.leadsStoreId === filial,
      admitidoEm: f.admittedAt ? diaDoDesligamento(f.admittedAt) : null,
      desligadoEm: f.dismissedAt ? diaDoDesligamento(f.dismissedAt) : null,
    })),
    celulas: celulas.map((c) => ({ ...daGrade(c), almoco: c.breakStart })),
    ausencias,
  });
  const feriados = feriadosDoMes(e.mes, calendario);
  const fechado = (d: Date) => feriados.has(diaTexto(d)) && !conta.alguemTrabalha(d);
  const rotulo = (id: string) => ({ funcao: funcaoDe.get(id)!.name, setor: funcaoDe.get(id)!.sector.name });
  /* Na função que ninguém ocupa no mês, a falta seria o mês inteiro: ela sai da lista de dias e vai num aviso só. */
  const pend = conta.pendencias(dias);
  const semNinguem = new Set(pend.semNinguem);
  const trechos = (d: Date) => (fechado(d) ? [] : conta.trechosDoDia(d).filter((t) => !semNinguem.has(t.funcao)));
  /* Sem autorizado nas escalas, a falta também seria o mês inteiro: um aviso só. [5x2-3B] */
  const semResponsavel = (d: Date) => (fechado(d) || !pend.temAutorizado ? [] : conta.semResponsavel(d));
  const marcados = pend.temAutorizado
    ? 1
    : await db.scheduleProfile.count({
        where: { organizationId: e.organizationId, leadsStoreId: filial, profile: { establishmentId: filial, dismissedAt: null } },
      });
  const abertos = dias.filter((d) => conta.alguemTrabalha(d));
  const nome = new Map(fichas.map((f) => [f.id, f.user.name]));
  const nomes = (ids: string[]) => ids.map((id) => nome.get(id)!).sort((x, y) => x.localeCompare(y, "pt-BR"));
  const chavesComMinimo = new Set(faixas.flatMap((f) => f.minimos.map((m) => chaveDoCargo(funcaoDe.get(m.funcao)!.name))));

  return {
    faixas,
    rotulo,
    trechos,
    semResponsavel,
    resumo: {
      filial: e.filial,
      mes: e.mes,
      tem_faixas: faixas.length > 0,
      tem_minimos: faixas.some((f) => f.minimos.length > 0),
      escalas: escalas.map((s) => ({ id: s.id, setor: s.sector?.name ?? null, situacao: s.status })),
      dias: dias
        .map((d) => ({ d, t: trechos(d) }))
        .filter((x) => x.t.length > 0)
        .map((x) => ({ dia: diaTexto(x.d), trechos: x.t.length, maior_falta: Math.max(...x.t.map((t) => t.faltam)), funcoes: [...new Set(x.t.map((t) => rotulo(t.funcao).funcao))] })),
      // CONFERIDO, FORA_DA_ESCALA (há autorizado na loja, mas não nas escalas do mês) ou NINGUEM_MARCADO.
      responsavel: pend.temAutorizado ? ("CONFERIDO" as const) : marcados > 0 ? ("FORA_DA_ESCALA" as const) : ("NINGUEM_MARCADO" as const),
      sem_responsavel: dias.map((d) => ({ dia: diaTexto(d), trechos: semResponsavel(d).length })).filter((x) => x.trechos > 0),
      horarios_sem_faixa: horariosSemFaixa(faixas).map((h) => ({ inicio: h.inicio, fim: h.fim, dias_da_semana: h.diasDaSemana })),
      // Dia da semana com gente trabalhando e nenhuma faixa.
      dias_sem_faixa: [...new Set(abertos.map((d) => d.getUTCDay()))].filter((d) => !faixas.some((f) => f.diasDaSemana.includes(d))).sort((x, y) => x - y),
      feriados_sem_trabalho: dias.filter(fechado).map(diaTexto),
      funcoes_sem_ninguem: pend.semNinguem.map(rotulo),
      funcoes_arquivadas: [...funcaoDe].filter(([, f]) => arquivada(f)).map(([id]) => rotulo(id)),
      funcoes_repetidas: repetidas(ativas).filter((n) => chavesComMinimo.has(chaveDoCargo(n))),
      sem_horario: nomes(pend.semHorario),
      sem_almoco: nomes(pend.semAlmoco),
      ausentes_na_grade: nomes(pend.ausentesNaGrade),
    },
  };
}

export type CoberturaDaLoja = Awaited<ReturnType<typeof coberturaDaLoja>>;

// ------------------------------------------------------ antes de publicar

/**
 * A conferência da publicação e o conteúdo da versão, da mesma leitura: o que
 * foi conferido é o que fica guardado. A cobertura conta só esta escala e as
 * já publicadas da loja; as que ficaram de fora vão num aviso. [5x2-4A]
 */
export async function conferirParaPublicar(db: Db, e: EscalaParaAvaliar & { sectorId: string | null; worksHolidays: boolean }, membros: Membro[]) {
  const filial = await db.establishment.findUniqueOrThrow({ where: { id: e.establishmentId }, select: { id: true, name: true } });
  const setor = e.sectorId ? await db.sector.findUnique({ where: { id: e.sectorId }, select: { id: true, name: true } }) : null;
  const conta = await avaliarEscala(db, e, membros, true);
  const loja = await coberturaDaLoja(db, { organizationId: e.organizationId, filial, mes: e.month, soEstaEAsPublicadas: e.id });
  const ausencias = await afastamentosAprovados(db, e.organizationId, e.month, membros.map((m) => ({ id: m.profileId, userId: m.userId })));
  const rascunhos = await db.schedule.findMany({
    where: { organizationId: e.organizationId, establishmentId: filial.id, month: e.month, status: { not: "PUBLISHED" }, id: { not: e.id } },
    orderBy: { createdAt: "asc" },
    select: { sector: { select: { name: true } }, members: { where: { profile: { fichaDeEscala: { leadsStoreId: filial.id } } }, select: { profileId: true }, take: 1 } },
  });
  const porId = new Map(membros.map((m) => [m.profileId, m]));
  const naEscala = conta.celulas.filter((c) => !foraDaEscala(porId.get(c.profileId)!, c.day));
  const dias = diasDoMes(e.month);

  const conferencia = conferirEscala({
    escala: e.id,
    mes: e.month,
    cincoPorDois: conta.do5x2 !== null,
    pessoas: membros.map((m) => ({ id: m.profileId, nome: m.nome })),
    celulas: naEscala.map((c) => ({ ...daGrade(c), almoco: c.breakStart })),
    vizinhas: conta.vizinhas,
    ausencias,
    alertas: conta.alertas,
    limitesVazios: limitesVazios(conta.regras, conta.jornada),
    semCarga: conta.do5x2 ? membros.filter((m) => conta.do5x2!.pessoas[m.profileId].temFicha && conta.do5x2!.pessoas[m.profileId].cargaSemanal === null).map((m) => m.profileId) : [],
    loja: {
      temFaixas: loja.resumo.tem_faixas,
      temMinimos: loja.resumo.tem_minimos,
      responsavel: loja.resumo.responsavel,
      semResponsavel: dias.map((d) => ({ dia: diaTexto(d), trechos: loja.semResponsavel(d) })).filter((x) => x.trechos.length > 0),
      faltas: dias.flatMap((d) => loja.trechos(d).map((t) => ({ dia: diaTexto(d), faixa: t.faixa, ...loja.rotulo(t.funcao), inicio: t.inicio, fim: t.fim, faltam: t.faltam }))),
      funcoesSemNinguem: loja.resumo.funcoes_sem_ninguem,
      horariosSemFaixa: loja.resumo.horarios_sem_faixa,
      diasSemFaixa: loja.resumo.dias_sem_faixa,
    },
    rascunhos: rascunhos.map((r) => ({ nome: r.sector?.name ?? "filial inteira", comResponsavel: r.members.length > 0 })),
  });

  const feriados = feriadosDoMes(e.month, await holidayCalendarFor(e.organizationId, filial.id, db));
  /* O turno da versão é o da grade publicada (o congelado); a carga, a que a conferência usou. */
  const doSnapshot = e5x2(conta.padrao) ? (conta.padrao as Padrao5x2) : null;
  const conteudo = {
    filial,
    setor,
    mes: e.month,
    padrao: { nome: conta.padrao.nome, tipo: conta.padrao.tipo, diasDaSemana: conta.padrao.diasDaSemana, ciclo: conta.padrao.ciclo, minutosPorDia: conta.padrao.minutosPorDia },
    trabalha_feriado: e.worksHolidays,
    cobertura_minima: e.minCoverage,
    dias: dias.map((d) => ({ dia: diaTexto(d), dia_da_semana: d.getUTCDay(), feriado: feriados.has(diaTexto(d)) })),
    pessoas: membros.map((m) => {
      const turno = doSnapshot?.pessoas?.[m.profileId]?.turno ?? null;
      return {
        id: m.profileId,
        nome: m.nome,
        funcao: m.funcao,
        turno: turno ? { nome: turno.nome, entrada: turno.entrada, saida: turno.saida } : null,
        carga_semanal: conta.do5x2?.pessoas?.[m.profileId]?.cargaSemanal ?? null,
      };
    }),
    // Nem observação nem tipo de afastamento: a versão diz só "Ausente". [E3]
    celulas: naEscala.map((c) => ({ pessoa: c.profileId, dia: diaTexto(c.day), tipo: c.type, inicio: c.startTime, fim: c.endTime, intervalo: c.breakMinutes, almoco: c.breakStart })),
    limites: {
      max_dias_seguidos: conta.regras.maxDiasSeguidos,
      max_domingos_seguidos: conta.regras.maxDomingosSeguidos,
      max_minutos_na_semana: conta.regras.maxMinutosNaSemana,
      descanso_entre_jornadas: conta.jornada.descansoEntreJornadas,
      descanso_semanal: conta.jornada.descansoSemanal,
    },
    faixas: loja.faixas.map((f) => ({
      nome: f.nome,
      inicio: f.inicio,
      fim: f.fim,
      dias_da_semana: f.diasDaSemana,
      minimos: f.minimos.map((m) => ({ ...loja.rotulo(m.funcao), minimo: m.minimo })),
    })),
  };
  return { conferencia, conteudo };
}
