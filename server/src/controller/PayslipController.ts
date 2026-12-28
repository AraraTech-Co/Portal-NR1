import { Prisma } from "@prisma/client";
import fs from "fs";
import { NotificationKind, PayslipKind } from "@prisma/client";
import { Request, Response } from "express";
import prisma from "../model/prisma";
import { Payslip } from "../model/schema/Payslip/Payslip";
import { actorOrgId, actorUserId } from "../helper/org-scope";
import { writeAudit } from "../helper/audit";
import { notify } from "../helper/notify";
import { canManageModule, canSeeAllInModule } from "../helper/module-access";
import { randomUUID } from "crypto";
import { PDFDocument } from "pdf-lib";
import {
  checkPayslip,
  extractEmployer,
  podeJustificar,
  samePayrollCode,
} from "../helper/payslip-check";
import { canonicalRegistration } from "../helper/auth-attempts";
import { splitBatchPages } from "../helper/payslip-batch";
import { extractPdfPages, extractPdfText, MAX_BATCH_PAGES } from "../helper/pdf-text";
import {
  assertSize,
  buildPrivateStoragePath,
  resolveStoragePath,
  writeEvidenceFile,
} from "../helper/uploads";
import type { AuthRequest } from "../types/auth";
import {
  currentUnitOf,
  managesPerson,
  managesPersonRecord,
  NOT_FOUND_BODY,
  personRecordScope,
  profileScope,
  scopeOfRequest,
  type UnitScope,
} from "../helper/unit-scope";
import { responderFalha } from "../helper/falha";

function fail(res: Response, err: unknown) {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    res.status(409).json({
      message: "Já existe holerite deste tipo para este colaborador neste mês/ano.",
    });
    return;
  }
  responderFalha(res, err);
}

function isRh(req: AuthRequest): boolean {
  return Boolean(req.actor && canManageModule(req.actor.permission, "holerites"));
}

/**
 * Vê a lista do que foi publicado para outras pessoas: o RH, que publica, e o
 * Dono e o Master, que só acompanham. O arquivo continua só do titular. [PL-1]
 */
function veOsPublicados(req: AuthRequest): boolean {
  return Boolean(req.actor && canSeeAllInModule(req.actor.permission, "holerites"));
}

/**
 * Grava um holerite já conferido: arquivo, versão anterior quando é
 * substituição, trilha e aviso à pessoa. O envio individual e a folha em lote
 * passam por aqui, para que publicar de um jeito ou de outro dê o mesmo
 * resultado. [B4-F]
 */
async function gravarHolerite(input: {
  orgId: string;
  publisherId: string;
  userId: string;
  referenceMonth: number;
  referenceYear: number;
  kind: PayslipKind;
  fileName: string;
  mimeType: string;
  data: Buffer;
  overrideReason: string | null;
}) {
  const { storagePath, absolutePath } = buildPrivateStoragePath(
    input.orgId,
    "payslips",
    input.mimeType,
  );
  writeEvidenceFile(absolutePath, input.data);

  const existing = await prisma.payslip.findFirst({
    where: {
      organizationId: input.orgId,
      userId: input.userId,
      referenceMonth: input.referenceMonth,
      referenceYear: input.referenceYear,
      kind: input.kind,
    },
  });

  let payslip;
  if (existing) {
    /*
      A versão de antes deixa de ser apagada: ela vira histórico, com o
      arquivo no lugar e a data em que a pessoa a abriu. É o que prova o
      que foi entregue antes da correção. [S5-F]
    */
    payslip = await prisma.$transaction(async (tx) => {
      await tx.payslipVersion.create({
        data: {
          payslipId: existing.id,
          storagePath: existing.storagePath,
          fileName: existing.fileName,
          publishedById: existing.publishedById,
          publishedAt: existing.publishedAt,
          viewedAt: existing.viewedAt,
          replacedById: input.publisherId,
        },
      });
      return tx.payslip.update({
        where: { id: existing.id },
        data: {
          storagePath,
          fileName: input.fileName,
          publishedById: input.publisherId,
          publishedAt: new Date(),
          viewedAt: null,
          overrideReason: input.overrideReason,
          overriddenById: input.overrideReason ? input.publisherId : null,
        },
      });
    });
    await writeAudit({
      organizationId: input.orgId,
      actorId: input.publisherId,
      action: "payslip.replace",
      entityType: "Payslip",
      entityId: payslip.id,
      before: { fileName: existing.fileName, viewedAt: existing.viewedAt },
      after: { fileName: payslip.fileName },
    });
  } else {
    payslip = await new Payslip().create.new({
      organizationId: input.orgId,
      userId: input.userId,
      /* A unidade da pessoa quando o holerite nasce; substituir não muda. [C2-13] */
      establishmentId: await currentUnitOf(input.orgId, input.userId),
      referenceMonth: input.referenceMonth,
      referenceYear: input.referenceYear,
      kind: input.kind,
      storagePath,
      fileName: input.fileName,
      publishedById: input.publisherId,
      overrideReason: input.overrideReason,
      overriddenById: input.overrideReason ? input.publisherId : null,
    });
    await writeAudit({
      organizationId: input.orgId,
      actorId: input.publisherId,
      action: "payslip.create",
      entityType: "Payslip",
      entityId: payslip.id,
    });
  }

  // Holerite publicado e ninguém sabia: a pessoa tinha de entrar na
  // tela para descobrir. [CB-29]
  await notify({
    organizationId: input.orgId,
    userId: input.userId,
    kind: NotificationKind.PAYSLIP_PUBLISHED,
    title: `${KIND_LABEL[input.kind]} de ${String(input.referenceMonth).padStart(2, "0")}/${input.referenceYear}`,
    body: existing
      ? "O holerite foi corrigido e está disponível."
      : "Seu holerite está disponível.",
    link: "/holerites",
    entityType: "Payslip",
    entityId: payslip.id,
  });

  return { payslip, replaced: Boolean(existing) };
}

/** Como cada parte da folha sai da conferência. [B4-F] */
type SituacaoDaParte =
  | "CONFERE"
  | "SEM_CADASTRO"
  | "NAO_CONFERE"
  | "SEM_FUNCIONARIO"
  | "VARIAS_PESSOAS"
  | "REPETIDA";

type ParteDoLote = {
  pages: number[];
  registration: string | null;
  document_name: string | null;
  situacao: SituacaoDaParte;
  user_id: string | null;
  user_name: string | null;
  /**
   * A filial da página: a achada pelo código da empresa, a escolhida ou a da
   * ficha da pessoa. Nula quando não se sabe, ou quando é uma filial fora
   * das que quem envia gere — o nome dela não sai.
   */
  filial: string | null;
  /** O código da empresa impresso no cabeçalho da página (0682), quando se lê. */
  codigo_empresa: string | null;
  /** Já há holerite dessa pessoa nessa competência: publicar substitui. */
  substitui: boolean;
  motivos: string[];
  avisos: string[];
};

type LoteLido = { parts: ParteDoLote[]; totalPages: number };

/**
 * O tipo do holerite. Adiantamento e folha mensal saem com a mesma
 * competência; cada tipo tem o seu lugar, e só o mesmo tipo substitui. [B4-G]
 */
const KIND_LABEL: Record<PayslipKind, string> = {
  MONTHLY: "Holerite",
  ADVANCE: "Adiantamento",
  VACATION: "Férias",
  THIRTEENTH: "13º salário",
  TERMINATION: "Rescisão",
};

/** O começo do nome do arquivo de cada parte do lote, que a pessoa vê. */
const KIND_FILE_PREFIX: Record<PayslipKind, string> = {
  MONTHLY: "holerite",
  ADVANCE: "adiantamento",
  VACATION: "ferias",
  THIRTEENTH: "13-salario",
  TERMINATION: "rescisao",
};

/** Sem tipo é a folha mensal, como era antes de o tipo existir. */
function tipoDoPedido(value: unknown): PayslipKind | null {
  if (value === undefined || value === null || value === "") return PayslipKind.MONTHLY;
  return typeof value === "string" && Object.hasOwn(KIND_LABEL, value) ? (value as PayslipKind) : null;
}

class ErroDoLote extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const MOTIVO_DO_PROBLEMA: Record<string, string> = {
  SEM_FUNCIONARIO: "Página sem matrícula e nome de funcionário.",
  VARIAS_PESSOAS: "Mais de uma pessoa na mesma página.",
  REPETIDA:
    "A mesma matrícula aparece em outro trecho do arquivo. Publique essa pessoa pelo envio individual.",
};

type FilialDoLote = { id: string; name: string; payrollCode: string | null };

/**
 * As filiais do pedido: a escolhida (ou nenhuma), as ativas da empresa e as
 * que quem envia alcança. Com mais de uma filial, a página precisa dizer de
 * qual é — pela escolha na tela ou pelo código da empresa impresso. [C3-3]
 */
type FiliaisDoPedido = {
  escolhida: FilialDoLote | null;
  /** Mais de uma filial ativa: a matrícula sozinha não diz de quem é. */
  porFilial: boolean;
  ativas: FilialDoLote[];
  alcancadas: FilialDoLote[];
};

/** As filiais ativas da empresa e as que quem envia alcança. [C3-3] */
async function filiaisDoLote(escopo: UnitScope, orgId: string) {
  const ativas = await prisma.establishment.findMany({
    where: { organizationId: orgId, archivedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true, payrollCode: true },
  });
  return {
    porFilial: ativas.length > 1,
    ativas,
    alcancadas: escopo.wholeOrg ? ativas : ativas.filter((f) => escopo.managed.includes(f.id)),
  };
}

/**
 * A filial da folha. A matrícula 153 da loja e a 153 da AG são pessoas
 * diferentes; o que diz a filial é a escolha na tela ou, sem ela, o código
 * da empresa que a página imprime (0682, 0683), casado com o código da folha
 * de cada filial. A escolhida precisa ser ativa, desta empresa e sob a
 * gestão de quem envia. [C3-3]
 */
async function filialDoLote(
  escopo: UnitScope,
  orgId: string,
  raw: unknown,
): Promise<FiliaisDoPedido> {
  const valor = typeof raw === "string" ? raw.trim() : "";
  const filiais = await filiaisDoLote(escopo, orgId);
  if (!valor) return { escolhida: null, ...filiais };
  const filial = filiais.alcancadas.find((f) => f.id === valor);
  if (!filial) {
    throw new ErroDoLote(400, "Filial inválida: escolha uma das filiais da lista.");
  }
  return { escolhida: filial, ...filiais };
}

/**
 * Lê o arquivo da folha, separa por pessoa e confere cada parte como o envio
 * individual confere — mesma `checkPayslip`, com a pessoa achada pela
 * matrícula do cadastro. Não grava nada. [B4-F]
 *
 * No lote não existe "publicar assim mesmo": a parte que não confere fica de
 * fora, e o RH a publica pelo envio individual, onde a justificativa vale só
 * para o que não se conseguiu ler. [S5-G] [B3-3-A]
 */
async function lerLote(
  escopo: UnitScope,
  orgId: string,
  filiais: FiliaisDoPedido,
  data: Buffer,
  referenceMonth: number,
  referenceYear: number,
  kind: PayslipKind,
): Promise<LoteLido> {
  const pages = await extractPdfPages(data, MAX_BATCH_PAGES + 1);
  if (!pages || pages.length === 0) {
    throw new ErroDoLote(422, "Não foi possível ler este PDF. Envie o arquivo gerado pela folha.");
  }
  if (pages.length > MAX_BATCH_PAGES) {
    throw new ErroDoLote(
      422,
      `O arquivo passa de ${MAX_BATCH_PAGES} páginas. Divida a folha em mais de um arquivo.`,
    );
  }

  const comVinculo = {
    organizationId: orgId,
    registration: { not: null },
    user: { memberships: { some: { organizationId: orgId } } },
    /* Só casa página com quem está sob a gestão de quem publica. [C2-13] */
    ...profileScope(escopo),
  };
  /*
    Com a filial escolhida, o dono é procurado só nas fichas dela, pela
    chave da matrícula: a 153 da loja não casa com a 153 da AG. [C3-3]
  */
  const { escolhida } = filiais;
  const fichas = await prisma.employeeProfile.findMany({
    where: { ...comVinculo, ...(escolhida ? { establishmentId: escolhida.id } : {}) },
    select: {
      userId: true,
      registration: true,
      registrationKey: true,
      admittedAt: true,
      establishmentId: true,
      establishment: { select: { name: true, payrollCode: true } },
      user: { select: { name: true } },
    },
  });
  /* Ficha antiga ainda sem filial: o motivo diz o que completar. [C3-3] */
  const semFilial = escolhida || filiais.porFilial
    ? new Set(
        (
          await prisma.employeeProfile.findMany({
            where: { ...comVinculo, establishmentId: null },
            select: { registrationKey: true },
          })
        ).map((ficha) => ficha.registrationKey),
      )
    : new Set<string | null>();

  const split = splitBatchPages(pages);
  const parts: ParteDoLote[] = split.map((part) => {
    const base = {
      pages: part.pages,
      registration: part.registration,
      document_name: part.name,
      user_id: null,
      user_name: null,
      filial: null as string | null,
      codigo_empresa: part.employerCode,
      substitui: false,
      avisos: [] as string[],
    };
    if (part.problem || !part.registration) {
      return {
        ...base,
        situacao: (part.problem ?? "SEM_FUNCIONARIO") as SituacaoDaParte,
        motivos: [MOTIVO_DO_PROBLEMA[part.problem ?? "SEM_FUNCIONARIO"]],
      };
    }
    const registration = part.registration;
    const chave = canonicalRegistration(registration);
    const semDono = (motivo: string) => ({
      ...base,
      situacao: "SEM_CADASTRO" as const,
      motivos: [motivo],
    });

    /*
      A empresa que paga decide a filial antes da matrícula: código da
      folha > matrícula. Página de outra empresa na filial escolhida não
      confere; sem escolha, o código impresso acha a filial. [C3-3]
    */
    const empresa = extractEmployer(part.text);
    /* A filial que o código da página aponta, entre as que quem envia alcança. */
    const alcancadaPeloCodigo = empresa
      ? filiais.alcancadas.filter(
          (f) => f.payrollCode && samePayrollCode(f.payrollCode, empresa.code),
        )
      : [];
    if (alcancadaPeloCodigo.length === 1) base.filial = alcancadaPeloCodigo[0]!.name;
    let filial = escolhida;
    if (filial) {
      if (empresa && filial.payrollCode && !samePayrollCode(empresa.code, filial.payrollCode)) {
        return {
          ...base,
          situacao: "NAO_CONFERE" as const,
          motivos: [
            `Esta página é da empresa código ${empresa.code}, e a filial escolhida, ${filial.name}, tem o código ${filial.payrollCode}.`,
          ],
        };
      }
    } else if (filiais.porFilial) {
      if (!empresa) {
        return semDono(
          "Não encontrei o código da empresa nesta página. Escolha a filial da folha e confira de novo.",
        );
      }
      const daEmpresa = filiais.ativas.filter(
        (f) => f.payrollCode && samePayrollCode(f.payrollCode, empresa.code),
      );
      if (daEmpresa.length === 0) {
        return semDono(
          `Nenhuma filial tem o código da folha ${empresa.code}. Preencha o código na filial ou escolha a filial da folha.`,
        );
      }
      if (daEmpresa.length > 1) {
        /* Código ambíguo: nenhuma das filiais é "a" da página. */
        base.filial = null;
        return semDono(
          `Mais de uma filial tem o código da folha ${empresa.code}. Corrija o código nas filiais ou escolha a filial da folha.`,
        );
      }
      const [daPagina] = daEmpresa;
      if (!filiais.alcancadas.some((f) => f.id === daPagina.id)) {
        return semDono("Esta página é de uma filial fora das que você gere.");
      }
      filial = daPagina;
    }
    if (filial) base.filial = filial.name;

    const donos = fichas.filter(
      (ficha) =>
        ficha.registrationKey === chave && (!filial || ficha.establishmentId === filial.id),
    );
    if (donos.length === 0) {
      return {
        ...base,
        situacao: "SEM_CADASTRO" as const,
        motivos: [
          !filial
            ? `Nenhum colaborador com a matrícula ${registration} no cadastro.`
            : semFilial.has(chave)
              ? `A ficha com a matrícula ${registration} está sem filial. Complete a filial na ficha e confira de novo.`
              : `Nenhum colaborador com a matrícula ${registration} na filial ${filial.name}.`,
        ],
      };
    }
    if (donos.length > 1) {
      return {
        ...base,
        situacao: "NAO_CONFERE" as const,
        motivos: [`A matrícula ${registration} está em mais de um cadastro.`],
      };
    }
    const [dono] = donos;
    base.filial ??= dono.establishment?.name ?? null;
    const conferencia = checkPayslip(part.text, {
      registration: dono.registration!,
      name: dono.user.name,
      referenceMonth,
      referenceYear,
      admittedAt: dono.admittedAt ?? null,
      payrollCode: dono.establishment?.payrollCode ?? null,
      kind,
    });
    return {
      ...base,
      user_id: dono.userId,
      user_name: dono.user.name,
      situacao: conferencia.ok ? ("CONFERE" as const) : ("NAO_CONFERE" as const),
      motivos: conferencia.blockers,
      avisos: conferencia.warnings,
    };
  });

  const conferem = parts.filter((part) => part.situacao === "CONFERE");
  const jaPublicados = await prisma.payslip.findMany({
    where: {
      organizationId: orgId,
      referenceMonth,
      referenceYear,
      kind,
      userId: { in: conferem.map((part) => part.user_id!) },
    },
    select: { userId: true },
  });
  const comHolerite = new Set(jaPublicados.map((row) => row.userId));
  for (const part of conferem) part.substitui = comHolerite.has(part.user_id!);

  return { parts, totalPages: pages.length };
}

/** Os campos do lote, conferidos; `null` quando já respondeu com erro. */
function pedidoDoLote(req: Request, res: Response) {
  const {
    reference_month,
    reference_year,
    kind,
    file_name,
    mime_type,
    content_base64,
    establishment_id,
  } =
    req.body as {
      establishment_id?: unknown;
      reference_month?: number;
      reference_year?: number;
      kind?: string;
      file_name?: string;
      mime_type?: string;
      content_base64?: string;
    };
  if (!reference_month || !reference_year || !file_name?.trim() || !content_base64) {
    res.status(400).json({
      message: "Informe reference_month, reference_year, file_name e content_base64.",
    });
    return null;
  }
  if (reference_month < 1 || reference_month > 12) {
    res.status(400).json({ message: "reference_month deve ser 1–12." });
    return null;
  }
  if (mime_type !== "application/pdf") {
    res.status(400).json({ message: "O arquivo da folha precisa ser PDF." });
    return null;
  }
  const tipo = tipoDoPedido(kind);
  if (!tipo) {
    res.status(400).json({ message: "Tipo de holerite inválido." });
    return null;
  }
  const data = Buffer.from(content_base64, "base64");
  assertSize(data.length || 0);
  return {
    referenceMonth: reference_month,
    referenceYear: reference_year,
    kind: tipo,
    fileName: file_name.trim(),
    data,
    establishmentId: establishment_id,
  };
}

function resumoDoLote(parts: ParteDoLote[]) {
  const conferem = parts.filter((part) => part.situacao === "CONFERE");
  return {
    conferem: conferem.length,
    substituem: conferem.filter((part) => part.substitui).length,
    de_fora: parts.filter(
      (part) => part.situacao !== "CONFERE" && part.situacao !== "SEM_FUNCIONARIO",
    ).length,
    paginas_sem_funcionario: parts
      .filter((part) => part.situacao === "SEM_FUNCIONARIO")
      .reduce((total, part) => total + part.pages.length, 0),
  };
}

function falhaDoLote(res: Response, err: unknown) {
  if (err instanceof ErroDoLote) {
    res.status(err.status).json({ message: err.message });
    return;
  }
  fail(res, err);
}

class PayslipController {
  async listRecipients(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      if (!isRh(auth)) {
        res.status(403).json({ message: "Sem permissão." });
        return;
      }
      const orgId = actorOrgId(auth);
      const escopo = await scopeOfRequest(auth);
      const rows = await prisma.membership.findMany({
        where: {
          organizationId: orgId,
          user: {
            active: true,
            /* Só quem está sob a gestão de quem publica. [C2-13] */
            ...(escopo.wholeOrg
              ? {}
              : { employeeProfiles: { some: { organizationId: orgId, ...profileScope(escopo) } } }),
          },
        },
        include: {
          user: { select: { id: true, name: true, login: true } },
        },
      });
      const recipients = rows
        .map((r) => r.user)
        .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
      res.json({ recipients });
    } catch (err) {
      fail(res, err);
    }
  }

  async list(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const userId = actorUserId(auth);
      const year = req.query.year ? Number(req.query.year) : undefined;
      const escopo = await scopeOfRequest(auth);

      const rows = await prisma.payslip.findMany({
        where: {
          organizationId: orgId,
          /* Quem administra vê a equipe das unidades sob sua gestão. [C2-13] */
          ...(!veOsPublicados(auth) ? { userId } : personRecordScope(escopo)),
          ...(req.query.user_id && veOsPublicados(auth)
            ? { userId: String(req.query.user_id) }
            : {}),
          ...(year ? { referenceYear: year } : {}),
        },
        orderBy: [{ referenceYear: "desc" }, { referenceMonth: "desc" }, { kind: "asc" }],
        include: {
          user: { select: { id: true, name: true } },
          publishedBy: { select: { id: true, name: true } },
          _count: { select: { questions: true } },
          questions: {
            where: { answer: null },
            select: { id: true },
          },
        },
      });
      res.json({
        payslips: rows.map((r) => {
          const { storagePath: _storagePath, questions: _questions, ...rest } = r;
          return {
            ...rest,
            open_questions: r.questions.length,
          };
        }),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  async get(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const userId = actorUserId(auth);
      const payslip = await prisma.payslip.findFirst({
        where: { id: req.params.id, organizationId: orgId },
        /* O caminho interno do arquivo não sai do servidor. [C2-13] */
        omit: { storagePath: true },
        include: {
          user: { select: { id: true, name: true } },
          publishedBy: { select: { id: true, name: true } },
          questions: {
            orderBy: { createdAt: "asc" },
            include: {
              askedBy: { select: { id: true, name: true } },
              answeredBy: { select: { id: true, name: true } },
            },
          },
          /** As versões anteriores, que deixaram de ser apagadas. [S5-F] */
          versions: {
            orderBy: { replacedAt: "desc" },
            select: {
              id: true,
              fileName: true,
              publishedAt: true,
              viewedAt: true,
              replacedAt: true,
              replacedBy: { select: { id: true, name: true } },
            },
          },
          overriddenBy: { select: { id: true, name: true } },
        },
      });
      /* Holerite de outra pessoa responde igual a inexistente. [C2-13] */
      if (!payslip || payslip.userId !== userId) {
        res.status(404).json({ message: "Holerite não encontrado." });
        return;
      }
      /*
        "Visto" era marcado ao abrir o detalhe: entrar na tela e voltar sem
        abrir o arquivo já contava como visto. O que prova entrega é abrir o
        documento, e isso acontece no download. [S4-E]
      */
      res.json({ payslip });
    } catch (err) {
      fail(res, err);
    }
  }

  async download(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const userId = actorUserId(auth);
      const payslip = await prisma.payslip.findFirst({
        where: { id: req.params.id, organizationId: orgId },
      });
      /* Holerite de outra pessoa responde igual a inexistente. [C2-13] */
      if (!payslip || payslip.userId !== userId) {
        res.status(404).json({ message: "Holerite não encontrado." });
        return;
      }
      const abs = resolveStoragePath(payslip.storagePath);
      if (!fs.existsSync(abs)) {
        res.status(404).json({ message: "Arquivo não encontrado." });
        return;
      }
      if (!payslip.viewedAt) {
        await prisma.payslip.update({
          where: { id: payslip.id },
          data: { viewedAt: new Date() },
        });
      }
      res.download(abs, payslip.fileName);
    } catch (err) {
      fail(res, err);
    }
  }

  /** Dúvidas em aberto — RH responde sem abrir o arquivo do holerite. */
  async listOpenQuestions(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      if (!isRh(auth)) {
        res.status(403).json({ message: "Sem permissão." });
        return;
      }
      const orgId = actorOrgId(auth);
      const escopo = await scopeOfRequest(auth);
      const rows = await prisma.payslipQuestion.findMany({
        where: {
          answer: null,
          payslip: { organizationId: orgId, ...personRecordScope(escopo) },
        },
        orderBy: { createdAt: "asc" },
        include: {
          askedBy: { select: { id: true, name: true } },
          payslip: {
            select: {
              id: true,
              referenceMonth: true,
              kind: true,
              referenceYear: true,
              fileName: true,
              user: { select: { id: true, name: true } },
            },
          },
        },
      });
      res.json({
        questions: rows.map((q) => ({
          id: q.id,
          body: q.body,
          created_at: q.createdAt,
          asked_by: q.askedBy,
          payslip_id: q.payslip.id,
          reference_month: q.payslip.referenceMonth,
          kind: q.payslip.kind,
          reference_year: q.payslip.referenceYear,
          file_name: q.payslip.fileName,
          user: q.payslip.user,
        })),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  async create(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const publisherId = actorUserId(auth);
      const {
        user_id,
        reference_month,
        reference_year,
        file_name,
        mime_type,
        content_base64,
        override_reason,
        kind,
      } = req.body as {
        user_id?: string;
        reference_month?: number;
        reference_year?: number;
        file_name?: string;
        mime_type?: string;
        content_base64?: string;
        /** Por que publicar apesar de o documento não conferir. [CB-28] */
        override_reason?: string;
        /** Mensal, adiantamento, férias, 13º ou rescisão. [B4-G] */
        kind?: string;
      };

      if (
        !user_id ||
        !reference_month ||
        !reference_year ||
        !file_name?.trim() ||
        !mime_type
      ) {
        res.status(400).json({
          message:
            "Informe user_id, reference_month, reference_year, file_name e mime_type.",
        });
        return;
      }
      if (reference_month < 1 || reference_month > 12) {
        res.status(400).json({ message: "reference_month deve ser 1–12." });
        return;
      }
      const tipo = tipoDoPedido(kind);
      if (!tipo) {
        res.status(400).json({ message: "Tipo de holerite inválido." });
        return;
      }
      if (!content_base64) {
        res.status(400).json({ message: "Informe content_base64." });
        return;
      }

      const membership = await prisma.membership.findFirst({
        where: { userId: user_id, organizationId: orgId },
      });
      /* Fora da gestão de quem publica responde como pessoa inexistente. [C2-13] */
      if (!membership || !(await managesPerson(await scopeOfRequest(auth), user_id))) {
        res.status(400).json({ message: "Colaborador inválido." });
        return;
      }

      const data = Buffer.from(content_base64, "base64");
      assertSize(data.length || 0);

      /*
        Confere o DOCUMENTO antes de publicar: o nome do arquivo e a escolha da
        pessoa na tela não provam de quem é o holerite. Três travas lidas do
        PDF — matrícula, nome e competência — e a admissão como confirmação.
        [S5-G]
      */
      const destinatario = await prisma.user.findFirst({
        where: { id: user_id },
        select: {
          name: true,
          employeeProfiles: {
            where: { organizationId: orgId },
            select: {
              registration: true,
              admittedAt: true,
              establishment: { select: { payrollCode: true } },
            },
            take: 1,
          },
        },
      });
      const ficha = destinatario?.employeeProfiles?.[0];
      if (!destinatario || !ficha?.registration) {
        res.status(422).json({
          message:
            "Sem matrícula no cadastro não dá para conferir o holerite. Complete o cadastro do colaborador antes de publicar.",
        });
        return;
      }

      const conferencia = checkPayslip(await extractPdfText(data), {
        registration: ficha.registration,
        name: destinatario.name,
        referenceMonth: reference_month,
        referenceYear: reference_year,
        admittedAt: ficha.admittedAt ?? null,
        payrollCode: ficha.establishment?.payrollCode ?? null,
        kind: tipo,
      });
      /*
        A conferência pegou um erro real e não pode cair. Mas holerite correto
        de outra contabilidade, ou digitalizado, travava o RH para sempre:
        agora dá para publicar assim mesmo dizendo por quê, e quem publicou e
        o motivo ficam gravados. A tela mostra o que não conferiu, em vez de
        só "não confere". [CB-28] [B2-3-B]
      */
      /*
        O motivo só vale — e só fica gravado — quando a conferência de fato
        recusou. Mandar um motivo num holerite que confere não pode marcar o
        documento como exceção.
      */
      /*
        A exceção nasceu para holerite CERTO em layout que o portal não lê, e
        passou a valer para qualquer recusa: com uma frase qualquer, o holerite
        de um trabalhador ia para outro. A justificativa agora cobre só o que
        não se conseguiu ler. [B3-3-A] [S5-G]
      */
      const aceitaMotivo = podeJustificar(conferencia);
      if (conferencia.fatalBlockers.length > 0) {
        res.status(422).json({
          message:
            "Este documento não é da pessoa ou da competência escolhida. Confira o arquivo e a competência — não há como publicar assim mesmo.",
          code: "PAYSLIP_DOCUMENT_MISMATCH",
          reasons: conferencia.blockers,
          /** A tela não oferece justificativa quando ela não vale. */
          can_override: false,
        });
        return;
      }

      const motivoForaDoPadrao = aceitaMotivo
        ? override_reason?.trim() || null
        : null;
      if (!conferencia.ok && !motivoForaDoPadrao) {
        res.status(422).json({
          message: "O documento não confere com a pessoa escolhida.",
          code: "PAYSLIP_CHECK_FAILED",
          reasons: conferencia.blockers,
          can_override: true,
        });
        return;
      }

      const { payslip, replaced } = await gravarHolerite({
        orgId,
        publisherId,
        userId: user_id,
        referenceMonth: reference_month,
        referenceYear: reference_year,
        kind: tipo,
        fileName: file_name.trim(),
        mimeType: mime_type,
        data,
        overrideReason: motivoForaDoPadrao,
      });

      res.status(replaced ? 200 : 201).json({
        warnings: conferencia.warnings,
        /** O que não conferiu, quando foi publicado assim mesmo. [CB-28] */
        overridden_reasons: motivoForaDoPadrao ? conferencia.blockers : [],
        payslip,
        replaced,
      });
    } catch (err) {
      fail(res, err);
    }
  }

  /** As filiais que a tela do lote oferece, e se a escolha é obrigatória. [C3-3] */
  async batchEstablishments(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const { porFilial, alcancadas } = await filiaisDoLote(
        await scopeOfRequest(auth),
        actorOrgId(auth),
      );
      /*
        Com mais de uma filial, a página diz a filial pelo código da empresa;
        a escolha na tela só é preciso quando falta o código da folha em
        alguma filial que quem envia alcança (`com_codigo`). [C3-3]
      */
      res.json({
        por_filial: porFilial,
        com_codigo: alcancadas.every((f) => Boolean(f.payrollCode)),
        filiais: alcancadas.map((f) => ({ id: f.id, name: f.name })),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * A prévia da folha do mês: quem confere, quem fica de fora e por quê, e
   * quem já tem holerite nessa competência. Não grava nada. [B4-F]
   */
  async previewBatch(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const pedido = pedidoDoLote(req, res);
      if (!pedido) return;
      const escopo = await scopeOfRequest(req as AuthRequest);
      const filiais = await filialDoLote(escopo, orgId, pedido.establishmentId);
      const lote = await lerLote(
        escopo,
        orgId,
        filiais,
        pedido.data,
        pedido.referenceMonth,
        pedido.referenceYear,
        pedido.kind,
      );
      res.json({
        total_pages: lote.totalPages,
        resumo: resumoDoLote(lote.parts),
        parts: lote.parts,
      });
    } catch (err) {
      falhaDoLote(res, err);
    }
  }

  /**
   * Publica a folha do mês: o arquivo é conferido de novo aqui — a prévia que
   * volta da tela não decide nada — e só as partes que conferem saem, cada
   * uma num PDF com as páginas daquela pessoa. O arquivo inteiro não é
   * guardado: ninguém alcança a página de outro. [B4-F]
   */
  async publishBatch(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const publisherId = actorUserId(auth);
      const pedido = pedidoDoLote(req, res);
      if (!pedido) return;
      const escopo = await scopeOfRequest(auth);
      const filiais = await filialDoLote(escopo, orgId, pedido.establishmentId);
      const lote = await lerLote(
        escopo,
        orgId,
        filiais,
        pedido.data,
        pedido.referenceMonth,
        pedido.referenceYear,
        pedido.kind,
      );
      const conferem = lote.parts.filter((part) => part.situacao === "CONFERE");
      if (conferem.length === 0) {
        res.status(422).json({
          message: "Nenhuma parte do arquivo confere. Nada foi publicado.",
          resumo: resumoDoLote(lote.parts),
          parts: lote.parts,
        });
        return;
      }

      let origem: PDFDocument;
      try {
        origem = await PDFDocument.load(pedido.data);
      } catch {
        res.status(422).json({ message: "Não foi possível dividir este PDF." });
        return;
      }

      const competencia = `${String(pedido.referenceMonth).padStart(2, "0")}-${pedido.referenceYear}`;
      const publicados: { user_id: string; payslip_id: string; substituiu: boolean }[] = [];
      for (const part of conferem) {
        const destino = await PDFDocument.create();
        const paginas = await destino.copyPages(
          origem,
          part.pages.map((page) => page - 1),
        );
        for (const pagina of paginas) destino.addPage(pagina);
        const bytes = Buffer.from(await destino.save());

        const { payslip, replaced } = await gravarHolerite({
          orgId,
          publisherId,
          userId: part.user_id!,
          referenceMonth: pedido.referenceMonth,
          referenceYear: pedido.referenceYear,
          kind: pedido.kind,
          fileName: `${KIND_FILE_PREFIX[pedido.kind]}-${competencia}-${part.registration}.pdf`,
          mimeType: "application/pdf",
          data: bytes,
          overrideReason: null,
        });
        publicados.push({ user_id: part.user_id!, payslip_id: payslip.id, substituiu: replaced });
      }

      const resumo = resumoDoLote(lote.parts);
      await writeAudit({
        organizationId: orgId,
        actorId: publisherId,
        action: "payslip.batch",
        entityType: "PayslipBatch",
        entityId: randomUUID(),
        after: {
          fileName: pedido.fileName,
          referenceMonth: pedido.referenceMonth,
          referenceYear: pedido.referenceYear,
          kind: pedido.kind,
          totalPages: lote.totalPages,
          published: publicados.length,
          replaced: publicados.filter((row) => row.substituiu).length,
          refused: resumo.de_fora,
        },
      });

      res.status(201).json({
        publicados: publicados.length,
        substituidos: publicados.filter((row) => row.substituiu).length,
        resumo,
        parts: lote.parts,
      });
    } catch (err) {
      falhaDoLote(res, err);
    }
  }

  /** Baixar a versão que foi substituída — a que a pessoa viu antes. [S5-F] */
  async downloadVersion(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const userId = actorUserId(auth);
      const versao = await prisma.payslipVersion.findFirst({
        where: { id: req.params.versionId, payslip: { organizationId: orgId } },
        include: { payslip: { select: { userId: true } } },
      });
      /* Versão de holerite de outra pessoa responde igual a inexistente. [C2-13] */
      if (!versao || versao.payslip.userId !== userId) {
        res.status(404).json({ message: "Versão não encontrada." });
        return;
      }
      const abs = resolveStoragePath(versao.storagePath);
      if (!fs.existsSync(abs)) {
        res.status(404).json({ message: "Arquivo não encontrado." });
        return;
      }
      res.download(abs, versao.fileName);
    } catch (err) {
      fail(res, err);
    }
  }

  async askQuestion(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const userId = actorUserId(auth);
      const payslip = await new Payslip().read.one({
        id: req.params.id,
        organizationId: orgId,
      });
      /* Holerite de outra pessoa responde igual a inexistente. [C2-13] */
      if (!payslip || payslip.userId !== userId) {
        res.status(404).json({ message: "Holerite não encontrado." });
        return;
      }
      const { body } = req.body as { body?: string };
      if (!body?.trim()) {
        res.status(400).json({ message: "Informe body." });
        return;
      }
      const question = await prisma.payslipQuestion.create({
        data: {
          payslipId: payslip.id,
          askedById: userId,
          body: body.trim(),
        },
        include: {
          askedBy: { select: { id: true, name: true } },
          answeredBy: { select: { id: true, name: true } },
        },
      });
      res.status(201).json({ question });
    } catch (err) {
      fail(res, err);
    }
  }

  async answerQuestion(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const userId = actorUserId(auth);
      const question = await prisma.payslipQuestion.findFirst({
        where: {
          id: req.params.questionId,
          payslipId: req.params.id,
          payslip: { organizationId: orgId },
        },
      });
      const holerite = question
        ? await prisma.payslip.findUnique({ where: { id: question.payslipId }, select: { establishmentId: true } })
        : null;
      if (!question || !holerite || !managesPersonRecord(await scopeOfRequest(auth), holerite)) {
        res.status(404).json(NOT_FOUND_BODY);
        return;
      }
      const { answer } = req.body as { answer?: string };
      if (!answer?.trim()) {
        res.status(400).json({ message: "Informe answer." });
        return;
      }
      const updated = await prisma.payslipQuestion.update({
        where: { id: question.id },
        data: {
          answer: answer.trim(),
          answeredById: userId,
          answeredAt: new Date(),
        },
        include: {
          askedBy: { select: { id: true, name: true } },
          answeredBy: { select: { id: true, name: true } },
        },
      });
      // Quem perguntou precisa saber que foi respondido. [S5-E] [CB-29]
      if (question.askedById !== userId) {
        await notify({
          organizationId: orgId,
          userId: question.askedById,
          kind: NotificationKind.PAYSLIP_ANSWERED,
          title: "O RH respondeu a sua dúvida do holerite",
          body: answer.trim().slice(0, 140),
          link: "/holerites",
          entityType: "PayslipQuestion",
          entityId: question.id,
        });
      }

      res.json({ question: updated });
    } catch (err) {
      fail(res, err);
    }
  }
}

export default new PayslipController();
