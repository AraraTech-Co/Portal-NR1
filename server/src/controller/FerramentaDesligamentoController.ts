import { Prisma } from "@prisma/client";
import { Request, Response } from "express";
import prisma from "../model/prisma";
import { writeAudit } from "../helper/audit";
import {
  ITENS_DO_MODELO_INICIAL,
  MAX_MOTIVO,
  MAX_TEXTO,
  NOME_DO_MODELO_INICIAL,
  Recusa,
  diaDoDesligamento,
  somarDias,
  textoLongo,
  validarModelo,
  type ItemDoModelo,
} from "../helper/checklist-de-desligamento";
import { hojeEmSaoPaulo } from "../helper/vigencia-de-tabela";
import type { AuthRequest } from "../types/auth";
import { responderErroInesperado } from "../helper/falha";

/**
 * Checklist de desligamento (ferramentas de RH, fase 1B). A empresa é sempre
 * a do ator; todo id de fora dela dá 404. Nenhuma tabela que já existe é
 * gravada: a ficha só é lida. Marcar, concluir e cancelar travam a linha do
 * checklist e conferem o estado depois da trava. [F1B] [D1] [D2]
 */
const TIPO = "DISMISSAL" as const;

class Erro extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const MODELO_NAO_ENCONTRADO = "Modelo não encontrado.";
const CHECKLIST_NAO_ENCONTRADO = "Checklist não encontrado.";
const PESSOA_NAO_ENCONTRADA = "Colaborador não encontrado.";
const JA_FECHADO = "Este checklist já foi concluído ou cancelado.";

const dataTexto = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

function fail(res: Response, err: unknown) {
  if (err instanceof Erro) {
    res.status(err.status).json({ message: err.message });
    return;
  }
  if (err instanceof Recusa) {
    res.status(400).json({ message: err.message });
    return;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    res.status(409).json({ message: "Já existe um checklist aberto para esta pessoa." });
    return;
  }
  responderErroInesperado(res, err);
}

const ator = (req: Request) => (req as AuthRequest).actor!;
const corpo = (req: Request) => {
  const b = req.body;
  return typeof b === "object" && b !== null && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
};

type ItemDoBanco = {
  title: string;
  description: string | null;
  required: boolean;
  dueDays: number | null;
  legalBasis: string | null;
};
const itemParaSaida = (i: ItemDoBanco) => ({
  titulo: i.title,
  descricao: i.description,
  obrigatorio: i.required,
  prazo_dias: i.dueDays,
  fundamentacao: i.legalBasis,
});
const itensParaBanco = (itens: ItemDoModelo[]) =>
  itens.map((i, n) => ({
    order: n + 1,
    title: i.titulo,
    description: i.descricao,
    required: i.obrigatorio,
    dueDays: i.prazoDias,
    legalBasis: i.fundamentacao,
  }));

const comItens = { items: { orderBy: { order: "asc" as const } } };
type ModeloDoBanco = Prisma.ChecklistTemplateGetPayload<{ include: typeof comItens }>;
const modeloParaSaida = (m: ModeloDoBanco) => ({
  id: m.id,
  nome: m.name,
  ativo: m.active,
  itens: m.items.map(itemParaSaida),
  atualizado_em: m.updatedAt,
});

/** Nomes de quem abriu, marcou, concluiu ou cancelou. */
async function nomes(ids: (string | null)[]): Promise<Map<string, string>> {
  const unicos = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (!unicos.length) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: unicos } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name]));
}

/**
 * Trava a linha do checklist na transação e relê. Sem linha (inexistente ou de
 * outra empresa), 404 sem gravar. [D1]
 */
async function travar(tx: Prisma.TransactionClient, id: string, organizationId: string) {
  const linhas = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "ChecklistRun" WHERE "id" = ${id} AND "organizationId" = ${organizationId} FOR UPDATE`;
  if (linhas.length === 0) throw new Erro(404, CHECKLIST_NAO_ENCONTRADO);
  const run = await tx.checklistRun.findFirst({ where: { id, organizationId } });
  if (!run) throw new Erro(404, CHECKLIST_NAO_ENCONTRADO);
  return run;
}

const aberto = (r: { concludedAt: Date | null; canceledAt: Date | null }) => !r.concludedAt && !r.canceledAt;

class FerramentaDesligamentoController {
  // ---------------------------------------------------------------- modelos

  async listarModelos(req: Request, res: Response) {
    try {
      const a = ator(req);
      const modelos = await prisma.checklistTemplate.findMany({
        where: { organizationId: a.organizationId, type: TIPO },
        orderBy: { createdAt: "asc" },
        include: comItens,
      });
      res.json({ modelos: modelos.map(modeloParaSaida) });
    } catch (err) {
      fail(res, err);
    }
  }

  async criarModelo(req: Request, res: Response) {
    try {
      const a = ator(req);
      const v = validarModelo(req.body, false);
      if (!v.ok) return void res.status(400).json({ message: v.message });
      const m = v.modelo as Required<typeof v.modelo>;
      await this.gravarNovo(req, res, m.nome, m.ativo, m.itens, a);
    } catch (err) {
      fail(res, err);
    }
  }

  /** O modelo inicial da spec: itens obrigatórios, sem prazo e sem fundamentação. */
  async criarModeloInicial(req: Request, res: Response) {
    try {
      const a = ator(req);
      const itens = ITENS_DO_MODELO_INICIAL.map((titulo) => ({
        titulo,
        descricao: null,
        obrigatorio: true,
        prazoDias: null,
        fundamentacao: null,
      }));
      await this.gravarNovo(req, res, NOME_DO_MODELO_INICIAL, true, itens, a);
    } catch (err) {
      fail(res, err);
    }
  }

  private async gravarNovo(
    _req: Request,
    res: Response,
    nome: string,
    ativo: boolean,
    itens: ItemDoModelo[],
    a: { organizationId: string; userId: string },
  ) {
    const criado = await prisma.checklistTemplate.create({
      data: {
        organizationId: a.organizationId,
        type: TIPO,
        name: nome,
        active: ativo,
        createdById: a.userId,
        items: { create: itensParaBanco(itens) },
      },
      include: comItens,
    });
    const saida = modeloParaSaida(criado);
    await writeAudit({
      organizationId: a.organizationId,
      actorId: a.userId,
      action: "CHECKLIST_TEMPLATE_CREATED",
      entityType: "ChecklistTemplate",
      entityId: criado.id,
      after: { nome: saida.nome, ativo: saida.ativo, itens: saida.itens },
    });
    res.status(201).json({ modelo: saida });
  }

  /** Nome, ativo e a lista inteira de itens. Os checklists abertos guardam cópia e não mudam. */
  async atualizarModelo(req: Request, res: Response) {
    try {
      const a = ator(req);
      const v = validarModelo(req.body, true);
      if (!v.ok) return void res.status(400).json({ message: v.message });
      const { modelo } = v;
      const resultado = await prisma.$transaction(async (tx) => {
        const atual = await tx.checklistTemplate.findFirst({
          where: { id: req.params.id, organizationId: a.organizationId, type: TIPO },
          include: comItens,
        });
        if (!atual) throw new Erro(404, MODELO_NAO_ENCONTRADO);
        if (modelo.itens) await tx.checklistTemplateItem.deleteMany({ where: { templateId: atual.id } });
        const salvo = await tx.checklistTemplate.update({
          where: { id: atual.id },
          data: {
            updatedById: a.userId,
            ...(modelo.nome !== undefined ? { name: modelo.nome } : {}),
            ...(modelo.ativo !== undefined ? { active: modelo.ativo } : {}),
            ...(modelo.itens ? { items: { create: itensParaBanco(modelo.itens) } } : {}),
          },
          include: comItens,
        });
        return { antes: modeloParaSaida(atual), depois: modeloParaSaida(salvo) };
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "CHECKLIST_TEMPLATE_UPDATED",
        entityType: "ChecklistTemplate",
        entityId: resultado.depois.id,
        before: { nome: resultado.antes.nome, ativo: resultado.antes.ativo, itens: resultado.antes.itens },
        after: { nome: resultado.depois.nome, ativo: resultado.depois.ativo, itens: resultado.depois.itens },
      });
      res.json({ modelo: resultado.depois });
    } catch (err) {
      fail(res, err);
    }
  }

  async apagarModelo(req: Request, res: Response) {
    try {
      const a = ator(req);
      const atual = await prisma.checklistTemplate.findFirst({
        where: { id: req.params.id, organizationId: a.organizationId, type: TIPO },
        include: comItens,
      });
      if (!atual) return void res.status(404).json({ message: MODELO_NAO_ENCONTRADO });
      await prisma.checklistTemplate.deleteMany({ where: { id: atual.id, organizationId: a.organizationId } });
      const antes = modeloParaSaida(atual);
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "CHECKLIST_TEMPLATE_DELETED",
        entityType: "ChecklistTemplate",
        entityId: atual.id,
        before: { nome: antes.nome, ativo: antes.ativo, itens: antes.itens },
      });
      res.json({ ok: true });
    } catch (err) {
      fail(res, err);
    }
  }

  // ------------------------------------------------------------- checklists

  /** Histórico de uma pessoa. Ficha de outra empresa ou inexistente: 404, não lista vazia. [D2] */
  async historico(req: Request, res: Response) {
    try {
      const a = ator(req);
      const pessoa = req.query.pessoa;
      if (typeof pessoa !== "string" || !pessoa) return void res.status(400).json({ message: "Informe a pessoa." });
      const ficha = await prisma.employeeProfile.findFirst({
        where: { id: pessoa, organizationId: a.organizationId },
        select: { id: true },
      });
      if (!ficha) return void res.status(404).json({ message: PESSOA_NAO_ENCONTRADA });
      const runs = await prisma.checklistRun.findMany({
        where: { organizationId: a.organizationId, profileId: ficha.id, type: TIPO },
        orderBy: { openedAt: "desc" },
        include: { items: { select: { done: true, required: true } } },
      });
      const quem = await nomes(runs.flatMap((r) => [r.openedById, r.concludedById, r.canceledById]));
      res.json({
        checklists: runs.map((r) => ({
          id: r.id,
          modelo: r.templateName,
          aberto_em: r.openedAt,
          aberto_por: quem.get(r.openedById) ?? null,
          concluido_em: r.concludedAt,
          cancelado_em: r.canceledAt,
          feitos: r.items.filter((i) => i.done).length,
          total: r.items.length,
        })),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Os checklists abertos da empresa, com os itens vencidos no dia de São Paulo. */
  async abertos(req: Request, res: Response) {
    try {
      const a = ator(req);
      const hoje = hojeEmSaoPaulo(new Date());
      const runs = await prisma.checklistRun.findMany({
        where: { organizationId: a.organizationId, type: TIPO, concludedAt: null, canceledAt: null },
        orderBy: { openedAt: "asc" },
        include: {
          items: { select: { done: true, dueDate: true } },
          profile: { select: { id: true, dismissedAt: true, user: { select: { name: true } } } },
        },
      });
      res.json({
        hoje: dataTexto(hoje),
        checklists: runs.map((r) => ({
          id: r.id,
          modelo: r.templateName,
          pessoa: { id: r.profile.id, nome: r.profile.user.name },
          desligamento_contado: dataTexto(r.baseDate),
          desligamento_atual: r.profile.dismissedAt ? dataTexto(diaDoDesligamento(r.profile.dismissedAt)) : null,
          feitos: r.items.filter((i) => i.done).length,
          total: r.items.length,
          vencidos: r.items.filter((i) => !i.done && i.dueDate && i.dueDate.getTime() < hoje.getTime()).length,
        })),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Abre o checklist de quem já está desligado, com cópia dos itens do modelo. */
  async abrir(req: Request, res: Response) {
    try {
      const a = ator(req);
      const b = corpo(req);
      if (typeof b.pessoa !== "string" || !b.pessoa) throw new Recusa("Informe a pessoa.");
      if (typeof b.modelo !== "string" || !b.modelo) throw new Recusa("Escolha o modelo.");
      const ficha = await prisma.employeeProfile.findFirst({
        where: { id: b.pessoa, organizationId: a.organizationId },
        select: { id: true, dismissedAt: true, user: { select: { name: true } } },
      });
      if (!ficha) throw new Erro(404, PESSOA_NAO_ENCONTRADA);
      const modelo = await prisma.checklistTemplate.findFirst({
        where: { id: b.modelo, organizationId: a.organizationId, type: TIPO },
        include: comItens,
      });
      if (!modelo) throw new Erro(404, MODELO_NAO_ENCONTRADO);
      if (!ficha.dismissedAt) throw new Erro(400, "Abra o checklist depois de registrar o desligamento.");
      if (!modelo.active) throw new Erro(400, "Este modelo está desativado.");
      if (modelo.items.length === 0) throw new Erro(400, "Este modelo não tem itens.");

      const base = diaDoDesligamento(ficha.dismissedAt);
      const criado = await prisma.checklistRun.create({
        data: {
          organizationId: a.organizationId,
          type: TIPO,
          templateId: modelo.id,
          templateName: modelo.name,
          profileId: ficha.id,
          baseDate: base,
          openedById: a.userId,
          openSlot: `${ficha.id}:${TIPO}`,
          items: {
            create: modelo.items.map((i) => ({
              order: i.order,
              title: i.title,
              description: i.description,
              required: i.required,
              legalBasis: i.legalBasis,
              dueDate: i.dueDays === null ? null : somarDias(base, i.dueDays),
            })),
          },
        },
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "CHECKLIST_OPENED",
        entityType: "ChecklistRun",
        entityId: criado.id,
        after: { pessoa: ficha.id, modelo: modelo.id, nome_do_modelo: modelo.name, desligamento: dataTexto(base) },
      });
      res.status(201).json({ checklist: { id: criado.id } });
    } catch (err) {
      fail(res, err);
    }
  }

  async ver(req: Request, res: Response) {
    try {
      const a = ator(req);
      const r = await prisma.checklistRun.findFirst({
        where: { id: req.params.id, organizationId: a.organizationId },
        include: {
          items: { orderBy: { order: "asc" } },
          profile: { select: { id: true, dismissedAt: true, user: { select: { name: true } } } },
        },
      });
      if (!r) return void res.status(404).json({ message: CHECKLIST_NAO_ENCONTRADO });
      const quem = await nomes([r.openedById, r.concludedById, r.canceledById, ...r.items.map((i) => i.doneById)]);
      const hoje = hojeEmSaoPaulo(new Date());
      res.json({
        hoje: dataTexto(hoje),
        checklist: {
          id: r.id,
          modelo: r.templateName,
          modelo_id: r.templateId,
          pessoa: { id: r.profile.id, nome: r.profile.user.name },
          desligamento_contado: dataTexto(r.baseDate),
          desligamento_atual: r.profile.dismissedAt ? dataTexto(diaDoDesligamento(r.profile.dismissedAt)) : null,
          aberto_em: r.openedAt,
          aberto_por: quem.get(r.openedById) ?? null,
          concluido_em: r.concludedAt,
          concluido_por: r.concludedById ? (quem.get(r.concludedById) ?? null) : null,
          cancelado_em: r.canceledAt,
          cancelado_por: r.canceledById ? (quem.get(r.canceledById) ?? null) : null,
          motivo_do_cancelamento: r.cancelReason,
          itens: r.items.map((i) => ({
            id: i.id,
            titulo: i.title,
            descricao: i.description,
            obrigatorio: i.required,
            fundamentacao: i.legalBasis,
            prazo: dataTexto(i.dueDate),
            vencido: !i.done && Boolean(i.dueDate) && i.dueDate!.getTime() < hoje.getTime(),
            feito: i.done,
            feito_por: i.doneById ? (quem.get(i.doneById) ?? null) : null,
            feito_em: i.doneAt,
            observacao: i.note,
          })),
        },
      });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Marca ou desmarca um item. O item é buscado pelo checklist e pela empresa, não só pelo id. [D1] [D2] [D6] */
  async marcarItem(req: Request, res: Response) {
    try {
      const a = ator(req);
      const b = corpo(req);
      const estranha = Object.keys(b).find((k) => k !== "feito" && k !== "observacao");
      if (estranha !== undefined) throw new Recusa(`Campo desconhecido: ${estranha}.`);
      if (typeof b.feito !== "boolean") throw new Recusa("Feito tem de ser verdadeiro ou falso.");
      const feito = b.feito;
      const mudaObservacao = b.observacao !== undefined;
      const observacao = textoLongo(b.observacao, MAX_TEXTO, "A observação");

      const r = await prisma.$transaction(async (tx) => {
        const run = await travar(tx, req.params.id, a.organizationId);
        if (!aberto(run)) throw new Erro(409, JA_FECHADO);
        const atual = await tx.checklistRunItem.findFirst({
          where: { id: req.params.itemId, runId: run.id, run: { organizationId: a.organizationId } },
        });
        if (!atual) throw new Erro(404, "Item não encontrado.");
        const marcaAgora = feito && !atual.done;
        const salvo = await tx.checklistRunItem.update({
          where: { id: atual.id },
          data: {
            done: feito,
            doneById: feito ? (marcaAgora ? a.userId : atual.doneById) : null,
            doneAt: feito ? (marcaAgora ? new Date() : atual.doneAt) : null,
            ...(mudaObservacao ? { note: observacao } : {}),
          },
        });
        return { atual, salvo };
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: feito ? "CHECKLIST_ITEM_DONE" : "CHECKLIST_ITEM_UNDONE",
        entityType: "ChecklistRun",
        entityId: req.params.id,
        before: { item: r.atual.id, titulo: r.atual.title, feito: r.atual.done, observacao: r.atual.note },
        after: { item: r.salvo.id, titulo: r.salvo.title, feito: r.salvo.done, observacao: r.salvo.note },
      });
      res.json({ item: { id: r.salvo.id, feito: r.salvo.done, feito_em: r.salvo.doneAt, observacao: r.salvo.note } });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Conclui quando todo obrigatório está feito, conferido depois da trava. [D1] */
  async concluir(req: Request, res: Response) {
    try {
      const a = ator(req);
      await prisma.$transaction(async (tx) => {
        const run = await travar(tx, req.params.id, a.organizationId);
        if (!aberto(run)) throw new Erro(409, JA_FECHADO);
        const pendentes = await tx.checklistRunItem.findMany({
          where: { runId: run.id, required: true, done: false },
          orderBy: { order: "asc" },
          select: { title: true },
        });
        if (pendentes.length) {
          throw new Erro(409, `Faltam itens obrigatórios: ${pendentes.map((p) => p.title).join("; ")}.`);
        }
        await tx.checklistRun.update({
          where: { id: run.id },
          data: { concludedAt: new Date(), concludedById: a.userId, openSlot: null },
        });
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "CHECKLIST_CONCLUDED",
        entityType: "ChecklistRun",
        entityId: req.params.id,
      });
      res.json({ ok: true });
    } catch (err) {
      fail(res, err);
    }
  }

  async cancelar(req: Request, res: Response) {
    try {
      const a = ator(req);
      const b = corpo(req);
      const estranha = Object.keys(b).find((k) => k !== "motivo");
      if (estranha !== undefined) throw new Recusa(`Campo desconhecido: ${estranha}.`);
      const motivo = textoLongo(b.motivo, MAX_MOTIVO, "O motivo");
      if (!motivo) throw new Recusa("Informe o motivo do cancelamento.");
      await prisma.$transaction(async (tx) => {
        const run = await travar(tx, req.params.id, a.organizationId);
        if (!aberto(run)) throw new Erro(409, JA_FECHADO);
        await tx.checklistRun.update({
          where: { id: run.id },
          data: { canceledAt: new Date(), canceledById: a.userId, cancelReason: motivo, openSlot: null },
        });
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "CHECKLIST_CANCELED",
        entityType: "ChecklistRun",
        entityId: req.params.id,
        after: { motivo },
      });
      res.json({ ok: true });
    } catch (err) {
      fail(res, err);
    }
  }
}

export default new FerramentaDesligamentoController();
