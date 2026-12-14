import { Prisma, type LeaveKind } from "@prisma/client";
import { Request, Response } from "express";
import { comNivel, limitesVazios } from "../helper/escala-niveis";
import prisma from "../model/prisma";
import { writeAudit } from "../helper/audit";
import { Recusa, diaDoDesligamento } from "../helper/checklist-de-desligamento";
import { holidayCalendarFor } from "../helper/ethics-deadline";
import {
  NOME_DAS_REGRAS,
  antesDaAdmissao,
  avaliarGrade,
  chaveDaCelula,
  corpoDoAviso,
  defasagens,
  diaTexto,
  diasDoMes,
  feriadosDoMes,
  foraDaEscala,
  gerarGrade,
  iniciaisEscolhidos,
  lerMes,
  tamanhoDoCiclo,
  tituloDoAviso,
  trabalha,
  validarCelulas,
  validarDuplicacao,
  validarPadrao,
  validarPedidoDeEscala,
  validarPublicacao,
  validarRegras,
  type Afastamento,
  type Padrao,
  type PessoaDaGrade,
  type Regras,
  type TipoDeDia,
} from "../helper/escala";
import {
  NOME_DO_5X2,
  alertasDaJornada,
  alertasDoCadastro,
  e5x2,
  gerarGrade5x2,
  type Padrao5x2,
  type Regra5x2DaPessoa,
} from "../helper/escala-5x2-gerar";
import { almocoCabe, folgaFixaQueVale } from "../helper/escala-5x2";
import type { AuthRequest } from "../types/auth";
import { canWriteModule } from "../helper/module-access";
import {
  criarAvisoNaTransacao,
  depoisDeCriarAviso,
  depoisDeRetirarAviso,
  retirarAvisoNaTransacao,
} from "../helper/announcement-create";
import { responderErroInesperado } from "../helper/falha";

/**
 * Gerador de escalas (ferramentas de RH, fase 2, fatia 1). A empresa é sempre
 * a do ator, inclusive nas leituras de tabela existente (feriado, afastamento,
 * filial, setor, ficha), que nunca são gravadas. Gerar de novo, editar célula
 * e excluir travam a linha da escala e conferem o estado depois da trava.
 * [F2] [E1] [E7]
 */

class Erro extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const PADRAO_NAO_ENCONTRADO = "Padrão não encontrado.";
const ESCALA_NAO_ENCONTRADA = "Escala não encontrada.";
const FILIAL_NAO_ENCONTRADA = "Filial não encontrada.";
const SETOR_NAO_ENCONTRADO = "Setor não encontrado nesta filial.";
const ESCALA_PUBLICADA = "A escala está publicada. Volte para rascunho para mudar.";
const MOTIVO_DA_RETIRADA = "A escala voltou para rascunho para ajustes.";

/** O atestado aparece só como "Ausente": nem o motivo nem o CID. [5x2-2] */
const ROTULO_DO_AFASTAMENTO: Record<LeaveKind | "CERTIFICATE", string> = {
  VACATION: "Férias",
  LEAVE: "Afastamento",
  DAY_OFF: "Folga",
  CERTIFICATE: "Ausente",
};
const AFASTAMENTO_NAO_ENCONTRADO = "afastamento não encontrado";

function fail(res: Response, err: unknown) {
  if (err instanceof Erro) return void res.status(err.status).json({ message: err.message });
  if (err instanceof Recusa) return void res.status(400).json({ message: err.message });
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    return void res.status(409).json({ message: "Já existe uma escala desta filial, setor e mês." });
  }
  responderErroInesperado(res, err);
}

const ator = (req: Request) => (req as AuthRequest).actor!;

type PadraoDoBanco = Prisma.ShiftPatternGetPayload<object>;
const padraoParaSaida = (p: PadraoDoBanco) => ({
  id: p.id,
  nome: p.name,
  tipo: p.kind,
  dias_da_semana: p.weekDays,
  ciclo: p.cycle,
  minutos_por_dia: p.minutesPerDay,
  observacao: p.notes,
  ativo: p.active,
  atualizado_em: p.updatedAt,
});
const padraoDoBanco = (p: PadraoDoBanco): Padrao => ({
  nome: p.name,
  tipo: p.kind,
  diasDaSemana: p.weekDays,
  ciclo: p.cycle,
  minutosPorDia: p.minutesPerDay,
});

const regrasParaSaida = (r: Regras) => ({
  nome: NOME_DAS_REGRAS,
  max_dias_seguidos: r.maxDiasSeguidos,
  max_domingos_seguidos: r.maxDomingosSeguidos,
  max_minutos_na_semana: r.maxMinutosNaSemana,
});
const SEM_REGRAS: Regras = { maxDiasSeguidos: null, maxDomingosSeguidos: null, maxMinutosNaSemana: null };

async function regrasDa(organizationId: string, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<Regras> {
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
  db: Prisma.TransactionClient | typeof prisma,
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

/**
 * O cadastro da 5x2 de agora, para as pessoas na ordem dada: ficha de
 * escala, regra de folga da função e o domingo de referência. Turno
 * desativado conta como sem turno. [5x2-2]
 */
async function cadastro5x2(
  db: Prisma.TransactionClient | typeof prisma,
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

/** Os limites de descanso da empresa, vazios por padrão. [5x2-2] */
async function jornadaDa(organizationId: string) {
  const r = await prisma.scheduleRuleSet.findUnique({
    where: { organizationId },
    select: { minRestBetweenShiftsMinutes: true, minWeeklyRestMinutes: true },
  });
  return { descansoEntreJornadas: r?.minRestBetweenShiftsMinutes ?? null, descansoSemanal: r?.minWeeklyRestMinutes ?? null };
}

/** Trava a linha da escala na transação, por id e empresa, e relê. Sem linha, 404 sem gravar. [D1] */
async function travar(tx: Prisma.TransactionClient, id: string, organizationId: string) {
  const linhas = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Schedule" WHERE "id" = ${id} AND "organizationId" = ${organizationId} FOR UPDATE`;
  if (linhas.length === 0) throw new Erro(404, ESCALA_NAO_ENCONTRADA);
  const escala = await tx.schedule.findFirst({ where: { id, organizationId } });
  if (!escala) throw new Erro(404, ESCALA_NAO_ENCONTRADA);
  return escala;
}

/** Os membros da escala com os dias de admissão e de desligamento atuais da ficha. [E4] [5x2-3] */
async function membrosDa(tx: Prisma.TransactionClient | typeof prisma, scheduleId: string, organizationId: string) {
  const membros = await tx.scheduleMember.findMany({
    where: { scheduleId, profile: { organizationId } },
    orderBy: { order: "asc" },
    select: {
      profileId: true,
      cycleOffset: true,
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
    admitidoEm: m.profile.admittedAt ? diaDoDesligamento(m.profile.admittedAt) : null,
    desligadoEm: m.profile.dismissedAt ? diaDoDesligamento(m.profile.dismissedAt) : null,
  }));
}

/** O snapshot guardado: o padrão semanal ou em ciclo, ou a 5x2 pelas regras de folga. [5x2-2] */
type PadraoGuardado = Padrao | Padrao5x2;
const padraoCongelado = (snapshot: Prisma.JsonValue): PadraoGuardado => snapshot as unknown as PadraoGuardado;

/** O turno de cada pessoa da 5x2, para o aviso; vazio nos outros padrões. [5x2-2] */
const turnosDoSnapshot = (p: PadraoGuardado) =>
  e5x2(p)
    ? Object.fromEntries(Object.entries((p as Padrao5x2).pessoas ?? {}).map(([id, r]) => [id, r.turno ? { entrada: r.turno.entrada, saida: r.turno.saida } : null]))
    : undefined;

/** As células para gravar: a 5x2 leva o horário e o almoço do turno. [5x2-2] */
const dadosDaCelula = (c: { tipo: TipoDeDia; inicio?: string | null; fim?: string | null; intervalo?: number | null; almoco?: string | null }) => ({
  type: c.tipo,
  startTime: c.inicio ?? null,
  endTime: c.fim ?? null,
  breakMinutes: c.intervalo ?? null,
  breakStart: c.almoco ?? null,
});

/**
 * O almoço da célula editada. Sem horário, o almoço sai. Com horário, a
 * duração fica a da célula, ou a do turno da pessoa quando ela não tinha; o
 * início é o pedido ou, sem pedido, o que já estava, se ainda couber. [5x2-3]
 */
function almocoDaCelula(
  c: { tipo: TipoDeDia; inicio: string | null; fim: string | null; almoco?: string | null },
  atual: { breakMinutes: number | null; breakStart: string | null } | null,
  doTurno: number | null,
  numero: number,
): { breakMinutes: number | null; breakStart: string | null } {
  if (!c.inicio || !c.fim) return { breakMinutes: null, breakStart: null };
  const minutos = atual?.breakMinutes ?? (c.almoco ? doTurno : null);
  const jornada = { entrada: c.inicio, saida: c.fim, almocoMinutos: minutos ?? 0 };
  if (c.almoco) {
    if (!minutos) throw new Recusa(`A pessoa da célula ${numero} não tem almoço no turno da ficha.`);
    if (!almocoCabe(jornada, c.almoco)) throw new Recusa(`O almoço da célula ${numero} não cabe no horário do dia.`);
    return { breakMinutes: minutos, breakStart: c.almoco };
  }
  const fica = c.almoco === undefined && atual?.breakStart && trabalha(c.tipo) && almocoCabe(jornada, atual.breakStart);
  return { breakMinutes: minutos, breakStart: fica ? atual!.breakStart : null };
}

/**
 * Quem publicou, quando, e o aviso no mural: "lido por N de M" conta só os
 * membros não desligados, pelo `AnnouncementRead` do aviso desta escala. Só
 * leitura. [F2-2]
 */
async function publicacao(
  e: { organizationId: string; publishedAt: Date | null; publishedById: string | null; announcementId: string | null },
  membros: { userId: string; desligadoEm: Date | null }[],
) {
  const quem = e.publishedById ? await prisma.user.findUnique({ where: { id: e.publishedById }, select: { name: true } }) : null;
  const aviso = e.announcementId
    ? await prisma.announcement.findFirst({
        where: { id: e.announcementId, organizationId: e.organizationId },
        select: { id: true, withdrawnAt: true, editedAt: true },
      })
    : null;
  const ativos = membros.filter((m) => m.desligadoEm === null).map((m) => m.userId);
  const lidos = aviso ? await prisma.announcementRead.count({ where: { announcementId: aviso.id, userId: { in: ativos } } }) : 0;
  return {
    publicada_em: e.publishedAt,
    publicada_por: quem?.name ?? null,
    aviso: aviso ? { id: aviso.id, retirado: aviso.withdrawnAt !== null, corrigido: aviso.editedAt !== null, lidos, pessoas: ativos.length } : null,
  };
}

class FerramentaEscalaController {
  // ---------------------------------------------------------------- padrões

  async listarPadroes(req: Request, res: Response) {
    try {
      const a = ator(req);
      /* Desempate pelo id: os iniciais nasciam na mesma transação, com o mesmo createdAt, e a ordem mudava a cada gravação. [U1] */
      const padroes = await prisma.shiftPattern.findMany({
        where: { organizationId: a.organizationId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      res.json({ padroes: padroes.map(padraoParaSaida) });
    } catch (err) {
      fail(res, err);
    }
  }

  async criarPadrao(req: Request, res: Response) {
    try {
      const a = ator(req);
      const p = validarPadrao(req.body);
      const criado = await prisma.shiftPattern.create({
        data: {
          organizationId: a.organizationId,
          name: p.nome,
          kind: p.tipo,
          weekDays: p.diasDaSemana,
          cycle: p.ciclo,
          minutesPerDay: p.minutosPorDia,
          notes: p.observacao,
          active: p.ativo,
          createdById: a.userId,
        },
      });
      const saida = padraoParaSaida(criado);
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SHIFT_PATTERN_CREATED",
        entityType: "ShiftPattern",
        entityId: criado.id,
        after: saida,
      });
      res.status(201).json({ padrao: saida });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Os formatos iniciais, sem horas: os quatro, ou só os escolhidos em `nomes`. [U1] */
  async criarPadroesIniciais(req: Request, res: Response) {
    try {
      const a = ator(req);
      const escolhidos = iniciaisEscolhidos(req.body);
      /* Um milissegundo entre eles: na mesma transação o createdAt seria igual, e a lista sairia fora da ordem dos modelos. [U1] */
      const agora = Date.now();
      const criados = await prisma.$transaction(
        escolhidos.map((p, i) =>
          prisma.shiftPattern.create({
            data: {
              organizationId: a.organizationId,
              createdAt: new Date(agora + i),
              name: p.nome,
              kind: p.tipo,
              weekDays: p.diasDaSemana,
              cycle: p.ciclo,
              minutesPerDay: null,
              notes: "Padrão inicial: ajuste as horas por dia.",
              createdById: a.userId,
            },
          }),
        ),
      );
      const saida = criados.map(padraoParaSaida);
      for (const p of saida) {
        await writeAudit({
          organizationId: a.organizationId,
          actorId: a.userId,
          action: "SHIFT_PATTERN_CREATED",
          entityType: "ShiftPattern",
          entityId: p.id,
          after: p,
          context: { iniciais: true },
        });
      }
      res.status(201).json({ padroes: saida });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Junta o atual com o que mudou e valida o padrão inteiro. As escalas guardam cópia e não mudam. */
  async atualizarPadrao(req: Request, res: Response) {
    try {
      const a = ator(req);
      const b = req.body;
      if (typeof b !== "object" || b === null || Array.isArray(b)) throw new Recusa("Corpo inválido.");
      const atual = await prisma.shiftPattern.findFirst({ where: { id: req.params.id, organizationId: a.organizationId } });
      if (!atual) throw new Erro(404, PADRAO_NAO_ENCONTRADO);
      const antes = padraoParaSaida(atual);
      const mudouTipo = b.tipo !== undefined && b.tipo !== atual.kind;
      const junto = {
        nome: antes.nome,
        tipo: antes.tipo,
        ...(antes.tipo === "WEEKLY" ? { dias_da_semana: antes.dias_da_semana } : { ciclo: antes.ciclo }),
        minutos_por_dia: antes.minutos_por_dia,
        observacao: antes.observacao,
        ativo: antes.ativo,
        ...(mudouTipo ? { dias_da_semana: undefined, ciclo: undefined } : {}),
        ...b,
      };
      const p = validarPadrao(junto);
      const salvo = await prisma.shiftPattern.update({
        where: { id: atual.id },
        data: {
          name: p.nome,
          kind: p.tipo,
          weekDays: p.diasDaSemana,
          cycle: p.ciclo,
          minutesPerDay: p.minutosPorDia,
          notes: p.observacao,
          active: p.ativo,
          updatedById: a.userId,
        },
      });
      const depois = padraoParaSaida(salvo);
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SHIFT_PATTERN_UPDATED",
        entityType: "ShiftPattern",
        entityId: salvo.id,
        before: antes,
        after: depois,
      });
      res.json({ padrao: depois });
    } catch (err) {
      fail(res, err);
    }
  }

  // ----------------------------------------------------------------- regras

  async lerRegras(req: Request, res: Response) {
    try {
      res.json({ regras: regrasParaSaida(await regrasDa(ator(req).organizationId)) });
    } catch (err) {
      fail(res, err);
    }
  }

  async gravarRegras(req: Request, res: Response) {
    try {
      const a = ator(req);
      const r = validarRegras(req.body);
      const antes = await regrasDa(a.organizationId);
      const dados = {
        maxConsecutiveWorkDays: r.maxDiasSeguidos,
        maxConsecutiveSundaysWorked: r.maxDomingosSeguidos,
        maxWeeklyMinutes: r.maxMinutosNaSemana,
        updatedById: a.userId,
      };
      const salvo = await prisma.scheduleRuleSet.upsert({
        where: { organizationId: a.organizationId },
        create: { organizationId: a.organizationId, ...dados },
        update: dados,
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_RULES_UPDATED",
        entityType: "ScheduleRuleSet",
        entityId: salvo.id,
        before: regrasParaSaida(antes),
        after: regrasParaSaida(r),
      });
      res.json({ regras: regrasParaSaida(r) });
    } catch (err) {
      fail(res, err);
    }
  }

  // ------------------------------------------------------------- candidatos

  /** Filial da empresa e não arquivada; setor da mesma filial. [E7] */
  private async filialESetor(organizationId: string, filial: unknown, setor: unknown) {
    if (typeof filial !== "string" || !filial) throw new Recusa("Escolha a filial.");
    const est = await prisma.establishment.findFirst({
      where: { id: filial, organizationId, archivedAt: null },
      select: { id: true, name: true },
    });
    if (!est) throw new Erro(404, FILIAL_NAO_ENCONTRADA);
    let sec: { id: string; name: string } | null = null;
    if (setor !== undefined && setor !== null && setor !== "") {
      if (typeof setor !== "string") throw new Recusa("Setor inválido.");
      sec = await prisma.sector.findFirst({
        where: { id: setor, organizationId, establishmentId: est.id, archivedAt: null },
        select: { id: true, name: true },
      });
      if (!sec) throw new Erro(404, SETOR_NAO_ENCONTRADO);
    }
    return { est, sec };
  }

  /** Fichas ativas da filial e, com setor, do setor da função. */
  private candidatos(organizationId: string, filial: string, setor: string | null) {
    return prisma.employeeProfile.findMany({
      where: {
        organizationId,
        establishmentId: filial,
        dismissedAt: null,
        ...(setor ? { jobRole: { sectorId: setor, organizationId } } : {}),
      },
      select: { id: true, userId: true, jobRoleId: true, admittedAt: true, user: { select: { name: true } }, jobRole: { select: { name: true } } },
      orderBy: { user: { name: "asc" } },
    });
  }

  async pessoas(req: Request, res: Response) {
    try {
      const a = ator(req);
      const { est, sec } = await this.filialESetor(a.organizationId, req.query.filial, req.query.setor);
      const lista = await this.candidatos(a.organizationId, est.id, sec?.id ?? null);
      res.json({ pessoas: lista.map((p) => ({ id: p.id, nome: p.user.name, funcao: p.jobRole?.name ?? null })) });
    } catch (err) {
      fail(res, err);
    }
  }

  // ---------------------------------------------------------------- escalas

  async listarEscalas(req: Request, res: Response) {
    try {
      const a = ator(req);
      const mes = req.query.mes;
      if (mes !== undefined && !lerMes(mes)) throw new Recusa("Mês inválido: use AAAA-MM.");
      const filial = typeof req.query.filial === "string" && req.query.filial ? req.query.filial : undefined;
      const escalas = await prisma.schedule.findMany({
        where: { organizationId: a.organizationId, ...(mes ? { month: mes as string } : {}), ...(filial ? { establishmentId: filial } : {}) },
        orderBy: [{ month: "desc" }, { createdAt: "asc" }],
        select: {
          id: true,
          month: true,
          status: true,
          createdAt: true,
          patternSnapshot: true,
          establishment: { select: { id: true, name: true } },
          sector: { select: { id: true, name: true } },
          _count: { select: { members: true } },
        },
      });
      res.json({
        escalas: escalas.map((e) => ({
          id: e.id,
          mes: e.month,
          situacao: e.status,
          filial: e.establishment,
          setor: e.sector,
          padrao: padraoCongelado(e.patternSnapshot).nome,
          pessoas: e._count.members,
          criada_em: e.createdAt,
        })),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  async criarEscala(req: Request, res: Response) {
    try {
      const a = ator(req);
      const pedido = validarPedidoDeEscala(req.body);
      const { est, sec } = await this.filialESetor(a.organizationId, pedido.filial, pedido.setor);
      let modelo: PadraoDoBanco | null = null;
      if (pedido.padrao !== null) {
        modelo = await prisma.shiftPattern.findFirst({ where: { id: pedido.padrao, organizationId: a.organizationId } });
        if (!modelo) throw new Erro(404, PADRAO_NAO_ENCONTRADO);
        if (!modelo.active) throw new Recusa("Este padrão está desativado.");
      }
      const criada = await prisma.$transaction((tx) =>
        this.criarComGrade(tx, a, {
          est,
          sec,
          mes: pedido.mes,
          patternId: modelo?.id ?? null,
          padrao: modelo ? padraoDoBanco(modelo) : "5X2",
          pessoas: pedido.pessoas,
          trabalhaFeriado: pedido.trabalhaFeriado,
          coberturaMinima: pedido.coberturaMinima,
          copiadoDe: null,
        }),
      );
      await writeAudit(criada.auditoria);
      res.status(201).json({ escala: { id: criada.id } });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Gera e grava o rascunho, na transação de quem chama: a criação e a
   * duplicação passam pelo mesmo código. As pessoas têm de ser candidatas da
   * filial e do setor agora. A auditoria volta para quem chama gravar depois
   * do commit. [E6] [E7] [F2-2]
   */
  private async criarComGrade(
    tx: Prisma.TransactionClient,
    a: { organizationId: string; userId: string },
    d: {
      est: { id: string };
      sec: { id: string } | null;
      mes: string;
      patternId: string | null;
      /** "5X2": a 5x2 pelas regras de folga, lida do cadastro de agora. [5x2-2] */
      padrao: Padrao | "5X2";
      pessoas: { id: string; defasagem: number | null }[];
      trabalhaFeriado: boolean;
      coberturaMinima: number | null;
      copiadoDe: string | null;
    },
  ) {
    const offs = defasagens(d.pessoas, d.padrao === "5X2" ? 1 : tamanhoDoCiclo(d.padrao));
    const candidatos = new Map((await this.candidatos(a.organizationId, d.est.id, d.sec?.id ?? null)).map((c) => [c.id, c]));
    const fora = d.pessoas.find((p) => !candidatos.has(p.id));
    if (fora) throw new Recusa("Há pessoa fora da filial ou do setor, desligada ou de outra empresa.");
    const fichas = d.pessoas.map((p) => candidatos.get(p.id)!);

    const calendario = await holidayCalendarFor(a.organizationId, d.est.id);
    const afastamentos = await afastamentosAprovados(prisma, a.organizationId, d.mes, fichas);
    const pessoas: PessoaDaGrade[] = fichas.map((f, i) => ({
      profileId: f.id,
      defasagem: offs[i],
      admitidoEm: f.admittedAt ? diaDoDesligamento(f.admittedAt) : null,
      desligadoEm: null,
    }));
    const padrao: PadraoGuardado =
      d.padrao === "5X2"
        ? await cadastro5x2(tx, a.organizationId, fichas.map((f) => ({ id: f.id, jobRoleId: f.jobRoleId, funcao: f.jobRole?.name ?? null })))
        : d.padrao;
    const comum = { mes: d.mes, pessoas, calendario, afastamentos: afastamentos as Afastamento[], trabalhaFeriado: d.trabalhaFeriado };
    const celulas = e5x2(padrao) ? gerarGrade5x2({ ...comum, padrao: padrao as Padrao5x2 }) : gerarGrade({ ...comum, padrao: padrao as Padrao });

    const escala = await tx.schedule.create({
      data: {
        organizationId: a.organizationId,
        establishmentId: d.est.id,
        sectorId: d.sec?.id ?? null,
        month: d.mes,
        patternId: d.patternId,
        patternSnapshot: padrao as unknown as Prisma.InputJsonValue,
        worksHolidays: d.trabalhaFeriado,
        minCoverage: d.coberturaMinima,
        slot: `${d.est.id}:${d.sec?.id ?? "*"}:${d.mes}`,
        copiedFromId: d.copiadoDe,
        createdById: a.userId,
      },
    });
    await tx.scheduleMember.createMany({
      data: pessoas.map((p, i) => ({ scheduleId: escala.id, profileId: p.profileId, order: i, cycleOffset: p.defasagem })),
    });
    await tx.scheduleAssignment.createMany({
      data: celulas.map((c) => ({ scheduleId: escala.id, profileId: c.profileId, day: c.dia, ...dadosDaCelula(c), updatedById: a.userId })),
    });
    const auditoria = {
      organizationId: a.organizationId,
      actorId: a.userId,
      action: "SCHEDULE_CREATED",
      entityType: "Schedule",
      entityId: escala.id,
      after: {
        filial: d.est.id,
        setor: d.sec?.id ?? null,
        mes: d.mes,
        padrao,
        pessoas: pessoas.map((p) => ({ id: p.profileId, defasagem: p.defasagem })),
        trabalha_feriado: d.trabalhaFeriado,
        cobertura_minima: d.coberturaMinima,
        ...(d.copiadoDe ? { copiado_de: d.copiadoDe } : {}),
      },
    };
    return { id: escala.id, auditoria };
  }

  /**
   * Grade, resumo e alertas, calculados na leitura. No rascunho, o tipo do
   * afastamento é lido do pedido agora. Na publicada, só "Ausente": nem o
   * tipo nem a observação do afastamento. Com `para=impressao` (só na
   * publicada), nenhuma observação, nenhum tipo, sem resumo nem alertas. [E3] [P2]
   */
  async verEscala(req: Request, res: Response) {
    try {
      const a = ator(req);
      const para = req.query.para;
      if (para !== undefined && para !== "impressao") throw new Recusa("Use para=impressao, ou nada.");
      const impressao = para === "impressao";
      const e = await prisma.schedule.findFirst({
        where: { id: req.params.id, organizationId: a.organizationId },
        include: {
          establishment: { select: { id: true, name: true } },
          sector: { select: { id: true, name: true } },
        },
      });
      if (!e) throw new Erro(404, ESCALA_NAO_ENCONTRADA);
      const publicada = e.status === "PUBLISHED";
      if (impressao && !publicada) throw new Erro(409, "Publique a escala para imprimir.");
      const padrao = padraoCongelado(e.patternSnapshot);
      /* A publicada não muda com a admissão da ficha: publicar já tirou os dias antes dela. [5x2-3] */
      const membros = (await membrosDa(prisma, e.id, a.organizationId)).map((m) => (publicada ? { ...m, admitidoEm: null } : m));
      const celulas = await prisma.scheduleAssignment.findMany({
        where: { scheduleId: e.id },
        orderBy: [{ day: "asc" }],
      });
      const { primeiro, ultimo } = limitesDoMes(e.month);
      const QUATORZE_DIAS = 14 * 86_400_000;
      const [calendario, regras, afastamentos, outras, vizinhas, jornada] = await Promise.all([
        holidayCalendarFor(a.organizationId, e.establishmentId),
        regrasDa(a.organizationId),
        publicada
          ? Promise.resolve([])
          : afastamentosAprovados(
              prisma,
              a.organizationId,
              e.month,
              membros.map((m) => ({ id: m.profileId, userId: m.userId })),
            ),
        prisma.scheduleMember.findMany({
          where: {
            profileId: { in: membros.map((m) => m.profileId) },
            scheduleId: { not: e.id },
            schedule: { organizationId: a.organizationId, month: e.month },
          },
          select: {
            profileId: true,
            schedule: { select: { establishment: { select: { name: true } }, sector: { select: { name: true } } } },
          },
        }),
        // As células das outras escalas da mesma pessoa, até 14 dias antes e depois do mês: a conta atravessa o mês. [5x2-2]
        prisma.scheduleAssignment.findMany({
          where: {
            profileId: { in: membros.map((m) => m.profileId) },
            scheduleId: { not: e.id },
            member: { schedule: { organizationId: a.organizationId } },
            OR: [
              { day: { gte: new Date(primeiro.getTime() - QUATORZE_DIAS), lt: primeiro } },
              { day: { gt: ultimo, lte: new Date(ultimo.getTime() + QUATORZE_DIAS) } },
            ],
          },
          select: { profileId: true, day: true, type: true, startTime: true, endTime: true, breakMinutes: true },
        }),
        jornadaDa(a.organizationId),
      ]);
      const nomeDaEscala = (s: { establishment: { name: string }; sector: { name: string } | null }) =>
        s.sector ? `${s.establishment.name} — ${s.sector.name}` : s.establishment.name;
      const pessoas = membros.map((m) => ({
        ...m,
        outrasEscalas: outras.filter((o) => o.profileId === m.profileId).map((o) => nomeDaEscala(o.schedule)),
      }));
      const daGrade = (c: { profileId: string; day: Date; type: string; startTime: string | null; endTime: string | null; breakMinutes: number | null }) => ({
        profileId: c.profileId,
        dia: c.day,
        tipo: c.type as TipoDeDia,
        inicio: c.startTime,
        fim: c.endTime,
        intervalo: c.breakMinutes,
      });
      const grade = celulas.map(daGrade);
      const daVizinha = vizinhas.map(daGrade);
      const avaliacao = avaliarGrade({
        mes: e.month,
        pessoas,
        celulas: grade,
        minutosDoPadrao: padrao.minutosPorDia,
        regras,
        coberturaMinima: e.minCoverage,
        vizinhas: daVizinha,
      });
      const do5x2 = e5x2(padrao) ? (padrao as Padrao5x2) : null;
      const alertas = [
        ...avaliacao.alertas,
        ...(do5x2 ? alertasDoCadastro(e.month, membros.map((m) => m.profileId), do5x2) : []),
        ...alertasDaJornada({
          mes: e.month,
          pessoas: membros,
          celulas: grade,
          vizinhas: daVizinha,
          jornada,
          cargaSemanal: (id) => do5x2?.pessoas?.[id]?.cargaSemanal ?? null,
        }),
      ];
      /* O que ficou sem conferir por falta de limite: a tela nunca chama isso de regular. [5x2-3B] */
      const naoConferido = {
        limites: limitesVazios(regras, jornada),
        sem_carga: do5x2 ? membros.filter((m) => (do5x2.pessoas?.[m.profileId]?.cargaSemanal ?? null) === null).map((m) => m.nome) : [],
      };
      const feriados = feriadosDoMes(e.month, calendario);
      const tipoDoAfastamento = (profileId: string, dia: Date) => {
        const t = dia.getTime();
        const achado = afastamentos.find((x) => x.profileId === profileId && x.inicio.getTime() <= t && t <= x.fim.getTime());
        return achado ? ROTULO_DO_AFASTAMENTO[achado.tipo] : AFASTAMENTO_NAO_ENCONTRADO;
      };
      const observacao = (c: { type: string; note: string | null }) => (impressao || (publicada && c.type === "LEAVE") ? null : c.note);
      res.json({
        escala: {
          id: e.id,
          mes: e.month,
          situacao: e.status,
          filial: e.establishment,
          setor: e.sector,
          padrao,
          trabalha_feriado: e.worksHolidays,
          cobertura_minima: e.minCoverage,
          criada_em: e.createdAt,
          atualizada_em: e.updatedAt,
          copiada_de: e.copiedFromId,
          ...(publicada ? await publicacao(e, membros) : {}),
          dias: diasDoMes(e.month).map((d) => ({
            dia: diaTexto(d),
            dia_da_semana: d.getUTCDay(),
            feriado: feriados.has(diaTexto(d)),
          })),
          pessoas: membros.map((m) => ({
            id: m.profileId,
            nome: m.nome,
            funcao: m.funcao,
            defasagem: m.defasagem,
            admitido_em: m.admitidoEm ? diaTexto(m.admitidoEm) : null,
            desligado_em: m.desligadoEm ? diaTexto(m.desligadoEm) : null,
          })),
          celulas: celulas
            .filter((c) => !foraDaEscala(membros.find((m) => m.profileId === c.profileId)!, c.day))
            .map((c) => ({
              pessoa: c.profileId,
              dia: diaTexto(c.day),
              tipo: c.type,
              inicio: c.startTime,
              fim: c.endTime,
              intervalo: c.breakMinutes,
              ...(impressao ? {} : { almoco: c.breakStart }),
              observacao: observacao(c),
              manual: c.manual,
              ...(c.type === "LEAVE" && !publicada ? { afastamento: tipoDoAfastamento(c.profileId, c.day) } : {}),
            })),
          ...(impressao ? {} : { regras: regrasParaSaida(regras), ...avaliacao, alertas: comNivel(alertas), nao_conferido: naoConferido }),
        },
      });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Refaz as células não manuais com o padrão congelado, os feriados e os
   * afastamentos de agora. Os dias depois do desligamento e antes da admissão
   * saem, inclusive os manuais. [E4] [5x2-3]
   */
  async gerarDeNovo(req: Request, res: Response) {
    try {
      const a = ator(req);
      const r = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, a.organizationId);
        if (e.status === "PUBLISHED") throw new Erro(409, ESCALA_PUBLICADA);
        const membros = await membrosDa(tx, e.id, a.organizationId);
        const existentes = await tx.scheduleAssignment.findMany({
          where: { scheduleId: e.id },
          select: { id: true, profileId: true, day: true, manual: true, type: true, startTime: true, breakMinutes: true, breakStart: true },
        });
        const porPessoa = new Map(membros.map((m) => [m.profileId, m]));
        const foraIds = existentes.filter((c) => foraDaEscala(porPessoa.get(c.profileId)!, c.day)).map((c) => c.id);
        const manuais = existentes.filter((c) => c.manual && !foraIds.includes(c.id));
        const calendario = await holidayCalendarFor(a.organizationId, e.establishmentId, tx);
        const afastamentos = await afastamentosAprovados(
          tx,
          a.organizationId,
          e.month,
          membros.map((m) => ({ id: m.profileId, userId: m.userId })),
        );
        // A 5x2 relê o cadastro de agora (o cadastro é a fonte); o padrão semanal ou em ciclo continua congelado. [5x2-2]
        const congelado = padraoCongelado(e.patternSnapshot);
        const padrao: PadraoGuardado = e5x2(congelado)
          ? await cadastro5x2(tx, a.organizationId, membros.map((m) => ({ id: m.profileId, jobRoleId: m.jobRoleId, funcao: m.funcao })))
          : congelado;
        const comum = {
          mes: e.month,
          pessoas: membros,
          calendario,
          afastamentos: afastamentos as Afastamento[],
          trabalhaFeriado: e.worksHolidays,
          manuais: new Set(manuais.map((c) => chaveDaCelula(c.profileId, c.day))),
        };
        const celulasManuais = manuais.map((c) => ({
          profileId: c.profileId,
          dia: c.day,
          tipo: c.type as TipoDeDia,
          inicio: c.startTime,
          intervalo: c.breakMinutes,
          almoco: c.breakStart,
        }));
        const celulas = e5x2(padrao) ? gerarGrade5x2({ ...comum, padrao: padrao as Padrao5x2, celulasManuais }) : gerarGrade({ ...comum, padrao: padrao as Padrao });
        await tx.scheduleAssignment.deleteMany({ where: { scheduleId: e.id, OR: [{ manual: false }, { id: { in: foraIds } }] } });
        await tx.scheduleAssignment.createMany({
          data: celulas.map((c) => ({ scheduleId: e.id, profileId: c.profileId, day: c.dia, ...dadosDaCelula(c), updatedById: a.userId })),
        });
        await tx.schedule.update({
          where: { id: e.id },
          data: { updatedById: a.userId, ...(e5x2(padrao) ? { patternSnapshot: padrao as unknown as Prisma.InputJsonValue } : {}) },
        });
        return { manuais: manuais.length, fora: foraIds.length };
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_REGENERATED",
        entityType: "Schedule",
        entityId: req.params.id,
        after: { manuais_mantidas: r.manuais, apagadas_fora_da_escala: r.fora },
      });
      res.json({ manuais_mantidas: r.manuais, apagadas_fora_da_escala: r.fora });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Edita de 1 a 500 células, tudo ou nada, conferidas depois da trava. [E1] */
  async editarCelulas(req: Request, res: Response) {
    try {
      const a = ator(req);
      const lote = validarCelulas(req.body);
      const r = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, a.organizationId);
        if (e.status === "PUBLISHED") throw new Erro(409, ESCALA_PUBLICADA);
        const membros = new Map((await membrosDa(tx, e.id, a.organizationId)).map((m) => [m.profileId, m]));
        const doMes = new Set(diasDoMes(e.month).map(diaTexto));
        lote.forEach((c, i) => {
          const m = membros.get(c.pessoa);
          if (!m) throw new Recusa(`A pessoa da célula ${i + 1} não está nesta escala.`);
          if (!doMes.has(diaTexto(c.dia))) throw new Recusa(`O dia da célula ${i + 1} não é do mês da escala.`);
          if (antesDaAdmissao(m, c.dia)) throw new Recusa(`O dia da célula ${i + 1} é antes da admissão.`);
          if (foraDaEscala(m, c.dia)) throw new Recusa(`O dia da célula ${i + 1} é depois do desligamento.`);
        });
        const antes = await tx.scheduleAssignment.findMany({
          where: { scheduleId: e.id, OR: lote.map((c) => ({ profileId: c.pessoa, day: c.dia })) },
        });
        const doSnapshot = padraoCongelado(e.patternSnapshot);
        const turnoDe = (id: string) => (e5x2(doSnapshot) ? (doSnapshot as Padrao5x2).pessoas?.[id]?.turno ?? null : null);
        for (const [i, c] of lote.entries()) {
          const dados = { type: c.tipo, startTime: c.inicio, endTime: c.fim, note: c.observacao, manual: true, updatedById: a.userId };
          const atual = antes.find((x) => x.profileId === c.pessoa && x.day.getTime() === c.dia.getTime());
          const almoco = almocoDaCelula(c, atual ?? null, turnoDe(c.pessoa)?.almocoMinutos ?? null, i + 1);
          await tx.scheduleAssignment.upsert({
            where: { scheduleId_profileId_day: { scheduleId: e.id, profileId: c.pessoa, day: c.dia } },
            create: { scheduleId: e.id, profileId: c.pessoa, day: c.dia, ...dados, ...almoco },
            update: { ...dados, ...almoco },
          });
        }
        await tx.schedule.update({ where: { id: e.id }, data: { updatedById: a.userId } });
        return antes;
      });
      const saida = (c: { pessoa: string; dia: string; tipo: string; inicio: string | null; fim: string | null; almoco?: string | null; observacao: string | null }) => c;
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_CELLS_UPDATED",
        entityType: "Schedule",
        entityId: req.params.id,
        before: r.map((c) =>
          saida({ pessoa: c.profileId, dia: diaTexto(c.day), tipo: c.type, inicio: c.startTime, fim: c.endTime, almoco: c.breakStart, observacao: c.note }),
        ),
        after: lote.map((c) => saida({ pessoa: c.pessoa, dia: diaTexto(c.dia), tipo: c.tipo, inicio: c.inicio, fim: c.fim, ...(c.almoco === undefined ? {} : { almoco: c.almoco }), observacao: c.observacao })),
      });
      res.json({ celulas: lote.length });
    } catch (err) {
      fail(res, err);
    }
  }

  async excluirEscala(req: Request, res: Response) {
    try {
      const a = ator(req);
      const antes = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, a.organizationId);
        if (e.status === "PUBLISHED") throw new Erro(409, ESCALA_PUBLICADA);
        const pessoas = await tx.scheduleMember.count({ where: { scheduleId: e.id } });
        await tx.schedule.delete({ where: { id: e.id } });
        return { filial: e.establishmentId, setor: e.sectorId, mes: e.month, pessoas };
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_DELETED",
        entityType: "Schedule",
        entityId: req.params.id,
        before: antes,
      });
      res.json({ ok: true });
    } catch (err) {
      fail(res, err);
    }
  }

  // ------------------------------------------------------ publicar [F2-2]

  /**
   * Rascunho vira publicada (só leitura). Com `mural`, o aviso nasce pelo
   * mesmo código do mural, na mesma transação; o público é avisado depois do
   * commit. Publicar no mural exige escrever no mural, conferido antes de
   * tudo. [P1] [P4]
   */
  async publicar(req: Request, res: Response) {
    try {
      const a = ator(req);
      const { mural } = validarPublicacao(req.body);
      if (mural && !canWriteModule(a.permission, "mural")) {
        throw new Erro(403, "Seu papel não publica no mural. Publique sem o aviso no mural.");
      }
      const r = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, a.organizationId);
        if (e.status === "PUBLISHED") throw new Erro(409, "A escala já está publicada.");
        /* Publica o que o rascunho mostra: os dias antes da admissão saem. [5x2-3] */
        const membros = await membrosDa(tx, e.id, a.organizationId);
        for (const m of membros) {
          if (m.admitidoEm) await tx.scheduleAssignment.deleteMany({ where: { scheduleId: e.id, profileId: m.profileId, day: { lt: m.admitidoEm } } });
        }
        let aviso: Awaited<ReturnType<typeof criarAvisoNaTransacao>> | null = null;
        let novo: Parameters<typeof criarAvisoNaTransacao>[1] | null = null;
        if (mural) {
          const est = await tx.establishment.findFirst({
            where: { id: e.establishmentId, organizationId: a.organizationId, archivedAt: null },
            select: { id: true, name: true },
          });
          if (!est) throw new Recusa("A filial está arquivada: publique sem o aviso no mural.");
          const sec = e.sectorId
            ? await tx.sector.findFirst({ where: { id: e.sectorId, organizationId: a.organizationId }, select: { name: true } })
            : null;
          const celulas = await tx.scheduleAssignment.findMany({
            where: { scheduleId: e.id },
            select: { profileId: true, day: true, type: true, startTime: true, endTime: true },
          });
          novo = {
            organizationId: a.organizationId,
            userId: a.userId,
            kind: "NOTICE",
            title: tituloDoAviso(e.month, est.name, sec?.name ?? null),
            body: corpoDoAviso({
              mes: e.month,
              filial: est.name,
              setor: sec?.name ?? null,
              padrao: padraoCongelado(e.patternSnapshot).nome,
              pessoas: membros.map((m) => ({ profileId: m.profileId, nome: m.nome, admitidoEm: m.admitidoEm, desligadoEm: m.desligadoEm })),
              celulas: celulas.map((c) => ({ profileId: c.profileId, dia: c.day, tipo: c.type as TipoDeDia, inicio: c.startTime, fim: c.endTime })),
              turnos: turnosDoSnapshot(padraoCongelado(e.patternSnapshot)),
            }),
            happensAt: null,
            expiresAt: null,
            establishmentIds: [est.id],
          };
          aviso = await criarAvisoNaTransacao(tx, novo);
        }
        await tx.schedule.update({
          where: { id: e.id },
          data: { status: "PUBLISHED", publishedAt: new Date(), publishedById: a.userId, announcementId: aviso?.id ?? null, updatedById: a.userId },
        });
        return { aviso, novo };
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_PUBLISHED",
        entityType: "Schedule",
        entityId: req.params.id,
        after: { mural, aviso: r.aviso?.id ?? null },
      });
      const avisados = r.aviso && r.novo ? await depoisDeCriarAviso(r.aviso, r.novo) : 0;
      res.json({ situacao: "PUBLISHED", aviso: r.aviso?.id ?? null, avisados });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Publicada volta a rascunho: o aviso ativo sai do mural pelo mesmo código
   * do mural, com motivo fixo. Se o mural já o retirou, só desliga. [P1]
   */
  async voltarParaRascunho(req: Request, res: Response) {
    try {
      const a = ator(req);
      const r = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, a.organizationId);
        if (e.status !== "PUBLISHED") throw new Erro(409, "A escala já é um rascunho.");
        let retirado: Awaited<ReturnType<typeof retirarAvisoNaTransacao>> | null = null;
        if (e.announcementId) {
          const atual = await tx.announcement.findFirst({
            where: { id: e.announcementId, organizationId: a.organizationId },
            select: { id: true, withdrawnAt: true },
          });
          if (atual && !atual.withdrawnAt) retirado = await retirarAvisoNaTransacao(tx, atual.id, a.userId, MOTIVO_DA_RETIRADA);
        }
        await tx.schedule.update({
          where: { id: e.id },
          data: { status: "DRAFT", publishedAt: null, publishedById: null, announcementId: null, updatedById: a.userId },
        });
        return { aviso: e.announcementId, retirado };
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_UNPUBLISHED",
        entityType: "Schedule",
        entityId: req.params.id,
        before: { aviso: r.aviso },
        after: { aviso_retirado: r.retirado !== null },
      });
      if (r.retirado) await depoisDeRetirarAviso(r.retirado, a.organizationId, a.userId);
      res.json({ situacao: "DRAFT", aviso_retirado: r.retirado !== null });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Novo rascunho do mês pedido, com o padrão congelado e o "trabalha em
   * feriado" da origem. As pessoas passam pela validação da criação; as
   * células manuais não vêm. O ciclo continua sozinho: a posição é contada
   * desde 1970. [F2-2]
   */
  async duplicar(req: Request, res: Response) {
    try {
      const a = ator(req);
      const pedido = validarDuplicacao(req.body);
      const criada = await prisma.$transaction(async (tx) => {
        const origem = await travar(tx, req.params.id, a.organizationId);
        if (pedido.mes === origem.month) throw new Recusa("Escolha um mês diferente do da escala de origem.");
        const { est, sec } = await this.filialESetor(a.organizationId, origem.establishmentId, origem.sectorId);
        return this.criarComGrade(tx, a, {
          est,
          sec,
          mes: pedido.mes,
          patternId: origem.patternId,
          padrao: ((p) => (e5x2(p) ? ("5X2" as const) : (p as Padrao)))(padraoCongelado(origem.patternSnapshot)),
          pessoas: pedido.pessoas,
          trabalhaFeriado: origem.worksHolidays,
          coberturaMinima: pedido.coberturaMinima === undefined ? origem.minCoverage : pedido.coberturaMinima,
          copiadoDe: origem.id,
        });
      });
      await writeAudit(criada.auditoria);
      res.status(201).json({ escala: { id: criada.id } });
    } catch (err) {
      fail(res, err);
    }
  }
}

export default new FerramentaEscalaController();
