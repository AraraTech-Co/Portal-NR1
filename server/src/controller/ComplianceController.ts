import { Request, Response } from "express";
import prisma from "../model/prisma";
import { TrainingAudience } from "@prisma/client";
import { actorOrgId, actorUserId } from "../helper/org-scope";
import { writeAudit } from "../helper/audit";
import {
  canManageModule,
  canSeeAllInModule,
  isReadOnlyRole,
} from "../helper/module-access";
import {
  assertSize,
  buildPrivateStoragePath,
  writeEvidenceFile,
} from "../helper/uploads";
import {
  CERTIFICATE_STATUSES,
  EXAM_KIND_DEFAULT,
  EXAM_KIND_VALUES,
  REQUIREMENT_KIND_VALUES,
  isCertificateStatus,
  isExamKind,
  isRequirementKind,
} from "../constants";
import { sendPrivateFile } from "../helper/send-private-file";
import type { AuthRequest } from "../types/auth";
import {
  currentUnitOf,
  managesPerson,
  managesPersonRecord,
  personRecordScope,
  scopeOfRequest,
} from "../helper/unit-scope";

/** A pessoa é desta empresa e está ao alcance de quem registra. [C2-13] */
async function pessoaAlcancavel(auth: AuthRequest, orgId: string, userId: string): Promise<boolean> {
  const vinculo = await prisma.membership.findFirst({
    where: { userId, organizationId: orgId },
    select: { id: true },
  });
  return vinculo !== null && (await managesPerson(await scopeOfRequest(auth), userId));
}

function fail(res: Response, err: unknown) {
  const e = err as { status?: number; message?: string };
  res.status(e.status || 500).json({ message: e.message || "Erro interno." });
}

function blank(v?: string | null) {
  return v && v.trim() !== "" ? v.trim() : null;
}

function isRh(req: AuthRequest) {
  return Boolean(req.actor && canManageModule(req.actor.permission, "saude"));
}

/** Exigências por função + certificados do trabalhador + exames (ASO). */
function seesAll(req: AuthRequest): boolean {
  return Boolean(req.actor && canSeeAllInModule(req.actor.permission, "saude"));
}

class ComplianceController {
  async listRequirements(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const jobRoleId = req.query.job_role_id as string | undefined;
      const rows = await prisma.jobRoleRequirement.findMany({
        where: {
          organizationId: orgId,
          ...(jobRoleId ? { jobRoleId } : {}),
        },
        orderBy: { createdAt: "desc" },
        include: {
          jobRole: { select: { id: true, name: true } },
          training: { select: { id: true, title: true } },
        },
      });
      res.json({ requirements: rows });
    } catch (err) {
      fail(res, err);
    }
  }

  async createRequirement(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const {
        job_role_id,
        kind,
        name,
        description,
        training_id,
        validity_months,
      } = req.body as Record<string, unknown>;

      if (!job_role_id || !name || typeof name !== "string") {
        res.status(400).json({ message: "Informe job_role_id e name." });
        return;
      }
      const resolvedKind =
        kind && isRequirementKind(String(kind))
          ? String(kind)
          : "CERTIFICATE";
      if (kind && !isRequirementKind(String(kind))) {
        res.status(400).json({
          message: `kind inválido. Use: ${REQUIREMENT_KIND_VALUES.join(", ")}.`,
        });
        return;
      }

      const role = await prisma.jobRole.findFirst({
        where: {
          id: String(job_role_id),
          organizationId: orgId,
          archivedAt: null,
        },
      });
      if (!role) {
        res.status(400).json({ message: "Função inválida." });
        return;
      }

      /*
        A exigência deixaria o colaborador pendente de um curso que ele não vê.
        O curso da gestão não vira exigência; e o curso ligado é da empresa.
        [F4-1]
      */
      if (training_id) {
        const curso = await prisma.training.findFirst({
          where: { id: String(training_id), organizationId: orgId },
          select: { audience: true },
        });
        if (!curso) {
          res.status(400).json({ message: "Treinamento inválido." });
          return;
        }
        if (curso.audience === TrainingAudience.MANAGEMENT) {
          res.status(400).json({ message: "Treinamento da gestão não vira exigência de função." });
          return;
        }
      }

      const row = await prisma.jobRoleRequirement.create({
        data: {
          organizationId: orgId,
          jobRoleId: String(job_role_id),
          kind: resolvedKind as never,
          name: name.trim(),
          description: blank(description as string),
          trainingId: (training_id as string) || null,
          validityMonths: (validity_months as number) ?? null,
        },
      });
      /*
        A exigência decide quem o Painel conta "em dia" no treinamento: quem
        a criou e quando precisa ficar registrado. [CB-75]
      */
      await writeAudit({
        organizationId: orgId,
        actorId: actorUserId(auth),
        action: "job_role_requirement.create",
        entityType: "JobRoleRequirement",
        entityId: row.id,
        after: {
          jobRoleId: row.jobRoleId,
          kind: row.kind,
          name: row.name,
          trainingId: row.trainingId,
          validityMonths: row.validityMonths,
        },
      });
      res.status(201).json({ requirement: row });
    } catch (err) {
      fail(res, err);
    }
  }

  async listCertificates(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const userId = actorUserId(auth);
      const rows = await prisma.workerCertificate.findMany({
        where: {
          organizationId: orgId,
          ...(!seesAll(auth) ? { userId } : personRecordScope(await scopeOfRequest(auth))),
          ...(req.query.user_id && seesAll(auth)
            ? { userId: String(req.query.user_id) }
            : {}),
        },
        orderBy: { createdAt: "desc" },
        include: { user: { select: { id: true, name: true } } },
      });
      res.json({
        certificates: rows.map(({ storagePath, ...c }) => ({ ...c, has_file: Boolean(storagePath) })),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  async createCertificate(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const actorId = actorUserId(auth);
      const body = req.body as Record<string, unknown>;
      const targetUserId = isRh(auth) && body.user_id
        ? String(body.user_id)
        : actorId;
      if (!body.name || typeof body.name !== "string") {
        res.status(400).json({ message: "Informe name." });
        return;
      }
      /* Pessoa de outra empresa (ou fora do alcance): inexistente. [C2-13] */
      if (targetUserId !== actorId && !(await pessoaAlcancavel(auth, orgId, targetUserId))) {
        res.status(400).json({ message: "Pessoa não encontrada nesta empresa." });
        return;
      }
      /* Exigência de outra empresa: inexistente. */
      if (body.requirement_id) {
        const exigencia = await prisma.jobRoleRequirement.count({
          where: { id: String(body.requirement_id), organizationId: orgId },
        });
        if (!exigencia) {
          res.status(400).json({ message: "Exigência não encontrada." });
          return;
        }
      }

      let storagePath: string | null = null;
      let fileName: string | null = null;
      if (body.file_name && body.mime_type) {
        const data = body.content_base64
          ? Buffer.from(String(body.content_base64), "base64")
          : Buffer.alloc(0);
        assertSize(data.length || 0);
        const built = buildPrivateStoragePath(
          orgId,
          "worker-certs",
          String(body.mime_type),
        );
        writeEvidenceFile(built.absolutePath, data);
        storagePath = built.storagePath;
        fileName = String(body.file_name).trim();
      }

      const certificate = await prisma.workerCertificate.create({
        data: {
          organizationId: orgId,
          userId: targetUserId,
          /* A unidade da pessoa quando o certificado chega. [C2-13] */
          establishmentId: await currentUnitOf(orgId, targetUserId),
          requirementId: (body.requirement_id as string) || null,
          name: String(body.name).trim(),
          storagePath,
          fileName,
          issuedAt: body.issued_at
            ? new Date(String(body.issued_at))
            : null,
          expiresAt: body.expires_at
            ? new Date(String(body.expires_at))
            : null,
          status: CERTIFICATE_STATUSES.PENDING,
        },
      });
      const { storagePath: _interno, ...created } = certificate;
      res.status(201).json({ certificate: { ...created, has_file: Boolean(storagePath) } });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Arquivo do certificado: para quem é dono, quem cuida de Saúde e a
   * consulta (fiscal). Certificado de curso não é dado de saúde. [S5-K]
   */
  async certificateFile(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const certificate = await prisma.workerCertificate.findFirst({
        where: { id: req.params.id, organizationId: orgId },
        select: { userId: true, storagePath: true, fileName: true, establishmentId: true },
      });
      /* Quem vê o de terceiros, só das unidades sob sua gestão. [C2-13] */
      const alcanca =
        certificate &&
        (certificate.userId === actorUserId(auth) ||
          (seesAll(auth) && managesPersonRecord(await scopeOfRequest(auth), certificate)));
      if (!certificate || !alcanca) {
        res.status(404).json({ message: "Certificado não encontrado." });
        return;
      }
      sendPrivateFile(res, certificate, "Este certificado foi registrado sem arquivo.");
    } catch (err) {
      fail(res, err);
    }
  }

  async reviewCertificate(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const reviewerId = actorUserId(auth);
      const current = await prisma.workerCertificate.findFirst({
        where: { id: req.params.id, organizationId: orgId },
      });
      /* Fora das unidades geridas responde como inexistente. [C2-13] */
      if (!current || !managesPersonRecord(await scopeOfRequest(auth), current)) {
        res.status(404).json({ message: "Certificado não encontrado." });
        return;
      }
      /*
        Quem manda o comprovante não é quem o aceita. A trava já existia no
        atestado ("Outra pessoa do RH decide o seu") e faltava aqui: alguém
        do RH podia aprovar o próprio certificado. [OB-9]
      */
      if (current.userId === reviewerId) {
        res.status(403).json({
          message: "Outra pessoa precisa aceitar o seu comprovante.",
          code: "OWN_CERTIFICATE_REVIEW",
        });
        return;
      }

      const { status } = req.body as { status?: string };
      if (
        status !== CERTIFICATE_STATUSES.APPROVED &&
        status !== CERTIFICATE_STATUSES.REJECTED
      ) {
        res.status(400).json({ message: "status: APPROVED ou REJECTED." });
        return;
      }
      const certificate = await prisma.workerCertificate.update({
        where: { id: current.id },
        data: {
          status,
          reviewedById: reviewerId,
          reviewedAt: new Date(),
        },
      });
      res.json({ certificate });
    } catch (err) {
      fail(res, err);
    }
  }

  async listExams(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const userId = actorUserId(auth);
      const rows = await prisma.occupationalExam.findMany({
        where: {
          organizationId: orgId,
          ...(!seesAll(auth) ? { userId } : personRecordScope(await scopeOfRequest(auth))),
        },
        orderBy: { createdAt: "desc" },
        include: { user: { select: { id: true, name: true } } },
      });
      // A consulta acompanha prazo (em dia ou vencido), não resultado: sem
      // apto/inapto e sem o arquivo do ASO. [S7-A]
      const auditor = Boolean(auth.actor && isReadOnlyRole(auth.actor.permission));
      res.json({
        exams: rows.map(({ storagePath: _interno, ...e }) =>
          auditor ? { ...e, fit: null, fileName: null } : e,
        ),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  async createExam(req: Request, res: Response) {
    try {
      const auth = req as AuthRequest;
      const orgId = actorOrgId(auth);
      const {
        user_id,
        kind,
        performed_at,
        due_at,
        fit,
        file_name,
        mime_type,
        content_base64,
      } = req.body as Record<string, unknown>;

      if (!user_id) {
        res.status(400).json({ message: "Informe user_id." });
        return;
      }
      /* Pessoa de outra empresa (ou fora do alcance): inexistente. [C2-13] */
      if (!(await pessoaAlcancavel(auth, orgId, String(user_id)))) {
        res.status(400).json({ message: "Pessoa não encontrada nesta empresa." });
        return;
      }
      const resolvedKind =
        kind && isExamKind(String(kind)) ? String(kind) : EXAM_KIND_DEFAULT;
      if (kind && !isExamKind(String(kind))) {
        res.status(400).json({
          message: `kind inválido. Use: ${EXAM_KIND_VALUES.join(", ")}.`,
        });
        return;
      }

      let storagePath: string | null = null;
      let fileName: string | null = null;
      if (file_name && mime_type) {
        const data = content_base64
          ? Buffer.from(String(content_base64), "base64")
          : Buffer.alloc(0);
        assertSize(data.length || 0);
        const built = buildPrivateStoragePath(
          orgId,
          "exams",
          String(mime_type),
        );
        writeEvidenceFile(built.absolutePath, data);
        storagePath = built.storagePath;
        fileName = String(file_name).trim();
      }

      const exam = await prisma.occupationalExam.create({
        data: {
          organizationId: orgId,
          userId: String(user_id),
          /* A unidade da pessoa quando o exame é registrado. [C2-13] */
          establishmentId: await currentUnitOf(orgId, String(user_id)),
          kind: resolvedKind as never,
          performedAt: performed_at
            ? new Date(String(performed_at))
            : null,
          dueAt: due_at ? new Date(String(due_at)) : null,
          fit: typeof fit === "boolean" ? fit : null,
          storagePath,
          fileName,
        },
      });

      await writeAudit({
        organizationId: orgId,
        actorId: actorUserId(auth),
        action: "occupational_exam.create",
        entityType: "OccupationalExam",
        entityId: exam.id,
      });

      res.status(201).json({ exam });
    } catch (err) {
      fail(res, err);
    }
  }
}

export default new ComplianceController();
