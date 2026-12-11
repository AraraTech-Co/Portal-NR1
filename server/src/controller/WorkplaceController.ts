import { Request, Response } from "express";
import prisma from "../model/prisma";
import { filialRepetida } from "../helper/filial-unica";
import { Establishment } from "../model/schema/Establishment/Establishment";
import { Sector } from "../model/schema/Sector/Sector";
import { JobRole } from "../model/schema/JobRole/JobRole";
import { Activity } from "../model/schema/Activity/Activity";
import { actorOrgId, actorUserId } from "../helper/org-scope";
import { writeAudit } from "../helper/audit";
import { cnpjOrNull } from "../helper/cnpj";
import type { AuthRequest } from "../types/auth";
import { chaveDoCargo } from "../helper/chave-do-cargo";
import { cuidaDaFilial } from "../helper/module-access";
import { responderFalha } from "../helper/falha";

function fail(res: Response, err: unknown) {
  responderFalha(res, err);
}

function httpError(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

/** CNPJ: vazio vira null; preenchido tem de ser válido e fica só com os dígitos. */
function textOrNull(raw: string | null | undefined): string | null {
  return raw && raw.trim() !== "" ? raw.trim() : null;
}

type Impedimento = { message: string; code: string };

/** Teto da lista "Todas as funções" de uma filial: dezenas no normal; acima disto, avisa. */
const TETO_FUNCOES_DA_FILIAL = 1000;

/*
  Função equivalente na mesma filial: "Repositor" e "Repositora", ou o nome
  que a folha já usa como apelido de outra função. O servidor recusa com 409
  e a tela pergunta; confirmado, cria, porque pode haver caso legítimo. [C6-5]
*/
async function equivalenteNaFilial(
  orgId: string,
  establishmentId: string,
  nome: string,
  acao: "Criar" | "Renomear",
  excetoId?: string,
): Promise<string | null> {
  const chave = chaveDoCargo(nome);
  if (!chave) return null;
  const outra = excetoId ? { id: { not: excetoId } } : {};
  const funcoes = await prisma.jobRole.findMany({
    where: { organizationId: orgId, archivedAt: null, sector: { establishmentId, archivedAt: null } },
    select: { name: true, sector: { select: { name: true } } },
  });
  /* A própria função só casaria com o nome de chave igual, que o renomear não confere. */
  const igual = funcoes.find((f) => chaveDoCargo(f.name) === chave);
  if (igual) return `Já existe "${igual.name}" no setor ${igual.sector.name}. ${acao} mesmo assim?`;
  const apelido = await prisma.jobRoleAlias.findFirst({
    where: {
      organizationId: orgId,
      establishmentId,
      chave,
      jobRole: { archivedAt: null, ...outra, sector: { archivedAt: null } },
    },
    select: { jobRole: { select: { name: true, sector: { select: { name: true } } } } },
  });
  if (apelido) {
    return `Já existe "${apelido.jobRole.name}" no setor ${apelido.jobRole.sector.name}, que a folha chama de "${nome.trim()}". ${acao} mesmo assim?`;
  }
  return null;
}
export type Arquivavel = "establishment" | "sector" | "job_role" | "activity";

/*
  O que impede arquivar, num lugar só: o arquivamento recusa por aqui, e a
  tela pergunta antes de pedir confirmação — quem confirmava recebia em
  seguida a notícia de que não podia. [B3-1-C]
*/
async function impedimentoDoEstabelecimento(orgId: string, id: string): Promise<Impedimento | null> {
  const sectors = await prisma.sector.count({
    where: { organizationId: orgId, establishmentId: id, archivedAt: null },
  });
  return sectors > 0
    ? {
        message: `Este estabelecimento ainda tem ${sectors} setor(es) ativo(s). Arquive os setores antes.`,
        code: "ESTABLISHMENT_HAS_SECTORS",
      }
    : null;
}

async function impedimentoDoSetor(orgId: string, id: string): Promise<Impedimento | null> {
  const [activities, funcoes] = await Promise.all([
    prisma.activity.count({
      where: { organizationId: orgId, sectorId: id, archivedAt: null },
    }),
    prisma.jobRole.count({
      where: { organizationId: orgId, sectorId: id, archivedAt: null },
    }),
  ]);
  if (activities > 0) {
    return {
      message: `Este setor ainda tem ${activities} atividade(s) ativa(s). Arquive as atividades antes.`,
      code: "SECTOR_HAS_ACTIVITIES",
    };
  }
  /*
    Setor com funções e sem atividades era arquivado, e as funções ficavam
    ativas fora da tela de Operação, sem como chegar a elas. [B2-1-H] [CB-55]
  */
  if (funcoes > 0) {
    return {
      message: `Este setor ainda tem ${funcoes} função(ões) ativa(s). Arquive as funções antes.`,
      code: "SECTOR_HAS_JOB_ROLES",
    };
  }
  return null;
}

/*
  Arquivar a função não conferia nada: dava para arquivar uma função ainda
  ligada a atividade ativa — a atividade continuava na lista, sem função — e
  para arquivar a função de quem trabalha nela, deixando a ficha sem o que
  define os perigos e a ordem de serviço. [S2-G] [B2-1-H]
*/
async function impedimentoDaFuncao(orgId: string, id: string): Promise<Impedimento | null> {
  const [atividades, pessoas] = await Promise.all([
    prisma.activityJobRole.count({
      where: {
        jobRoleId: id,
        activity: { organizationId: orgId, archivedAt: null },
      },
    }),
    prisma.employeeProfile.count({
      where: { organizationId: orgId, jobRoleId: id, dismissedAt: null },
    }),
  ]);
  if (atividades > 0) {
    return {
      message: `Esta função ainda está em ${atividades} atividade(s) ativa(s). Desligue a função das atividades antes.`,
      code: "JOB_ROLE_IN_USE",
    };
  }
  if (pessoas > 0) {
    return {
      message: `${pessoas} pessoa(s) estão nesta função. Mude a função delas antes de arquivar.`,
      code: "JOB_ROLE_HAS_PEOPLE",
    };
  }
  return null;
}

async function impedimentoDaAtividade(orgId: string, id: string): Promise<Impedimento | null> {
  const hazards = await prisma.hazard.count({
    where: { organizationId: orgId, activityId: id, archivedAt: null },
  });
  return hazards > 0
    ? {
        message: `Esta atividade tem ${hazards} perigo(s) no inventário. Arquive-os antes, para o inventário não perder a origem.`,
        code: "ACTIVITY_HAS_HAZARDS",
      }
    : null;
}

const IMPEDIMENTO: Record<Arquivavel, (orgId: string, id: string) => Promise<Impedimento | null>> = {
  establishment: impedimentoDoEstabelecimento,
  sector: impedimentoDoSetor,
  job_role: impedimentoDaFuncao,
  activity: impedimentoDaAtividade,
};

/** Existe, é da empresa e ainda não foi arquivado. */
async function aindaAtivo(tipo: Arquivavel, orgId: string, id: string): Promise<boolean> {
  const where = { id, organizationId: orgId, archivedAt: null };
  const n =
    tipo === "establishment"
      ? await prisma.establishment.count({ where })
      : tipo === "sector"
        ? await prisma.sector.count({ where })
        : tipo === "job_role"
          ? await prisma.jobRole.count({ where })
          : await prisma.activity.count({ where });
  return n > 0;
}

/**
 * Mudança na operação fica na trilha: o inventário depende dela, e a
 * fiscalização pergunta quem mudou o quê. [S2-N]
 */
async function audit(
  req: Request,
  action: string,
  entityType: string,
  entityId: string,
  before: unknown,
  after: unknown,
) {
  /*
    Salvar sem mudar nada não é mudança: registro igual polui o histórico
    que se mostra ao fiscal e esconde o que de fato aconteceu. [CB-16]
  */
  if (before !== null && JSON.stringify(before) === JSON.stringify(after)) return;
  const auth = req as AuthRequest;
  await writeAudit({
    organizationId: actorOrgId(auth),
    actorId: actorUserId(auth),
    action,
    entityType,
    entityId,
    before,
    after,
  });
}

class WorkplaceController {
  // —— Establishments ——
  async listEstablishments(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const rows = await new Establishment().read.all(
        { organizationId: orgId, archivedAt: null },
        {},
        { createdAt: "asc" },
      );
      res.json({ establishments: rows });
    } catch (err) {
      fail(res, err);
    }
  }

  async createEstablishment(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const { name, tax_id, address } = req.body as {
        name?: string;
        tax_id?: string;
        address?: string;
      };
      if (!name?.trim()) {
        res.status(400).json({ message: "Informe o nome." });
        return;
      }
      const cnpj = cnpjOrNull(tax_id);
      const repetida = await filialRepetida(orgId, { nome: name, cnpj });
      if (repetida) {
        res.status(409).json({ message: repetida });
        return;
      }
      const row = await new Establishment().create.new({
        organizationId: orgId,
        name: name.trim(),
        taxId: cnpj,
        address: textOrNull(address),
      });
      // A data em que a unidade passou a existir é o começo do inventário:
      // sem ela, o fiscal não tem como ler a linha do tempo. [CB-15]
      await audit(req, "establishment.create", "Establishment", row.id, null, {
        name: row.name,
        taxId: row.taxId,
      });
      res.status(201).json({ establishment: row });
    } catch (err) {
      fail(res, err);
    }
  }

  async updateEstablishment(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const id = req.params.id;
      const existing = await new Establishment().read.one({
        id,
        organizationId: orgId,
      });
      if (!existing || existing.archivedAt) {
        res.status(404).json({ message: "Estabelecimento não encontrado." });
        return;
      }
      const { name, tax_id, address, legal_name, payroll_code } = req.body as {
        name?: string;
        tax_id?: string | null;
        address?: string | null;
        legal_name?: string | null;
        payroll_code?: string | null;
      };
      /* Os dados cadastrais da filial são do Master e do Dono; o nome segue com a Operação. [C6-11] */
      const cadastrais = ["tax_id", "legal_name", "payroll_code", "address"].filter(
        (campo) => (req.body as Record<string, unknown>)[campo] !== undefined,
      );
      if (cadastrais.length > 0 && !cuidaDaFilial((req as AuthRequest).actor?.permission ?? "")) {
        res.status(403).json({
          message: "Só Master, Dono, RH e Gerente geral mudam o CNPJ, a razão social, o código da folha e o endereço da filial.",
        });
        return;
      }
      if (name !== undefined && !name.trim()) {
        res.status(400).json({ message: "O nome não pode ficar vazio." });
        return;
      }
      /*
        Razão social e código da folha da filial: os documentos da filial
        saem em nome dela. A razão só vale com o CNPJ da própria filial, para
        nunca sair a razão de uma com o CNPJ de outra. [C3-4]
      */
      for (const [campo, valor] of [["legal_name", legal_name], ["payroll_code", payroll_code]] as const) {
        if (valor !== undefined && valor !== null && typeof valor !== "string") {
          res.status(400).json({ message: `${campo} deve ser texto.` });
          return;
        }
      }
      const taxId = tax_id !== undefined ? cnpjOrNull(tax_id) : existing.taxId;
      /* Nome ou CNPJ de outra filial: 409. Só o que muda é conferido. (23/11) */
      const repetida = await filialRepetida(
        orgId,
        { nome: name !== undefined ? name : null, cnpj: tax_id !== undefined ? taxId : null },
        id,
      );
      if (repetida) {
        res.status(409).json({ message: repetida });
        return;
      }
      const legalName = legal_name !== undefined ? textOrNull(legal_name) : existing.legalName;
      if (legalName && legalName.length > 200) {
        res.status(400).json({ message: "A razão social passa de 200 caracteres." });
        return;
      }
      if (legalName && !taxId) {
        res.status(400).json({
          message: "Para gravar a razão social, informe também o CNPJ da filial.",
        });
        return;
      }
      const payrollCode = payroll_code !== undefined ? textOrNull(payroll_code) : undefined;
      if (payrollCode && !/^[0-9A-Za-z.-]{1,20}$/.test(payrollCode)) {
        res.status(400).json({
          message:
            "Código da folha inválido: use só letras, números, ponto e hífen, até 20 caracteres (como 0682).",
        });
        return;
      }
      /*
        A planilha da folha diz a filial pelo código: duas filiais com o mesmo
        código deixariam a importação sem saber de qual é a pessoa. "0682" e
        "682" são o mesmo código. [PF-1]
      */
      if (payrollCode) {
        const canonico = (c: string) => {
          const u = c.trim().toUpperCase();
          return /^\d+$/.test(u) ? u.replace(/^0+(?=\d)/, "") : u;
        };
        const outras = await prisma.establishment.findMany({
          where: { organizationId: orgId, archivedAt: null, payrollCode: { not: null }, id: { not: id } },
          select: { name: true, payrollCode: true },
        });
        const igual = outras.find((o) => canonico(o.payrollCode!) === canonico(payrollCode));
        if (igual) {
          res.status(400).json({
            message: `O código da folha ${payrollCode} já é da filial ${igual.name}. Cada filial tem o seu.`,
          });
          return;
        }
      }
      const row = await new Establishment().update.one(
        { id, organizationId: orgId },
        {
          ...(name !== undefined ? { name: name.trim() } : {}),
          ...(tax_id !== undefined ? { taxId } : {}),
          ...(address !== undefined ? { address: textOrNull(address) } : {}),
          ...(legal_name !== undefined ? { legalName } : {}),
          ...(payrollCode !== undefined ? { payrollCode } : {}),
        },
      );
      await audit(req, "establishment.update", "Establishment", id,
        {
          name: existing.name,
          taxId: existing.taxId,
          address: existing.address,
          legalName: existing.legalName,
          payrollCode: existing.payrollCode,
        },
        {
          name: row?.name,
          taxId: row?.taxId,
          address: row?.address,
          legalName: row?.legalName,
          payrollCode: row?.payrollCode,
        });
      res.json({ establishment: row });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Se dá para arquivar, sem arquivar: a tela pergunta antes de pedir
   * confirmação, e diz já o que impede. [B3-1-C]
   */
  canArchive(tipo: Arquivavel) {
    return async (req: Request, res: Response) => {
      try {
        const orgId = actorOrgId(req as AuthRequest);
        if (!(await aindaAtivo(tipo, orgId, req.params.id))) {
          res.status(404).json({ message: "Não encontrado." });
          return;
        }
        const impedimento = await IMPEDIMENTO[tipo](orgId, req.params.id);
        res.json(impedimento ? { can_archive: false, ...impedimento } : { can_archive: true });
      } catch (err) {
        fail(res, err);
      }
    };
  }

  async archiveEstablishment(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const id = req.params.id;
      const impedimento = await impedimentoDoEstabelecimento(orgId, id);
      if (impedimento) {
        res.status(409).json(impedimento);
        return;
      }
      const row = await new Establishment().update.one(
        { id, organizationId: orgId, archivedAt: null },
        { archivedAt: new Date() },
      );
      if (!row) {
        res.status(404).json({ message: "Estabelecimento não encontrado." });
        return;
      }
      await audit(req, "establishment.archive", "Establishment", id, null, { archivedAt: row.archivedAt });
      res.json({ establishment: row });
    } catch (err) {
      fail(res, err);
    }
  }

  // —— Sectors ——
  async listSectors(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const establishmentId = req.query.establishment_id as string | undefined;
      const query: Record<string, unknown> = {
        organizationId: orgId,
        archivedAt: null,
      };
      if (establishmentId) query.establishmentId = establishmentId;
      const rows = await new Sector().read.all(query, {}, { createdAt: "asc" });
      res.json({ sectors: rows });
    } catch (err) {
      fail(res, err);
    }
  }

  async createSector(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const {
        establishment_id,
        name,
        description,
        process_description,
        environment_description,
      } = req.body as Record<string, string | undefined>;
      if (!establishment_id || !name?.trim()) {
        res.status(400).json({ message: "Informe establishment_id e name." });
        return;
      }
      const est = await new Establishment().read.one({
        id: establishment_id,
        organizationId: orgId,
        archivedAt: null,
      });
      if (!est) {
        res.status(400).json({ message: "Estabelecimento inválido." });
        return;
      }
      const row = await new Sector().create.new({
        organizationId: orgId,
        establishmentId: establishment_id,
        name: name.trim(),
        description: description ?? null,
        processDescription: process_description ?? null,
        environmentDescription: environment_description ?? null,
      });
      await audit(req, "sector.create", "Sector", row.id, null, { name: row.name });
      res.status(201).json({ sector: row });
    } catch (err) {
      fail(res, err);
    }
  }

  async updateSector(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const id = req.params.id;
      const existing = await new Sector().read.one({
        id,
        organizationId: orgId,
        archivedAt: null,
      });
      if (!existing) {
        res.status(404).json({ message: "Setor não encontrado." });
        return;
      }
      const body = req.body as Record<string, string | undefined>;
      if (body.name !== undefined && !body.name.trim()) {
        res.status(400).json({ message: "O nome não pode ficar vazio." });
        return;
      }
      const row = await new Sector().update.one(
        { id, organizationId: orgId },
        {
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.description !== undefined
            ? { description: body.description }
            : {}),
          ...(body.process_description !== undefined
            ? { processDescription: body.process_description }
            : {}),
          ...(body.environment_description !== undefined
            ? { environmentDescription: body.environment_description }
            : {}),
        },
      );
      await audit(req, "sector.update", "Sector", id,
        { name: existing.name, description: existing.description },
        { name: row?.name, description: row?.description });
      res.json({ sector: row });
    } catch (err) {
      fail(res, err);
    }
  }

  async archiveSector(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const impedimento = await impedimentoDoSetor(orgId, req.params.id);
      if (impedimento) {
        res.status(409).json(impedimento);
        return;
      }
      const row = await new Sector().update.one(
        { id: req.params.id, organizationId: orgId, archivedAt: null },
        { archivedAt: new Date() },
      );
      if (!row) {
        res.status(404).json({ message: "Setor não encontrado." });
        return;
      }
      await audit(req, "sector.archive", "Sector", row.id, null, { archivedAt: row.archivedAt });
      res.json({ sector: row });
    } catch (err) {
      fail(res, err);
    }
  }

  // —— Job roles ——
  async listJobRoles(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const sectorId = req.query.sector_id as string | undefined;
      const query: Record<string, unknown> = {
        organizationId: orgId,
        archivedAt: null,
      };
      if (sectorId) query.sectorId = sectorId;
      /*
        A função vem com a unidade: sem isso, a planilha casava pelo nome em
        toda a empresa e podia ligar a pessoa à unidade errada. [CB-6]
      */
      const rows = await prisma.jobRole.findMany({
        where: query as never,
        /*
          A ordem é a que a empresa escolheu: a função nova entra no fim, e
          `position` deixa aproximar as parecidas. [S1-I]
        */
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        include: {
          sector: {
            select: {
              id: true,
              name: true,
              archivedAt: true,
              establishment: { select: { id: true, name: true } },
            },
          },
          /* Os cargos da folha juntados a esta função. [C6-4] */
          aliases: { select: { id: true, chave: true, grafia: true }, orderBy: { chave: "asc" } },
        },
      });
      res.json({
        job_roles: rows.map((r) => ({
          ...r,
          sector_name: r.sector.name,
          /* Função ativa em setor arquivado não aparece na Operação. */
          sector_archived: r.sector.archivedAt !== null,
          establishment: r.sector.establishment,
        })),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  /*
    Todas as funções ativas de uma filial numa lista só, inclusive as de
    setor arquivado (que a Operação, setor a setor, não mostra), com quantas
    pessoas e atividades cada uma tem. Rota própria: a lista de funções é
    lida por cinco telas, e as contagens encareceriam todas.
  */
  async listJobRolesOfEstablishment(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const establishmentId = typeof req.query.establishment_id === "string" ? req.query.establishment_id : "";
      const filial = establishmentId
        ? await prisma.establishment.findFirst({
            where: { id: establishmentId, organizationId: orgId, archivedAt: null },
            select: { id: true, name: true },
          })
        : null;
      if (!filial) {
        res.status(404).json({ message: "Filial não encontrada." });
        return;
      }
      const rows = await prisma.jobRole.findMany({
        where: { organizationId: orgId, archivedAt: null, sector: { establishmentId: filial.id } },
        orderBy: [{ name: "asc" }, { createdAt: "asc" }],
        take: TETO_FUNCOES_DA_FILIAL + 1,
        select: {
          id: true,
          name: true,
          cbo2002: true,
          sectorId: true,
          createdAt: true,
          sector: { select: { name: true, archivedAt: true } },
          aliases: { select: { id: true, grafia: true }, orderBy: { chave: "asc" } },
          _count: {
            select: {
              employees: { where: { organizationId: orgId, dismissedAt: null } },
              activities: { where: { activity: { organizationId: orgId, archivedAt: null } } },
            },
          },
        },
      });
      const cortada = rows.length > TETO_FUNCOES_DA_FILIAL;
      res.json({
        establishment: filial,
        truncated: cortada,
        job_roles: rows.slice(0, TETO_FUNCOES_DA_FILIAL).map((r) => ({
          id: r.id,
          name: r.name,
          cbo2002: r.cbo2002,
          sector_id: r.sectorId,
          sector_name: r.sector.name,
          sector_archived: r.sector.archivedAt !== null,
          created_at: r.createdAt,
          people: r._count.employees,
          activities: r._count.activities,
          aliases: r.aliases.map((a) => a.grafia),
        })),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  async createJobRole(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const { sector_id, name, description, confirmar_equivalente } = req.body as {
        sector_id?: string;
        name?: string;
        description?: string;
        confirmar_equivalente?: boolean;
      };
      if (!sector_id || !name?.trim()) {
        res.status(400).json({ message: "Informe sector_id e name." });
        return;
      }
      const sector = await new Sector().read.one({
        id: sector_id,
        organizationId: orgId,
        archivedAt: null,
      });
      if (!sector) {
        res.status(400).json({ message: "Setor inválido." });
        return;
      }
      if (confirmar_equivalente !== true) {
        const aviso = await equivalenteNaFilial(orgId, sector.establishmentId, name, "Criar");
        if (aviso) {
          res.status(409).json({ message: aviso, code: "funcao_equivalente" });
          return;
        }
      }
      const ultima = await prisma.jobRole.aggregate({
        where: { organizationId: orgId, sectorId: sector_id, archivedAt: null },
        _max: { position: true },
      });
      const row = await new JobRole().create.new({
        organizationId: orgId,
        sectorId: sector_id,
        name: name.trim(),
        description: description ?? null,
        position: (ultima._max.position ?? -1) + 1,
      });
      await audit(req, "job_role.create", "JobRole", row.id, null, { name: row.name });
      res.status(201).json({ job_role: row });
    } catch (err) {
      fail(res, err);
    }
  }

  async updateJobRole(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const existing = await new JobRole().read.one({
        id: req.params.id,
        organizationId: orgId,
        archivedAt: null,
      });
      if (!existing) {
        res.status(404).json({ message: "Função não encontrada." });
        return;
      }
      const { name, description, cbo_2002, cbo_94, confirmar_equivalente } = req.body as {
        name?: string;
        description?: string | null;
        cbo_2002?: string | null;
        cbo_94?: string | null;
        confirmar_equivalente?: boolean;
      };
      if (name !== undefined && !name.trim()) {
        res.status(400).json({ message: "O nome não pode ficar vazio." });
        return;
      }
      /* Só quando o nome muda de chave: trocar maiúscula ou acento não avisa. [C6-5] */
      if (
        name !== undefined &&
        confirmar_equivalente !== true &&
        chaveDoCargo(name) !== chaveDoCargo(existing.name)
      ) {
        const setor = await prisma.sector.findUnique({
          where: { id: existing.sectorId },
          select: { establishmentId: true },
        });
        const aviso = setor
          ? await equivalenteNaFilial(orgId, setor.establishmentId, name, "Renomear", existing.id)
          : null;
        if (aviso) {
          res.status(409).json({ message: aviso, code: "funcao_equivalente" });
          return;
        }
      }
      /* O CBO do cargo, que aparece onde a função aparece. [PF-2] */
      const cbo: { cbo2002?: string | null; cbo94?: string | null } = {};
      for (const [chave, rotulo, valor] of [
        ["cbo2002", "CBO 2002", cbo_2002],
        ["cbo94", "CBO 94", cbo_94],
      ] as const) {
        if (valor === undefined) continue;
        if (valor !== null && typeof valor !== "string") {
          res.status(400).json({ message: `${rotulo} deve ser texto.` });
          return;
        }
        const limpo = valor?.trim() || null;
        if (limpo && !/^[0-9][0-9.-]{0,9}$/.test(limpo)) {
          res.status(400).json({ message: `${rotulo} inválido: use os números do código, como 5211-25.` });
          return;
        }
        cbo[chave] = limpo;
      }
      const row = await new JobRole().update.one(
        { id: req.params.id, organizationId: orgId },
        {
          ...(name !== undefined ? { name: name.trim() } : {}),
          ...(description !== undefined ? { description } : {}),
          ...cbo,
        },
      );
      await audit(req, "job_role.update", "JobRole", existing.id,
        { name: existing.name, description: existing.description, cbo2002: existing.cbo2002, cbo94: existing.cbo94 },
        { name: row?.name, description: row?.description, cbo2002: row?.cbo2002, cbo94: row?.cbo94 });
      res.json({ job_role: row });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Trocar a função de lugar na lista do setor. A ordem era a de criação e
   * não havia como mudá-la, então função parecida ficava longe da outra.
   * [S1-I]
   */
  async moveJobRole(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const para = (req.body as { para?: string }).para;
      if (para !== "cima" && para !== "baixo") {
        res.status(400).json({ message: 'Informe para: "cima" ou "baixo".' });
        return;
      }

      const alvo = await prisma.jobRole.findFirst({
        where: { id: req.params.id, organizationId: orgId, archivedAt: null },
        select: { id: true, sectorId: true, name: true },
      });
      if (!alvo) {
        res.status(404).json({ message: "Função não encontrada." });
        return;
      }

      const job_roles = await prisma.$transaction(async (tx) => {
        const irmas = await tx.jobRole.findMany({
          where: {
            organizationId: orgId,
            sectorId: alvo.sectorId,
            archivedAt: null,
          },
          orderBy: [{ position: "asc" }, { createdAt: "asc" }],
          select: { id: true },
        });
        const de = irmas.findIndex((j) => j.id === alvo.id);
        const ate = para === "cima" ? de - 1 : de + 1;
        if (de < 0 || ate < 0 || ate >= irmas.length) {
          // Já está na ponta: nada a trocar, e não é erro.
          return irmas.map((j) => j.id);
        }
        const nova = irmas.map((j) => j.id);
        [nova[de], nova[ate]] = [nova[ate], nova[de]];
        /*
          Grava a sequência inteira, não só as duas trocadas: antes desta
          coluna todas valiam 0, e empate deixaria a ordem por criação de
          novo.
        */
        for (const [i, id] of nova.entries()) {
          await tx.jobRole.update({ where: { id }, data: { position: i } });
        }
        return nova;
      });

      await audit(req, "job_role.reorder", "JobRole", alvo.id, null, {
        para,
        name: alvo.name,
      });
      res.json({ job_role_ids: job_roles });
    } catch (err) {
      fail(res, err);
    }
  }

  async archiveJobRole(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const impedimento = await impedimentoDaFuncao(orgId, req.params.id);
      if (impedimento) {
        res.status(409).json(impedimento);
        return;
      }

      const row = await new JobRole().update.one(
        { id: req.params.id, organizationId: orgId, archivedAt: null },
        { archivedAt: new Date() },
      );
      if (!row) {
        res.status(404).json({ message: "Função não encontrada." });
        return;
      }
      await audit(req, "job_role.archive", "JobRole", row.id, null, { archivedAt: row.archivedAt });
      res.json({ job_role: row });
    } catch (err) {
      fail(res, err);
    }
  }

  // —— Activities ——
  async listActivities(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const sectorId = req.query.sector_id as string | undefined;
      const query: Record<string, unknown> = {
        organizationId: orgId,
        archivedAt: null,
      };
      if (sectorId) query.sectorId = sectorId;
      const rows = await prisma.activity.findMany({
        where: query as never,
        include: {
          jobRoles: { include: { jobRole: true } },
        },
        orderBy: { createdAt: "asc" },
      });
      /*
        Quantas pessoas estão nas funções desta atividade. O número de
        expostos era digitado, e o portal já sabia a resposta: pedir à mão é
        pedir número errado. A tela sugere isto e deixa corrigir, porque pode
        haver exposto de outra área. [CB-22]
      */
      const funcoesPorAtividade = new Map<string, string[]>();
      for (const a of rows) {
        funcoesPorAtividade.set(
          a.id,
          a.jobRoles.map((j) => j.jobRoleId),
        );
      }
      const todasFuncoes = [
        ...new Set([...funcoesPorAtividade.values()].flat()),
      ];
      const porFuncao = new Map<string, number>();
      if (todasFuncoes.length > 0) {
        const contagens = await prisma.employeeProfile.groupBy({
          by: ["jobRoleId"],
          where: {
            organizationId: orgId,
            jobRoleId: { in: todasFuncoes },
            dismissedAt: null,
          },
          _count: { _all: true },
        });
        for (const c of contagens) {
          if (c.jobRoleId) porFuncao.set(c.jobRoleId, c._count._all);
        }
      }

      res.json({
        activities: rows.map((a) => {
          const ids = funcoesPorAtividade.get(a.id) ?? [];
          return {
            ...a,
            job_role_ids: ids,
            people_count: ids.reduce(
              (total, id) => total + (porFuncao.get(id) ?? 0),
              0,
            ),
          };
        }),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  async createActivity(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const { establishment_id, sector_id, name, description, job_role_ids } =
        req.body as {
          establishment_id?: string;
          sector_id?: string;
          name?: string;
          description?: string;
          job_role_ids?: string[];
        };
      if (!establishment_id || !sector_id || !name?.trim()) {
        res.status(400).json({
          message: "Informe establishment_id, sector_id e name.",
        });
        return;
      }
      // É da descrição da atividade que sai o perigo. [S1-J]
      if (!description?.trim()) {
        res.status(400).json({ message: "Descreva a atividade: o que a pessoa faz, com o quê e onde." });
        return;
      }
      const sector = await new Sector().read.one({
        id: sector_id,
        organizationId: orgId,
        establishmentId: establishment_id,
        archivedAt: null,
      });
      if (!sector) {
        res.status(400).json({ message: "Setor/estabelecimento inválidos." });
        return;
      }
      const row = await new Activity().create.new({
        organizationId: orgId,
        establishmentId: establishment_id,
        sectorId: sector_id,
        name: name.trim(),
        description: description.trim(),
      });
      if (job_role_ids?.length) {
        for (const jobRoleId of job_role_ids) {
          const jr = await new JobRole().read.one({
            id: jobRoleId,
            organizationId: orgId,
            archivedAt: null,
          });
          if (!jr) continue;
          await prisma.activityJobRole.create({
            data: { activityId: row.id, jobRoleId },
          });
        }
      }
      await audit(req, "activity.create", "Activity", row.id, null, { name: row.name });
      res.status(201).json({ activity: row });
    } catch (err) {
      fail(res, err);
    }
  }

  async updateActivity(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const existing = await new Activity().read.one({
        id: req.params.id,
        organizationId: orgId,
        archivedAt: null,
      });
      if (!existing) {
        res.status(404).json({ message: "Atividade não encontrada." });
        return;
      }
      const { name, description, job_role_ids } = req.body as {
        name?: string;
        description?: string | null;
        job_role_ids?: string[];
      };
      if (name !== undefined && !name.trim()) {
        res.status(400).json({ message: "O nome não pode ficar vazio." });
        return;
      }
      if (description !== undefined && !description?.trim()) {
        res.status(400).json({ message: "Descreva a atividade: o que a pessoa faz, com o quê e onde." });
        return;
      }
      const row = await new Activity().update.one(
        { id: req.params.id, organizationId: orgId },
        {
          ...(name !== undefined ? { name: name.trim() } : {}),
          ...(description ? { description: description.trim() } : {}),
        },
      );
      await audit(req, "activity.update", "Activity", existing.id,
        { name: existing.name, description: existing.description },
        { name: row?.name, description: row?.description, ...(job_role_ids ? { job_role_ids } : {}) });
      if (job_role_ids) {
        await prisma.activityJobRole.deleteMany({
          where: { activityId: req.params.id },
        });
        for (const jobRoleId of job_role_ids) {
          const jr = await new JobRole().read.one({
            id: jobRoleId,
            organizationId: orgId,
            archivedAt: null,
          });
          if (!jr) continue;
          await prisma.activityJobRole.create({
            data: { activityId: req.params.id, jobRoleId },
          });
        }
      }
      res.json({ activity: row });
    } catch (err) {
      fail(res, err);
    }
  }

  async archiveActivity(req: Request, res: Response) {
    try {
      const orgId = actorOrgId(req as AuthRequest);
      const impedimento = await impedimentoDaAtividade(orgId, req.params.id);
      if (impedimento) {
        res.status(409).json(impedimento);
        return;
      }
      const row = await new Activity().update.one(
        { id: req.params.id, organizationId: orgId, archivedAt: null },
        { archivedAt: new Date() },
      );
      if (!row) {
        res.status(404).json({ message: "Atividade não encontrada." });
        return;
      }
      await audit(req, "activity.archive", "Activity", row.id, null, { archivedAt: row.archivedAt });
      res.json({ activity: row });
    } catch (err) {
      fail(res, err);
    }
  }
}

export default new WorkplaceController();
