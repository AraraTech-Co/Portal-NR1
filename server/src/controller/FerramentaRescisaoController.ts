import { Prisma } from "@prisma/client";
import { Request, Response } from "express";
import prisma from "../model/prisma";
import { writeAudit } from "../helper/audit";
import { REGRAS_VAZIAS, validarRegrasDeRescisao } from "../helper/regras-de-rescisao";
import { dia, hojeEmSaoPaulo, nomeDaTabela } from "../helper/vigencia-de-tabela";
import type { AuthRequest } from "../types/auth";
import { responderErroInesperado } from "../helper/falha";

/**
 * Regras da simulação de rescisão (ferramentas de RH, fase 1A-2). A conta
 * roda na tela: nenhuma rota recebe nem devolve salário, saldo do FGTS ou
 * resultado. A empresa é sempre a do ator. [F1A-2]
 */
type Linha = { id: string; name: string; validFrom: Date; rules: Prisma.JsonValue; updatedAt: Date };

const NOME_INVALIDO = "Informe o nome das regras (até 120 caracteres, sem caractere de controle).";
const DATA_INVALIDA = "Informe a data em que as regras passam a valer (AAAA-MM-DD).";
const NAO_ENCONTRADA = "Regras não encontradas.";

function saida(t: Linha, vigente: boolean) {
  return {
    id: t.id,
    nome: t.name,
    vale_desde: t.validFrom.toISOString().slice(0, 10),
    regras: t.rules,
    vigente,
    atualizada_em: t.updatedAt,
  };
}

function fail(res: Response, err: unknown) {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    res.status(409).json({ message: "Já existem regras valendo a partir deste dia." });
    return;
  }
  responderErroInesperado(res, err);
}

class FerramentaRescisaoController {
  /** As regras da empresa, com a vigente marcada pelo servidor. */
  async listar(req: Request, res: Response) {
    try {
      const actor = (req as AuthRequest).actor!;
      const lista = await prisma.terminationRuleSet.findMany({
        where: { organizationId: actor.organizationId },
        orderBy: { validFrom: "desc" },
        select: { id: true, name: true, validFrom: true, rules: true, updatedAt: true },
      });
      const hoje = hojeEmSaoPaulo(new Date());
      const vigente = lista.find((t) => t.validFrom.getTime() <= hoje.getTime());
      res.json({
        hoje: hoje.toISOString().slice(0, 10),
        regras_vazias: REGRAS_VAZIAS,
        regras: lista.map((t) => saida(t, t.id === vigente?.id)),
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
      if (!nome) return void res.status(400).json({ message: NOME_INVALIDO });
      const valeDesde = dia(body.vale_desde);
      if (!valeDesde) return void res.status(400).json({ message: DATA_INVALIDA });
      const validas = validarRegrasDeRescisao(body.regras === undefined ? REGRAS_VAZIAS : body.regras);
      if (!validas.ok) return void res.status(400).json({ message: validas.message });

      const criada = await prisma.terminationRuleSet.create({
        data: {
          organizationId: actor.organizationId,
          name: nome,
          validFrom: valeDesde,
          rules: validas.regras as unknown as Prisma.InputJsonValue,
          createdById: actor.userId,
        },
      });
      await writeAudit({
        organizationId: actor.organizationId,
        actorId: actor.userId,
        action: "TERMINATION_RULES_CREATED",
        entityType: "TerminationRuleSet",
        entityId: criada.id,
        after: { nome, vale_desde: body.vale_desde, regras: validas.regras },
      });
      res.status(201).json({ regras: saida(criada, false) });
    } catch (err) {
      fail(res, err);
    }
  }

  async atualizar(req: Request, res: Response) {
    try {
      const actor = (req as AuthRequest).actor!;
      const atual = await prisma.terminationRuleSet.findFirst({
        where: { id: req.params.id, organizationId: actor.organizationId },
      });
      if (!atual) return void res.status(404).json({ message: NAO_ENCONTRADA });
      const body = (req.body ?? {}) as Record<string, unknown>;
      const data: Prisma.TerminationRuleSetUpdateInput = { updatedById: actor.userId };
      if (body.nome !== undefined) {
        const nome = nomeDaTabela(body.nome);
        if (!nome) return void res.status(400).json({ message: NOME_INVALIDO });
        data.name = nome;
      }
      if (body.vale_desde !== undefined) {
        const valeDesde = dia(body.vale_desde);
        if (!valeDesde) return void res.status(400).json({ message: DATA_INVALIDA });
        data.validFrom = valeDesde;
      }
      let novas: unknown = undefined;
      if (body.regras !== undefined) {
        const validas = validarRegrasDeRescisao(body.regras);
        if (!validas.ok) return void res.status(400).json({ message: validas.message });
        novas = validas.regras;
        data.rules = validas.regras as unknown as Prisma.InputJsonValue;
      }
      const salva = await prisma.terminationRuleSet.update({ where: { id: atual.id }, data });
      await writeAudit({
        organizationId: actor.organizationId,
        actorId: actor.userId,
        action: "TERMINATION_RULES_UPDATED",
        entityType: "TerminationRuleSet",
        entityId: atual.id,
        before: { nome: atual.name, vale_desde: atual.validFrom.toISOString().slice(0, 10), regras: atual.rules },
        after: {
          nome: salva.name,
          vale_desde: salva.validFrom.toISOString().slice(0, 10),
          regras: novas !== undefined ? novas : atual.rules,
        },
      });
      res.json({ regras: saida(salva, false) });
    } catch (err) {
      fail(res, err);
    }
  }

  async apagar(req: Request, res: Response) {
    try {
      const actor = (req as AuthRequest).actor!;
      const atual = await prisma.terminationRuleSet.findFirst({
        where: { id: req.params.id, organizationId: actor.organizationId },
      });
      if (!atual) return void res.status(404).json({ message: NAO_ENCONTRADA });
      await prisma.terminationRuleSet.deleteMany({ where: { id: atual.id, organizationId: actor.organizationId } });
      await writeAudit({
        organizationId: actor.organizationId,
        actorId: actor.userId,
        action: "TERMINATION_RULES_DELETED",
        entityType: "TerminationRuleSet",
        entityId: atual.id,
        before: { nome: atual.name, vale_desde: atual.validFrom.toISOString().slice(0, 10), regras: atual.rules },
      });
      res.json({ ok: true });
    } catch (err) {
      fail(res, err);
    }
  }
}

export default new FerramentaRescisaoController();
