import { Prisma } from "@prisma/client";
import { Request, Response } from "express";
import prisma from "../model/prisma";
import { writeAudit } from "../helper/audit";
import { Recusa } from "../helper/checklist-de-desligamento";
import { diaTexto, diasDoMes, lerDia } from "../helper/escala";
import { CHAVES_DA_FAIXA, MAX_FAIXAS, MAX_FUNCOES, validarFaixa, validarMinimos } from "../helper/escala-5x2";
import { FUNCAO, arquivada, coberturaDaLoja, repetidas } from "../helper/escala-dados";
import { alcanceDe, escalasDoAlcance } from "../helper/escala-papeis";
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
      const alcance = await alcanceDe(req);
      const e = await prisma.schedule.findFirst({
        where: { AND: [{ id: req.params.id }, escalasDoAlcance(alcance)] },
        select: { month: true, establishment: { select: { id: true, name: true } } },
      });
      if (!e) throw new Erro(404, "Escala não encontrada.");
      const dias = diasDoMes(e.month);
      const pedido = req.query.dia === undefined ? null : lerDia(req.query.dia);
      if (req.query.dia !== undefined && (!pedido || !dias.some((d) => d.getTime() === pedido.getTime()))) throw new Recusa("Dia inválido: use um dia do mês da escala.");

      const loja = await coberturaDaLoja(prisma, { organizationId: alcance.organizationId, filial: e.establishment, mes: e.month });
      if (pedido) {
        return void res.json({
          dia: diaTexto(pedido),
          sem_responsavel: loja.semResponsavel(pedido).map((t) => ({ inicio: t.inicio, fim: t.fim, no_almoco: t.noAlmoco })),
          trechos: loja.trechos(pedido).map((t) => ({
            faixa: t.faixa,
            ...loja.rotulo(t.funcao),
            inicio: t.inicio,
            fim: t.fim,
            minimo: t.minimo,
            disponiveis: t.disponiveis,
            faltam: t.faltam,
            no_almoco: t.noAlmoco,
          })),
        });
      }
      res.json({ cobertura: loja.resumo });
    } catch (err) {
      fail(res, err);
    }
  }
}

export default new FerramentaCoberturaController();
