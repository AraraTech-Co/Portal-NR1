import { Prisma, TrainingAudience, TrainingKind } from "@prisma/client";
import { Request, Response } from "express";
import prisma from "../model/prisma";
import { writeAudit } from "../helper/audit";
import { actorOrgId, actorUserId } from "../helper/org-scope";
import { modulosDaTrilha, type ModuloDaTrilha } from "../helper/trilha";
import type { AuthRequest } from "../types/auth";

/*
  Trilha de prevenção trabalhista (fase 4). A empresa que contratou o módulo
  vê os módulos aprovados pelo advogado e copia cada um para Treinamentos,
  como curso da gestão. Do módulo ainda em validação, só a contagem sai daqui:
  nenhum cliente vê texto não aprovado. [F4-2]
*/

const CATEGORIA = "Prevenção trabalhista";
const NAO_ENCONTRADO = "Módulo não encontrado.";
const JA_ADICIONADO = "Este módulo já foi adicionado à empresa.";

function fail(res: Response, err: unknown) {
  const e = err as { status?: number; message?: string };
  res.status(e.status || 500).json({ message: e.message || "Erro interno." });
}

/** Lê a pasta. Arquivo inválido vira 500, nunca um módulo meio lido. */
function lerModulos(): ModuloDaTrilha[] {
  try {
    return modulosDaTrilha();
  } catch (err) {
    console.error("[trilha]", (err as Error).message);
    throw Object.assign(new Error("Não foi possível ler a trilha agora."), { status: 500 });
  }
}

async function copiaExistente(organizationId: string, m: ModuloDaTrilha) {
  return prisma.training.findFirst({
    where: { organizationId, baseKey: m.chave, baseVersion: m.versao },
    select: { id: true, archivedAt: true },
  });
}

class FerramentaTrilhaController {
  async listar(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const modulos = lerModulos();
      const aprovados = modulos.filter((m) => m.aprovacao !== null);
      const copias = aprovados.length
        ? await prisma.training.findMany({
            where: { organizationId: orgId, baseKey: { in: aprovados.map((m) => m.chave) } },
            select: { id: true, baseKey: true, baseVersion: true, archivedAt: true },
            orderBy: { baseVersion: "asc" },
          })
        : [];
      res.json({
        modulos: aprovados.map((m) => ({
          chave: m.chave,
          nome: m.nome,
          ordem: m.ordem,
          versao: m.versao,
          aprovado_em: m.aprovacao!.aprovadoEm,
          duracao_minutos: m.duracaoMinutos,
          slides: m.slides.length,
          questoes: m.questoes.length,
          adicionados: copias
            .filter((c) => c.baseKey === m.chave)
            .map((c) => ({ training_id: c.id, versao: c.baseVersion, arquivado: c.archivedAt !== null })),
        })),
        pendentes: modulos.length - aprovados.length,
      });
    } catch (err) {
      fail(res, err);
    }
  }

  async adicionar(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const userId = actorUserId(auth);
      /* Pendente e inexistente respondem igual: o pendente não existe para o cliente. */
      const m = lerModulos().find((x) => x.chave === req.params.chave && x.aprovacao !== null);
      if (!m) {
        res.status(404).json({ message: NAO_ENCONTRADO });
        return;
      }
      const ja = await copiaExistente(orgId, m);
      if (ja) {
        res.status(409).json({ message: JA_ADICIONADO, training_id: ja.id, arquivado: ja.archivedAt !== null });
        return;
      }
      let training: { id: string; title: string };
      try {
        training = await prisma.$transaction(async (tx) => {
          const criado = await tx.training.create({
            data: {
              organizationId: orgId,
              title: m.nome,
              category: CATEGORIA,
              kind: TrainingKind.ONLINE,
              audience: TrainingAudience.MANAGEMENT,
              durationMinutes: m.duracaoMinutos,
              passingScore: m.notaMinima,
              createdById: userId,
              baseKey: m.chave,
              baseVersion: m.versao,
              slides: {
                create: m.slides.map((s, i) => ({ order: i + 1, title: s.titulo, body: s.corpo })),
              },
              questions: {
                create: m.questoes.map((q, i) => ({
                  order: i + 1,
                  prompt: q.enunciado,
                  options: q.opcoes,
                  correctIndex: q.correta,
                  explanation: q.explicacao,
                })),
              },
            },
            select: { id: true, title: true },
          });
          await writeAudit(
            {
              organizationId: orgId,
              actorId: userId,
              action: "training.create",
              entityType: "Training",
              entityId: criado.id,
              after: { base: m.chave, versao: m.versao },
            },
            tx,
          );
          return criado;
        });
      } catch (err) {
        /* Dois pedidos ao mesmo tempo: o índice único deixa um passar, e o outro recebe o id dele. */
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
          const vencedor = await copiaExistente(orgId, m);
          res.status(409).json({
            message: JA_ADICIONADO,
            training_id: vencedor?.id ?? null,
            arquivado: vencedor ? vencedor.archivedAt !== null : false,
          });
          return;
        }
        throw err;
      }
      res.status(201).json({ training });
    } catch (err) {
      fail(res, err);
    }
  }
}

export default new FerramentaTrilhaController();
