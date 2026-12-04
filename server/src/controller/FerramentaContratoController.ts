import { Prisma, WorkerBond } from "@prisma/client";
import { Request, Response } from "express";
import prisma from "../model/prisma";
import { writeAudit } from "../helper/audit";
import { Recusa } from "../helper/checklist-de-desligamento";
import { canManagePayrollData } from "../helper/module-access";
import {
  camposPedidos,
  modelosBase,
  montarDocumento,
  validarCampos,
  validarCorpoDoModelo,
  validarNomeDoModelo,
  valoresDaFicha,
  type Analise,
} from "../helper/contrato";
import type { AuthRequest } from "../types/auth";

/**
 * Contrato e regimento (ferramentas de RH, fase 3, fatia 1). A empresa é sempre
 * a do ator. Todo corpo é estrito: chave desconhecida dá 400 sem gravar, e
 * nenhuma rota grava APPROVED. O salário nunca chega aqui. [F3] [A6] [B2]
 */

class Erro extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const MODELO_NAO_ENCONTRADO = "Modelo não encontrado.";
const DOCUMENTO_NAO_ENCONTRADO = "Documento não encontrado.";
const MODELO_ARQUIVADO = "O modelo está arquivado.";
const VERSAO_VELHA = "O modelo mudou desde que você abriu. Recarregue e tente de novo.";
const SEM_FOLHA = "Só quem lê os dados da folha gera e lê contratos.";

/** Quem pode receber contrato: o terceirizado não tem contrato de trabalho com a empresa. [L4] */
const VINCULOS_DO_CONTRATO: WorkerBond[] = ["EMPLOYEE", "TEMPORARY", "APPRENTICE", "INTERN"];

const LIMITE_DE_MODELOS = 200;
const LIMITE_DE_PESSOAS = 30;
const LIMITE_PADRAO_DE_DOCUMENTOS = 50;
const LIMITE_MAXIMO_DE_DOCUMENTOS = 100;

function fail(res: Response, err: unknown) {
  if (err instanceof Erro) return void res.status(err.status).json({ message: err.message });
  if (err instanceof Recusa) return void res.status(400).json({ message: err.message });
  res.status(500).json({ message: "Erro interno." });
}

const ator = (req: Request) => (req as AuthRequest).actor!;

/** CPF, RG, CTPS, PIS e endereço: além da matriz, quem não lê a folha não passa. [B3] */
function exigirFolha(req: Request) {
  if (!canManagePayrollData(ator(req).permission)) throw new Erro(403, SEM_FOLHA);
}

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function corpoEstrito(raw: unknown, chaves: readonly string[]): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  if (!objeto(raw)) throw new Recusa("O corpo da requisição tem de ser um objeto.");
  const estranha = Object.keys(raw).find((k) => !chaves.includes(k));
  if (estranha !== undefined) throw new Recusa(`Campo desconhecido: ${estranha}.`);
  return raw;
}

function idTexto(raw: unknown, campo: string): string {
  if (typeof raw !== "string" || !raw.trim()) throw new Recusa(`Informe ${campo}.`);
  return raw.trim();
}

function versaoDe(raw: unknown): number {
  if (!Number.isInteger(raw) || (raw as number) < 1) throw new Recusa("Informe a versão do modelo que você abriu.");
  return raw as number;
}

type ModeloDoBanco = Prisma.DocTemplateGetPayload<object>;

const analiseParaSaida = (a: Analise) => ({ da_ficha: a.daFicha, livres: a.livres, tem_salario: a.temSalario });

const modeloParaLista = (m: ModeloDoBanco) => ({
  id: m.id,
  nome: m.name,
  tipo: m.kind,
  versao: m.version,
  situacao_juridica: m.legalReviewStatus,
  base: m.baseKey ? { chave: m.baseKey, versao: m.baseVersion } : null,
  arquivado_em: m.archivedAt,
  atualizado_em: m.updatedAt,
});

const modeloParaSaida = (m: ModeloDoBanco) => ({
  ...modeloParaLista(m),
  corpo: m.body,
  variaveis: analiseParaSaida(validarCorpoDoModelo(m.body).analise),
});

type DocumentoDoBanco = Prisma.GeneratedDocumentGetPayload<object>;

const documentoParaLista = (d: DocumentoDoBanco, autores: Map<string, string>) => ({
  id: d.id,
  titulo: d.title,
  tipo: d.kind,
  modelo: { id: d.templateId, nome: d.templateName, versao: d.templateVersion },
  situacao_juridica: d.legalReviewStatus,
  pessoa: { id: d.profileId, nome: d.personName },
  gerado_por: autores.get(d.generatedById) ?? null,
  gerado_em: d.createdAt,
});

async function nomesDe(ids: string[]) {
  const us = await prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
  return new Map(us.map((u) => [u.id, u.name]));
}

/** A ficha que pode receber contrato, com tudo o que as variáveis leem. [L4] [A7] */
async function fichaParaContrato(db: Prisma.TransactionClient | typeof prisma, organizationId: string, profileId: string) {
  const ficha = await db.employeeProfile.findFirst({
    where: { id: profileId, organizationId },
    select: {
      id: true,
      taxId: true,
      registration: true,
      admittedAt: true,
      birthDate: true,
      bond: true,
      dismissedAt: true,
      user: { select: { name: true } },
      jobRole: { select: { name: true } },
      establishment: { select: { id: true, name: true, address: true, legalName: true, taxId: true } },
      payrollData: {
        select: { rg: true, pis: true, ctpsNumber: true, ctpsSeries: true, ctpsUf: true, address: true, addressComplement: true, district: true, city: true },
      },
      organization: { select: { name: true, taxId: true } },
    },
  });
  if (!ficha) throw new Recusa("Pessoa não encontrada nesta empresa.");
  /* Desligada = dismissedAt registrado, mesmo com data futura, como na lista de fichas. [A7] */
  if (ficha.dismissedAt !== null) throw new Recusa("A pessoa está desligada.");
  if (!VINCULOS_DO_CONTRATO.includes(ficha.bond)) throw new Recusa("Terceirizado não recebe contrato de trabalho da empresa.");
  return ficha;
}

type Ficha = Awaited<ReturnType<typeof fichaParaContrato>>;

function valoresDe(f: Ficha) {
  const p = f.payrollData;
  return valoresDaFicha({
    nome: f.user.name,
    cpf: f.taxId,
    matricula: f.registration,
    cargo: f.jobRole?.name ?? null,
    admissao: f.admittedAt,
    nascimento: f.birthDate,
    unidade: f.establishment?.name ?? null,
    enderecoDaUnidade: f.establishment?.address ?? null,
    razaoSocialDaFilial: f.establishment?.legalName ?? null,
    cnpjDaFilial: f.establishment?.taxId ?? null,
    nomeDaEmpresa: f.organization.name,
    cnpjDaEmpresa: f.organization.taxId,
    rg: p?.rg ?? null,
    ctpsNumero: p?.ctpsNumber ?? null,
    ctpsSerie: p?.ctpsSeries ?? null,
    ctpsUf: p?.ctpsUf ?? null,
    pis: p?.pis ?? null,
    endereco: p?.address ?? null,
    complemento: p?.addressComplement ?? null,
    bairro: p?.district ?? null,
    cidade: p?.city ?? null,
    hoje: new Date(),
  });
}

/** O modelo vivo e na versão que a tela abriu; senão 404, 409 arquivado ou 409 versão velha. [A4] */
function conferirModelo(m: ModeloDoBanco | null, versao: number): ModeloDoBanco {
  if (!m) throw new Erro(404, MODELO_NAO_ENCONTRADO);
  if (m.archivedAt) throw new Erro(409, MODELO_ARQUIVADO);
  if (m.version !== versao) throw new Erro(409, VERSAO_VELHA);
  return m;
}

/** Monta o documento para a ficha: os campos estritos, os valores e o que falta. */
function montarPara(m: ModeloDoBanco, ficha: Ficha, rawCampos: unknown) {
  const { analise } = validarCorpoDoModelo(m.body);
  const valores = valoresDe(ficha);
  const pedidos = camposPedidos(analise, valores);
  const campos = validarCampos(rawCampos, pedidos);
  const { conteudo, faltando } = montarDocumento(m.body, valores, campos);
  return { analise, pedidos, campos, conteudo, faltando };
}

class FerramentaContratoController {
  // ---------------------------------------------------------------- modelos

  async listarModelosBase(_req: Request, res: Response) {
    try {
      res.json({ modelos: modelosBase().map((b) => ({ chave: b.chave, nome: b.nome, versao: b.versao })) });
    } catch (err) {
      fail(res, err);
    }
  }

  async listarModelos(req: Request, res: Response) {
    try {
      const a = ator(req);
      const comArquivados = req.query.arquivados === "1";
      const modelos = await prisma.docTemplate.findMany({
        where: { organizationId: a.organizationId, kind: "CONTRACT", ...(comArquivados ? {} : { archivedAt: null }) },
        orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { name: "asc" }],
        take: LIMITE_DE_MODELOS,
      });
      res.json({ modelos: modelos.map(modeloParaLista) });
    } catch (err) {
      fail(res, err);
    }
  }

  async verModelo(req: Request, res: Response) {
    try {
      const a = ator(req);
      const m = await prisma.docTemplate.findFirst({ where: { id: req.params.id, organizationId: a.organizationId } });
      if (!m) throw new Erro(404, MODELO_NAO_ENCONTRADO);
      res.json({ modelo: modeloParaSaida(m) });
    } catch (err) {
      fail(res, err);
    }
  }

  async criarModelo(req: Request, res: Response) {
    try {
      const a = ator(req);
      const raw = corpoEstrito(req.body, ["base", "nome", "tipo", "corpo"]);
      let nome: string;
      let corpo: string;
      let analise: Analise;
      let base: { chave: string; versao: number } | null = null;
      if (raw.base !== undefined) {
        if (raw.tipo !== undefined || raw.corpo !== undefined) throw new Recusa("Copie um modelo-base ou escreva um do zero, não os dois.");
        const chave = idTexto(raw.base, "o modelo-base");
        const b = modelosBase().find((x) => x.chave === chave);
        if (!b) throw new Recusa("Modelo-base não encontrado.");
        nome = raw.nome === undefined ? b.nome : validarNomeDoModelo(raw.nome);
        ({ corpo, analise } = validarCorpoDoModelo(b.corpo));
        base = { chave: b.chave, versao: b.versao };
      } else {
        if (raw.tipo !== "CONTRACT") throw new Recusa("Nesta versão, o tipo do modelo é CONTRACT.");
        nome = validarNomeDoModelo(raw.nome);
        ({ corpo, analise } = validarCorpoDoModelo(raw.corpo));
      }
      const m = await prisma.docTemplate.create({
        data: {
          organizationId: a.organizationId,
          kind: "CONTRACT",
          name: nome,
          body: corpo,
          baseKey: base?.chave ?? null,
          baseVersion: base?.versao ?? null,
          createdById: a.userId,
        },
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "DOC_TEMPLATE_CREATED",
        entityType: "DocTemplate",
        entityId: m.id,
        after: { nome: m.name, tipo: m.kind, versao: m.version, base },
      });
      res.status(201).json({ modelo: { ...modeloParaLista(m), corpo: m.body, variaveis: analiseParaSaida(analise) } });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Trava otimista atômica: grava só se a versão e o "não arquivado" ainda
   * valem, num updateMany condicional. Nunca ler, comparar e gravar. [A5]
   */
  async atualizarModelo(req: Request, res: Response) {
    try {
      const a = ator(req);
      const raw = corpoEstrito(req.body, ["versao", "nome", "corpo"]);
      const versao = versaoDe(raw.versao);
      if (raw.nome === undefined && raw.corpo === undefined) throw new Recusa("Nada para mudar.");
      const nome = raw.nome === undefined ? undefined : validarNomeDoModelo(raw.nome);
      const novo = raw.corpo === undefined ? undefined : validarCorpoDoModelo(raw.corpo);
      const { count } = await prisma.docTemplate.updateMany({
        where: { id: req.params.id, organizationId: a.organizationId, version: versao, archivedAt: null },
        data: {
          ...(nome !== undefined ? { name: nome } : {}),
          ...(novo ? { body: novo.corpo, version: { increment: 1 } } : {}),
          updatedById: a.userId,
        },
      });
      const m = await prisma.docTemplate.findFirst({ where: { id: req.params.id, organizationId: a.organizationId } });
      if (count === 0) {
        if (!m) throw new Erro(404, MODELO_NAO_ENCONTRADO);
        if (m.archivedAt) throw new Erro(409, MODELO_ARQUIVADO);
        throw new Erro(409, VERSAO_VELHA);
      }
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "DOC_TEMPLATE_UPDATED",
        entityType: "DocTemplate",
        entityId: req.params.id,
        before: { versao },
        after: { versao: novo ? versao + 1 : versao, nome: nome !== undefined, corpo: novo !== undefined },
      });
      res.json({ modelo: modeloParaSaida(m!) });
    } catch (err) {
      fail(res, err);
    }
  }

  async arquivarModelo(req: Request, res: Response) {
    try {
      const a = ator(req);
      corpoEstrito(req.body, []);
      const { count } = await prisma.docTemplate.updateMany({
        where: { id: req.params.id, organizationId: a.organizationId, archivedAt: null },
        data: { archivedAt: new Date(), updatedById: a.userId },
      });
      const m = await prisma.docTemplate.findFirst({ where: { id: req.params.id, organizationId: a.organizationId } });
      if (!m) throw new Erro(404, MODELO_NAO_ENCONTRADO);
      if (count === 0) throw new Erro(409, MODELO_ARQUIVADO);
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "DOC_TEMPLATE_ARCHIVED",
        entityType: "DocTemplate",
        entityId: m.id,
        after: { versao: m.version },
      });
      res.json({ modelo: modeloParaLista(m) });
    } catch (err) {
      fail(res, err);
    }
  }

  // ---------------------------------------------------------------- pessoas

  /** Fichas que podem receber contrato, por nome ou matrícula. Sem CPF. [L4] [A7] [A9] */
  async pessoas(req: Request, res: Response) {
    try {
      const a = ator(req);
      const busca = typeof req.query.busca === "string" ? req.query.busca.trim() : "";
      if (busca.length < 2) throw new Recusa("Digite ao menos 2 letras do nome ou a matrícula.");
      const fichas = await prisma.employeeProfile.findMany({
        where: {
          organizationId: a.organizationId,
          dismissedAt: null,
          bond: { in: VINCULOS_DO_CONTRATO },
          OR: [{ user: { name: { contains: busca, mode: "insensitive" } } }, { registration: { contains: busca, mode: "insensitive" } }],
        },
        orderBy: { user: { name: "asc" } },
        take: LIMITE_DE_PESSOAS,
        select: {
          id: true,
          registration: true,
          user: { select: { name: true } },
          jobRole: { select: { name: true } },
          establishment: { select: { name: true } },
        },
      });
      res.json({
        pessoas: fichas.map((f) => ({
          id: f.id,
          nome: f.user.name,
          matricula: f.registration,
          cargo: f.jobRole?.name ?? null,
          filial: f.establishment?.name ?? null,
        })),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  // ---------------------------------------------------------------- gerar

  /** A prévia: o documento montado e o que falta. Não grava nada. [B3] */
  async previa(req: Request, res: Response) {
    try {
      exigirFolha(req);
      const a = ator(req);
      const raw = corpoEstrito(req.body, ["versao", "pessoa", "campos"]);
      const versao = versaoDe(raw.versao);
      const pessoa = idTexto(raw.pessoa, "a pessoa");
      const m = conferirModelo(await prisma.docTemplate.findFirst({ where: { id: req.params.id, organizationId: a.organizationId } }), versao);
      const ficha = await fichaParaContrato(prisma, a.organizationId, pessoa);
      const r = montarPara(m, ficha, raw.campos);
      res.json({
        conteudo: r.conteudo,
        faltando: r.faltando,
        pedidos: r.pedidos.map((chave) => ({ chave, da_ficha: !r.analise.livres.includes(chave) })),
        tem_salario: r.analise.temSalario,
        versao: m.version,
      });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Grava o documento congelado. O modelo fica travado na transação e a
   * versão é conferida depois da trava. A auditoria guarda as chaves dos
   * campos, nunca os valores nem o conteúdo. [A5] [A10]
   */
  async gerar(req: Request, res: Response) {
    try {
      exigirFolha(req);
      const a = ator(req);
      const raw = corpoEstrito(req.body, ["modelo", "versao", "pessoa", "campos"]);
      const modeloId = idTexto(raw.modelo, "o modelo");
      const versao = versaoDe(raw.versao);
      const pessoa = idTexto(raw.pessoa, "a pessoa");

      const { doc, chaves } = await prisma.$transaction(async (tx) => {
        const linhas = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "DocTemplate" WHERE "id" = ${modeloId} AND "organizationId" = ${a.organizationId} FOR UPDATE`;
        if (linhas.length === 0) throw new Erro(404, MODELO_NAO_ENCONTRADO);
        const m = conferirModelo(await tx.docTemplate.findFirst({ where: { id: modeloId, organizationId: a.organizationId } }), versao);
        const ficha = await fichaParaContrato(tx, a.organizationId, pessoa);
        const r = montarPara(m, ficha, raw.campos);
        if (r.faltando.length > 0) throw new Recusa(`Preencha antes de gerar: ${r.faltando.join(", ")}.`);
        const doc = await tx.generatedDocument.create({
          data: {
            organizationId: a.organizationId,
            templateId: m.id,
            templateName: m.name,
            templateVersion: m.version,
            kind: m.kind,
            title: `${m.name} — ${ficha.user.name}`,
            content: r.conteudo,
            legalReviewStatus: m.legalReviewStatus,
            profileId: ficha.id,
            personName: ficha.user.name,
            establishmentId: ficha.establishment?.id ?? null,
            generatedById: a.userId,
          },
        });
        return { doc, chaves: Object.keys(r.campos) };
      });

      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "GENERATED_DOCUMENT_CREATED",
        entityType: "GeneratedDocument",
        entityId: doc.id,
        after: { modelo: doc.templateId, versao: doc.templateVersion, pessoa: doc.profileId, campos: chaves },
      });
      const autores = await nomesDe([doc.generatedById]);
      res.status(201).json({ documento: { ...documentoParaLista(doc, autores), conteudo: doc.content } });
    } catch (err) {
      fail(res, err);
    }
  }

  // ---------------------------------------------------------------- documentos

  /** A lista, sem o conteúdo, do mais novo para o mais velho. [B3] [A9] */
  async listarDocumentos(req: Request, res: Response) {
    try {
      exigirFolha(req);
      const a = ator(req);
      const pessoa = typeof req.query.pessoa === "string" && req.query.pessoa ? req.query.pessoa : undefined;
      const limit = req.query.limit === undefined ? LIMITE_PADRAO_DE_DOCUMENTOS : Number(req.query.limit);
      const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
      if (!Number.isInteger(limit) || limit < 1 || limit > LIMITE_MAXIMO_DE_DOCUMENTOS) {
        throw new Recusa(`limit vai de 1 a ${LIMITE_MAXIMO_DE_DOCUMENTOS}.`);
      }
      if (!Number.isInteger(offset) || offset < 0) throw new Recusa("offset inválido.");
      const where = { organizationId: a.organizationId, ...(pessoa ? { profileId: pessoa } : {}) };
      const [docs, total] = await Promise.all([
        prisma.generatedDocument.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit, skip: offset }),
        prisma.generatedDocument.count({ where }),
      ]);
      const autores = await nomesDe(docs.map((d) => d.generatedById));
      res.json({ documentos: docs.map((d) => documentoParaLista(d, autores)), total });
    } catch (err) {
      fail(res, err);
    }
  }

  async verDocumento(req: Request, res: Response) {
    try {
      exigirFolha(req);
      const a = ator(req);
      const d = await prisma.generatedDocument.findFirst({ where: { id: req.params.id, organizationId: a.organizationId } });
      if (!d) throw new Erro(404, DOCUMENTO_NAO_ENCONTRADO);
      const autores = await nomesDe([d.generatedById]);
      res.json({ documento: { ...documentoParaLista(d, autores), conteudo: d.content } });
    } catch (err) {
      fail(res, err);
    }
  }
}

export default new FerramentaContratoController();
