import fs from "node:fs";
import { Prisma, WorkerBond } from "@prisma/client";
import { Request, Response } from "express";
import prisma from "../model/prisma";
import { writeAudit } from "../helper/audit";
import { Recusa } from "../helper/checklist-de-desligamento";
import { gerarPdfDoDocumento } from "../helper/documento-pdf";
import { avisarDestinatarios, conferirDestino } from "../helper/hr-document-publicar";
import { canManagePayrollData, canWriteModule } from "../helper/module-access";
import { buildPrivateStoragePath, writeEvidenceFile } from "../helper/uploads";
import { scopeOfRequest } from "../helper/unit-scope";
import {
  AVISO_DE_APOIO,
  CHAVE_DO_CANAL,
  TIPOS_DE_MODELO,
  aprovacaoDoModelo,
  baseAtual,
  camposPedidos,
  conferirCanal,
  modelosBase,
  situacaoJuridica,
  montarDocumento,
  validarCampos,
  validarCorpoDoModelo,
  validarNomeDoModelo,
  valoresDaEmpresa,
  valoresDaFicha,
  type Analise,
  type ModeloBase,
  type TipoDeModelo,
  type VariavelDaFicha,
} from "../helper/contrato";
import type { AuthRequest } from "../types/auth";
import { responderErroInesperado } from "../helper/falha";

/**
 * Contrato e regimento (ferramentas de RH, fase 3, fatias 1 a 3). A empresa é
 * sempre a do ator. Todo corpo é estrito: chave desconhecida dá 400 sem
 * gravar. Nenhum campo da requisição aprova nada: a situação jurídica é
 * sempre `situacaoJuridica` (texto-base aprovado e corpo idêntico), nunca a
 * coluna do modelo. O salário nunca chega aqui. O tipo do modelo gravado no
 * banco decide a regra das variáveis e a forma do corpo da prévia e da
 * geração; nenhum campo da requisição decide. [F3] [A6] [B2] [N1] [N2] [C2]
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
const FILIAL_NAO_ENCONTRADA = "Filial não encontrada.";
const FILIAL_ARQUIVADA = "A filial está arquivada.";
const EMPRESA_INTEIRA = "Empresa inteira";
const SEM_DOCUMENTOS_RH = "Enviar para ciência é de quem publica documentos do RH.";
const CIENCIA_SO_REGIMENTO = "Só o regimento interno vai para ciência pelo portal. O contrato é assinado no papel.";
const CIENCIA_SO_VALIDADO = "Só documento de texto validado juridicamente vai para ciência. O rascunho é de uso interno.";
const JA_ENVIADO = "Este documento já foi enviado para ciência.";
const VALIDADO_EM = (data: string) =>
  `Texto-base validado juridicamente em ${data}. Os campos preenchidos são de responsabilidade da empresa.`;

/** Quem pode receber contrato: o terceirizado não tem contrato de trabalho com a empresa. [L4] */
const VINCULOS_DO_CONTRATO: WorkerBond[] = ["EMPLOYEE", "TEMPORARY", "APPRENTICE", "INTERN"];

const LIMITE_DE_MODELOS = 200;
const LIMITE_DE_PESSOAS = 30;
const LIMITE_PADRAO_DE_DOCUMENTOS = 50;
const LIMITE_MAXIMO_DE_DOCUMENTOS = 100;

function fail(res: Response, err: unknown) {
  if (err instanceof Erro) return void res.status(err.status).json({ message: err.message });
  if (err instanceof Recusa) return void res.status(400).json({ message: err.message });
  /* O helper de publicação do RH responde como o create: erro com status 400 ou 403. [A3] */
  const status = (err as { status?: unknown } | null)?.status;
  if (status === 400 || status === 403) return void res.status(status).json({ message: (err as Error).message });
  responderErroInesperado(res, err);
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

/** `?tipo=` das listas: ausente = os dois; outro valor dá 400. */
function tipoDaConsulta(raw: unknown): TipoDeModelo | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string" || !TIPOS_DE_MODELO.includes(raw as TipoDeModelo)) throw new Recusa("tipo vai como CONTRACT ou INTERNAL_RULES.");
  return raw as TipoDeModelo;
}

/** As chaves da prévia e da geração, escolhidas pelo tipo do modelo lido no banco. [N1] */
const CHAVES_POR_TIPO: Record<TipoDeModelo, readonly string[]> = {
  CONTRACT: ["versao", "pessoa", "campos"],
  INTERNAL_RULES: ["versao", "filial", "campos"],
};

/** A filial do regimento: um id ou null (empresa inteira), sempre presente no corpo. [R4] */
function filialDe(raw: Record<string, unknown>): string | null {
  if (!("filial" in raw)) throw new Recusa("Informe a filial, ou null para a empresa inteira.");
  if (raw.filial === null) return null;
  return idTexto(raw.filial, "a filial");
}

/** O cabeçalho Origin da requisição, quando o navegador manda. [N4] */
const origemDe = (req: Request) => (typeof req.headers.origin === "string" ? req.headers.origin : undefined);

function versaoDe(raw: unknown): number {
  if (!Number.isInteger(raw) || (raw as number) < 1) throw new Recusa("Informe a versão do modelo que você abriu.");
  return raw as number;
}

type ModeloDoBanco = Prisma.DocTemplateGetPayload<object>;

const analiseParaSaida = (a: Analise) => ({ da_ficha: a.daFicha, livres: a.livres, tem_salario: a.temSalario });

/** DD/MM/AAAA de uma data de calendário AAAA-MM-DD. */
const dataBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** A situação jurídica vem sempre da regra, com os textos-base lidos agora. [C2] */
const modeloParaLista = (m: ModeloDoBanco, bases: readonly ModeloBase[]) => {
  const aprovacao = aprovacaoDoModelo(m, bases);
  return {
    id: m.id,
    nome: m.name,
    tipo: m.kind,
    versao: m.version,
    situacao_juridica: aprovacao ? "APPROVED" : "PENDING",
    aprovacao: aprovacao ? { aprovado_em: aprovacao.aprovadoEm, parecer: aprovacao.parecer } : null,
    base: m.baseKey ? { chave: m.baseKey, versao: m.baseVersion } : null,
    base_atual: baseAtual(m, bases),
    arquivado_em: m.archivedAt,
    atualizado_em: m.updatedAt,
  };
};

const modeloParaSaida = (m: ModeloDoBanco, bases: readonly ModeloBase[]) => ({
  ...modeloParaLista(m, bases),
  corpo: m.body,
  variaveis: analiseParaSaida(validarCorpoDoModelo(m.body, m.kind).analise),
});

const COM_FILIAL = {
  establishment: { select: { id: true, name: true } },
  hrDocument: { select: { id: true, createdAt: true } },
} as const;
type DocumentoDoBanco = Prisma.GeneratedDocumentGetPayload<{ include: typeof COM_FILIAL }>;

const documentoParaLista = (d: DocumentoDoBanco, autores: Map<string, string>) => ({
  id: d.id,
  titulo: d.title,
  tipo: d.kind,
  modelo: { id: d.templateId, nome: d.templateName, versao: d.templateVersion },
  situacao_juridica: d.legalReviewStatus,
  aprovado_em: d.legalReviewedAt ? d.legalReviewedAt.toISOString().slice(0, 10) : null,
  pessoa: { id: d.profileId, nome: d.personName },
  filial: d.establishment ? { id: d.establishment.id, nome: d.establishment.name } : null,
  gerado_por: autores.get(d.generatedById) ?? null,
  gerado_em: d.createdAt,
  ciencia: d.hrDocument ? { id: d.hrDocument.id, enviado_em: d.hrDocument.createdAt } : null,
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

/** A filial do regimento: da empresa (senão 404) e ativa (senão 400). [R4] */
async function filialParaRegimento(db: Prisma.TransactionClient | typeof prisma, organizationId: string, filialId: string | null) {
  const empresa = await db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true, taxId: true } });
  if (filialId === null) return { empresa, filial: null };
  const filial = await db.establishment.findFirst({
    where: { id: filialId, organizationId },
    select: { id: true, name: true, address: true, legalName: true, taxId: true, archivedAt: true },
  });
  if (!filial) throw new Erro(404, FILIAL_NAO_ENCONTRADA);
  if (filial.archivedAt) throw new Recusa(FILIAL_ARQUIVADA);
  return { empresa, filial };
}

type Destino = Awaited<ReturnType<typeof filialParaRegimento>>;

function valoresDoRegimento(d: Destino) {
  return valoresDaEmpresa({
    unidade: d.filial?.name ?? null,
    enderecoDaUnidade: d.filial?.address ?? null,
    razaoSocialDaFilial: d.filial?.legalName ?? null,
    cnpjDaFilial: d.filial?.taxId ?? null,
    nomeDaEmpresa: d.empresa.name,
    cnpjDaEmpresa: d.empresa.taxId,
    hoje: new Date(),
  });
}

/**
 * Monta o documento: o corpo lido pela regra do tipo do modelo, os campos
 * estritos, o canal conferido, os valores e o que falta. [N2] [R3]
 */
function montarPara(m: ModeloDoBanco, valores: Record<VariavelDaFicha, string | null>, rawCampos: unknown, organizationId: string, origem: string | undefined) {
  const { analise } = validarCorpoDoModelo(m.body, m.kind);
  const pedidos = camposPedidos(analise, valores);
  const campos = validarCampos(rawCampos, pedidos);
  if (campos[CHAVE_DO_CANAL] !== undefined) conferirCanal(campos[CHAVE_DO_CANAL], organizationId, origem);
  const { conteudo, faltando } = montarDocumento(m.body, valores, campos);
  return { analise, pedidos, campos, conteudo, faltando };
}

class FerramentaContratoController {
  // ---------------------------------------------------------------- modelos

  async listarModelosBase(_req: Request, res: Response) {
    try {
      res.json({
        modelos: modelosBase().map((b) => ({
          chave: b.chave,
          nome: b.nome,
          versao: b.versao,
          tipo: b.tipo,
          ...(b.secoes ? { preambulo: b.preambulo, secoes: b.secoes } : {}),
        })),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  async listarModelos(req: Request, res: Response) {
    try {
      const a = ator(req);
      const comArquivados = req.query.arquivados === "1";
      const tipo = tipoDaConsulta(req.query.tipo);
      const modelos = await prisma.docTemplate.findMany({
        where: { organizationId: a.organizationId, ...(tipo ? { kind: tipo } : {}), ...(comArquivados ? {} : { archivedAt: null }) },
        orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { name: "asc" }],
        take: LIMITE_DE_MODELOS,
      });
      const bases = modelosBase();
      res.json({ modelos: modelos.map((m) => modeloParaLista(m, bases)) });
    } catch (err) {
      fail(res, err);
    }
  }

  async verModelo(req: Request, res: Response) {
    try {
      const a = ator(req);
      const m = await prisma.docTemplate.findFirst({ where: { id: req.params.id, organizationId: a.organizationId } });
      if (!m) throw new Erro(404, MODELO_NAO_ENCONTRADO);
      res.json({ modelo: modeloParaSaida(m, modelosBase()) });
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
      let tipo: TipoDeModelo;
      let base: { chave: string; versao: number } | null = null;
      const bases = modelosBase();
      if (raw.base !== undefined) {
        /* Sem corpo, copia o arquivo; com corpo, é o que o assistente montou a partir dele. O tipo vem do arquivo. [R4] */
        if (raw.tipo !== undefined) throw new Recusa("O tipo vem do modelo-base.");
        const chave = idTexto(raw.base, "o modelo-base");
        const b = bases.find((x) => x.chave === chave);
        if (!b) throw new Recusa("Modelo-base não encontrado.");
        tipo = b.tipo;
        nome = raw.nome === undefined ? b.nome : validarNomeDoModelo(raw.nome);
        ({ corpo, analise } = validarCorpoDoModelo(raw.corpo === undefined ? b.corpo : raw.corpo, tipo));
        base = { chave: b.chave, versao: b.versao };
      } else {
        if (!TIPOS_DE_MODELO.includes(raw.tipo as TipoDeModelo)) throw new Recusa("O tipo do modelo é CONTRACT ou INTERNAL_RULES.");
        tipo = raw.tipo as TipoDeModelo;
        nome = validarNomeDoModelo(raw.nome);
        ({ corpo, analise } = validarCorpoDoModelo(raw.corpo, tipo));
      }
      const m = await prisma.docTemplate.create({
        data: {
          organizationId: a.organizationId,
          kind: tipo,
          name: nome,
          body: corpo,
          baseKey: base?.chave ?? null,
          baseVersion: base?.versao ?? null,
          /* Só gravada, nunca lida: a leitura é sempre `situacaoJuridica`. [C2] */
          legalReviewStatus: situacaoJuridica({ baseKey: base?.chave ?? null, baseVersion: base?.versao ?? null, body: corpo }, bases),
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
      res.status(201).json({ modelo: { ...modeloParaLista(m, bases), corpo: m.body, variaveis: analiseParaSaida(analise) } });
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
      /* O tipo nunca muda, então lê-lo antes da gravação condicional não abre corrida. [N2] */
      const atual = await prisma.docTemplate.findFirst({
        where: { id: req.params.id, organizationId: a.organizationId },
        select: { kind: true, baseKey: true, baseVersion: true },
      });
      if (!atual) throw new Erro(404, MODELO_NAO_ENCONTRADO);
      const novo = raw.corpo === undefined ? undefined : validarCorpoDoModelo(raw.corpo, atual.kind);
      const bases = modelosBase();
      const { count } = await prisma.docTemplate.updateMany({
        where: { id: req.params.id, organizationId: a.organizationId, version: versao, archivedAt: null },
        data: {
          ...(nome !== undefined ? { name: nome } : {}),
          /* A coluna só é gravada, nunca lida; a base e a versão do texto-base não mudam. [C2] */
          ...(novo
            ? { body: novo.corpo, version: { increment: 1 }, legalReviewStatus: situacaoJuridica({ baseKey: atual.baseKey, baseVersion: atual.baseVersion, body: novo.corpo }, bases) }
            : {}),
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
      res.json({ modelo: modeloParaSaida(m!, bases) });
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
      res.json({ modelo: modeloParaLista(m, modelosBase()) });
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

  /** A prévia: o documento montado e o que falta. Não grava nada. [B3] [N1] */
  async previa(req: Request, res: Response) {
    try {
      exigirFolha(req);
      const a = ator(req);
      if (!objeto(req.body)) throw new Recusa("O corpo da requisição tem de ser um objeto.");
      const lido = await prisma.docTemplate.findFirst({ where: { id: req.params.id, organizationId: a.organizationId } });
      if (!lido) throw new Erro(404, MODELO_NAO_ENCONTRADO);
      const raw = corpoEstrito(req.body, CHAVES_POR_TIPO[lido.kind]);
      const m = conferirModelo(lido, versaoDe(raw.versao));
      const valores =
        m.kind === "CONTRACT"
          ? valoresDe(await fichaParaContrato(prisma, a.organizationId, idTexto(raw.pessoa, "a pessoa")))
          : valoresDoRegimento(await filialParaRegimento(prisma, a.organizationId, filialDe(raw)));
      const r = montarPara(m, valores, raw.campos, a.organizationId, origemDe(req));
      res.json({
        conteudo: r.conteudo,
        faltando: r.faltando,
        pedidos: r.pedidos.map((chave) => ({ chave, da_ficha: !r.analise.livres.includes(chave) })),
        tem_salario: r.analise.temSalario,
        versao: m.version,
        situacao_juridica: situacaoJuridica(m, modelosBase()),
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
      if (!objeto(req.body)) throw new Recusa("O corpo da requisição tem de ser um objeto.");
      const modeloId = idTexto(req.body.modelo, "o modelo");
      const origem = origemDe(req);

      const { doc, chaves } = await prisma.$transaction(async (tx) => {
        const linhas = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "DocTemplate" WHERE "id" = ${modeloId} AND "organizationId" = ${a.organizationId} FOR UPDATE`;
        if (linhas.length === 0) throw new Erro(404, MODELO_NAO_ENCONTRADO);
        const lido = await tx.docTemplate.findFirst({ where: { id: modeloId, organizationId: a.organizationId } });
        if (!lido) throw new Erro(404, MODELO_NAO_ENCONTRADO);
        /* A forma do corpo vem do modelo travado, não da requisição. [N1] */
        const raw = corpoEstrito(req.body, ["modelo", ...CHAVES_POR_TIPO[lido.kind]]);
        const m = conferirModelo(lido, versaoDe(raw.versao));
        let destino: { valores: Record<VariavelDaFicha, string | null>; titulo: string; profileId: string | null; personName: string | null; establishmentId: string | null };
        if (m.kind === "CONTRACT") {
          const ficha = await fichaParaContrato(tx, a.organizationId, idTexto(raw.pessoa, "a pessoa"));
          destino = {
            valores: valoresDe(ficha),
            titulo: ficha.user.name,
            profileId: ficha.id,
            personName: ficha.user.name,
            establishmentId: ficha.establishment?.id ?? null,
          };
        } else {
          const d = await filialParaRegimento(tx, a.organizationId, filialDe(raw));
          destino = { valores: valoresDoRegimento(d), titulo: d.filial?.name ?? EMPRESA_INTEIRA, profileId: null, personName: null, establishmentId: d.filial?.id ?? null };
        }
        const r = montarPara(m, destino.valores, raw.campos, a.organizationId, origem);
        if (r.faltando.length > 0) throw new Recusa(`Preencha antes de gerar: ${r.faltando.join(", ")}.`);
        /* A situação do modelo travado, pela regra, congelada no documento com a data da validação. [C2] [C3] */
        const aprovacao = aprovacaoDoModelo(m, modelosBase());
        const doc = await tx.generatedDocument.create({
          data: {
            organizationId: a.organizationId,
            templateId: m.id,
            templateName: m.name,
            templateVersion: m.version,
            kind: m.kind,
            title: `${m.name} — ${destino.titulo}`,
            content: r.conteudo,
            legalReviewStatus: aprovacao ? "APPROVED" : "PENDING",
            legalReviewedAt: aprovacao ? new Date(`${aprovacao.aprovadoEm}T00:00:00Z`) : null,
            profileId: destino.profileId,
            personName: destino.personName,
            establishmentId: destino.establishmentId,
            generatedById: a.userId,
          },
          include: COM_FILIAL,
        });
        return { doc, chaves: Object.keys(r.campos) };
      });

      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "GENERATED_DOCUMENT_CREATED",
        entityType: "GeneratedDocument",
        entityId: doc.id,
        after: { modelo: doc.templateId, versao: doc.templateVersion, tipo: doc.kind, pessoa: doc.profileId, filial: doc.establishmentId, campos: chaves },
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
      const tipo = tipoDaConsulta(req.query.tipo);
      const where = { organizationId: a.organizationId, ...(pessoa ? { profileId: pessoa } : {}), ...(tipo ? { kind: tipo } : {}) };
      const [docs, total] = await Promise.all([
        prisma.generatedDocument.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit, skip: offset, include: COM_FILIAL }),
        prisma.generatedDocument.count({ where }),
      ]);
      const autores = await nomesDe(docs.map((d) => d.generatedById));
      res.json({ documentos: docs.map((d) => documentoParaLista(d, autores)), total });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Envia o regimento validado para ciência: gera o PDF do conteúdo
   * congelado e publica um documento do RH geral (da filial do regimento ou
   * da empresa inteira), com ciência exigida, pelas mesmas regras de destino
   * e de aviso da publicação manual. O arquivo é gravado antes da transação
   * e apagado se ela falhar; a publicação, o vínculo e as duas linhas de
   * auditoria entram juntos ou nada entra; a trava do documento impede o envio
   * em dobro. [C4] [A3] [A4] [A5]
   */
  async enviarParaCiencia(req: Request, res: Response) {
    let arquivo: string | null = null;
    try {
      exigirFolha(req);
      const a = ator(req);
      corpoEstrito(req.body, []);
      if (!canWriteModule(a.permission, "documentos_rh")) throw new Erro(403, SEM_DOCUMENTOS_RH);
      const d = await prisma.generatedDocument.findFirst({ where: { id: req.params.id, organizationId: a.organizationId }, include: COM_FILIAL });
      if (!d) throw new Erro(404, DOCUMENTO_NAO_ENCONTRADO);
      if (d.kind !== "INTERNAL_RULES") throw new Recusa(CIENCIA_SO_REGIMENTO);
      if (d.legalReviewStatus !== "APPROVED" || !d.legalReviewedAt) throw new Recusa(CIENCIA_SO_VALIDADO);
      if (d.hrDocumentId) throw new Erro(409, JA_ENVIADO);

      const auth = req as AuthRequest;
      const destino = { targetUserId: null, establishmentId: d.establishmentId };
      await conferirDestino(auth, await scopeOfRequest(auth), a.organizationId, destino);

      const titulo = `${d.templateName} (versão ${d.templateVersion}) — ${d.establishment?.name ?? EMPRESA_INTEIRA}`;
      const pdf = await gerarPdfDoDocumento({
        content: d.content,
        titulo,
        rodape: [AVISO_DE_APOIO, VALIDADO_EM(dataBr(d.legalReviewedAt.toISOString().slice(0, 10))), `${d.templateName}, versão ${d.templateVersion}.`],
      });
      const { storagePath, absolutePath } = buildPrivateStoragePath(a.organizationId, "hr-documents", "application/pdf");
      writeEvidenceFile(absolutePath, pdf);
      arquivo = absolutePath;

      const publicado = await prisma.$transaction(async (tx) => {
        const linhas = await tx.$queryRaw<{ hrDocumentId: string | null }[]>`
          SELECT "hrDocumentId" FROM "GeneratedDocument" WHERE "id" = ${d.id} AND "organizationId" = ${a.organizationId} FOR UPDATE`;
        if (linhas.length === 0) throw new Erro(404, DOCUMENTO_NAO_ENCONTRADO);
        if (linhas[0].hrDocumentId !== null) throw new Erro(409, JA_ENVIADO);
        const hr = await tx.hrDocument.create({
          data: {
            organizationId: a.organizationId,
            kind: "NOTICE",
            title: titulo,
            description: null,
            storagePath,
            fileName: `${titulo.replace(/[\\/:*?"<>|]/g, "-")}.pdf`,
            mimeType: "application/pdf",
            sizeBytes: pdf.length,
            requiresAck: true,
            targetUserId: null,
            establishmentId: d.establishmentId,
            publishedById: a.userId,
          },
        });
        await tx.generatedDocument.update({ where: { id: d.id }, data: { hrDocumentId: hr.id } });
        /* A auditoria entra na mesma transação: publicação sem registro não existe. [C4] */
        await writeAudit(
          {
            organizationId: a.organizationId,
            actorId: a.userId,
            action: "GENERATED_DOCUMENT_SENT_FOR_ACK",
            entityType: "GeneratedDocument",
            entityId: d.id,
            after: { documento_do_rh: hr.id, filial: d.establishmentId, versao: d.templateVersion },
          },
          tx,
        );
        await writeAudit(
          {
            organizationId: a.organizationId,
            actorId: a.userId,
            action: "hr_document.create",
            entityType: "HrDocument",
            entityId: hr.id,
          },
          tx,
        );
        return hr;
      });
      arquivo = null;

      await avisarDestinatarios(a.organizationId, a.userId, publicado, destino);
      res.status(201).json({ ciencia: { id: publicado.id, enviado_em: publicado.createdAt, titulo: publicado.title } });
    } catch (err) {
      /* A transação não gravou: o arquivo não fica órfão. [A4] */
      if (arquivo) fs.rmSync(arquivo, { force: true });
      fail(res, err);
    }
  }

  async verDocumento(req: Request, res: Response) {
    try {
      exigirFolha(req);
      const a = ator(req);
      const d = await prisma.generatedDocument.findFirst({ where: { id: req.params.id, organizationId: a.organizationId }, include: COM_FILIAL });
      if (!d) throw new Erro(404, DOCUMENTO_NAO_ENCONTRADO);
      const autores = await nomesDe([d.generatedById]);
      res.json({ documento: { ...documentoParaLista(d, autores), conteudo: d.content } });
    } catch (err) {
      fail(res, err);
    }
  }
}

export default new FerramentaContratoController();
