import { Request, Response } from "express";
import { AccessSuspensionReason, Prisma, WorkerBond } from "@prisma/client";
import { filialDaFicha } from "../helper/filial-da-ficha";
import { MATRICULA_FORA_DO_PADRAO, matriculaNoPadrao } from "../helper/matricula";
import prisma from "../model/prisma";
import { EmployeeProfile } from "../model/schema/EmployeeProfile/EmployeeProfile";
import { JobRole } from "../model/schema/JobRole/JobRole";
import { actorOrgId, actorUserId } from "../helper/org-scope";
import { writeAudit } from "../helper/audit";
import { isValidCpf, normalizeCpf } from "../helper/cpf";
import { parseBirthDate } from "../helper/birth-date";
import { apagaIdentidade, faltaNaIdentidade } from "../helper/identidade";
import {
  canChangePersonnelRecord,
  canManageModule,
  canReadModule,
  canSeeAllInModule,
  isReadOnlyRole,
} from "../helper/module-access";
import type { AuthRequest } from "../types/auth";
import {
  actionReadScope,
  managesPersonRecord,
  profileScope,
  scopeOfRequest,
  type UnitScope,
} from "../helper/unit-scope";
import { responderFalha } from "../helper/falha";

/**
 * A ficha de outra pessoa está ao alcance de quem vê o quadro: a empresa
 * inteira para a central; para gerente, supervisor e ADM loja, só as fichas
 * cuja unidade de trabalho atual é gerida. Fora disso responde como
 * inexistente. [C2-13]
 */
async function fichaNoEscopo(escopo: UnitScope, orgId: string, profileId: string): Promise<boolean> {
  if (escopo.wholeOrg) return true;
  const n = await prisma.employeeProfile.count({
    where: { id: profileId, organizationId: orgId, ...profileScope(escopo) },
  });
  return n > 0;
}

/** A função escolhida fica numa unidade gerida (para o recortado). [C2-13] */
async function funcaoNoEscopo(escopo: UnitScope, orgId: string, jobRoleId: string): Promise<boolean> {
  if (escopo.wholeOrg) return true;
  if (!escopo.managed.length) return false;
  const n = await prisma.jobRole.count({
    where: { id: jobRoleId, organizationId: orgId, sector: { establishmentId: { in: escopo.managed } } },
  });
  return n > 0;
}

/**
 * CPF da ficha: vazio é aceito (fica pendente); preenchido, tem de ser CPF de
 * verdade — 11 dígitos com os verificadores batendo. CNPJ não é CPF. [S5-N]
 */
function cpfDoColaborador(raw: unknown): string | null {
  if (raw === undefined || raw === null || String(raw).trim() === "") return null;
  const cpf = normalizeCpf(String(raw));
  if (!isValidCpf(cpf)) {
    throw Object.assign(new Error("CPF inválido — confira os números."), { status: 400 });
  }
  return cpf;
}

function fail(res: Response, err: unknown) {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    res.status(409).json({
      message:
        "Já existe ficha desta pessoa, com este CPF na empresa ou com esta matrícula na filial.",
    });
    return;
  }
  responderFalha(res, err);
}

function blank(v?: string | null) {
  return v && v.trim() !== "" ? v.trim() : null;
}

/**
 * Data do desligamento (`AAAA-MM-DD`), gravada como meia-noite UTC — é data
 * de calendário, não instante. Vazio é hoje; o futuro não se registra, porque
 * desligamento que ainda não aconteceu não corta acesso de ninguém.
 */
function dismissalDate(raw: unknown): Date {
  const hojeBrasilia = new Date(Date.now() - 3 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const value =
    raw === undefined || raw === null || String(raw).trim() === ""
      ? hojeBrasilia
      : String(raw).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw Object.assign(new Error("Data do desligamento inválida. Use AAAA-MM-DD."), {
      status: 400,
    });
  }
  if (value > hojeBrasilia) {
    throw Object.assign(
      new Error("O desligamento não pode ter data no futuro."),
      { status: 400 },
    );
  }
  return new Date(`${value}T00:00:00.000Z`);
}

function isRh(req: AuthRequest): boolean {
  return Boolean(req.actor && canManageModule(req.actor.permission, "colaboradores"));
}

/**
 * Desligar e mexer em CPF ou matrícula: só quem responde pelo quadro de
 * pessoal. Escrever em Colaboradores, por si, não dá esse poder. [OB-8]
 */
function cuidaDoQuadro(req: AuthRequest): boolean {
  return Boolean(req.actor && canChangePersonnelRecord(req.actor.permission));
}

function seesAll(req: AuthRequest): boolean {
  return Boolean(req.actor && canSeeAllInModule(req.actor.permission, "colaboradores"));
}

/**
 * A consulta (fiscal) vê quem é quem — nome, matrícula, função, setor,
 * admissão — sem CPF, telefone, login nem e-mail [S7-A], e sem o motivo do
 * desligamento: por que alguém saiu da empresa não é assunto da
 * fiscalização de segurança, e já era regra não expor isso a quem está do
 * lado de fora. [CB-43] [CB-39]
 */
function forViewer<
  T extends {
    taxId?: unknown;
    phone?: unknown;
    birthDate?: unknown;
    user?: unknown;
    dismissalReason?: unknown;
  },
>(req: AuthRequest, profile: T): T {
  if (!req.actor || !isReadOnlyRole(req.actor.permission)) return profile;
  const user = profile.user as { id: string; name: string } | undefined;
  return {
    ...profile,
    taxId: null,
    phone: null,
    /* O nascimento segue a regra do CPF: quem não vê um não vê o outro. [C1-7] */
    ...("birthDate" in profile ? { birthDate: null } : {}),
    ...("dismissalReason" in profile ? { dismissalReason: null } : {}),
    user: user ? { id: user.id, name: user.name } : user,
  };
}

/**
 * O que mudou na ficha, campo a campo, com o valor de antes e o de agora.
 *
 * O histórico registrava "Ficha alterada" e nada mais: função, vínculo,
 * empresa contratada, CPF e matrícula ficavam gravados sem o antes nem o
 * depois, e não dava para saber o que alguém tinha mudado. [CB-54]
 */
const CAMPOS_DA_FICHA: Record<string, string> = {
  registration: "matrícula",
  taxId: "CPF",
  phone: "telefone",
  jobRoleId: "função",
  establishmentId: "filial",
  bond: "vínculo",
  contractorId: "empresa contratada",
  admittedAt: "admissão",
  birthDate: "nascimento",
  dismissedAt: "desligamento",
};

/** Campos que não se mostram a quem não pode vê-los na própria ficha. [CB-43] */
const CAMPOS_RESERVADOS = new Set(["taxId", "phone", "birthDate"]);

function comoTexto(valor: unknown): string | null {
  if (valor === null || valor === undefined) return null;
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  return String(valor);
}

export function diffDaFicha(
  antes: Record<string, unknown>,
  depois: Record<string, unknown>,
): { field: string; label: string; from: string | null; to: string | null }[] {
  const mudou: { field: string; label: string; from: string | null; to: string | null }[] = [];
  for (const [campo, label] of Object.entries(CAMPOS_DA_FICHA)) {
    const de = comoTexto(antes[campo]);
    const para = comoTexto(depois[campo]);
    if (de !== para) mudou.push({ field: campo, label, from: de, to: para });
  }
  return mudou;
}

class EmployeeProfileController {
  async list(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const includeDismissed = req.query.include_dismissed === "true";
      const jobRoleId = req.query.job_role_id as string | undefined;
      /*
        Filtro por filial; "sem" lista as fichas sem filial, que o RH
        completa depois da migração da C3-2. [C3-2]
      */
      const filial = req.query.establishment_id as string | undefined;

      // Colaborador sem RH só vê o próprio perfil.
      if (!seesAll(auth)) {
        const mine = await prisma.employeeProfile.findFirst({
          where: { organizationId: orgId, userId: actorUserId(auth) },
          include: {
            user: { select: { id: true, name: true, login: true, email: true } },
            jobRole: { select: { id: true, name: true } },
            establishment: { select: { id: true, name: true } },
          },
        });
        res.json({ profiles: mine ? [mine] : [] });
        return;
      }

      const escopo = await scopeOfRequest(auth);
      const rows = await prisma.employeeProfile.findMany({
        where: {
          organizationId: orgId,
          ...(includeDismissed ? {} : { dismissedAt: null }),
          ...(jobRoleId ? { jobRoleId } : {}),
          ...(filial ? { establishmentId: filial === "sem" ? null : filial } : {}),
          /* Gerente, supervisor e ADM loja: as fichas das unidades geridas. [C2-13] */
          ...profileScope(escopo),
        },
        orderBy: { createdAt: "desc" },
        include: {
          user: { select: { id: true, name: true, login: true, email: true } },
          jobRole: { select: { id: true, name: true } },
          contractor: { select: { id: true, name: true } },
          establishment: { select: { id: true, name: true } },
        },
      });
      res.json({ profiles: rows.map((p) => forViewer(auth, p)) });
    } catch (err) {
      fail(res, err);
    }
  }

  async get(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const profile = await prisma.employeeProfile.findFirst({
        where: { id: req.params.id, organizationId: orgId },
        include: {
          user: { select: { id: true, name: true, login: true, email: true } },
          jobRole: { select: { id: true, name: true, sectorId: true } },
          establishment: { select: { id: true, name: true } },
        },
      });
      const alcanca =
        profile &&
        (profile.userId === actorUserId(auth) ||
          (seesAll(auth) && (await fichaNoEscopo(await scopeOfRequest(auth), orgId, profile.id))));
      if (!profile || !alcanca) {
        res.status(404).json({ message: "Perfil não encontrado." });
        return;
      }
      res.json({ profile: forViewer(auth, profile) });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * A ficha da pessoa: tudo o que a empresa tem sobre o vínculo dela, numa
   * tela — cadastro, função, acesso ao portal, o que a função exige e o que
   * ela cumpriu, a ordem de serviço e as ações no nome dela. [S6-C]
   *
   * Cada bloco respeita o módulo de onde vem: exame ocupacional só para quem
   * cuida de Saúde; ação só para quem lê o plano de ação.
   */
  async file(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const userId = actorUserId(auth);

      const profile = await prisma.employeeProfile.findFirst({
        where: { id: req.params.id, organizationId: orgId },
        include: {
          user: { select: { id: true, name: true, login: true, email: true, active: true } },
          dismissedBy: { select: { id: true, name: true } },
          contractor: { select: { id: true, name: true, taxId: true, relation: true } },
          establishment: { select: { id: true, name: true } },
          jobRole: {
            select: {
              id: true,
              name: true,
              description: true,
              cbo2002: true,
              sector: {
                select: { id: true, name: true, establishment: { select: { id: true, name: true } } },
              },
            },
          },
        },
      });
      const propria = profile?.userId === userId;
      const escopo = await scopeOfRequest(auth);
      const alcanca =
        profile && (propria || (seesAll(auth) && (await fichaNoEscopo(escopo, orgId, profile.id))));
      if (!profile || !alcanca) {
        res.status(404).json({ message: "Ficha não encontrada." });
        return;
      }

      const veSaude = Boolean(
        auth.actor && canSeeAllInModule(auth.actor.permission, "saude"),
      );
      const veAcoes = Boolean(
        auth.actor && canReadModule(auth.actor.permission, "acoes"),
      );

      const [membership, exigencias, certificados, exames, ordem, acoes, historico] =
        await Promise.all([
          prisma.membership.findFirst({
            where: { userId: profile.userId, organizationId: orgId },
            select: {
              role: true,
              accessExpiresAt: true,
              suspendedAt: true,
              suspensionReason: true,
            },
          }),
          profile.jobRoleId
            ? prisma.jobRoleRequirement.findMany({
                where: { organizationId: orgId, jobRoleId: profile.jobRoleId },
                select: { id: true, kind: true, name: true, validityMonths: true },
                orderBy: { name: "asc" },
              })
            : Promise.resolve([]),
          prisma.workerCertificate.findMany({
            where: { organizationId: orgId, userId: profile.userId },
            select: {
              id: true,
              requirementId: true,
              name: true,
              status: true,
              issuedAt: true,
              expiresAt: true,
              storagePath: true,
              establishmentId: true,
            },
            orderBy: { createdAt: "desc" },
          }),
          veSaude || propria
            ? prisma.occupationalExam.findMany({
                where: { organizationId: orgId, userId: profile.userId },
                select: { id: true, kind: true, performedAt: true, dueAt: true },
                orderBy: { performedAt: "desc" },
                take: 10,
              })
            : Promise.resolve([]),
          profile.jobRoleId
            ? prisma.serviceOrder.findFirst({
                where: { organizationId: orgId, jobRoleId: profile.jobRoleId },
                orderBy: { version: "desc" },
                select: {
                  id: true,
                  version: true,
                  issuedAt: true,
                  acks: {
                    where: { userId: profile.userId },
                    select: { acknowledgedAt: true },
                  },
                },
              })
            : Promise.resolve(null),
          veAcoes
            ? prisma.action.findMany({
                /* As ações dela que quem abre a ficha vê no Plano de ação. [C2-13] */
                where: { organizationId: orgId, assigneeId: profile.userId, AND: [actionReadScope(escopo)] },
                select: { id: true, title: true, status: true, dueDate: true },
                orderBy: { dueDate: "asc" },
                take: 20,
              })
            : Promise.resolve([]),
          prisma.auditEvent.findMany({
            where: {
              organizationId: orgId,
              entityType: "EmployeeProfile",
              entityId: profile.id,
            },
            orderBy: { createdAt: "desc" },
            take: 20,
            select: {
              id: true,
              action: true,
              createdAt: true,
              /** O que mudou, de quê para quê. [CB-54] */
              context: true,
              actor: { select: { name: true } },
            },
          }),
        ]);

      const agora = new Date();
      /*
        A situação da exigência é da pessoa hoje e conta todo certificado
        dela. O certificado em si segue o recorte do registro: o gravado em
        outra unidade, ou antes da unidade no registro, fica com a central.
        [C2-13]
      */
      const certificadoVisivel = (c: { establishmentId: string | null }) =>
        propria || managesPersonRecord(escopo, c);
      const porExigencia = new Map<string, (typeof certificados)[number]>();
      for (const c of certificados) {
        if (c.requirementId && !porExigencia.has(c.requirementId)) {
          porExigencia.set(c.requirementId, c);
        }
      }

      /* Mesma regra do perfil: quem só consulta não vê CPF nem telefone. [CB-43] */
      const escondeReservado = Boolean(
        auth.actor && isReadOnlyRole(auth.actor.permission),
      );
      res.json({
        profile: forViewer(auth, profile),
        membership: membership
          ? {
              role: membership.role,
              access_expires_at: membership.accessExpiresAt,
              suspended_at: membership.suspendedAt,
              suspension_reason: membership.suspensionReason,
              access_active:
                profile.user.active &&
                !membership.suspendedAt &&
                !(membership.accessExpiresAt && membership.accessExpiresAt <= agora),
            }
          : null,
        requirements: exigencias.map((q) => {
          const cert = porExigencia.get(q.id);
          // Aceito mas vencido não é "em dia": é o caso que mais engana.
          const situacao = !cert
            ? "missing"
            : cert.status !== "APPROVED"
              ? cert.status.toLowerCase()
              : cert.expiresAt && cert.expiresAt <= agora
                ? "expired"
                : "ok";
          return {
            id: q.id,
            kind: q.kind,
            name: q.name,
            validity_months: q.validityMonths,
            status: situacao,
            certificate: cert && certificadoVisivel(cert)
              ? {
                  id: cert.id,
                  name: cert.name,
                  issued_at: cert.issuedAt,
                  expires_at: cert.expiresAt,
                  has_file: Boolean(cert.storagePath),
                }
              : null,
          };
        }),
        certificates: certificados.filter(certificadoVisivel).map(({ storagePath, establishmentId: _unidade, ...c }) => ({
          ...c,
          has_file: Boolean(storagePath),
        })),
        exams: exames,
        service_order: ordem
          ? {
              id: ordem.id,
              version: ordem.version,
              issued_at: ordem.issuedAt,
              acknowledged_at: ordem.acks[0]?.acknowledgedAt ?? null,
            }
          : null,
        actions: acoes,
        history: historico.map((h) => ({
          id: h.id,
          action: h.action,
          at: h.createdAt,
          who: h.actor?.name ?? "sistema",
          /*
            O que mudou, de quê para quê [CB-54] — com CPF e telefone fora
            para quem não os vê na própria ficha, que é a mesma regra do
            CB-43: o histórico não pode ser a porta dos fundos.
          */
          changes: (
            ((h.context as { changes?: unknown } | null)?.changes ?? []) as {
              field: string;
              label: string;
              from: string | null;
              to: string | null;
            }[]
          ).map((m) =>
            escondeReservado && CAMPOS_RESERVADOS.has(m.field)
              ? { ...m, from: null, to: null, hidden: true }
              : { ...m, hidden: false },
          ),
        })),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  async getMine(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const userId = actorUserId(auth);
      const profile = await prisma.employeeProfile.findFirst({
        where: { organizationId: orgId, userId },
        include: {
          user: { select: { id: true, name: true, login: true, email: true } },
          jobRole: { select: { id: true, name: true } },
        },
      });
      if (!profile) {
        res.status(404).json({ message: "Você ainda não tem perfil nesta organização." });
        return;
      }
      res.json({ profile });
    } catch (err) {
      fail(res, err);
    }
  }

  async create(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const actorId = actorUserId(auth);
      const {
        user_id,
        registration,
        tax_id,
        birth_date,
        phone,
        job_role_id,
        establishment_id,
        admitted_at,
      } = req.body as {
        user_id?: string;
        registration?: string;
        tax_id?: string;
        birth_date?: string;
        phone?: string;
        job_role_id?: string;
        establishment_id?: string;
        admitted_at?: string;
      };

      if (!user_id) {
        res.status(400).json({ message: "Informe user_id." });
        return;
      }
      /* A ficha nasce com matrícula, CPF e nascimento: é com eles que a pessoa entra. (23/11) */
      const falta = faltaNaIdentidade({ nascimento: birth_date, cpf: tax_id, matricula: registration });
      if (falta) {
        res.status(400).json({ message: falta });
        return;
      }
      const birthDate = parseBirthDate(birth_date);

      const membership = await prisma.membership.findFirst({
        where: { userId: user_id, organizationId: orgId },
      });
      if (!membership) {
        res.status(400).json({
          message: "Usuário não é membro desta organização.",
        });
        return;
      }

      /*
        Gerente e ADM loja só cadastram numa função das unidades geridas: sem
        função, a ficha ficaria fora do alcance de quem a criou. [C2-13]
      */
      const escopoCriacao = await scopeOfRequest(auth);
      if (!escopoCriacao.wholeOrg && !job_role_id) {
        res.status(400).json({ message: "Escolha a função, numa unidade sob sua responsabilidade." });
        return;
      }
      if (job_role_id) {
        const role = await new JobRole().read.one({
          id: job_role_id,
          organizationId: orgId,
          archivedAt: null,
        });
        if (!role || !(await funcaoNoEscopo(escopoCriacao, orgId, job_role_id))) {
          res.status(400).json({ message: "Função (job_role) inválida." });
          return;
        }
      }

      /*
        A ficha nasce com filial: a da função ou, sem função, a escolhida. A
        matrícula é única por filial, e é a filial que diz de qual CNPJ a
        pessoa é. Com uma filial só na empresa, ela é a de todos. [C3-2]
      */
      const filial = await filialDaFicha(orgId, {
        jobRoleId: job_role_id ?? null,
        establishmentId: establishment_id ?? null,
      });
      if (!filial.ok) {
        res.status(400).json({ message: filial.message, field: filial.field });
        return;
      }
      if (!filial.establishmentId) {
        res.status(400).json({ message: "Escolha a filial.", field: "establishment_id" });
        return;
      }

      const matricula = blank(registration);
      if (matricula && !matriculaNoPadrao(matricula)) {
        res.status(400).json({ message: MATRICULA_FORA_DO_PADRAO, field: "registration" });
        return;
      }

      const taxId = cpfDoColaborador(tax_id);

      const profile = await new EmployeeProfile().create.new({
        organizationId: orgId,
        userId: user_id,
        registration: matricula,
        taxId,
        birthDate,
        phone: blank(phone),
        jobRoleId: job_role_id ?? null,
        establishmentId: filial.establishmentId,
        admittedAt: admitted_at ? new Date(admitted_at) : null,
      });

      await writeAudit({
        organizationId: orgId,
        actorId,
        action: "employee_profile.create",
        entityType: "EmployeeProfile",
        entityId: profile.id,
        after: { userId: profile.userId, registration: profile.registration },
      });

      res.status(201).json({ profile });
    } catch (err) {
      fail(res, err);
    }
  }

  async update(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const actorId = actorUserId(auth);
      const current = await new EmployeeProfile().read.one({
        id: req.params.id,
        organizationId: orgId,
      });
      const body = req.body as Record<string, unknown>;
      const rh = isRh(auth);
      const isOwner = current?.userId === actorUserId(auth);
      const escopo = await scopeOfRequest(auth);
      /*
        Fora do alcance responde como inexistente; visível mas sem poder de
        editar (o supervisor vê a equipe), recusa. [C2-13]
      */
      const visivel =
        current &&
        (isOwner || ((rh || seesAll(auth)) && (await fichaNoEscopo(escopo, orgId, current.id))));
      if (!current || !visivel) {
        res.status(404).json({ message: "Perfil não encontrado." });
        return;
      }

      // Sem RH: só telefone próprio.
      if (!rh) {
        if (!isOwner) {
          res.status(403).json({ message: "Sem permissão." });
          return;
        }
        const profile = await new EmployeeProfile().update.one(
          { id: current.id, organizationId: orgId },
          {
            ...(body.phone !== undefined
              ? { phone: blank(body.phone as string) }
              : {}),
          },
        );
        res.json({ profile });
        return;
      }

      /*
        Gerente e ADM loja não levam a pessoa para fora das unidades geridas:
        a nova função fica numa delas, e tirar a função não é com eles. [C2-13]
      */
      // Ficha que já está sem função: o vazio que a tela manda não muda nada.
      if (!escopo.wholeOrg && body.job_role_id !== undefined && !body.job_role_id && current.jobRoleId) {
        res.status(400).json({ message: "Função (job_role) inválida." });
        return;
      }
      if (body.job_role_id) {
        const role = await new JobRole().read.one({
          id: body.job_role_id as string,
          organizationId: orgId,
          archivedAt: null,
        });
        if (!role || !(await funcaoNoEscopo(escopo, orgId, body.job_role_id as string))) {
          res.status(400).json({ message: "Função (job_role) inválida." });
          return;
        }
      }

      /*
        Troca de filial. Com função, a filial é a da função: trocar só a
        filial e manter uma função de outra filial é recusado (o banco
        voltaria a filial em silêncio). Gerente e ADM loja só levam a ficha
        para uma unidade gerida. [C3-2]
      */
      let novaFilial: string | undefined;
      if (body.establishment_id !== undefined) {
        const funcaoFinal =
          body.job_role_id !== undefined ? (body.job_role_id as string) || null : current.jobRoleId;
        const filial = await filialDaFicha(orgId, {
          jobRoleId: funcaoFinal,
          establishmentId: (body.establishment_id as string) || null,
        });
        if (!filial.ok) {
          res.status(400).json({ message: filial.message, field: filial.field });
          return;
        }
        if (!filial.establishmentId || !body.establishment_id) {
          res.status(400).json({ message: "Escolha a filial.", field: "establishment_id" });
          return;
        }
        if (!escopo.wholeOrg && !escopo.managed.includes(filial.establishmentId)) {
          res.status(400).json({ message: "Filial inválida.", field: "establishment_id" });
          return;
        }
        novaFilial = filial.establishmentId;
      } else if (body.job_role_id) {
        const filial = await filialDaFicha(orgId, { jobRoleId: body.job_role_id as string });
        if (filial.ok && filial.establishmentId) novaFilial = filial.establishmentId;
      }

      // CPF e matrícula são identidade: não entram por escrita comum. [OB-8]
      // O nascimento também: é um dos dados do primeiro acesso. [C1-7]
      if (
        (body.tax_id !== undefined ||
          body.registration !== undefined ||
          body.birth_date !== undefined) &&
        !cuidaDoQuadro(auth)
      ) {
        res.status(403).json({
          message: "CPF, matrícula e nascimento só podem ser alterados pelo RH.",
          code: "PERSONNEL_RECORD_ONLY",
        });
        return;
      }
      /* Apagar matrícula, CPF ou nascimento é recusado; chave ausente não muda nada. (23/11) */
      const apaga = apagaIdentidade(body, current);
      if (apaga) {
        res.status(400).json({ message: apaga });
        return;
      }
      // Encerrar o vínculo tem rota própria, com data e motivo. [S5-H] [OB-8]
      if (body.dismissed_at !== undefined && !cuidaDoQuadro(auth)) {
        res.status(403).json({
          message: "O desligamento só pode ser registrado pelo RH.",
          code: "PERSONNEL_RECORD_ONLY",
        });
        return;
      }

      if (body.registration !== undefined) {
        const matricula = blank(body.registration as string);
        if (matricula && !matriculaNoPadrao(matricula)) {
          res.status(400).json({ message: MATRICULA_FORA_DO_PADRAO, field: "registration" });
          return;
        }
      }

      let taxId: string | null | undefined;
      if (body.tax_id !== undefined) {
        taxId = cpfDoColaborador(body.tax_id);
      }
      const birthDate =
        body.birth_date !== undefined ? parseBirthDate(body.birth_date) : undefined;

      // Vínculo e empresa contratada andam juntos: empregado não pertence a
      // contratada, e terceirizado sem empresa deixa a lacuna à mostra. [S1-G]
      const bond =
        body.bond !== undefined ? (String(body.bond) as WorkerBond) : undefined;
      if (bond !== undefined && !Object.values(WorkerBond).includes(bond)) {
        res.status(400).json({
          message: `Vínculo inválido. Use: ${Object.values(WorkerBond).join(", ")}.`,
        });
        return;
      }
      const contractorId =
        body.contractor_id !== undefined
          ? blank(body.contractor_id as string)
          : undefined;
      if (contractorId) {
        const contratada = await prisma.contractor.findFirst({
          where: { id: contractorId, organizationId: orgId, archivedAt: null },
          select: { id: true },
        });
        if (!contratada) {
          res.status(400).json({ message: "Empresa contratada inválida." });
          return;
        }
      }
      const vinculoFinal = bond ?? current.bond;
      const contratadaFinal =
        contractorId !== undefined ? contractorId : current.contractorId;
      if (contratadaFinal && vinculoFinal === WorkerBond.EMPLOYEE) {
        res.status(400).json({
          message: "Empregado não pertence a empresa contratada — mude o vínculo antes.",
        });
        return;
      }

      const profile = await new EmployeeProfile().update.one(
        { id: current.id, organizationId: orgId },
        {
          ...(body.registration !== undefined
            ? { registration: blank(body.registration as string) }
            : {}),
          ...(taxId !== undefined ? { taxId } : {}),
          ...(birthDate !== undefined ? { birthDate } : {}),
          ...(body.phone !== undefined
            ? { phone: blank(body.phone as string) }
            : {}),
          ...(body.job_role_id !== undefined
            ? { jobRoleId: (body.job_role_id as string) || null }
            : {}),
          ...(novaFilial !== undefined ? { establishmentId: novaFilial } : {}),
          ...(bond !== undefined ? { bond } : {}),
          ...(contractorId !== undefined ? { contractorId } : {}),
          ...(body.admitted_at !== undefined
            ? {
                admittedAt: body.admitted_at
                  ? new Date(String(body.admitted_at))
                  : null,
              }
            : {}),
          ...(body.dismissed_at !== undefined
            ? {
                dismissedAt: body.dismissed_at
                  ? new Date(String(body.dismissed_at))
                  : null,
              }
            : {}),
        },
      );

      /*
        Antes ficava só "Ficha alterada". O que mudou, de quê para quê, é o
        que a trilha existe para responder. [CB-54]
      */
      const mudancas = diffDaFicha(
        current as unknown as Record<string, unknown>,
        (profile ?? current) as unknown as Record<string, unknown>,
      );
      await writeAudit({
        organizationId: orgId,
        actorId,
        action: "employee_profile.update",
        entityType: "EmployeeProfile",
        entityId: current.id,
        before: Object.fromEntries(mudancas.map((m) => [m.field, m.from])),
        after: Object.fromEntries(mudancas.map((m) => [m.field, m.to])),
        context: { changes: mudancas },
      });

      res.json({ profile });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Registra o desligamento: data, motivo, quem registrou — e CORTA O ACESSO.
   *
   * Desligar e deixar a pessoa entrando é o defeito: ela continua vendo
   * holerite, mural e documento da empresa. Sai na hora, mesmo com sessão
   * aberta, pelo mesmo mecanismo do prazo do fiscal. [S5-H]
   */
  async dismiss(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const actorId = actorUserId(auth);
      const current = await new EmployeeProfile().read.one({
        id: req.params.id,
        organizationId: orgId,
        dismissedAt: null,
      });
      if (!current) {
        res.status(404).json({ message: "Perfil ativo não encontrado." });
        return;
      }

      // Ninguém registra a própria saída: é ato do empregador sobre o
      // empregado, e quem registra perde o acesso no mesmo instante — ficaria
      // trancado do lado de fora no meio da operação. [S5-H]
      if (current.userId === actorId) {
        res.status(400).json({
          message:
            "Outra pessoa do RH registra o seu desligamento — registrar o próprio tiraria seu acesso na hora.",
        });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const dismissedAt = dismissalDate(body.dismissed_at);
      if (current.admittedAt && dismissedAt < current.admittedAt) {
        res.status(400).json({
          message: "O desligamento não pode ser anterior à admissão.",
        });
        return;
      }

      const agora = new Date();
      const profile = await prisma.$transaction(async (tx) => {
        const updated = await tx.employeeProfile.update({
          where: { id: current.id },
          data: {
            dismissedAt,
            dismissalReason: blank(body.reason as string),
            dismissedById: actorId,
          },
          include: {
            user: { select: { id: true, name: true, login: true, email: true } },
            jobRole: { select: { id: true, name: true } },
            dismissedBy: { select: { id: true, name: true } },
          },
        });

        /*
          O corte do desligamento tem campo próprio: antes ia no mesmo
          `accessExpiresAt` do prazo do fiscal, e as duas coisas apareciam
          iguais na tela e na recusa de entrada. [CB-39]
        */
        await tx.membership.updateMany({
          where: { userId: current.userId, organizationId: orgId },
          data: {
            suspendedAt: agora,
            suspensionReason: AccessSuspensionReason.DISMISSAL,
            suspendedById: actorId,
          },
        });
        await tx.token.deleteMany({ where: { userId: current.userId } });

        return updated;
      });

      await writeAudit({
        organizationId: orgId,
        actorId,
        action: "employee_profile.dismiss",
        entityType: "EmployeeProfile",
        entityId: current.id,
        after: {
          dismissedAt: profile.dismissedAt,
          reason: profile.dismissalReason,
        },
      });

      res.json({ profile, access_revoked: true });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Desligamento registrado por engano: desfaz e devolve o acesso. [S5-H] */
  async reinstate(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const actorId = actorUserId(auth);
      const current = await prisma.employeeProfile.findFirst({
        where: { id: req.params.id, organizationId: orgId },
      });
      if (!current || !current.dismissedAt) {
        res.status(404).json({ message: "Perfil desligado não encontrado." });
        return;
      }

      const profile = await prisma.$transaction(async (tx) => {
        const updated = await tx.employeeProfile.update({
          where: { id: current.id },
          data: { dismissedAt: null, dismissalReason: null, dismissedById: null },
          include: {
            user: { select: { id: true, name: true, login: true, email: true } },
            jobRole: { select: { id: true, name: true } },
          },
        });
        // Devolve só o que o desligamento tirou: suspensão manual e prazo
        // do fiscal continuam de pé.
        await tx.membership.updateMany({
          where: {
            userId: current.userId,
            organizationId: orgId,
            suspensionReason: AccessSuspensionReason.DISMISSAL,
          },
          data: { suspendedAt: null, suspensionReason: null, suspendedById: null },
        });
        return updated;
      });

      await writeAudit({
        organizationId: orgId,
        actorId,
        action: "employee_profile.reinstate",
        entityType: "EmployeeProfile",
        entityId: current.id,
        before: {
          dismissedAt: current.dismissedAt,
          reason: current.dismissalReason,
        },
      });

      res.json({ profile });
    } catch (err) {
      fail(res, err);
    }
  }
}

export default new EmployeeProfileController();
