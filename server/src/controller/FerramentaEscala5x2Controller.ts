import { Prisma } from "@prisma/client";
import { Request, Response } from "express";
import prisma from "../model/prisma";
import { writeAudit } from "../helper/audit";
import { Recusa } from "../helper/checklist-de-desligamento";
import {
  CHAVES_DO_TURNO,
  FICHAS_POR_PAGINA,
  MAX_FUNCOES,
  TURNOS_DE_REFERENCIA,
  dataTexto,
  folgaFixaQueVale,
  horasDoTurno,
  validarFicha,
  validarJornada,
  validarRegraDeFolga,
  validarTurno,
  type Jornada,
} from "../helper/escala-5x2";
import {
  MAX_LINHAS_DA_IMPORTACAO,
  conferirLinhas,
  lerLinhas,
  type LinhaConferida,
  type LinhaDaImportacao,
  type PessoaDaFilial,
  type PessoaDeOutraFilial,
  type Situacao,
} from "../helper/escala-importar-fichas";
import { canonicalRegistration } from "../helper/auth-attempts";
import type { AuthRequest } from "../types/auth";
import { responderErroInesperado } from "../helper/falha";

/**
 * Escala 5x2, cadastro (fatia 5x2-1): turnos da loja, folga por função,
 * ficha de escala e parâmetros da jornada. A empresa é sempre a do ator; a
 * loja, a função, o turno e a pessoa de outra empresa dão 404. Só grava nas
 * tabelas desta fatia e nas colunas novas do `ScheduleRuleSet`. [5x2-1]
 */

export class Erro extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const FILIAL_NAO_ENCONTRADA = "Filial não encontrada.";
const TURNO_NAO_ENCONTRADO = "Turno não encontrado.";
const FUNCAO_NAO_ENCONTRADA = "Função não encontrada nesta filial.";
const PESSOA_NAO_ENCONTRADA = "Pessoa não encontrada.";
const NOME_REPETIDO = "Já existe um turno ativo com este nome nesta loja.";

export function fail(res: Response, err: unknown) {
  if (err instanceof Erro) return void res.status(err.status).json({ message: err.message });
  if (err instanceof Recusa) return void res.status(400).json({ message: err.message });
  responderErroInesperado(res, err);
}

export const ator = (req: Request) => (req as AuthRequest).actor!;

type TurnoDoBanco = Prisma.ShiftDefinitionGetPayload<object>;
const turnoParaSaida = (t: TurnoDoBanco) => {
  const h = horasDoTurno({ entrada: t.start, saida: t.end, almocoMinutos: t.breakMinutes });
  return {
    id: t.id,
    filial: t.establishmentId,
    nome: t.name,
    entrada: t.start,
    saida: t.end,
    almoco_minutos: t.breakMinutes,
    almoco_inicios: t.breakStarts,
    ativo: t.active,
    presenca_minutos: h.presenca,
    trabalho_minutos: h.trabalho,
  };
};

const regraParaSaida = (r: { fixedDayOff: number | null; sundayMode: string; complementDays: number[] }) => ({
  folga_fixa: r.fixedDayOff,
  domingo: r.sundayMode,
  dias_complementares: r.complementDays,
});

const jornadaParaSaida = (j: Jornada) => ({
  nome: "Parâmetros da jornada — A VALIDAR PELO RH",
  descanso_entre_jornadas_minutos: j.descansoEntreJornadas,
  descanso_semanal_minutos: j.descansoSemanal,
  minutos_por_dia: j.minutosPorDia,
  domingo_ancora: dataTexto(j.domingoAncora),
});

const SEM_JORNADA: Jornada = { descansoEntreJornadas: null, descansoSemanal: null, minutosPorDia: null, domingoAncora: null };

async function jornadaDa(organizationId: string): Promise<Jornada> {
  const r = await prisma.scheduleRuleSet.findUnique({ where: { organizationId } });
  if (!r) return SEM_JORNADA;
  return {
    descansoEntreJornadas: r.minRestBetweenShiftsMinutes,
    descansoSemanal: r.minWeeklyRestMinutes,
    minutosPorDia: r.dailyMinutes,
    domingoAncora: r.sundayAnchor,
  };
}

/** Filial da empresa e não arquivada. */
export async function filialDa(organizationId: string, filial: unknown) {
  if (typeof filial !== "string" || !filial) throw new Recusa("Escolha a filial.");
  const est = await prisma.establishment.findFirst({ where: { id: filial, organizationId, archivedAt: null }, select: { id: true } });
  if (!est) throw new Erro(404, FILIAL_NAO_ENCONTRADA);
  return est.id;
}

/** Outro turno ativo com o mesmo nome na loja, sem diferença de maiúscula. */
async function nomeRepetido(establishmentId: string, nome: string, menos?: string) {
  const outro = await prisma.shiftDefinition.findFirst({
    where: { establishmentId, active: true, name: { equals: nome, mode: "insensitive" }, ...(menos ? { id: { not: menos } } : {}) },
    select: { id: true },
  });
  return outro !== null;
}

type CamposDaFicha = Pick<
  Prisma.ScheduleProfileGetPayload<object>,
  "weeklyMinutes" | "shiftId" | "fixedDayOff" | "sundayGroup" | "breakStart" | "leadsStoreId" | "restrictions"
>;

/* A restrição pode ter dado pessoal: a auditoria registra só que mudou. */
const resumoDaFicha = (x: CamposDaFicha | null) =>
  x
    ? { carga_semanal_minutos: x.weeklyMinutes, turno: x.shiftId, folga_fixa: x.fixedDayOff, grupo_domingo: x.sundayGroup, turma_almoco: x.breakStart, responde_pela_loja: x.leadsStoreId, tem_restricoes: x.restrictions !== null }
    : null;

/**
 * As linhas da planilha conferidas com o banco de agora: as pessoas da filial
 * pela matrícula, a mesma matrícula nas outras filiais e os turnos da loja.
 * Não grava. [5x2-6]
 */
async function conferirImportacao(organizationId: string, filialId: string, linhas: LinhaDaImportacao[]) {
  const filial = await prisma.establishment.findUniqueOrThrow({ where: { id: filialId }, select: { id: true, name: true, payrollCode: true } });
  const chaves = [...new Set(linhas.filter((l) => l.matricula).map((l) => canonicalRegistration(l.matricula)))];
  const [daFilial, turnos] = await Promise.all([
    prisma.employeeProfile.findMany({
      where: { organizationId, establishmentId: filialId, registrationKey: { in: chaves } },
      select: { id: true, registrationKey: true, dismissedAt: true, user: { select: { name: true } }, fichaDeEscala: true },
    }),
    prisma.shiftDefinition.findMany({ where: { organizationId, establishmentId: filialId }, select: { id: true, name: true, active: true } }),
  ]);
  const pessoasDaFilial = new Map<string, PessoaDaFilial>();
  for (const p of daFilial) {
    if (!p.registrationKey) continue;
    pessoasDaFilial.set(p.registrationKey, { id: p.id, nome: p.user.name, desligada: p.dismissedAt !== null, ficha: p.fichaDeEscala });
  }
  const semPessoa = chaves.filter((k) => !pessoasDaFilial.has(k));
  const outrasFiliais = new Map<string, PessoaDeOutraFilial[]>();
  if (semPessoa.length > 0) {
    const fora = await prisma.employeeProfile.findMany({
      where: { organizationId, establishmentId: { not: filialId }, registrationKey: { in: semPessoa } },
      select: { registrationKey: true, user: { select: { name: true } }, establishment: { select: { name: true } } },
    });
    for (const p of fora) {
      if (!p.registrationKey || !p.establishment) continue;
      outrasFiliais.set(p.registrationKey, [...(outrasFiliais.get(p.registrationKey) ?? []), { nome: p.user.name, filial: p.establishment.name }]);
    }
  }
  const conferidas = conferirLinhas(linhas, {
    codigoDaFilial: filial.payrollCode,
    pessoasDaFilial,
    outrasFiliais,
    turnos: turnos.map((t) => ({ id: t.id, nome: t.name, ativo: t.active })),
  });
  return { filial, conferidas, pessoasDaFilial };
}

const QUE_GRAVAM: readonly Situacao[] = ["nova", "completa"];

/** O corpo da importação: só as chaves conhecidas. */
function corpoDaImportacao(raw: unknown, comPessoas: boolean) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Recusa("Corpo inválido.");
  const corpo = raw as Record<string, unknown>;
  const chaves = comPessoas ? ["filial", "linhas", "pessoas"] : ["filial", "linhas"];
  const estranha = Object.keys(corpo).find((k) => !chaves.includes(k));
  if (estranha !== undefined) throw new Recusa(`Campo desconhecido: ${estranha}.`);
  let pessoas: Set<string> = new Set();
  if (comPessoas) {
    const lista = corpo.pessoas;
    if (!Array.isArray(lista) || lista.length > MAX_LINHAS_DA_IMPORTACAO || lista.some((p) => typeof p !== "string" || !p || p.length > 64)) {
      throw new Recusa("Escolha as pessoas a gravar.");
    }
    if (lista.length === 0) throw new Recusa("Escolha ao menos uma pessoa para gravar.");
    pessoas = new Set(lista as string[]);
  }
  return { filial: corpo.filial, linhas: lerLinhas(corpo.linhas), pessoas };
}

const linhaParaSaida = ({ gravar: _gravar, ...l }: LinhaConferida) => l;

class FerramentaEscala5x2Controller {
  // ---------------------------------------------------------------- turnos

  async listarTurnos(req: Request, res: Response) {
    try {
      const a = ator(req);
      const filial = await filialDa(a.organizationId, req.query.filial);
      const turnos = await prisma.shiftDefinition.findMany({
        where: { organizationId: a.organizationId, establishmentId: filial },
        orderBy: [{ active: "desc" }, { start: "asc" }, { name: "asc" }],
      });
      res.json({ turnos: turnos.map(turnoParaSaida) });
    } catch (err) {
      fail(res, err);
    }
  }

  async criarTurno(req: Request, res: Response) {
    try {
      const a = ator(req);
      const b = req.body;
      if (typeof b !== "object" || b === null || Array.isArray(b)) throw new Recusa("Corpo inválido.");
      const { filial: f, ...resto } = b as Record<string, unknown>;
      const filial = await filialDa(a.organizationId, f);
      const t = validarTurno(resto);
      if (t.ativo && (await nomeRepetido(filial, t.nome))) throw new Erro(409, NOME_REPETIDO);
      const criado = await prisma.shiftDefinition.create({
        data: {
          organizationId: a.organizationId,
          establishmentId: filial,
          name: t.nome,
          start: t.entrada,
          end: t.saida,
          breakMinutes: t.almocoMinutos,
          breakStarts: t.almocoInicios,
          active: t.ativo,
          createdById: a.userId,
        },
      });
      const saida = turnoParaSaida(criado);
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SHIFT_DEFINITION_CREATED",
        entityType: "ShiftDefinition",
        entityId: criado.id,
        after: saida,
      });
      res.status(201).json({ turno: saida });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Os turnos de referência do PRD que a loja ainda não tem ativos, pelo nome. */
  async criarTurnosDeReferencia(req: Request, res: Response) {
    try {
      const a = ator(req);
      const b = req.body;
      if (typeof b !== "object" || b === null || Array.isArray(b)) throw new Recusa("Corpo inválido.");
      const filial = await filialDa(a.organizationId, (b as Record<string, unknown>).filial);
      const ativos = await prisma.shiftDefinition.findMany({ where: { establishmentId: filial, active: true }, select: { name: true } });
      const nomes = new Set(ativos.map((t) => t.name.toLowerCase()));
      const faltam = TURNOS_DE_REFERENCIA.filter((t) => !nomes.has(t.nome.toLowerCase()));
      const criados = await prisma.$transaction(
        faltam.map((t) =>
          prisma.shiftDefinition.create({
            data: {
              organizationId: a.organizationId,
              establishmentId: filial,
              name: t.nome,
              start: t.entrada,
              end: t.saida,
              breakMinutes: t.almocoMinutos,
              createdById: a.userId,
            },
          }),
        ),
      );
      const saida = criados.map(turnoParaSaida);
      for (const t of saida) {
        await writeAudit({
          organizationId: a.organizationId,
          actorId: a.userId,
          action: "SHIFT_DEFINITION_CREATED",
          entityType: "ShiftDefinition",
          entityId: t.id,
          after: t,
          context: { referencia: true },
        });
      }
      res.status(201).json({ turnos: saida });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Junta o atual com o que mudou e valida o turno inteiro. A loja não muda. */
  async atualizarTurno(req: Request, res: Response) {
    try {
      const a = ator(req);
      const b = req.body;
      if (typeof b !== "object" || b === null || Array.isArray(b)) throw new Recusa("Corpo inválido.");
      const estranha = Object.keys(b).find((k) => !(CHAVES_DO_TURNO as readonly string[]).includes(k));
      if (estranha !== undefined) throw new Recusa(`Campo desconhecido: ${estranha}.`);
      const atual = await prisma.shiftDefinition.findFirst({ where: { id: req.params.id, organizationId: a.organizationId } });
      if (!atual) throw new Erro(404, TURNO_NAO_ENCONTRADO);
      const antes = turnoParaSaida(atual);
      const t = validarTurno({
        nome: atual.name,
        entrada: atual.start,
        saida: atual.end,
        almoco_minutos: atual.breakMinutes,
        almoco_inicios: atual.breakStarts,
        ativo: atual.active,
        ...b,
      });
      if (t.ativo && (await nomeRepetido(atual.establishmentId, t.nome, atual.id))) throw new Erro(409, NOME_REPETIDO);
      const salvo = await prisma.shiftDefinition.update({
        where: { id: atual.id },
        data: { name: t.nome, start: t.entrada, end: t.saida, breakMinutes: t.almocoMinutos, breakStarts: t.almocoInicios, active: t.ativo, updatedById: a.userId },
      });
      const depois = turnoParaSaida(salvo);
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SHIFT_DEFINITION_UPDATED",
        entityType: "ShiftDefinition",
        entityId: salvo.id,
        before: antes,
        after: depois,
      });
      res.json({ turno: depois });
    } catch (err) {
      fail(res, err);
    }
  }

  // ------------------------------------------------------- folga por função

  /** As funções ativas dos setores ativos da filial, com a regra de folga ou nulo. */
  async listarRegrasDeFolga(req: Request, res: Response) {
    try {
      const a = ator(req);
      const filial = await filialDa(a.organizationId, req.query.filial);
      const funcoes = await prisma.jobRole.findMany({
        where: { organizationId: a.organizationId, archivedAt: null, sector: { establishmentId: filial, archivedAt: null } },
        select: { id: true, name: true, sector: { select: { name: true } }, regraDeFolga: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: MAX_FUNCOES,
      });
      res.json({
        funcoes: funcoes.map((f) => ({
          id: f.id,
          nome: f.name,
          setor: f.sector.name,
          regra: f.regraDeFolga ? regraParaSaida(f.regraDeFolga) : null,
        })),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  private async funcaoDa(organizationId: string, id: string) {
    const f = await prisma.jobRole.findFirst({
      where: { id, organizationId, archivedAt: null },
      select: { id: true, regraDeFolga: true },
    });
    if (!f) throw new Erro(404, "Função não encontrada.");
    return f;
  }

  async gravarRegraDeFolga(req: Request, res: Response) {
    try {
      const a = ator(req);
      const f = await this.funcaoDa(a.organizationId, req.params.funcao);
      const r = validarRegraDeFolga(req.body);
      const dados = { fixedDayOff: r.folgaFixa, sundayMode: r.domingo, complementDays: r.diasComplementares };
      const salvo = await prisma.dayOffRule.upsert({
        where: { jobRoleId: f.id },
        create: { organizationId: a.organizationId, jobRoleId: f.id, ...dados, createdById: a.userId },
        update: { ...dados, updatedById: a.userId },
      });
      const depois = regraParaSaida(salvo);
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "DAY_OFF_RULE_UPDATED",
        entityType: "DayOffRule",
        entityId: salvo.id,
        before: f.regraDeFolga ? regraParaSaida(f.regraDeFolga) : null,
        after: depois,
        context: { funcao: f.id },
      });
      res.json({ regra: depois });
    } catch (err) {
      fail(res, err);
    }
  }

  async removerRegraDeFolga(req: Request, res: Response) {
    try {
      const a = ator(req);
      const f = await this.funcaoDa(a.organizationId, req.params.funcao);
      if (!f.regraDeFolga) throw new Erro(404, "Esta função não tem regra de folga.");
      await prisma.dayOffRule.deleteMany({ where: { id: f.regraDeFolga.id, organizationId: a.organizationId } });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "DAY_OFF_RULE_REMOVED",
        entityType: "DayOffRule",
        entityId: f.regraDeFolga.id,
        before: regraParaSaida(f.regraDeFolga),
        context: { funcao: f.id },
      });
      res.status(204).end();
    } catch (err) {
      fail(res, err);
    }
  }

  // -------------------------------------------------------- ficha de escala

  /** As pessoas ativas da loja, 50 por página, com a ficha e a folga que vale. */
  async listarFichas(req: Request, res: Response) {
    try {
      const a = ator(req);
      const filial = await filialDa(a.organizationId, req.query.filial);
      const funcao = req.query.funcao;
      if (funcao !== undefined && (typeof funcao !== "string" || !funcao)) throw new Recusa("Função inválida.");
      if (typeof funcao === "string") {
        const existe = await prisma.jobRole.findFirst({
          where: { id: funcao, organizationId: a.organizationId, sector: { establishmentId: filial } },
          select: { id: true },
        });
        if (!existe) throw new Erro(404, FUNCAO_NAO_ENCONTRADA);
      }
      const pagina = req.query.pagina === undefined ? 1 : Number(req.query.pagina);
      if (!Number.isInteger(pagina) || pagina < 1 || pagina > 10000) throw new Recusa("Página inválida.");
      const where: Prisma.EmployeeProfileWhereInput = {
        organizationId: a.organizationId,
        establishmentId: filial,
        dismissedAt: null,
        ...(typeof funcao === "string" ? { jobRoleId: funcao } : {}),
      };
      const [total, lista] = await Promise.all([
        prisma.employeeProfile.count({ where }),
        prisma.employeeProfile.findMany({
          where,
          orderBy: [{ user: { name: "asc" } }, { id: "asc" }],
          skip: (pagina - 1) * FICHAS_POR_PAGINA,
          take: FICHAS_POR_PAGINA,
          select: {
            id: true,
            user: { select: { name: true } },
            jobRole: { select: { id: true, name: true, regraDeFolga: { select: { fixedDayOff: true, sundayMode: true } } } },
            fichaDeEscala: { include: { shift: { select: { name: true, active: true } } } },
          },
        }),
      ]);
      res.json({
        total,
        pagina,
        por_pagina: FICHAS_POR_PAGINA,
        pessoas: lista.map((p) => {
          const ficha = p.fichaDeEscala;
          const regra = p.jobRole?.regraDeFolga ?? null;
          return {
            id: p.id,
            nome: p.user.name,
            funcao: p.jobRole ? { id: p.jobRole.id, nome: p.jobRole.name } : null,
            domingo_da_funcao: regra?.sundayMode ?? null,
            folga_fixa: folgaFixaQueVale(ficha, regra),
            ficha: ficha
              ? {
                  carga_semanal_minutos: ficha.weeklyMinutes,
                  turno: ficha.shiftId ? { id: ficha.shiftId, nome: ficha.shift?.name ?? null, ativo: ficha.shift?.active ?? false } : null,
                  folga_fixa: ficha.fixedDayOff,
                  grupo_domingo: ficha.sundayGroup,
                  restricoes: ficha.restrictions,
                  turma_almoco: ficha.breakStart,
                  pode_responder: ficha.leadsStoreId === filial,
                }
              : null,
          };
        }),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  async gravarFicha(req: Request, res: Response) {
    try {
      const a = ator(req);
      const pessoa = await prisma.employeeProfile.findFirst({
        where: { id: req.params.pessoa, organizationId: a.organizationId, dismissedAt: null },
        select: { id: true, establishmentId: true, fichaDeEscala: true },
      });
      if (!pessoa) throw new Erro(404, PESSOA_NAO_ENCONTRADA);
      const f = validarFicha(req.body);
      const atual = pessoa.fichaDeEscala;
      if (f.turno !== null) {
        const turno = pessoa.establishmentId
          ? await prisma.shiftDefinition.findFirst({
              where: { id: f.turno, organizationId: a.organizationId, establishmentId: pessoa.establishmentId },
              select: { id: true, active: true, breakStarts: true },
            })
          : null;
        if (!turno) throw new Recusa("O turno tem de ser da loja da pessoa.");
        if (!turno.active && turno.id !== atual?.shiftId) throw new Recusa("Este turno está desativado.");
        // A turma que saiu do turno pode ficar como está; trocar, só por um horário do turno. [5x2-3]
        const igual = turno.id === atual?.shiftId && f.turmaAlmoco === atual.breakStart;
        if (f.turmaAlmoco !== null && !igual && !turno.breakStarts.includes(f.turmaAlmoco)) {
          throw new Recusa("A turma do almoço tem de ser um dos horários de almoço do turno.");
        }
      }
      if (f.podeResponder && !pessoa.establishmentId) throw new Recusa("A pessoa não tem filial: escolha a filial na ficha dela.");
      const dados = {
        weeklyMinutes: f.cargaSemanalMinutos,
        shiftId: f.turno,
        fixedDayOff: f.folgaFixa,
        sundayGroup: f.grupoDomingo,
        restrictions: f.restricoes,
        breakStart: f.turmaAlmoco,
        // A loja é a da pessoa agora: quem muda de filial não chega autorizado na nova. [5x2-3B]
        leadsStoreId: f.podeResponder ? pessoa.establishmentId : null,
      };
      const salvo = await prisma.scheduleProfile.upsert({
        where: { profileId: pessoa.id },
        create: { organizationId: a.organizationId, profileId: pessoa.id, ...dados, createdById: a.userId },
        update: { ...dados, updatedById: a.userId },
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_PROFILE_UPDATED",
        entityType: "ScheduleProfile",
        entityId: salvo.id,
        before: resumoDaFicha(atual),
        after: resumoDaFicha(salvo),
        context: { pessoa: pessoa.id, restricoes_mudaram: (atual?.restrictions ?? null) !== salvo.restrictions },
      });
      res.json({
        ficha: {
          carga_semanal_minutos: salvo.weeklyMinutes,
          turno: salvo.shiftId,
          folga_fixa: salvo.fixedDayOff,
          grupo_domingo: salvo.sundayGroup,
          restricoes: salvo.restrictions,
          turma_almoco: salvo.breakStart,
          pode_responder: salvo.leadsStoreId !== null,
        },
      });
    } catch (err) {
      fail(res, err);
    }
  }

  // ------------------------------------------------ importar fichas [5x2-6]

  /** A conferência da planilha, sem gravar nada. */
  async previaDaImportacao(req: Request, res: Response) {
    try {
      const a = ator(req);
      const corpo = corpoDaImportacao(req.body, false);
      const filialId = await filialDa(a.organizationId, corpo.filial);
      const { filial, conferidas } = await conferirImportacao(a.organizationId, filialId, corpo.linhas);
      const resumo: Record<Situacao, number> = { revisao: 0, erro: 0, nova: 0, completa: 0, diverge: 0, igual: 0, sem_dado: 0 };
      for (const l of conferidas) resumo[l.situacao] += 1;
      res.json({ filial: { id: filial.id, nome: filial.name, codigo_da_folha: filial.payrollCode }, resumo, linhas: conferidas.map(linhaParaSaida) });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Grava só o que está vazio na ficha, só das pessoas confirmadas. A prévia
   * é refeita com o banco de agora, e a gravação exige que cada campo ainda
   * esteja vazio: se alguém preencheu no meio, a pessoa volta como "mudou".
   */
  async importarFichas(req: Request, res: Response) {
    try {
      const a = ator(req);
      const corpo = corpoDaImportacao(req.body, true);
      const filialId = await filialDa(a.organizationId, corpo.filial);
      const { conferidas, pessoasDaFilial } = await conferirImportacao(a.organizationId, filialId, corpo.linhas);
      const fichaDe = new Map([...pessoasDaFilial.values()].map((p) => [p.id, p.ficha]));
      const gravadas: { linha: number; nome: string }[] = [];
      const mudaram: { linha: number; nome: string }[] = [];
      for (const l of conferidas) {
        if (!l.pessoa || !corpo.pessoas.has(l.pessoa.id) || !QUE_GRAVAM.includes(l.situacao)) continue;
        const atual = fichaDe.get(l.pessoa.id) ?? null;
        const dados = l.gravar;
        let salvo: Prisma.ScheduleProfileGetPayload<object> | null = null;
        if (!atual) {
          try {
            salvo = await prisma.scheduleProfile.create({
              data: { organizationId: a.organizationId, profileId: l.pessoa.id, ...dados, createdById: a.userId },
            });
          } catch (e) {
            if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
          }
        } else {
          const vazios = Object.fromEntries(Object.keys(dados).map((k) => [k, null]));
          const r = await prisma.scheduleProfile.updateMany({
            where: { id: atual.id, ...vazios },
            data: { ...dados, updatedById: a.userId },
          });
          if (r.count === 1) salvo = await prisma.scheduleProfile.findUnique({ where: { id: atual.id } });
        }
        if (!salvo) {
          mudaram.push({ linha: l.linha, nome: l.pessoa.nome });
          continue;
        }
        await writeAudit({
          organizationId: a.organizationId,
          actorId: a.userId,
          action: "SCHEDULE_PROFILE_UPDATED",
          entityType: "ScheduleProfile",
          entityId: salvo.id,
          before: resumoDaFicha(atual),
          after: resumoDaFicha(salvo),
          context: { pessoa: l.pessoa.id, origem: "planilha", linha: l.linha, restricoes_mudaram: (atual?.restrictions ?? null) !== salvo.restrictions },
        });
        gravadas.push({ linha: l.linha, nome: l.pessoa.nome });
      }
      res.json({ gravadas, mudaram });
    } catch (err) {
      fail(res, err);
    }
  }

  // ---------------------------------------------------- parâmetros da jornada

  async lerJornada(req: Request, res: Response) {
    try {
      res.json({ jornada: jornadaParaSaida(await jornadaDa(ator(req).organizationId)) });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Grava só as colunas da jornada; os limites dos alertas da escala não mudam. */
  async gravarJornada(req: Request, res: Response) {
    try {
      const a = ator(req);
      const j = validarJornada(req.body);
      const antes = await jornadaDa(a.organizationId);
      const dados = {
        minRestBetweenShiftsMinutes: j.descansoEntreJornadas,
        minWeeklyRestMinutes: j.descansoSemanal,
        dailyMinutes: j.minutosPorDia,
        sundayAnchor: j.domingoAncora,
        updatedById: a.userId,
      };
      const salvo = await prisma.scheduleRuleSet.upsert({
        where: { organizationId: a.organizationId },
        create: { organizationId: a.organizationId, ...dados },
        update: dados,
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_WORKDAY_RULES_UPDATED",
        entityType: "ScheduleRuleSet",
        entityId: salvo.id,
        before: jornadaParaSaida(antes),
        after: jornadaParaSaida(j),
      });
      res.json({ jornada: jornadaParaSaida(j) });
    } catch (err) {
      fail(res, err);
    }
  }
}

export default new FerramentaEscala5x2Controller();
