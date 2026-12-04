import { Prisma, TaxRegime } from "@prisma/client";
import { Request, Response } from "express";
import prisma from "../model/prisma";
import { writeAudit } from "../helper/audit";
import { zonedDate } from "../helper/business-days";
import { TABELA_VAZIA, temCaractereDeControle, validarAliquotas } from "../helper/tabela-de-aliquotas";
import type { AuthRequest } from "../types/auth";

/**
 * Tabelas de alíquotas da calculadora de custo (ferramentas de RH, fase 1A).
 * A conta roda na tela: nenhuma rota recebe nem devolve salário. A empresa é
 * sempre a do ator. [F1A]
 */
const REGIMES = Object.values(TaxRegime) as string[];

/** Hoje em São Paulo, à meia-noite UTC — como as datas sem hora. */
function hojeEmSaoPaulo(agora: Date): Date {
  const { year, month, day } = zonedDate(agora);
  return new Date(Date.UTC(year, month - 1, day));
}

function dia(raw: unknown): Date | null {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const [y, m, d] = raw.split("-").map(Number);
  const data = new Date(Date.UTC(y, m - 1, d));
  return data.getUTCFullYear() === y && data.getUTCMonth() === m - 1 && data.getUTCDate() === d ? data : null;
}

function nomeDaTabela(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const nome = raw.trim();
  return nome.length >= 1 && nome.length <= 120 && !temCaractereDeControle(nome) ? nome : null;
}

type Linha = { id: string; name: string; regime: TaxRegime; validFrom: Date; rates: Prisma.JsonValue; updatedAt: Date };

function saida(t: Linha, vigente: boolean) {
  return {
    id: t.id,
    nome: t.name,
    regime: t.regime,
    vale_desde: t.validFrom.toISOString().slice(0, 10),
    aliquotas: t.rates,
    vigente,
    atualizada_em: t.updatedAt,
  };
}

function fail(res: Response, err: unknown) {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    res.status(409).json({ message: "Já existe uma tabela deste regime valendo a partir deste dia." });
    return;
  }
  res.status(500).json({ message: "Erro interno." });
}

class FerramentaCustoController {
  /** As tabelas da empresa, com a vigente de cada regime marcada pelo servidor. */
  async listar(req: Request, res: Response) {
    try {
      const actor = (req as AuthRequest).actor!;
      const tabelas = await prisma.costRateTable.findMany({
        where: { organizationId: actor.organizationId },
        orderBy: [{ regime: "asc" }, { validFrom: "desc" }],
        select: { id: true, name: true, regime: true, validFrom: true, rates: true, updatedAt: true },
      });
      const hoje = hojeEmSaoPaulo(new Date());
      const vigentes = new Set<string>();
      for (const regime of REGIMES) {
        const v = tabelas.find((t) => t.regime === regime && t.validFrom.getTime() <= hoje.getTime());
        if (v) vigentes.add(v.id);
      }
      res.json({
        hoje: hoje.toISOString().slice(0, 10),
        regimes: REGIMES,
        tabela_vazia: TABELA_VAZIA,
        tabelas: tabelas.map((t) => saida(t, vigentes.has(t.id))),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  async criar(req: Request, res: Response) {
    try {
      const actor = (req as AuthRequest).actor!;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const nome = nomeDaTabela(body.nome);
      if (!nome) return void res.status(400).json({ message: "Informe o nome da tabela (até 120 caracteres, sem caractere de controle)." });
      if (typeof body.regime !== "string" || !REGIMES.includes(body.regime)) {
        return void res.status(400).json({ message: "Regime inválido: use SIMPLES, PRESUMIDO ou REAL." });
      }
      const valeDesde = dia(body.vale_desde);
      if (!valeDesde) return void res.status(400).json({ message: "Informe a data em que a tabela passa a valer (AAAA-MM-DD)." });
      const validas = validarAliquotas(body.aliquotas === undefined ? TABELA_VAZIA : body.aliquotas);
      if (!validas.ok) return void res.status(400).json({ message: validas.message });

      const criada = await prisma.costRateTable.create({
        data: {
          organizationId: actor.organizationId,
          name: nome,
          regime: body.regime as TaxRegime,
          validFrom: valeDesde,
          rates: validas.aliquotas as unknown as Prisma.InputJsonValue,
          createdById: actor.userId,
        },
      });
      await writeAudit({
        organizationId: actor.organizationId,
        actorId: actor.userId,
        action: "COST_TABLE_CREATED",
        entityType: "CostRateTable",
        entityId: criada.id,
        after: { nome, regime: criada.regime, vale_desde: body.vale_desde, aliquotas: validas.aliquotas },
      });
      res.status(201).json({ tabela: saida(criada, false) });
    } catch (err) {
      fail(res, err);
    }
  }

  async atualizar(req: Request, res: Response) {
    try {
      const actor = (req as AuthRequest).actor!;
      const atual = await prisma.costRateTable.findFirst({
        where: { id: req.params.id, organizationId: actor.organizationId },
      });
      if (!atual) return void res.status(404).json({ message: "Tabela não encontrada." });
      const body = (req.body ?? {}) as Record<string, unknown>;
      const data: Prisma.CostRateTableUpdateInput = { updatedById: actor.userId };
      if (body.nome !== undefined) {
        const nome = nomeDaTabela(body.nome);
        if (!nome) return void res.status(400).json({ message: "Informe o nome da tabela (até 120 caracteres, sem caractere de controle)." });
        data.name = nome;
      }
      if (body.vale_desde !== undefined) {
        const valeDesde = dia(body.vale_desde);
        if (!valeDesde) return void res.status(400).json({ message: "Informe a data em que a tabela passa a valer (AAAA-MM-DD)." });
        data.validFrom = valeDesde;
      }
      if (body.regime !== undefined) {
        return void res.status(400).json({ message: "O regime não muda: crie outra tabela." });
      }
      let novas: unknown = undefined;
      if (body.aliquotas !== undefined) {
        const validas = validarAliquotas(body.aliquotas);
        if (!validas.ok) return void res.status(400).json({ message: validas.message });
        novas = validas.aliquotas;
        data.rates = validas.aliquotas as unknown as Prisma.InputJsonValue;
      }
      const salva = await prisma.costRateTable.update({ where: { id: atual.id }, data });
      await writeAudit({
        organizationId: actor.organizationId,
        actorId: actor.userId,
        action: "COST_TABLE_UPDATED",
        entityType: "CostRateTable",
        entityId: atual.id,
        before: { nome: atual.name, vale_desde: atual.validFrom.toISOString().slice(0, 10), aliquotas: atual.rates },
        after: {
          nome: salva.name,
          vale_desde: salva.validFrom.toISOString().slice(0, 10),
          ...(novas !== undefined ? { aliquotas: novas } : { aliquotas: atual.rates }),
        },
      });
      res.json({ tabela: saida(salva, false) });
    } catch (err) {
      fail(res, err);
    }
  }

  async apagar(req: Request, res: Response) {
    try {
      const actor = (req as AuthRequest).actor!;
      const atual = await prisma.costRateTable.findFirst({
        where: { id: req.params.id, organizationId: actor.organizationId },
      });
      if (!atual) return void res.status(404).json({ message: "Tabela não encontrada." });
      await prisma.costRateTable.deleteMany({ where: { id: atual.id, organizationId: actor.organizationId } });
      await writeAudit({
        organizationId: actor.organizationId,
        actorId: actor.userId,
        action: "COST_TABLE_DELETED",
        entityType: "CostRateTable",
        entityId: atual.id,
        before: { nome: atual.name, regime: atual.regime, vale_desde: atual.validFrom.toISOString().slice(0, 10), aliquotas: atual.rates },
      });
      res.json({ ok: true });
    } catch (err) {
      fail(res, err);
    }
  }
}

export default new FerramentaCustoController();
