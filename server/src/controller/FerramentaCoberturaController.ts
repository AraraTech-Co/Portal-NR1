import { Prisma } from "@prisma/client";
import { Request, Response } from "express";
import prisma from "../model/prisma";
import { writeAudit } from "../helper/audit";
import { chaveDoCargo } from "../helper/chave-do-cargo";
import { Recusa, diaDoDesligamento } from "../helper/checklist-de-desligamento";
import { holidayCalendarFor } from "../helper/ethics-deadline";
import { diaTexto, diasDoMes, feriadosDoMes, lerDia, type TipoDeDia } from "../helper/escala";
import { CHAVES_DA_FAIXA, MAX_FAIXAS, MAX_FUNCOES, validarFaixa, validarMinimos } from "../helper/escala-5x2";
import { cobertura, horariosSemFaixa, type FaixaDaLoja } from "../helper/escala-cobertura";
import { afastamentosAprovados } from "./FerramentaEscalaController";
import { Erro, ator, fail, filialDa } from "./FerramentaEscala5x2Controller";

/**
 * Cobertura da loja (fatia 5x2-3A): as faixas de horário, o mínimo de cada
 * função em cada faixa e a conta da cobertura do mês, com o responsável
 * autorizado da loja. A empresa é sempre a
 * do ator. Função, ficha e afastamento são só lidos. A conta é feita na
 * leitura, com os mínimos de agora, e nada dela é gravado. [5x2-3]
 */

const FAIXA_NAO_ENCONTRADA = "Faixa não encontrada.";
const NOME_REPETIDO = "Já existe uma faixa ativa com este nome nesta loja.";

type FaixaDoBanco = Prisma.CoverageBandGetPayload<object>;
const faixaParaSaida = (f: FaixaDoBanco) => ({
  id: f.id,
  filial: f.establishmentId,
  nome: f.name,
  inicio: f.start,
  fim: f.end,
  dias_da_semana: f.weekDays,
  ativa: f.active,
});

/** Antes de ativar: nome livre entre as ativas da loja e o limite de faixas. */
async function conferirAtiva(establishmentId: string, nome: string, menos?: string) {
  const outras = await prisma.coverageBand.findMany({
    where: { establishmentId, active: true, ...(menos ? { id: { not: menos } } : {}) },
    select: { name: true },
  });
  if (outras.some((o) => o.name.toLowerCase() === nome.toLowerCase())) throw new Erro(409, NOME_REPETIDO);
  if (outras.length >= MAX_FAIXAS) throw new Recusa(`Até ${MAX_FAIXAS} faixas ativas por loja.`);
}

/** Os nomes de função ativa que aparecem mais de uma vez na loja, pela chave do cargo. */
function repetidas(funcoes: { name: string }[]): string[] {
  const porChave = new Map<string, string[]>();
  for (const f of funcoes) porChave.set(chaveDoCargo(f.name), [...(porChave.get(chaveDoCargo(f.name)) ?? []), f.name]);
  return [...porChave.values()].filter((n) => n.length > 1).map((n) => n[0]);
}

const FUNCAO = { id: true, name: true, archivedAt: true, sector: { select: { name: true, archivedAt: true, establishmentId: true } } } as const;
const arquivada = (f: { archivedAt: Date | null; sector: { archivedAt: Date | null } }) => f.archivedAt !== null || f.sector.archivedAt !== null;

class FerramentaCoberturaController {
  // --------------------------------------------------------------- cadastro

  /** As faixas, as funções e os mínimos da loja. A função arquivada só aparece se ainda tem mínimo. */
  async ler(req: Request, res: Response) {
    try {
      const a = ator(req);
      const filial = await filialDa(a.organizationId, req.query.filial);
      const faixas = await prisma.coverageBand.findMany({
        where: { organizationId: a.organizationId, establishmentId: filial },
        orderBy: [{ active: "desc" }, { start: "asc" }, { name: "asc" }],
        include: { minimos: { select: { jobRoleId: true, minimum: true, jobRole: { select: FUNCAO } } } },
      });
      const ativas = await prisma.jobRole.findMany({
        where: { organizationId: a.organizationId, archivedAt: null, sector: { establishmentId: filial, archivedAt: null } },
        select: FUNCAO,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: MAX_FUNCOES,
      });
      const conhecidas = new Set(ativas.map((f) => f.id));
      const arquivadas = new Map(faixas.flatMap((f) => f.minimos.filter((m) => !conhecidas.has(m.jobRoleId)).map((m) => [m.jobRoleId, m.jobRole])));
      res.json({
        faixas: faixas.map(faixaParaSaida),
        funcoes: [...ativas, ...arquivadas.values()].map((f) => ({ id: f.id, nome: f.name, setor: f.sector.name, arquivada: arquivada(f) })),
        minimos: faixas.flatMap((f) => f.minimos.map((m) => ({ faixa: f.id, funcao: m.jobRoleId, minimo: m.minimum }))),
        repetidas: repetidas(ativas),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  async criarFaixa(req: Request, res: Response) {
    try {
      const a = ator(req);
      const b = req.body;
      if (typeof b !== "object" || b === null || Array.isArray(b)) throw new Recusa("Corpo inválido.");
      const { filial: f, ...resto } = b as Record<string, unknown>;
      const filial = await filialDa(a.organizationId, f);
      const v = validarFaixa(resto);
      if (v.ativa) await conferirAtiva(filial, v.nome);
      const criada = await prisma.coverageBand.create({
        data: {
          organizationId: a.organizationId,
          establishmentId: filial,
          name: v.nome,
          start: v.inicio,
          end: v.fim,
          weekDays: v.diasDaSemana,
          active: v.ativa,
          createdById: a.userId,
        },
      });
      const saida = faixaParaSaida(criada);
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "COVERAGE_BAND_CREATED",
        entityType: "CoverageBand",
        entityId: criada.id,
        after: saida,
      });
      res.status(201).json({ faixa: saida });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Junta a atual com o que mudou e valida a faixa inteira. A loja não muda. */
  async atualizarFaixa(req: Request, res: Response) {
    try {
      const a = ator(req);
      const b = req.body;
      if (typeof b !== "object" || b === null || Array.isArray(b)) throw new Recusa("Corpo inválido.");
      const estranha = Object.keys(b).find((k) => !(CHAVES_DA_FAIXA as readonly string[]).includes(k));
      if (estranha !== undefined) throw new Recusa(`Campo desconhecido: ${estranha}.`);
      const atual = await prisma.coverageBand.findFirst({ where: { id: req.params.id, organizationId: a.organizationId } });
      if (!atual) throw new Erro(404, FAIXA_NAO_ENCONTRADA);
      const v = validarFaixa({ nome: atual.name, inicio: atual.start, fim: atual.end, dias_da_semana: atual.weekDays, ativa: atual.active, ...b });
      if (v.ativa) await conferirAtiva(atual.establishmentId, v.nome, atual.id);
      const salva = await prisma.coverageBand.update({
        where: { id: atual.id },
        data: { name: v.nome, start: v.inicio, end: v.fim, weekDays: v.diasDaSemana, active: v.ativa, updatedById: a.userId },
      });
      const depois = faixaParaSaida(salva);
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "COVERAGE_BAND_UPDATED",
        entityType: "CoverageBand",
        entityId: salva.id,
        before: faixaParaSaida(atual),
        after: depois,
      });
      res.json({ faixa: depois });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Grava só os mínimos enviados, tudo ou nada; vazio apaga. O que a tela não
   * mandou fica como está, então duas pessoas editando funções diferentes não
   * se apagam.
   */
  async gravarMinimos(req: Request, res: Response) {
    try {
      const a = ator(req);
      const v = validarMinimos(req.body);
      const filial = await filialDa(a.organizationId, v.filial);
      const idsDeFaixa = [...new Set(v.minimos.map((m) => m.faixa))];
      const idsDeFuncao = [...new Set(v.minimos.map((m) => m.funcao))];
      const faixas = await prisma.coverageBand.count({ where: { id: { in: idsDeFaixa }, organizationId: a.organizationId, establishmentId: filial } });
      if (faixas !== idsDeFaixa.length) throw new Erro(404, FAIXA_NAO_ENCONTRADA);
      const funcoes = new Map(
        (await prisma.jobRole.findMany({ where: { id: { in: idsDeFuncao }, organizationId: a.organizationId }, select: FUNCAO })).map((f) => [f.id, f]),
      );
      if (funcoes.size !== idsDeFuncao.length) throw new Erro(404, "Função não encontrada.");
      for (const m of v.minimos) {
        const f = funcoes.get(m.funcao)!;
        if (f.sector.establishmentId !== filial) throw new Recusa(`A função ${f.name} é de outra filial.`);
        if (m.minimo !== null && arquivada(f)) throw new Recusa(`A função ${f.name} está arquivada: só dá para apagar o mínimo.`);
      }
      const chaves = v.minimos.map((m) => ({ bandId: m.faixa, jobRoleId: m.funcao }));
      const antes = await prisma.$transaction(async (tx) => {
        const atuais = await tx.coverageMinimum.findMany({ where: { OR: chaves }, select: { bandId: true, jobRoleId: true, minimum: true } });
        for (const m of v.minimos) {
          const chave = { bandId: m.faixa, jobRoleId: m.funcao };
          if (m.minimo === null) await tx.coverageMinimum.deleteMany({ where: chave });
          else {
            await tx.coverageMinimum.upsert({
              where: { bandId_jobRoleId: chave },
              create: { ...chave, minimum: m.minimo, createdById: a.userId },
              update: { minimum: m.minimo, updatedById: a.userId },
            });
          }
        }
        return atuais;
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "COVERAGE_MINIMUMS_UPDATED",
        entityType: "CoverageMinimum",
        entityId: filial,
        before: antes.map((m) => ({ faixa: m.bandId, funcao: m.jobRoleId, minimo: m.minimum })),
        after: v.minimos,
      });
      res.json({ minimos: v.minimos.length });
    } catch (err) {
      fail(res, err);
    }
  }

  // ------------------------------------------------------------------ conta

  /**
   * A cobertura do mês na loja da escala, somando todas as escalas da loja
   * naquele mês. Sem `dia`, um resumo por dia em falta; com `dia`, os trechos
   * daquele dia. O feriado em que ninguém trabalha não é conferido.
   */
  async daEscala(req: Request, res: Response) {
    try {
      const a = ator(req);
      const e = await prisma.schedule.findFirst({
        where: { id: req.params.id, organizationId: a.organizationId },
        select: { month: true, establishment: { select: { id: true, name: true } } },
      });
      if (!e) throw new Erro(404, "Escala não encontrada.");
      const dias = diasDoMes(e.month);
      const pedido = req.query.dia === undefined ? null : lerDia(req.query.dia);
      if (req.query.dia !== undefined && (!pedido || !dias.some((d) => d.getTime() === pedido.getTime()))) throw new Recusa("Dia inválido: use um dia do mês da escala.");

      const filial = e.establishment.id;
      const daLoja = { organizationId: a.organizationId, establishmentId: filial };
      const [bandas, escalas, celulas, calendario, ativas] = await Promise.all([
        prisma.coverageBand.findMany({
          where: { ...daLoja, active: true },
          orderBy: [{ start: "asc" }, { name: "asc" }],
          include: { minimos: { select: { minimum: true, jobRoleId: true, jobRole: { select: FUNCAO } }, orderBy: { jobRole: { name: "asc" } } } },
        }),
        prisma.schedule.findMany({
          where: { ...daLoja, month: e.month },
          orderBy: { createdAt: "asc" },
          select: { id: true, status: true, sector: { select: { name: true } }, members: { select: { profileId: true } } },
        }),
        // A véspera do mês entra pelo turno que vira a meia-noite.
        prisma.scheduleAssignment.findMany({
          where: { day: { gte: new Date(dias[0].getTime() - 86_400_000), lte: dias[dias.length - 1] }, member: { schedule: daLoja } },
          select: { profileId: true, day: true, type: true, startTime: true, endTime: true, breakMinutes: true, breakStart: true },
        }),
        holidayCalendarFor(a.organizationId, filial),
        prisma.jobRole.findMany({
          where: { organizationId: a.organizationId, archivedAt: null, sector: { establishmentId: filial, archivedAt: null } },
          select: { id: true, name: true },
          take: MAX_FUNCOES,
        }),
      ]);
      const doMes = new Set(escalas.flatMap((s) => s.members.map((m) => m.profileId)));
      const fichas = await prisma.employeeProfile.findMany({
        where: { organizationId: a.organizationId, id: { in: [...new Set([...doMes, ...celulas.map((c) => c.profileId)])] } },
        select: { id: true, userId: true, jobRoleId: true, admittedAt: true, dismissedAt: true, user: { select: { name: true } }, fichaDeEscala: { select: { leadsStoreId: true } } },
      });
      const ausencias = await afastamentosAprovados(prisma, a.organizationId, e.month, fichas);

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
        celulas: celulas.map((c) => ({
          profileId: c.profileId,
          dia: c.day,
          tipo: c.type as TipoDeDia,
          inicio: c.startTime,
          fim: c.endTime,
          intervalo: c.breakMinutes,
          almoco: c.breakStart,
        })),
        ausencias,
      });
      const feriados = feriadosDoMes(e.month, calendario);
      const fechado = (d: Date) => feriados.has(diaTexto(d)) && !conta.alguemTrabalha(d);
      const rotulo = (id: string) => ({ funcao: funcaoDe.get(id)!.name, setor: funcaoDe.get(id)!.sector.name });
      /* Na função que ninguém ocupa no mês, a falta seria o mês inteiro: ela sai da lista de dias e vai num aviso só. */
      const pend = conta.pendencias(dias);
      const semNinguem = new Set(pend.semNinguem);
      const trechos = (d: Date) => (fechado(d) ? [] : conta.trechosDoDia(d).filter((t) => !semNinguem.has(t.funcao)));

      /* Sem autorizado nas escalas, a falta também seria o mês inteiro: um aviso só. [5x2-3B] */
      const semResponsavel = (d: Date) => (fechado(d) || !pend.temAutorizado ? [] : conta.semResponsavel(d));

      if (pedido) {
        return void res.json({
          dia: diaTexto(pedido),
          sem_responsavel: semResponsavel(pedido).map((t) => ({ inicio: t.inicio, fim: t.fim, no_almoco: t.noAlmoco })),
          trechos: trechos(pedido).map((t) => ({
            faixa: t.faixa,
            ...rotulo(t.funcao),
            inicio: t.inicio,
            fim: t.fim,
            minimo: t.minimo,
            disponiveis: t.disponiveis,
            faltam: t.faltam,
            no_almoco: t.noAlmoco,
          })),
        });
      }
      const marcados = pend.temAutorizado
        ? 1
        : await prisma.scheduleProfile.count({
            where: { organizationId: a.organizationId, leadsStoreId: filial, profile: { establishmentId: filial, dismissedAt: null } },
          });
      const abertos = dias.filter((d) => conta.alguemTrabalha(d));
      const nome = new Map(fichas.map((f) => [f.id, f.user.name]));
      const nomes = (ids: string[]) => ids.map((id) => nome.get(id)!).sort((x, y) => x.localeCompare(y, "pt-BR"));
      const chavesComMinimo = new Set(faixas.flatMap((f) => f.minimos.map((m) => chaveDoCargo(funcaoDe.get(m.funcao)!.name))));
      res.json({
        cobertura: {
          filial: e.establishment,
          mes: e.month,
          tem_faixas: faixas.length > 0,
          tem_minimos: faixas.some((f) => f.minimos.length > 0),
          escalas: escalas.map((s) => ({ id: s.id, setor: s.sector?.name ?? null, situacao: s.status })),
          dias: dias
            .map((d) => ({ d, t: trechos(d) }))
            .filter((x) => x.t.length > 0)
            .map((x) => ({ dia: diaTexto(x.d), trechos: x.t.length, maior_falta: Math.max(...x.t.map((t) => t.faltam)), funcoes: [...new Set(x.t.map((t) => rotulo(t.funcao).funcao))] })),
          // CONFERIDO, FORA_DA_ESCALA (há autorizado na loja, mas não nas escalas do mês) ou NINGUEM_MARCADO.
          responsavel: pend.temAutorizado ? "CONFERIDO" : marcados > 0 ? "FORA_DA_ESCALA" : "NINGUEM_MARCADO",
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
      });
    } catch (err) {
      fail(res, err);
    }
  }
}

export default new FerramentaCoberturaController();
