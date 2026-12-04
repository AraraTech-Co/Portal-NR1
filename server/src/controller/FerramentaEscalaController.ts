import { Prisma, type LeaveKind } from "@prisma/client";
import { Request, Response } from "express";
import prisma from "../model/prisma";
import { writeAudit } from "../helper/audit";
import { Recusa, diaDoDesligamento } from "../helper/checklist-de-desligamento";
import { holidayCalendarFor } from "../helper/ethics-deadline";
import {
  NOME_DAS_REGRAS,
  PADROES_INICIAIS,
  avaliarGrade,
  chaveDaCelula,
  defasagens,
  diaTexto,
  diasDoMes,
  feriadosDoMes,
  foraDaEscala,
  gerarGrade,
  lerMes,
  tamanhoDoCiclo,
  validarCelulas,
  validarPadrao,
  validarPedidoDeEscala,
  validarRegras,
  type Afastamento,
  type Padrao,
  type PessoaDaGrade,
  type Regras,
  type TipoDeDia,
} from "../helper/escala";
import type { AuthRequest } from "../types/auth";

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

const ROTULO_DO_AFASTAMENTO: Record<LeaveKind, string> = { VACATION: "Férias", LEAVE: "Afastamento", DAY_OFF: "Folga" };
const AFASTAMENTO_NAO_ENCONTRADO = "afastamento não encontrado";

function fail(res: Response, err: unknown) {
  if (err instanceof Erro) return void res.status(err.status).json({ message: err.message });
  if (err instanceof Recusa) return void res.status(400).json({ message: err.message });
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    return void res.status(409).json({ message: "Já existe uma escala desta filial, setor e mês." });
  }
  res.status(500).json({ message: "Erro interno." });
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
async function afastamentosAprovados(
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
  return fichas.flatMap((f) =>
    pedidos
      .filter((p) => p.userId === f.userId)
      .map((p) => ({ profileId: f.id, inicio: diaDoDesligamento(p.startDate), fim: diaDoDesligamento(p.endDate), tipo: p.kind })),
  );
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

/** Os membros da escala com o dia do desligamento atual da ficha. [E4] */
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
          dismissedAt: true,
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
    defasagem: m.cycleOffset,
    desligadoEm: m.profile.dismissedAt ? diaDoDesligamento(m.profile.dismissedAt) : null,
  }));
}

const padraoCongelado = (snapshot: Prisma.JsonValue): Padrao => snapshot as unknown as Padrao;

class FerramentaEscalaController {
  // ---------------------------------------------------------------- padrões

  async listarPadroes(req: Request, res: Response) {
    try {
      const a = ator(req);
      const padroes = await prisma.shiftPattern.findMany({ where: { organizationId: a.organizationId }, orderBy: { createdAt: "asc" } });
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

  /** Os quatro formatos iniciais, sem horas. */
  async criarPadroesIniciais(req: Request, res: Response) {
    try {
      const a = ator(req);
      const criados = await prisma.$transaction(
        PADROES_INICIAIS.map((p) =>
          prisma.shiftPattern.create({
            data: {
              organizationId: a.organizationId,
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
      select: { id: true, userId: true, user: { select: { name: true } }, jobRole: { select: { name: true } } },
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
      const modelo = await prisma.shiftPattern.findFirst({ where: { id: pedido.padrao, organizationId: a.organizationId } });
      if (!modelo) throw new Erro(404, PADRAO_NAO_ENCONTRADO);
      if (!modelo.active) throw new Recusa("Este padrão está desativado.");
      const padrao = padraoDoBanco(modelo);
      const offs = defasagens(pedido.pessoas, tamanhoDoCiclo(padrao));

      const candidatos = new Map((await this.candidatos(a.organizationId, est.id, sec?.id ?? null)).map((c) => [c.id, c]));
      const fora = pedido.pessoas.find((p) => !candidatos.has(p.id));
      if (fora) throw new Recusa("Há pessoa fora da filial ou do setor, desligada ou de outra empresa.");
      const fichas = pedido.pessoas.map((p) => candidatos.get(p.id)!);

      const calendario = await holidayCalendarFor(a.organizationId, est.id);
      const afastamentos = await afastamentosAprovados(prisma, a.organizationId, pedido.mes, fichas);
      const pessoas: PessoaDaGrade[] = fichas.map((f, i) => ({ profileId: f.id, defasagem: offs[i], desligadoEm: null }));
      const celulas = gerarGrade({
        mes: pedido.mes,
        padrao,
        pessoas,
        calendario,
        afastamentos: afastamentos as Afastamento[],
        trabalhaFeriado: pedido.trabalhaFeriado,
      });

      const criada = await prisma.$transaction(async (tx) => {
        const escala = await tx.schedule.create({
          data: {
            organizationId: a.organizationId,
            establishmentId: est.id,
            sectorId: sec?.id ?? null,
            month: pedido.mes,
            patternId: modelo.id,
            patternSnapshot: padrao as unknown as Prisma.InputJsonValue,
            worksHolidays: pedido.trabalhaFeriado,
            minCoverage: pedido.coberturaMinima,
            slot: `${est.id}:${sec?.id ?? "*"}:${pedido.mes}`,
            createdById: a.userId,
          },
        });
        await tx.scheduleMember.createMany({
          data: pessoas.map((p, i) => ({ scheduleId: escala.id, profileId: p.profileId, order: i, cycleOffset: p.defasagem })),
        });
        await tx.scheduleAssignment.createMany({
          data: celulas.map((c) => ({ scheduleId: escala.id, profileId: c.profileId, day: c.dia, type: c.tipo, updatedById: a.userId })),
        });
        return escala;
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_CREATED",
        entityType: "Schedule",
        entityId: criada.id,
        after: {
          filial: est.id,
          setor: sec?.id ?? null,
          mes: pedido.mes,
          padrao: padrao,
          pessoas: pessoas.map((p) => ({ id: p.profileId, defasagem: p.defasagem })),
          trabalha_feriado: pedido.trabalhaFeriado,
          cobertura_minima: pedido.coberturaMinima,
        },
      });
      res.status(201).json({ escala: { id: criada.id } });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Grade, resumo e alertas, calculados na leitura. O tipo do afastamento é lido do pedido agora. [E3] */
  async verEscala(req: Request, res: Response) {
    try {
      const a = ator(req);
      const e = await prisma.schedule.findFirst({
        where: { id: req.params.id, organizationId: a.organizationId },
        include: {
          establishment: { select: { id: true, name: true } },
          sector: { select: { id: true, name: true } },
        },
      });
      if (!e) throw new Erro(404, ESCALA_NAO_ENCONTRADA);
      const padrao = padraoCongelado(e.patternSnapshot);
      const membros = await membrosDa(prisma, e.id, a.organizationId);
      const celulas = await prisma.scheduleAssignment.findMany({
        where: { scheduleId: e.id },
        orderBy: [{ day: "asc" }],
      });
      const [calendario, regras, afastamentos, outras] = await Promise.all([
        holidayCalendarFor(a.organizationId, e.establishmentId),
        regrasDa(a.organizationId),
        afastamentosAprovados(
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
      ]);
      const nomeDaEscala = (s: { establishment: { name: string }; sector: { name: string } | null }) =>
        s.sector ? `${s.establishment.name} — ${s.sector.name}` : s.establishment.name;
      const pessoas = membros.map((m) => ({
        ...m,
        outrasEscalas: outras.filter((o) => o.profileId === m.profileId).map((o) => nomeDaEscala(o.schedule)),
      }));
      const avaliacao = avaliarGrade({
        mes: e.month,
        pessoas,
        celulas: celulas.map((c) => ({ profileId: c.profileId, dia: c.day, tipo: c.type as TipoDeDia, inicio: c.startTime, fim: c.endTime })),
        minutosDoPadrao: padrao.minutosPorDia,
        regras,
        coberturaMinima: e.minCoverage,
      });
      const feriados = feriadosDoMes(e.month, calendario);
      const tipoDoAfastamento = (profileId: string, dia: Date) => {
        const t = dia.getTime();
        const achado = afastamentos.find((x) => x.profileId === profileId && x.inicio.getTime() <= t && t <= x.fim.getTime());
        return achado ? ROTULO_DO_AFASTAMENTO[achado.tipo] : AFASTAMENTO_NAO_ENCONTRADO;
      };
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
              observacao: c.note,
              manual: c.manual,
              ...(c.type === "LEAVE" ? { afastamento: tipoDoAfastamento(c.profileId, c.day) } : {}),
            })),
          regras: regrasParaSaida(regras),
          ...avaliacao,
        },
      });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Refaz as células não manuais com o padrão congelado, os feriados e os
   * afastamentos de agora. Os dias depois do desligamento saem, inclusive os
   * manuais. [E4]
   */
  async gerarDeNovo(req: Request, res: Response) {
    try {
      const a = ator(req);
      const r = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, a.organizationId);
        const membros = await membrosDa(tx, e.id, a.organizationId);
        const existentes = await tx.scheduleAssignment.findMany({
          where: { scheduleId: e.id },
          select: { id: true, profileId: true, day: true, manual: true },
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
        const celulas = gerarGrade({
          mes: e.month,
          padrao: padraoCongelado(e.patternSnapshot),
          pessoas: membros,
          calendario,
          afastamentos: afastamentos as Afastamento[],
          trabalhaFeriado: e.worksHolidays,
          manuais: new Set(manuais.map((c) => chaveDaCelula(c.profileId, c.day))),
        });
        await tx.scheduleAssignment.deleteMany({ where: { scheduleId: e.id, OR: [{ manual: false }, { id: { in: foraIds } }] } });
        await tx.scheduleAssignment.createMany({
          data: celulas.map((c) => ({ scheduleId: e.id, profileId: c.profileId, day: c.dia, type: c.tipo, updatedById: a.userId })),
        });
        await tx.schedule.update({ where: { id: e.id }, data: { updatedById: a.userId } });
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
        const membros = new Map((await membrosDa(tx, e.id, a.organizationId)).map((m) => [m.profileId, m]));
        const doMes = new Set(diasDoMes(e.month).map(diaTexto));
        lote.forEach((c, i) => {
          const m = membros.get(c.pessoa);
          if (!m) throw new Recusa(`A pessoa da célula ${i + 1} não está nesta escala.`);
          if (!doMes.has(diaTexto(c.dia))) throw new Recusa(`O dia da célula ${i + 1} não é do mês da escala.`);
          if (foraDaEscala(m, c.dia)) throw new Recusa(`O dia da célula ${i + 1} é depois do desligamento.`);
        });
        const antes = await tx.scheduleAssignment.findMany({
          where: { scheduleId: e.id, OR: lote.map((c) => ({ profileId: c.pessoa, day: c.dia })) },
        });
        for (const c of lote) {
          const dados = { type: c.tipo, startTime: c.inicio, endTime: c.fim, note: c.observacao, manual: true, updatedById: a.userId };
          await tx.scheduleAssignment.upsert({
            where: { scheduleId_profileId_day: { scheduleId: e.id, profileId: c.pessoa, day: c.dia } },
            create: { scheduleId: e.id, profileId: c.pessoa, day: c.dia, ...dados },
            update: dados,
          });
        }
        await tx.schedule.update({ where: { id: e.id }, data: { updatedById: a.userId } });
        return antes;
      });
      const saida = (c: { pessoa: string; dia: string; tipo: string; inicio: string | null; fim: string | null; observacao: string | null }) => c;
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_CELLS_UPDATED",
        entityType: "Schedule",
        entityId: req.params.id,
        before: r.map((c) =>
          saida({ pessoa: c.profileId, dia: diaTexto(c.day), tipo: c.type, inicio: c.startTime, fim: c.endTime, observacao: c.note }),
        ),
        after: lote.map((c) => saida({ pessoa: c.pessoa, dia: diaTexto(c.dia), tipo: c.tipo, inicio: c.inicio, fim: c.fim, observacao: c.observacao })),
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
}

export default new FerramentaEscalaController();
