import { Request, Response } from "express";
import prisma from "../model/prisma";
import { writeAudit } from "../helper/audit";
import { MODULOS_DE_PLANO } from "../helper/modulo-de-plano";
import type { AuthRequest } from "../types/auth";

/**
 * Liga e desliga os módulos de plano (ferramentas de RH) da empresa ativa.
 * Só o Master — é venda (decisão do Léo, 04/12/2026). A empresa é sempre a
 * ativa de quem pede, nunca uma vinda do corpo. [F0]
 */
function soMaster(req: Request, res: Response): AuthRequest["actor"] | null {
  const actor = (req as AuthRequest).actor;
  if (!actor?.isMaster) {
    res.status(403).json({ message: "Só o Master liga ou desliga módulos contratados." });
    return null;
  }
  return actor;
}

class ModulosDePlanoController {
  async listar(req: Request, res: Response) {
    const actor = soMaster(req, res);
    if (!actor) return;
    try {
      const linhas = await prisma.organizationModule.findMany({
        where: { organizationId: actor.organizationId },
        select: { moduleId: true, enabledAt: true },
      });
      const porId = new Map(linhas.map((l) => [l.moduleId, l.enabledAt]));
      res.json({
        modulos: [...MODULOS_DE_PLANO].map((id) => ({
          id,
          ligado: porId.has(id),
          ligado_em: porId.get(id) ?? null,
        })),
      });
    } catch {
      res.status(500).json({ message: "Erro interno." });
    }
  }

  async definir(req: Request, res: Response) {
    const actor = soMaster(req, res);
    if (!actor) return;
    const moduleId = req.params.moduleId;
    if (!MODULOS_DE_PLANO.has(moduleId)) {
      res.status(400).json({ message: "Módulo de plano desconhecido." });
      return;
    }
    const { ligado } = (req.body ?? {}) as { ligado?: unknown };
    if (typeof ligado !== "boolean") {
      res.status(400).json({ message: "Informe ligado: true ou false." });
      return;
    }
    try {
      const organizationId = actor.organizationId;
      const antes = await prisma.organizationModule.findUnique({
        where: { organizationId_moduleId: { organizationId, moduleId } },
      });
      if (ligado && !antes) {
        await prisma.organizationModule.upsert({
          where: { organizationId_moduleId: { organizationId, moduleId } },
          create: { organizationId, moduleId, enabledById: actor.userId },
          update: {},
        });
      }
      if (!ligado && antes) {
        await prisma.organizationModule.deleteMany({ where: { organizationId, moduleId } });
      }
      if (Boolean(antes) !== ligado) {
        await writeAudit({
          organizationId,
          actorId: actor.userId,
          action: ligado ? "PLAN_MODULE_ENABLED" : "PLAN_MODULE_DISABLED",
          entityType: "OrganizationModule",
          entityId: moduleId,
          before: { ligado: Boolean(antes) },
          after: { ligado },
        });
      }
      res.json({ id: moduleId, ligado });
    } catch {
      res.status(500).json({ message: "Erro interno." });
    }
  }
}

export default new ModulosDePlanoController();
