import { Prisma, type LeaveKind, type ScheduleStatus } from "@prisma/client";
import { Request, Response } from "express";
import { comNivel, limitesVazios } from "../helper/escala-niveis";
import {
  afastamentosAprovados,
  avaliarEscala,
  cadastro5x2,
  conferirParaPublicar,
  membrosDa,
  padraoCongelado,
  pessoasNasVersoes,
  regrasDa,
  type Membro,
  type PadraoGuardado,
} from "../helper/escala-dados";
import prisma from "../model/prisma";
import { writeAudit } from "../helper/audit";
import { Recusa, diaDoDesligamento } from "../helper/checklist-de-desligamento";
import { holidayCalendarFor } from "../helper/ethics-deadline";
import {
  MAX_PESSOAS,
  NOME_DAS_REGRAS,
  antesDaAdmissao,
  chaveDaCelula,
  corpoDoAviso,
  defasagens,
  diaTexto,
  diasDoMes,
  feriadosDoMes,
  foraDaEscala,
  gerarGrade,
  iniciaisEscolhidos,
  lerMes,
  tamanhoDoCiclo,
  tituloDoAviso,
  trabalha,
  validarAprovacao,
  validarCelulas,
  validarDevolucao,
  validarDuplicacao,
  validarPadrao,
  validarPedidoDeEscala,
  validarPublicacao,
  validarRegras,
  type Afastamento,
  type Padrao,
  type PessoaDaGrade,
  type Regras,
  type TipoDeDia,
} from "../helper/escala";
import {
  celulasDaNova,
  comALinhaDela,
  conferirEntrada,
  conferirSaida,
  defasagemDaNova,
  diasDaMudancaDeSaida,
  validarInclusao,
  validarSaida,
} from "../helper/escala-incluir";
import { e5x2, gerarGrade5x2, type Padrao5x2 } from "../helper/escala-5x2-gerar";
import { almocoCabe } from "../helper/escala-5x2";
import type { AuthRequest } from "../types/auth";
import { canWriteModule } from "../helper/module-access";
import {
  criarAvisoNaTransacao,
  depoisDeCriarAviso,
  depoisDeRetirarAviso,
  retirarAvisoNaTransacao,
} from "../helper/announcement-create";
import { registrarErroInesperado, responderErroInesperado } from "../helper/falha";
import { emLotes, montarPainel, pontosDa, situacaoNoPainel, type PontosNoPainel } from "../helper/escala-painel";
import { impressaoDaVersao } from "../helper/escala-impressao";
import { notify, notifyMany } from "../helper/notify";
import { usersWhoReviewSchedules } from "../helper/module-managers";
import { alcanceDe, escalasDoAlcance, lojaNoAlcance, passosDe, podeNaEscala, recusaDoPasso, type AlcanceNaEscala, type PassoDaEscala } from "../helper/escala-papeis";

/**
 * Gerador de escalas (ferramentas de RH, fase 2, fatia 1). A empresa é sempre
 * a do ator, inclusive nas leituras de tabela existente (feriado, afastamento,
 * filial, setor, ficha), que nunca são gravadas. Gerar de novo, editar célula
 * e excluir travam a linha da escala e conferem o estado depois da trava.
 * [F2] [E1] [E7]
 */

class Erro extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Vai junto da mensagem na resposta. [5x2-4A] */
    readonly dados: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const PADRAO_NAO_ENCONTRADO = "Padrão não encontrado.";
const ESCALA_NAO_ENCONTRADA = "Escala não encontrada.";
const FILIAL_NAO_ENCONTRADA = "Filial não encontrada.";
const SETOR_NAO_ENCONTRADO = "Setor não encontrado nesta filial.";
const JA_PUBLICADA = "A escala já está publicada.";
const TEM_VERSAO = "Esta escala já foi publicada e tem versão guardada: ela não pode ser excluída.";
const MOTIVO_DA_RETIRADA = "A escala voltou para rascunho para ajustes.";

/** O atestado aparece só como "Ausente": nem o motivo nem o CID. [5x2-2] */
const ROTULO_DO_AFASTAMENTO: Record<LeaveKind | "CERTIFICATE", string> = {
  VACATION: "Férias",
  LEAVE: "Afastamento",
  DAY_OFF: "Folga",
  CERTIFICATE: "Ausente",
};
const AFASTAMENTO_NAO_ENCONTRADO = "afastamento não encontrado";

function fail(res: Response, err: unknown) {
  if (err instanceof Erro) return void res.status(err.status).json({ ...err.dados, message: err.message });
  if (err instanceof Recusa) return void res.status(400).json({ message: err.message });
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    return void res.status(409).json({ message: "Já existe uma escala desta filial, setor e mês." });
  }
  responderErroInesperado(res, err);
}

const ator = (req: Request) => (req as AuthRequest).actor!;

type PadraoDoBanco = Prisma.ShiftPatternGetPayload<object>;
const padraoParaSaida = (p: PadraoDoBanco) => ({
  id: p.id,
  nome: p.name,
  tipo: p.kind,
  dias_da_semana: p.weekDays,
  ciclo: p.cycle,
  minutos_por_dia: p.minutesPerDay,
  observacao: p.notes,
  ativo: p.active,
  atualizado_em: p.updatedAt,
});
const padraoDoBanco = (p: PadraoDoBanco): Padrao => ({
  nome: p.name,
  tipo: p.kind,
  diasDaSemana: p.weekDays,
  ciclo: p.cycle,
  minutosPorDia: p.minutesPerDay,
});

const regrasParaSaida = (r: Regras) => ({
  nome: NOME_DAS_REGRAS,
  max_dias_seguidos: r.maxDiasSeguidos,
  max_domingos_seguidos: r.maxDomingosSeguidos,
  max_minutos_na_semana: r.maxMinutosNaSemana,
});

/**
 * Trava a linha da escala na transação, por id e empresa, e relê no alcance do
 * ator. Sem linha, ou de loja que não é dele, 404 sem gravar. [D1] [5x2-4B]
 */
async function travar(tx: Prisma.TransactionClient, id: string, alcance: AlcanceNaEscala) {
  const linhas = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Schedule" WHERE "id" = ${id} AND "organizationId" = ${alcance.organizationId} FOR UPDATE`;
  if (linhas.length === 0) throw new Erro(404, ESCALA_NAO_ENCONTRADA);
  const escala = await tx.schedule.findFirst({ where: { AND: [{ id }, escalasDoAlcance(alcance)] } });
  if (!escala) throw new Erro(404, ESCALA_NAO_ENCONTRADA);
  return escala;
}

/** O passo sai desta situação, conferido com a escala travada; senão, 409. [5x2-4B] */
function exigirPasso(passo: PassoDaEscala, e: { status: ScheduleStatus }) {
  const recusa = recusaDoPasso(passo, e.status);
  if (recusa) throw new Erro(409, recusa);
}

/** O começo de cada envio limpa o que sobrou do anterior; voltar para rascunho, a aprovação. [5x2-4B] */
const SEM_APROVACAO = { approvedAt: null, approvedById: null, approvalJustification: null, approvalSignature: null };
const SEM_DEVOLUCAO = { returnedAt: null, returnedById: null, returnReason: null };

/** "Escala de março de 2027 — Loja Centro": o nome dela no sino. [5x2-4B] */
async function nomeDaEscala(e: { month: string; establishmentId: string; sectorId: string | null }) {
  const [loja, setor] = await Promise.all([
    prisma.establishment.findUnique({ where: { id: e.establishmentId }, select: { name: true } }),
    e.sectorId ? prisma.sector.findUnique({ where: { id: e.sectorId }, select: { name: true } }) : null,
  ]);
  return tituloDoAviso(e.month, loja?.name ?? "", setor?.name ?? null);
}

type EscalaTravada = Awaited<ReturnType<typeof travar>>;
type ParaDecidir = { justificativa: string | null; assinatura: string | null };

/**
 * A decisão de quem aprova, com a escala travada: o que impede não sai, e o
 * que pede justificativa sai com o motivo, para a lista que a pessoa viu. A
 * justificativa dada na aprovação continua valendo ao publicar, enquanto a
 * lista for a mesma. [5x2-4A] [5x2-4B]
 */
async function decidir(tx: Prisma.TransactionClient, e: EscalaTravada, membros: Membro[], pedido: ParaDecidir, quem: string) {
  const { conferencia, conteudo } = await conferirParaPublicar(tx, e, membros);
  const recusar = (motivo: string, mensagem: string) => new Erro(409, mensagem, { motivo, conferencia });
  if (conferencia.impede.length > 0) throw recusar("IMPEDIDA", "Há pontos que impedem a publicação. Corrija cada um e tente de novo.");
  if (pedido.assinatura !== null && pedido.assinatura !== conferencia.assinatura) {
    throw recusar("LISTA_MUDOU", "A lista mudou desde que você a abriu. Confira a nova antes de continuar.");
  }
  const liberou = conferencia.libera.length > 0;
  const jaAprovada = e.status === "APPROVED" && e.approvedById !== null && (!liberou || e.approvalSignature === conferencia.assinatura);
  const justificativa = !liberou ? null : jaAprovada ? e.approvalJustification : pedido.justificativa;
  if (liberou && justificativa === null) throw recusar("JUSTIFICAR", "Há pontos que só saem com a sua justificativa. Confira a lista.");
  return { conferencia, conteudo, justificativa, aprovadaPor: jaAprovada ? e.approvedById! : quem };
}

const contarLiberados = (grupos: { tipo: string; itens: unknown[] }[]) => Object.fromEntries(grupos.map((g) => [g.tipo, g.itens.length]));

/** O turno de cada pessoa da 5x2, para o aviso; vazio nos outros padrões. [5x2-2] */
const turnosDoSnapshot = (p: PadraoGuardado) =>
  e5x2(p)
    ? Object.fromEntries(Object.entries((p as Padrao5x2).pessoas ?? {}).map(([id, r]) => [id, r.turno ? { entrada: r.turno.entrada, saida: r.turno.saida } : null]))
    : undefined;

/** As células para gravar: a 5x2 leva o horário e o almoço do turno. [5x2-2] */
const dadosDaCelula = (c: { tipo: TipoDeDia; inicio?: string | null; fim?: string | null; intervalo?: number | null; almoco?: string | null }) => ({
  type: c.tipo,
  startTime: c.inicio ?? null,
  endTime: c.fim ?? null,
  breakMinutes: c.intervalo ?? null,
  breakStart: c.almoco ?? null,
});

/**
 * O almoço da célula editada. Sem horário, o almoço sai. Com horário, a
 * duração fica a da célula, ou a do turno da pessoa quando ela não tinha; o
 * início é o pedido ou, sem pedido, o que já estava, se ainda couber. [5x2-3]
 */
function almocoDaCelula(
  c: { tipo: TipoDeDia; inicio: string | null; fim: string | null; almoco?: string | null },
  atual: { breakMinutes: number | null; breakStart: string | null } | null,
  doTurno: number | null,
  numero: number,
): { breakMinutes: number | null; breakStart: string | null } {
  if (!c.inicio || !c.fim) return { breakMinutes: null, breakStart: null };
  const minutos = atual?.breakMinutes ?? (c.almoco ? doTurno : null);
  const jornada = { entrada: c.inicio, saida: c.fim, almocoMinutos: minutos ?? 0 };
  if (c.almoco) {
    if (!minutos) throw new Recusa(`A pessoa da célula ${numero} não tem almoço no turno da ficha.`);
    if (!almocoCabe(jornada, c.almoco)) throw new Recusa(`O almoço da célula ${numero} não cabe no horário do dia.`);
    return { breakMinutes: minutos, breakStart: c.almoco };
  }
  const fica = c.almoco === undefined && atual?.breakStart && trabalha(c.tipo) && almocoCabe(jornada, atual.breakStart);
  return { breakMinutes: minutos, breakStart: fica ? atual!.breakStart : null };
}

/**
 * Quem publicou, quando, e o aviso no mural: "lido por N de M" conta só os
 * membros não desligados, pelo `AnnouncementRead` do aviso desta escala. Só
 * leitura. [F2-2]
 */
async function publicacao(
  e: { organizationId: string; publishedAt: Date | null; publishedById: string | null; announcementId: string | null },
  membros: { userId: string; desligadoEm: Date | null }[],
) {
  const quem = e.publishedById ? await prisma.user.findUnique({ where: { id: e.publishedById }, select: { name: true } }) : null;
  const aviso = e.announcementId
    ? await prisma.announcement.findFirst({
        where: { id: e.announcementId, organizationId: e.organizationId },
        select: { id: true, withdrawnAt: true, editedAt: true },
      })
    : null;
  const ativos = membros.filter((m) => m.desligadoEm === null).map((m) => m.userId);
  const lidos = aviso ? await prisma.announcementRead.count({ where: { announcementId: aviso.id, userId: { in: ativos } } }) : 0;
  return {
    publicada_em: e.publishedAt,
    publicada_por: quem?.name ?? null,
    aviso: aviso ? { id: aviso.id, retirado: aviso.withdrawnAt !== null, corrigido: aviso.editedAt !== null, lidos, pessoas: ativos.length } : null,
  };
}

/**
 * O envio, a aprovação e a última devolução, com os nomes. Só o que vale na
 * situação de agora: a publicada conta a história dela nas versões. [5x2-4B]
 */
async function caminhoDaEscala(e: {
  status: ScheduleStatus;
  submittedAt: Date | null;
  submittedById: string | null;
  approvedAt: Date | null;
  approvedById: string | null;
  approvalJustification: string | null;
  returnedAt: Date | null;
  returnedById: string | null;
  returnReason: string | null;
}) {
  const ids = [e.submittedById, e.approvedById, e.returnedById].filter((x): x is string => x !== null);
  const nomes = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const por = (id: string | null) => (id ? nomes.get(id) ?? null : null);
  const andando = e.status === "IN_REVIEW" || e.status === "APPROVED";
  return {
    envio: andando && e.submittedAt ? { em: e.submittedAt, por: por(e.submittedById) } : null,
    aprovacao: e.status === "APPROVED" ? { em: e.approvedAt, por: por(e.approvedById), justificativa: e.approvalJustification } : null,
    devolucao: e.status === "DRAFT" && e.returnReason ? { em: e.returnedAt, por: por(e.returnedById), motivo: e.returnReason } : null,
  };
}

/** A conferência lê a loja inteira com a escala travada: mais tempo do que o padrão de 5 segundos. [5x2-4A] */
const TEMPO_DE_PUBLICAR = { maxWait: 10_000, timeout: 30_000 };

/** No painel, quantas conferências rodam juntas: cada uma faz várias leituras, e o pool do Prisma é dividido com as outras rotas. [5x2-5A] */
const CONFERENCIAS_DE_CADA_VEZ = 4;

const DA_VERSAO = { number: true, released: true, justification: true, approvedById: true, publishedById: true, publishedAt: true } as const;
type LinhaDaVersao = Prisma.ScheduleVersionGetPayload<{ select: typeof DA_VERSAO }>;

async function nomesDe(linhas: LinhaDaVersao[]) {
  const ids = [...new Set(linhas.flatMap((v) => [v.approvedById, v.publishedById]))];
  return new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
}

const versaoParaSaida = (v: LinhaDaVersao, nomes: Map<string, string>) => ({
  numero: v.number,
  publicada_em: v.publishedAt,
  publicada_por: nomes.get(v.publishedById) ?? null,
  aprovada_por: nomes.get(v.approvedById) ?? null,
  justificativa: v.justification,
  liberados: v.released,
});

class FerramentaEscalaController {
  // ---------------------------------------------------------------- padrões

  async listarPadroes(req: Request, res: Response) {
    try {
      const a = ator(req);
      /* Desempate pelo id: os iniciais nasciam na mesma transação, com o mesmo createdAt, e a ordem mudava a cada gravação. [U1] */
      const padroes = await prisma.shiftPattern.findMany({
        where: { organizationId: a.organizationId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      res.json({ padroes: padroes.map(padraoParaSaida) });
    } catch (err) {
      fail(res, err);
    }
  }

  async criarPadrao(req: Request, res: Response) {
    try {
      const a = ator(req);
      const p = validarPadrao(req.body);
      const criado = await prisma.shiftPattern.create({
        data: {
          organizationId: a.organizationId,
          name: p.nome,
          kind: p.tipo,
          weekDays: p.diasDaSemana,
          cycle: p.ciclo,
          minutesPerDay: p.minutosPorDia,
          notes: p.observacao,
          active: p.ativo,
          createdById: a.userId,
        },
      });
      const saida = padraoParaSaida(criado);
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SHIFT_PATTERN_CREATED",
        entityType: "ShiftPattern",
        entityId: criado.id,
        after: saida,
      });
      res.status(201).json({ padrao: saida });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Os formatos iniciais, sem horas: os quatro, ou só os escolhidos em `nomes`. [U1] */
  async criarPadroesIniciais(req: Request, res: Response) {
    try {
      const a = ator(req);
      const escolhidos = iniciaisEscolhidos(req.body);
      /* Um milissegundo entre eles: na mesma transação o createdAt seria igual, e a lista sairia fora da ordem dos modelos. [U1] */
      const agora = Date.now();
      const criados = await prisma.$transaction(
        escolhidos.map((p, i) =>
          prisma.shiftPattern.create({
            data: {
              organizationId: a.organizationId,
              createdAt: new Date(agora + i),
              name: p.nome,
              kind: p.tipo,
              weekDays: p.diasDaSemana,
              cycle: p.ciclo,
              minutesPerDay: null,
              notes: "Padrão inicial: ajuste as horas por dia.",
              createdById: a.userId,
            },
          }),
        ),
      );
      const saida = criados.map(padraoParaSaida);
      for (const p of saida) {
        await writeAudit({
          organizationId: a.organizationId,
          actorId: a.userId,
          action: "SHIFT_PATTERN_CREATED",
          entityType: "ShiftPattern",
          entityId: p.id,
          after: p,
          context: { iniciais: true },
        });
      }
      res.status(201).json({ padroes: saida });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Junta o atual com o que mudou e valida o padrão inteiro. As escalas guardam cópia e não mudam. */
  async atualizarPadrao(req: Request, res: Response) {
    try {
      const a = ator(req);
      const b = req.body;
      if (typeof b !== "object" || b === null || Array.isArray(b)) throw new Recusa("Corpo inválido.");
      const atual = await prisma.shiftPattern.findFirst({ where: { id: req.params.id, organizationId: a.organizationId } });
      if (!atual) throw new Erro(404, PADRAO_NAO_ENCONTRADO);
      const antes = padraoParaSaida(atual);
      const mudouTipo = b.tipo !== undefined && b.tipo !== atual.kind;
      const junto = {
        nome: antes.nome,
        tipo: antes.tipo,
        ...(antes.tipo === "WEEKLY" ? { dias_da_semana: antes.dias_da_semana } : { ciclo: antes.ciclo }),
        minutos_por_dia: antes.minutos_por_dia,
        observacao: antes.observacao,
        ativo: antes.ativo,
        ...(mudouTipo ? { dias_da_semana: undefined, ciclo: undefined } : {}),
        ...b,
      };
      const p = validarPadrao(junto);
      const salvo = await prisma.shiftPattern.update({
        where: { id: atual.id },
        data: {
          name: p.nome,
          kind: p.tipo,
          weekDays: p.diasDaSemana,
          cycle: p.ciclo,
          minutesPerDay: p.minutosPorDia,
          notes: p.observacao,
          active: p.ativo,
          updatedById: a.userId,
        },
      });
      const depois = padraoParaSaida(salvo);
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SHIFT_PATTERN_UPDATED",
        entityType: "ShiftPattern",
        entityId: salvo.id,
        before: antes,
        after: depois,
      });
      res.json({ padrao: depois });
    } catch (err) {
      fail(res, err);
    }
  }

  // ----------------------------------------------------------------- regras

  async lerRegras(req: Request, res: Response) {
    try {
      res.json({ regras: regrasParaSaida(await regrasDa(ator(req).organizationId)) });
    } catch (err) {
      fail(res, err);
    }
  }

  async gravarRegras(req: Request, res: Response) {
    try {
      const a = ator(req);
      const r = validarRegras(req.body);
      const antes = await regrasDa(a.organizationId);
      const dados = {
        maxConsecutiveWorkDays: r.maxDiasSeguidos,
        maxConsecutiveSundaysWorked: r.maxDomingosSeguidos,
        maxWeeklyMinutes: r.maxMinutosNaSemana,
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
        action: "SCHEDULE_RULES_UPDATED",
        entityType: "ScheduleRuleSet",
        entityId: salvo.id,
        before: regrasParaSaida(antes),
        after: regrasParaSaida(r),
      });
      res.json({ regras: regrasParaSaida(r) });
    } catch (err) {
      fail(res, err);
    }
  }

  // ------------------------------------------------------------- candidatos

  /** Filial da empresa, no alcance do ator e não arquivada; setor da mesma filial. [E7] [5x2-4B] */
  private async filialESetor(alcance: AlcanceNaEscala, filial: unknown, setor: unknown) {
    const { organizationId } = alcance;
    if (typeof filial !== "string" || !filial) throw new Recusa("Escolha a filial.");
    if (!lojaNoAlcance(alcance, filial)) throw new Erro(404, FILIAL_NAO_ENCONTRADA);
    const est = await prisma.establishment.findFirst({
      where: { id: filial, organizationId, archivedAt: null },
      select: { id: true, name: true },
    });
    if (!est) throw new Erro(404, FILIAL_NAO_ENCONTRADA);
    let sec: { id: string; name: string } | null = null;
    if (setor !== undefined && setor !== null && setor !== "") {
      if (typeof setor !== "string") throw new Recusa("Setor inválido.");
      sec = await prisma.sector.findFirst({
        where: { id: setor, organizationId, establishmentId: est.id, archivedAt: null },
        select: { id: true, name: true },
      });
      if (!sec) throw new Erro(404, SETOR_NAO_ENCONTRADO);
    }
    return { est, sec };
  }

  /** Fichas ativas da filial e, com setor, do setor da função. */
  private candidatos(organizationId: string, filial: string, setor: string | null, db: Prisma.TransactionClient | typeof prisma = prisma) {
    return db.employeeProfile.findMany({
      where: {
        organizationId,
        establishmentId: filial,
        dismissedAt: null,
        ...(setor ? { jobRole: { sectorId: setor, organizationId } } : {}),
      },
      select: { id: true, userId: true, jobRoleId: true, admittedAt: true, user: { select: { name: true } }, jobRole: { select: { name: true } } },
      orderBy: { user: { name: "asc" } },
    });
  }

  async pessoas(req: Request, res: Response) {
    try {
      const a = ator(req);
      const { est, sec } = await this.filialESetor(await alcanceDe(req), req.query.filial, req.query.setor);
      const lista = await this.candidatos(a.organizationId, est.id, sec?.id ?? null);
      res.json({ pessoas: lista.map((p) => ({
          id: p.id,
          nome: p.user.name,
          funcao: p.jobRole?.name ?? null,
          admitido_em: p.admittedAt ? diaTexto(diaDoDesligamento(p.admittedAt)) : null,
        })),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  // ---------------------------------------------------------------- escalas

  /** O que o papel faz aqui e em que lojas: a tela pergunta, em vez de repetir a regra. [5x2-4B] */
  async acesso(req: Request, res: Response) {
    try {
      const alcance = await alcanceDe(req);
      const lojas = await prisma.establishment.findMany({
        where: { organizationId: alcance.organizationId, archivedAt: null, ...(alcance.lojas ? { id: { in: alcance.lojas } } : {}) },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: { id: true, name: true },
      });
      const pode = (poder: Parameters<typeof podeNaEscala>[1]) => podeNaEscala(alcance.permission, poder);
      res.json({
        montar: pode("MONTAR"),
        acompanhar: pode("ACOMPANHAR"),
        aprovar: pode("APROVAR"),
        regras: pode("REGRAS"),
        lojas,
        /** Recortado por loja e sem nenhuma atribuída. */
        sem_loja: alcance.lojas !== null && lojas.length === 0,
      });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * O painel do RH: todas as lojas do alcance no mês, inclusive a que não tem
   * escala, com a situação e os pontos da mesma conferência da publicação. A
   * publicada não é conferida de novo; uma conferência que falha não derruba
   * as outras. Não grava nada. [5x2-5A]
   */
  async painel(req: Request, res: Response) {
    try {
      const alcance = await alcanceDe(req);
      const mes = req.query.mes;
      if (typeof mes !== "string" || !lerMes(mes)) throw new Recusa("Mês inválido: use AAAA-MM.");
      const lojas = await prisma.establishment.findMany({
        where: { organizationId: alcance.organizationId, archivedAt: null, ...(alcance.lojas ? { id: { in: alcance.lojas } } : {}) },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: { id: true, name: true },
      });
      const escalas = await prisma.schedule.findMany({
        where: { AND: [escalasDoAlcance(alcance), { month: mes, establishmentId: { in: lojas.map((l) => l.id) } }] },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: { sector: { select: { id: true, name: true } }, _count: { select: { members: true } } },
      });
      const ids = [...new Set(escalas.flatMap((e) => [e.submittedById, e.returnedById]).filter((x): x is string => x !== null))];
      const nomes = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      const por = (id: string | null) => (id ? nomes.get(id) ?? null : null);

      const linhas = await emLotes(escalas, CONFERENCIAS_DE_CADA_VEZ, async (e) => {
        const situacao = situacaoNoPainel(e);
        let pontos: PontosNoPainel = null;
        if (e.status !== "PUBLISHED") {
          try {
            pontos = pontosDa((await conferirParaPublicar(prisma, e, await membrosDa(prisma, e.id, e.organizationId))).conferencia);
          } catch (err) {
            registrarErroInesperado(err, `painel da escala ${e.id}`);
            pontos = { falhou: true };
          }
        }
        return {
          id: e.id,
          loja: e.establishmentId,
          setor: e.sector ? { id: e.sector.id, nome: e.sector.name } : null,
          situacao,
          pontos,
          pessoas: e._count.members,
          envio: (e.status === "IN_REVIEW" || e.status === "APPROVED") && e.submittedAt ? { em: e.submittedAt, por: por(e.submittedById) } : null,
          devolucao: situacao === "RETURNED" ? { em: e.returnedAt, por: por(e.returnedById), motivo: e.returnReason } : null,
        };
      });
      res.json({ mes, ...montarPainel(lojas.map((l) => ({ id: l.id, nome: l.name })), linhas) });
    } catch (err) {
      fail(res, err);
    }
  }

  async listarEscalas(req: Request, res: Response) {
    try {
      const alcance = await alcanceDe(req);
      const mes = req.query.mes;
      if (mes !== undefined && !lerMes(mes)) throw new Recusa("Mês inválido: use AAAA-MM.");
      const filial = typeof req.query.filial === "string" && req.query.filial ? req.query.filial : undefined;
      const escalas = await prisma.schedule.findMany({
        where: { AND: [escalasDoAlcance(alcance), { ...(mes ? { month: mes as string } : {}), ...(filial ? { establishmentId: filial } : {}) }] },
        orderBy: [{ month: "desc" }, { createdAt: "asc" }],
        select: {
          id: true,
          month: true,
          status: true,
          createdAt: true,
          patternSnapshot: true,
          establishment: { select: { id: true, name: true } },
          sector: { select: { id: true, name: true } },
          _count: { select: { members: true } },
        },
      });
      res.json({
        escalas: escalas.map((e) => ({
          id: e.id,
          mes: e.month,
          situacao: e.status,
          filial: e.establishment,
          setor: e.sector,
          padrao: padraoCongelado(e.patternSnapshot).nome,
          pessoas: e._count.members,
          criada_em: e.createdAt,
        })),
      });
    } catch (err) {
      fail(res, err);
    }
  }

  async criarEscala(req: Request, res: Response) {
    try {
      const a = ator(req);
      const pedido = validarPedidoDeEscala(req.body);
      const { est, sec } = await this.filialESetor(await alcanceDe(req), pedido.filial, pedido.setor);
      let modelo: PadraoDoBanco | null = null;
      if (pedido.padrao !== null) {
        modelo = await prisma.shiftPattern.findFirst({ where: { id: pedido.padrao, organizationId: a.organizationId } });
        if (!modelo) throw new Erro(404, PADRAO_NAO_ENCONTRADO);
        if (!modelo.active) throw new Recusa("Este padrão está desativado.");
      }
      const criada = await prisma.$transaction((tx) =>
        this.criarComGrade(tx, a, {
          est,
          sec,
          mes: pedido.mes,
          patternId: modelo?.id ?? null,
          padrao: modelo ? padraoDoBanco(modelo) : "5X2",
          pessoas: pedido.pessoas,
          trabalhaFeriado: pedido.trabalhaFeriado,
          coberturaMinima: pedido.coberturaMinima,
          copiadoDe: null,
        }),
      );
      await writeAudit(criada.auditoria);
      res.status(201).json({ escala: { id: criada.id } });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Gera e grava o rascunho, na transação de quem chama: a criação e a
   * duplicação passam pelo mesmo código. As pessoas têm de ser candidatas da
   * filial e do setor agora. A auditoria volta para quem chama gravar depois
   * do commit. [E6] [E7] [F2-2]
   */
  private async criarComGrade(
    tx: Prisma.TransactionClient,
    a: { organizationId: string; userId: string },
    d: {
      est: { id: string };
      sec: { id: string } | null;
      mes: string;
      patternId: string | null;
      /** "5X2": a 5x2 pelas regras de folga, lida do cadastro de agora. [5x2-2] */
      padrao: Padrao | "5X2";
      pessoas: { id: string; defasagem: number | null }[];
      trabalhaFeriado: boolean;
      coberturaMinima: number | null;
      copiadoDe: string | null;
    },
  ) {
    const offs = defasagens(d.pessoas, d.padrao === "5X2" ? 1 : tamanhoDoCiclo(d.padrao));
    const candidatos = new Map((await this.candidatos(a.organizationId, d.est.id, d.sec?.id ?? null)).map((c) => [c.id, c]));
    const fora = d.pessoas.find((p) => !candidatos.has(p.id));
    if (fora) throw new Recusa("Há pessoa fora da filial ou do setor, desligada ou de outra empresa.");
    const fichas = d.pessoas.map((p) => candidatos.get(p.id)!);

    const calendario = await holidayCalendarFor(a.organizationId, d.est.id);
    const afastamentos = await afastamentosAprovados(prisma, a.organizationId, d.mes, fichas);
    const pessoas: PessoaDaGrade[] = fichas.map((f, i) => ({
      profileId: f.id,
      defasagem: offs[i],
      admitidoEm: f.admittedAt ? diaDoDesligamento(f.admittedAt) : null,
      desligadoEm: null,
    }));
    const padrao: PadraoGuardado =
      d.padrao === "5X2"
        ? await cadastro5x2(tx, a.organizationId, fichas.map((f) => ({ id: f.id, jobRoleId: f.jobRoleId, funcao: f.jobRole?.name ?? null })))
        : d.padrao;
    const comum = { mes: d.mes, pessoas, calendario, afastamentos: afastamentos as Afastamento[], trabalhaFeriado: d.trabalhaFeriado };
    const celulas = e5x2(padrao) ? gerarGrade5x2({ ...comum, padrao: padrao as Padrao5x2 }) : gerarGrade({ ...comum, padrao: padrao as Padrao });

    const escala = await tx.schedule.create({
      data: {
        organizationId: a.organizationId,
        establishmentId: d.est.id,
        sectorId: d.sec?.id ?? null,
        month: d.mes,
        patternId: d.patternId,
        patternSnapshot: padrao as unknown as Prisma.InputJsonValue,
        worksHolidays: d.trabalhaFeriado,
        minCoverage: d.coberturaMinima,
        slot: `${d.est.id}:${d.sec?.id ?? "*"}:${d.mes}`,
        copiedFromId: d.copiadoDe,
        createdById: a.userId,
      },
    });
    await tx.scheduleMember.createMany({
      data: pessoas.map((p, i) => ({ scheduleId: escala.id, profileId: p.profileId, order: i, cycleOffset: p.defasagem })),
    });
    await tx.scheduleAssignment.createMany({
      data: celulas.map((c) => ({ scheduleId: escala.id, profileId: c.profileId, day: c.dia, ...dadosDaCelula(c), updatedById: a.userId })),
    });
    const auditoria = {
      organizationId: a.organizationId,
      actorId: a.userId,
      action: "SCHEDULE_CREATED",
      entityType: "Schedule",
      entityId: escala.id,
      after: {
        filial: d.est.id,
        setor: d.sec?.id ?? null,
        mes: d.mes,
        padrao,
        pessoas: pessoas.map((p) => ({ id: p.profileId, defasagem: p.defasagem })),
        trabalha_feriado: d.trabalhaFeriado,
        cobertura_minima: d.coberturaMinima,
        ...(d.copiadoDe ? { copiado_de: d.copiadoDe } : {}),
      },
    };
    return { id: escala.id, auditoria };
  }

  /**
   * Grade, resumo e alertas, calculados na leitura. No rascunho, o tipo do
   * afastamento é lido do pedido agora. Na publicada, só "Ausente": nem o
   * tipo nem a observação do afastamento. Com `para=impressao` (só na
   * publicada), nenhuma observação, nenhum tipo, sem resumo nem alertas, lida
   * da última versão e com o almoço. [5x2-5C]
   * Quem não é da gestão central vê "Ausente" em qualquer situação, e quem só
   * lê a publicada não recebe observação nem alerta. [E3] [P2] [5x2-4B]
   */
  async verEscala(req: Request, res: Response) {
    try {
      const a = ator(req);
      const para = req.query.para;
      if (para !== undefined && para !== "impressao") throw new Recusa("Use para=impressao, ou nada.");
      const impressao = para === "impressao";
      const pode = (poder: Parameters<typeof podeNaEscala>[1]) => podeNaEscala(a.permission, poder);
      const acompanha = pode("ACOMPANHAR");
      const e = await prisma.schedule.findFirst({
        where: { AND: [{ id: req.params.id }, escalasDoAlcance(await alcanceDe(req))] },
        include: {
          establishment: { select: { id: true, name: true } },
          sector: { select: { id: true, name: true } },
        },
      });
      if (!e) throw new Erro(404, ESCALA_NAO_ENCONTRADA);
      const publicada = e.status === "PUBLISHED";
      const rascunho = e.status === "DRAFT";
      /* O tipo do afastamento é da gestão central, e só antes de publicar. [E3] [5x2-4B] */
      const veTipo = !publicada && pode("APROVAR");
      if (impressao && !publicada) throw new Erro(409, "Publique a escala para imprimir.");
      /* A publicada não muda com a admissão da ficha: publicar já tirou os dias antes dela. [5x2-3] */
      const membros = (await membrosDa(prisma, e.id, a.organizationId)).map((m) => (publicada ? { ...m, admitidoEm: null } : m));
      /*
       * A impressão sai da última versão publicada: nomes, funções, turnos e
       * almoço como foram publicados. A publicada antes das versões lê a
       * grade, que está travada. [5x2-5C]
       */
      const ultima = impressao
        ? await prisma.scheduleVersion.findFirst({ where: { scheduleId: e.id }, orderBy: { number: "desc" }, select: { number: true, publishedAt: true, content: true } })
        : null;
      const daVersao = ultima ? impressaoDaVersao(ultima.content, e.month) : null;
      if (ultima && daVersao) {
        res.json({
          escala: {
            id: e.id,
            mes: e.month,
            situacao: e.status,
            ...daVersao,
            criada_em: e.createdAt,
            atualizada_em: e.updatedAt,
            copiada_de: e.copiedFromId,
            ...(await publicacao(e, membros)),
            versao: { numero: ultima.number, publicada_em: ultima.publishedAt },
          },
        });
        return;
      }
      const [calendario, afastamentos, conta, versoes] = await Promise.all([
        holidayCalendarFor(a.organizationId, e.establishmentId),
        !veTipo
          ? Promise.resolve([])
          : afastamentosAprovados(
              prisma,
              a.organizationId,
              e.month,
              membros.map((m) => ({ id: m.profileId, userId: m.userId })),
            ),
        avaliarEscala(prisma, e, membros),
        prisma.scheduleVersion.count({ where: { scheduleId: e.id } }),
      ]);
      /* No rascunho, quem ainda pode sair: não está em nenhuma versão, e não é a última pessoa. [5x2-4C] */
      const nasVersoes = !rascunho || versoes === 0 ? new Set<string>() : await pessoasNasVersoes(prisma, e.id);
      const podeTirar = (id: string) => membros.length > 1 && !nasVersoes.has(id);
      const { celulas, regras } = conta;
      /* O que ficou sem conferir por falta de limite: a tela nunca chama isso de regular. [5x2-3B] */
      const naoConferido = { limites: limitesVazios(regras, conta.jornada), sem_carga: conta.semCarga };
      const feriados = feriadosDoMes(e.month, calendario);
      const tipoDoAfastamento = (profileId: string, dia: Date) => {
        const t = dia.getTime();
        const achado = afastamentos.find((x) => x.profileId === profileId && x.inicio.getTime() <= t && t <= x.fim.getTime());
        return achado ? ROTULO_DO_AFASTAMENTO[achado.tipo] : AFASTAMENTO_NAO_ENCONTRADO;
      };
      const observacao = (c: { type: string; note: string | null }) => (impressao || !acompanha || (!veTipo && c.type === "LEAVE") ? null : c.note);
      res.json({
        escala: {
          id: e.id,
          mes: e.month,
          situacao: e.status,
          filial: e.establishment,
          setor: e.sector,
          padrao: conta.padrao,
          trabalha_feriado: e.worksHolidays,
          cobertura_minima: e.minCoverage,
          criada_em: e.createdAt,
          atualizada_em: e.updatedAt,
          copiada_de: e.copiedFromId,
          ...(publicada ? await publicacao(e, membros) : {}),
          ...(impressao ? {} : { pode: passosDe(a.permission, e.status), ...(acompanha ? { caminho: await caminhoDaEscala(e) } : {}) }),
          dias: diasDoMes(e.month).map((d) => ({
            dia: diaTexto(d),
            dia_da_semana: d.getUTCDay(),
            feriado: feriados.has(diaTexto(d)),
          })),
          pessoas: membros.map((m) => ({
            id: m.profileId,
            nome: m.nome,
            funcao: m.funcao,
            defasagem: m.defasagem,
            admitido_em: m.admitidoEm ? diaTexto(m.admitidoEm) : null,
            desligado_em: m.desligadoEm ? diaTexto(m.desligadoEm) : null,
            sai_em: m.saiEm ? diaTexto(m.saiEm) : null,
            ...(rascunho ? { pode_tirar: podeTirar(m.profileId) } : {}),
          })),
          celulas: celulas
            .filter((c) => !foraDaEscala(membros.find((m) => m.profileId === c.profileId)!, c.day))
            .map((c) => ({
              pessoa: c.profileId,
              dia: diaTexto(c.day),
              tipo: c.type,
              inicio: c.startTime,
              fim: c.endTime,
              intervalo: c.breakMinutes,
              almoco: c.breakStart,
              observacao: observacao(c),
              manual: c.manual,
              ...(c.type === "LEAVE" && veTipo ? { afastamento: tipoDoAfastamento(c.profileId, c.day) } : {}),
            })),
          ...(impressao
            ? { versao: null }
            : {
                regras: regrasParaSaida(regras),
                resumo: conta.resumo,
                alertas: acompanha ? comNivel(conta.alertas) : [],
                nao_conferido: acompanha ? naoConferido : { limites: [], sem_carga: [] },
                versoes: acompanha ? versoes : 0,
              }),
        },
      });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Refaz as células não manuais com o padrão congelado, os feriados e os
   * afastamentos de agora. Os dias depois do desligamento e antes do começo
   * saem, inclusive os manuais. [E4] [5x2-3]
   */
  async gerarDeNovo(req: Request, res: Response) {
    try {
      const a = ator(req);
      const alcance = await alcanceDe(req);
      const r = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, alcance);
        exigirPasso("EDITAR", e);
        const membros = await membrosDa(tx, e.id, a.organizationId);
        const existentes = await tx.scheduleAssignment.findMany({
          where: { scheduleId: e.id },
          select: { id: true, profileId: true, day: true, manual: true, type: true, startTime: true, breakMinutes: true, breakStart: true },
        });
        const porPessoa = new Map(membros.map((m) => [m.profileId, m]));
        const foraIds = existentes.filter((c) => foraDaEscala(porPessoa.get(c.profileId)!, c.day)).map((c) => c.id);
        const manuais = existentes.filter((c) => c.manual && !foraIds.includes(c.id));
        const calendario = await holidayCalendarFor(a.organizationId, e.establishmentId, tx);
        const afastamentos = await afastamentosAprovados(
          tx,
          a.organizationId,
          e.month,
          membros.map((m) => ({ id: m.profileId, userId: m.userId })),
        );
        // A 5x2 relê o cadastro de agora (o cadastro é a fonte); o padrão semanal ou em ciclo continua congelado. [5x2-2]
        const congelado = padraoCongelado(e.patternSnapshot);
        const padrao: PadraoGuardado = e5x2(congelado)
          ? await cadastro5x2(tx, a.organizationId, membros.map((m) => ({ id: m.profileId, jobRoleId: m.jobRoleId, funcao: m.funcao })))
          : congelado;
        const comum = {
          mes: e.month,
          pessoas: membros,
          calendario,
          afastamentos: afastamentos as Afastamento[],
          trabalhaFeriado: e.worksHolidays,
          manuais: new Set(manuais.map((c) => chaveDaCelula(c.profileId, c.day))),
        };
        const celulasManuais = manuais.map((c) => ({
          profileId: c.profileId,
          dia: c.day,
          tipo: c.type as TipoDeDia,
          inicio: c.startTime,
          intervalo: c.breakMinutes,
          almoco: c.breakStart,
        }));
        const celulas = e5x2(padrao) ? gerarGrade5x2({ ...comum, padrao: padrao as Padrao5x2, celulasManuais }) : gerarGrade({ ...comum, padrao: padrao as Padrao });
        await tx.scheduleAssignment.deleteMany({ where: { scheduleId: e.id, OR: [{ manual: false }, { id: { in: foraIds } }] } });
        await tx.scheduleAssignment.createMany({
          data: celulas.map((c) => ({ scheduleId: e.id, profileId: c.profileId, day: c.dia, ...dadosDaCelula(c), updatedById: a.userId })),
        });
        await tx.schedule.update({
          where: { id: e.id },
          data: { updatedById: a.userId, ...(e5x2(padrao) ? { patternSnapshot: padrao as unknown as Prisma.InputJsonValue } : {}) },
        });
        return { manuais: manuais.length, fora: foraIds.length };
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_REGENERATED",
        entityType: "Schedule",
        entityId: req.params.id,
        after: { manuais_mantidas: r.manuais, apagadas_fora_da_escala: r.fora },
      });
      res.json({ manuais_mantidas: r.manuais, apagadas_fora_da_escala: r.fora });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Edita de 1 a 500 células, tudo ou nada, conferidas depois da trava. [E1] */
  async editarCelulas(req: Request, res: Response) {
    try {
      const a = ator(req);
      const alcance = await alcanceDe(req);
      const lote = validarCelulas(req.body);
      const r = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, alcance);
        exigirPasso("EDITAR", e);
        const membros = new Map((await membrosDa(tx, e.id, a.organizationId)).map((m) => [m.profileId, m]));
        const doMes = new Set(diasDoMes(e.month).map(diaTexto));
        lote.forEach((c, i) => {
          const m = membros.get(c.pessoa);
          if (!m) throw new Recusa(`A pessoa da célula ${i + 1} não está nesta escala.`);
          if (!doMes.has(diaTexto(c.dia))) throw new Recusa(`O dia da célula ${i + 1} não é do mês da escala.`);
          if (antesDaAdmissao(m, c.dia)) throw new Recusa(`O dia da célula ${i + 1} é antes da admissão ou da entrada na escala.`);
          if (foraDaEscala(m, c.dia)) throw new Recusa(`O dia da célula ${i + 1} é depois do desligamento ou da saída da escala.`);
        });
        const antes = await tx.scheduleAssignment.findMany({
          where: { scheduleId: e.id, OR: lote.map((c) => ({ profileId: c.pessoa, day: c.dia })) },
        });
        const doSnapshot = padraoCongelado(e.patternSnapshot);
        const turnoDe = (id: string) => (e5x2(doSnapshot) ? (doSnapshot as Padrao5x2).pessoas?.[id]?.turno ?? null : null);
        for (const [i, c] of lote.entries()) {
          const atual = antes.find((x) => x.profileId === c.pessoa && x.day.getTime() === c.dia.getTime());
          /* Quem não vê a observação do afastamento não a apaga sem saber; mudando o tipo do dia, ela sai. [5x2-4B] */
          const escondida = !podeNaEscala(a.permission, "APROVAR") && atual?.type === "LEAVE" && c.tipo === "LEAVE" && c.observacao === null;
          const dados = { type: c.tipo, startTime: c.inicio, endTime: c.fim, note: escondida ? atual.note : c.observacao, manual: true, updatedById: a.userId };
          const almoco = almocoDaCelula(c, atual ?? null, turnoDe(c.pessoa)?.almocoMinutos ?? null, i + 1);
          await tx.scheduleAssignment.upsert({
            where: { scheduleId_profileId_day: { scheduleId: e.id, profileId: c.pessoa, day: c.dia } },
            create: { scheduleId: e.id, profileId: c.pessoa, day: c.dia, ...dados, ...almoco },
            update: { ...dados, ...almoco },
          });
        }
        await tx.schedule.update({ where: { id: e.id }, data: { updatedById: a.userId } });
        return antes;
      });
      const saida = (c: { pessoa: string; dia: string; tipo: string; inicio: string | null; fim: string | null; almoco?: string | null; observacao: string | null }) => c;
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_CELLS_UPDATED",
        entityType: "Schedule",
        entityId: req.params.id,
        before: r.map((c) =>
          saida({ pessoa: c.profileId, dia: diaTexto(c.day), tipo: c.type, inicio: c.startTime, fim: c.endTime, almoco: c.breakStart, observacao: c.note }),
        ),
        after: lote.map((c) => saida({ pessoa: c.pessoa, dia: diaTexto(c.dia), tipo: c.tipo, inicio: c.inicio, fim: c.fim, ...(c.almoco === undefined ? {} : { almoco: c.almoco }), observacao: c.observacao })),
      });
      res.json({ celulas: lote.length });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Inclui uma pessoa no rascunho, a partir de um dia do mês. Só as células
   * dela nascem; as dos outros ficam como estão. [5x2-4C]
   */
  async incluirPessoa(req: Request, res: Response) {
    try {
      const a = ator(req);
      const alcance = await alcanceDe(req);
      const pedido = validarInclusao(req.body);
      const r = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, alcance);
        exigirPasso("EDITAR", e);
        const membros = await membrosDa(tx, e.id, a.organizationId);
        if (membros.some((m) => m.profileId === pedido.pessoa)) throw new Erro(409, "A pessoa já está nesta escala.");
        if (membros.length >= MAX_PESSOAS) throw new Recusa(`A escala já tem ${MAX_PESSOAS} pessoas.`);
        const ficha = (await this.candidatos(a.organizationId, e.establishmentId, e.sectorId, tx)).find((c) => c.id === pedido.pessoa);
        if (!ficha) throw new Recusa("A pessoa não é da filial ou do setor desta escala, ou foi desligada.");
        conferirEntrada(e.month, pedido.entraEm, ficha.admittedAt ? diaDoDesligamento(ficha.admittedAt) : null);

        const congelado = padraoCongelado(e.patternSnapshot);
        const padrao: PadraoGuardado = e5x2(congelado)
          ? comALinhaDela(
              congelado as Padrao5x2,
              await cadastro5x2(tx, a.organizationId, [{ id: ficha.id, jobRoleId: ficha.jobRoleId, funcao: ficha.jobRole?.name ?? null }]),
              ficha.id,
            )
          : congelado;
        const defasagem = defasagemDaNova(pedido.defasagem, membros.map((m) => m.defasagem), tamanhoDoCiclo(congelado as Padrao));
        const naGrade = await tx.scheduleAssignment.findMany({
          where: { scheduleId: e.id },
          select: { profileId: true, day: true, type: true, startTime: true, breakMinutes: true, breakStart: true },
        });
        const celulas = celulasDaNova({
          mes: e.month,
          padrao,
          membros,
          nova: { profileId: ficha.id, defasagem, admitidoEm: pedido.entraEm, desligadoEm: null },
          naGrade: naGrade.map((c) => ({ profileId: c.profileId, dia: c.day, tipo: c.type as TipoDeDia, inicio: c.startTime, intervalo: c.breakMinutes, almoco: c.breakStart })),
          calendario: await holidayCalendarFor(a.organizationId, e.establishmentId, tx),
          afastamentos: (await afastamentosAprovados(tx, a.organizationId, e.month, [ficha])) as Afastamento[],
          trabalhaFeriado: e.worksHolidays,
        });
        const ultima = await tx.scheduleMember.aggregate({ where: { scheduleId: e.id }, _max: { order: true } });
        await tx.scheduleMember.create({
          data: { scheduleId: e.id, profileId: ficha.id, order: (ultima._max.order ?? -1) + 1, cycleOffset: defasagem, startsOn: pedido.entraEm },
        });
        await tx.scheduleAssignment.createMany({
          data: celulas.map((c) => ({ scheduleId: e.id, profileId: c.profileId, day: c.dia, ...dadosDaCelula(c), updatedById: a.userId })),
        });
        await tx.schedule.update({
          where: { id: e.id },
          data: { updatedById: a.userId, ...(e5x2(padrao) ? { patternSnapshot: padrao as unknown as Prisma.InputJsonValue } : {}) },
        });
        return { id: ficha.id, entra_em: diaTexto(pedido.entraEm), defasagem, dias: celulas.length };
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_MEMBER_ADDED",
        entityType: "Schedule",
        entityId: req.params.id,
        after: { pessoa: r.id, entra_em: r.entra_em, defasagem: r.defasagem },
      });
      res.status(201).json({ pessoa: r });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Tira do rascunho quem entrou por engano, com os dias dela. Quem está numa
   * versão guardada não sai: a escala dela já valeu. [5x2-4C]
   */
  async tirarPessoa(req: Request, res: Response) {
    try {
      const a = ator(req);
      const alcance = await alcanceDe(req);
      const pessoa = req.params.pessoa;
      const antes = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, alcance);
        exigirPasso("EDITAR", e);
        const membros = await tx.scheduleMember.findMany({ where: { scheduleId: e.id }, select: { id: true, profileId: true, startsOn: true, cycleOffset: true } });
        const dela = membros.find((m) => m.profileId === pessoa);
        if (!dela) throw new Erro(404, "A pessoa não está nesta escala.");
        if ((await pessoasNasVersoes(tx, e.id)).has(pessoa)) throw new Erro(409, "A pessoa está numa versão publicada desta escala: ela não pode ser tirada.");
        if (membros.length === 1) throw new Erro(409, "A escala precisa de pelo menos uma pessoa.");
        await tx.scheduleMember.delete({ where: { id: dela.id } });
        const congelado = padraoCongelado(e.patternSnapshot);
        let semEla: Padrao5x2 | null = null;
        if (e5x2(congelado)) {
          const { [pessoa]: _saiu, ...pessoas } = (congelado as Padrao5x2).pessoas;
          semEla = { ...(congelado as Padrao5x2), pessoas };
        }
        await tx.schedule.update({
          where: { id: e.id },
          data: { updatedById: a.userId, ...(semEla ? { patternSnapshot: semEla as unknown as Prisma.InputJsonValue } : {}) },
        });
        return { pessoa, entra_em: dela.startsOn ? diaTexto(dela.startsOn) : null, defasagem: dela.cycleOffset };
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_MEMBER_REMOVED",
        entityType: "Schedule",
        entityId: req.params.id,
        before: antes,
      });
      res.json({ ok: true });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * "Sai a partir de": a pessoa deixa a escala num dia do mês, como na
   * transferência entre lojas. Os dias dela a partir da saída são apagados;
   * adiando ou cancelando a saída, os dias que voltam saem da mesma conta de
   * "Incluir pessoa". Os dias dos outros não mudam.
   */
  async marcarSaida(req: Request, res: Response) {
    try {
      const a = ator(req);
      const alcance = await alcanceDe(req);
      const saiEm = validarSaida(req.body);
      const pessoa = req.params.pessoa;
      const r = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, alcance);
        exigirPasso("EDITAR", e);
        const membros = await membrosDa(tx, e.id, a.organizationId);
        const dela = membros.find((m) => m.profileId === pessoa);
        if (!dela) throw new Erro(404, "A pessoa não está nesta escala.");
        if (saiEm) conferirSaida(e.month, saiEm, dela.admitidoEm);
        const antes = dela.saiEm;
        const { apagarDesde, voltam } = diasDaMudancaDeSaida(antes, saiEm);
        let apagados = 0;
        let criados = 0;
        if (apagarDesde) {
          apagados = (await tx.scheduleAssignment.deleteMany({ where: { scheduleId: e.id, profileId: pessoa, day: { gte: apagarDesde } } })).count;
        }
        if (voltam) {
          const outros = membros.filter((m) => m.profileId !== pessoa);
          const naGrade = await tx.scheduleAssignment.findMany({
            where: { scheduleId: e.id, profileId: { not: pessoa } },
            select: { profileId: true, day: true, type: true, startTime: true, breakMinutes: true, breakStart: true },
          });
          const ficha = { id: pessoa, userId: dela.userId };
          /* Os dias que voltam: da saída antiga (ou da entrada, se for depois) até a nova. Nesse trecho ela não tem célula. */
          const comeca = dela.admitidoEm && dela.admitidoEm.getTime() > voltam.de.getTime() ? dela.admitidoEm : voltam.de;
          const celulas = celulasDaNova({
            mes: e.month,
            padrao: padraoCongelado(e.patternSnapshot),
            membros: outros,
            nova: { profileId: pessoa, defasagem: dela.defasagem, admitidoEm: comeca, desligadoEm: dela.desligadoEm, saiEm: voltam.ate },
            naGrade: naGrade.map((c) => ({ profileId: c.profileId, dia: c.day, tipo: c.type as TipoDeDia, inicio: c.startTime, intervalo: c.breakMinutes, almoco: c.breakStart })),
            calendario: await holidayCalendarFor(a.organizationId, e.establishmentId, tx),
            afastamentos: (await afastamentosAprovados(tx, a.organizationId, e.month, [ficha])) as Afastamento[],
            trabalhaFeriado: e.worksHolidays,
          });
          criados = (
            await tx.scheduleAssignment.createMany({
              data: celulas.map((c) => ({ scheduleId: e.id, profileId: c.profileId, day: c.dia, ...dadosDaCelula(c), updatedById: a.userId })),
            })
          ).count;
        }
        await tx.scheduleMember.update({ where: { scheduleId_profileId: { scheduleId: e.id, profileId: pessoa } }, data: { leavesOn: saiEm } });
        await tx.schedule.update({ where: { id: e.id }, data: { updatedById: a.userId } });
        return { antes: antes ? diaTexto(antes) : null, depois: saiEm ? diaTexto(saiEm) : null, apagados, criados };
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_MEMBER_LEAVES",
        entityType: "Schedule",
        entityId: req.params.id,
        before: { pessoa, sai_em: r.antes },
        after: { pessoa, sai_em: r.depois, dias_apagados: r.apagados, dias_criados: r.criados },
      });
      res.json({ pessoa: { id: pessoa, sai_em: r.depois, dias_apagados: r.apagados, dias_criados: r.criados } });
    } catch (err) {
      fail(res, err);
    }
  }

  async excluirEscala(req: Request, res: Response) {
    try {
      const a = ator(req);
      const alcance = await alcanceDe(req);
      const antes = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, alcance);
        exigirPasso("EDITAR", e);
        if ((await tx.scheduleVersion.count({ where: { scheduleId: e.id } })) > 0) throw new Erro(409, TEM_VERSAO);
        const pessoas = await tx.scheduleMember.count({ where: { scheduleId: e.id } });
        await tx.schedule.delete({ where: { id: e.id } });
        return { filial: e.establishmentId, setor: e.sectorId, mes: e.month, pessoas };
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_DELETED",
        entityType: "Schedule",
        entityId: req.params.id,
        before: antes,
      });
      res.json({ ok: true });
    } catch (err) {
      fail(res, err);
    }
  }

  // --------------------------------------------- enviar, aprovar e devolver [5x2-4B]

  /** Devolução e publicação avisam quem enviou; quem decide sobre o próprio envio não se avisa. */
  private async avisarQuemEnviou(
    e: EscalaTravada,
    quem: string,
    kind: "SCHEDULE_RETURNED" | "SCHEDULE_PUBLISHED",
    oQue: string,
    corpo: string | null,
  ) {
    if (!e.submittedById || e.submittedById === quem) return;
    await notify({
      organizationId: e.organizationId,
      userId: e.submittedById,
      kind,
      title: `${await nomeDaEscala(e)} ${oQue}`,
      body: corpo,
      link: `/escalas/${e.id}`,
      entityType: "Schedule",
      entityId: e.id,
    });
  }

  /**
   * Rascunho vai para quem aprova, e a grade trava. Aceita escala com
   * problema: quem aprova precisa ver o que a loja não resolve. [5x2-4B]
   */
  async enviar(req: Request, res: Response) {
    try {
      const a = ator(req);
      const alcance = await alcanceDe(req);
      const e = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, alcance);
        exigirPasso("ENVIAR", e);
        await tx.schedule.update({
          where: { id: e.id },
          data: { status: "IN_REVIEW", submittedAt: new Date(), submittedById: a.userId, updatedById: a.userId, ...SEM_APROVACAO, ...SEM_DEVOLUCAO },
        });
        return e;
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_SUBMITTED",
        entityType: "Schedule",
        entityId: e.id,
        before: { situacao: e.status },
        after: { situacao: "IN_REVIEW" },
      });
      const avisados = (await usersWhoReviewSchedules(a.organizationId)).filter((id) => id !== a.userId);
      await notifyMany(avisados, {
        organizationId: a.organizationId,
        kind: "SCHEDULE_SUBMITTED",
        title: `${await nomeDaEscala(e)} aguarda aprovação`,
        body: `Enviada por ${a.name}.`,
        link: `/escalas/${e.id}`,
        entityType: "Schedule",
        entityId: e.id,
      });
      res.json({ situacao: "IN_REVIEW" });
    } catch (err) {
      fail(res, err);
    }
  }

  /** O gerente desiste do envio antes da decisão, e a escala volta a rascunho. [5x2-4B] */
  async retirarEnvio(req: Request, res: Response) {
    try {
      const a = ator(req);
      const alcance = await alcanceDe(req);
      const e = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, alcance);
        exigirPasso("RETIRAR", e);
        await tx.schedule.update({ where: { id: e.id }, data: { status: "DRAFT", submittedAt: null, submittedById: null, updatedById: a.userId } });
        return e;
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_SUBMISSION_WITHDRAWN",
        entityType: "Schedule",
        entityId: e.id,
        before: { situacao: e.status, enviada_por: e.submittedById },
        after: { situacao: "DRAFT" },
      });
      res.json({ situacao: "DRAFT" });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Aprova sem publicar: passa pela mesma conferência da publicação. [5x2-4B] */
  async aprovar(req: Request, res: Response) {
    try {
      const a = ator(req);
      const alcance = await alcanceDe(req);
      const pedido = validarAprovacao(req.body);
      const r = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, alcance);
        exigirPasso("APROVAR", e);
        const d = await decidir(tx, e, await membrosDa(tx, e.id, a.organizationId), pedido, a.userId);
        await tx.schedule.update({
          where: { id: e.id },
          data: {
            status: "APPROVED",
            approvedAt: new Date(),
            approvedById: a.userId,
            approvalJustification: d.justificativa,
            approvalSignature: d.conferencia.assinatura,
            updatedById: a.userId,
          },
        });
        return { e, d };
      }, TEMPO_DE_PUBLICAR);
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_APPROVED",
        entityType: "Schedule",
        entityId: r.e.id,
        before: { situacao: r.e.status },
        after: { situacao: "APPROVED", liberados: contarLiberados(r.d.conferencia.libera), justificativa: r.d.justificativa },
      });
      res.json({ situacao: "APPROVED" });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Volta a rascunho com o motivo, que fica no topo da tela de quem enviou. [5x2-4B] */
  async devolver(req: Request, res: Response) {
    try {
      const a = ator(req);
      const alcance = await alcanceDe(req);
      const { motivo } = validarDevolucao(req.body);
      const e = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, alcance);
        exigirPasso("DEVOLVER", e);
        await tx.schedule.update({
          where: { id: e.id },
          data: { status: "DRAFT", returnedAt: new Date(), returnedById: a.userId, returnReason: motivo, updatedById: a.userId },
        });
        return e;
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_RETURNED",
        entityType: "Schedule",
        entityId: e.id,
        before: { situacao: e.status },
        after: { situacao: "DRAFT", motivo },
      });
      await this.avisarQuemEnviou(e, a.userId, "SCHEDULE_RETURNED", "foi devolvida", motivo);
      res.json({ situacao: "DRAFT" });
    } catch (err) {
      fail(res, err);
    }
  }

  // ------------------------------------------------------ publicar [F2-2]

  /**
   * O que impede publicar e o que sai com justificativa, com os dados de
   * agora. É a mesma conta que a publicação refaz com a escala travada. [5x2-4A]
   */
  async conferencia(req: Request, res: Response) {
    try {
      const e = await prisma.schedule.findFirst({ where: { AND: [{ id: req.params.id }, escalasDoAlcance(await alcanceDe(req))] } });
      if (!e) throw new Erro(404, ESCALA_NAO_ENCONTRADA);
      if (e.status === "PUBLISHED") throw new Erro(409, JA_PUBLICADA);
      const { conferencia } = await conferirParaPublicar(prisma, e, await membrosDa(prisma, e.id, e.organizationId));
      /* Aprovada e com a mesma lista: o motivo já foi dado, e publicar não pede outro. [5x2-4B] */
      const jaJustificada = e.status === "APPROVED" && conferencia.libera.length > 0 && e.approvalSignature === conferencia.assinatura;
      res.json({ conferencia, justificativa_aprovada: jaJustificada ? e.approvalJustification : null });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Rascunho, enviada ou aprovada vira publicada (só leitura), depois de
   * conferida de novo aqui, com a escala travada: o que impede não sai com justificativa nenhuma, e o que
   * ela libera é a lista que a pessoa viu. Cada publicação guarda uma
   * versão. [5x2-4A] Com `mural`, o aviso nasce pelo
   * mesmo código do mural, na mesma transação; o público é avisado depois do
   * commit. Publicar no mural exige escrever no mural, conferido antes de
   * tudo. [P1] [P4]
   */
  async publicar(req: Request, res: Response) {
    try {
      const a = ator(req);
      const alcance = await alcanceDe(req);
      const { mural, ...pedido } = validarPublicacao(req.body);
      if (mural && !canWriteModule(a.permission, "mural")) {
        throw new Erro(403, "Seu papel não publica no mural. Publique sem o aviso no mural.");
      }
      const r = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, alcance);
        exigirPasso("PUBLICAR", e);
        /* Publica o que o rascunho mostra: os dias antes do começo da pessoa saem. [5x2-3] [5x2-4C] */
        const membros = await membrosDa(tx, e.id, a.organizationId);
        for (const m of membros) {
          if (m.admitidoEm) await tx.scheduleAssignment.deleteMany({ where: { scheduleId: e.id, profileId: m.profileId, day: { lt: m.admitidoEm } } });
        }
        const { conferencia, conteudo, justificativa, aprovadaPor } = await decidir(tx, e, membros, pedido, a.userId);
        const ultima = await tx.scheduleVersion.aggregate({ where: { scheduleId: e.id }, _max: { number: true } });
        const versao = await tx.scheduleVersion.create({
          data: {
            organizationId: a.organizationId,
            scheduleId: e.id,
            number: (ultima._max.number ?? 0) + 1,
            content: conteudo as unknown as Prisma.InputJsonValue,
            released: conferencia.libera as unknown as Prisma.InputJsonValue,
            justification: justificativa,
            approvedById: aprovadaPor,
            publishedById: a.userId,
          },
          select: { number: true },
        });
        let aviso: Awaited<ReturnType<typeof criarAvisoNaTransacao>> | null = null;
        let novo: Parameters<typeof criarAvisoNaTransacao>[1] | null = null;
        if (mural) {
          const est = await tx.establishment.findFirst({
            where: { id: e.establishmentId, organizationId: a.organizationId, archivedAt: null },
            select: { id: true, name: true },
          });
          if (!est) throw new Recusa("A filial está arquivada: publique sem o aviso no mural.");
          const sec = e.sectorId
            ? await tx.sector.findFirst({ where: { id: e.sectorId, organizationId: a.organizationId }, select: { name: true } })
            : null;
          const celulas = await tx.scheduleAssignment.findMany({
            where: { scheduleId: e.id },
            select: { profileId: true, day: true, type: true, startTime: true, endTime: true },
          });
          novo = {
            organizationId: a.organizationId,
            userId: a.userId,
            kind: "NOTICE",
            title: tituloDoAviso(e.month, est.name, sec?.name ?? null),
            body: corpoDoAviso({
              mes: e.month,
              filial: est.name,
              setor: sec?.name ?? null,
              padrao: padraoCongelado(e.patternSnapshot).nome,
              pessoas: membros.map((m) => ({ profileId: m.profileId, nome: m.nome, admitidoEm: m.admitidoEm, desligadoEm: m.desligadoEm, saiEm: m.saiEm })),
              celulas: celulas.map((c) => ({ profileId: c.profileId, dia: c.day, tipo: c.type as TipoDeDia, inicio: c.startTime, fim: c.endTime })),
              turnos: turnosDoSnapshot(padraoCongelado(e.patternSnapshot)),
            }),
            happensAt: null,
            expiresAt: null,
            establishmentIds: [est.id],
          };
          aviso = await criarAvisoNaTransacao(tx, novo);
        }
        await tx.schedule.update({
          where: { id: e.id },
          data: {
            status: "PUBLISHED",
            publishedAt: new Date(),
            publishedById: a.userId,
            announcementId: aviso?.id ?? null,
            updatedById: a.userId,
            ...SEM_DEVOLUCAO,
          },
        });
        return { escala: e, aviso, novo, versao: versao.number, liberados: conferencia.libera, justificativa, aprovadaPor };
      }, TEMPO_DE_PUBLICAR);
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_PUBLISHED",
        entityType: "Schedule",
        entityId: req.params.id,
        before: { situacao: r.escala.status },
        after: {
          situacao: "PUBLISHED",
          mural,
          aviso: r.aviso?.id ?? null,
          versao: r.versao,
          liberados: contarLiberados(r.liberados),
          justificativa: r.justificativa,
          aprovada_por: r.aprovadaPor,
        },
      });
      await this.avisarQuemEnviou(r.escala, a.userId, "SCHEDULE_PUBLISHED", "foi publicada", null);
      const avisados = r.aviso && r.novo ? await depoisDeCriarAviso(r.aviso, r.novo) : 0;
      res.json({ situacao: "PUBLISHED", aviso: r.aviso?.id ?? null, avisados, versao: r.versao });
    } catch (err) {
      fail(res, err);
    }
  }

  /** As versões publicadas, da mais nova para a mais antiga, sem o conteúdo. [5x2-4A] */
  async versoes(req: Request, res: Response) {
    try {
      const e = await prisma.schedule.findFirst({ where: { AND: [{ id: req.params.id }, escalasDoAlcance(await alcanceDe(req))] }, select: { id: true, organizationId: true } });
      if (!e) throw new Erro(404, ESCALA_NAO_ENCONTRADA);
      const linhas = await prisma.scheduleVersion.findMany({
        where: { scheduleId: e.id, organizationId: e.organizationId },
        orderBy: { number: "desc" },
        select: DA_VERSAO,
      });
      const nomes = await nomesDe(linhas);
      res.json({ versoes: linhas.map((v) => versaoParaSaida(v, nomes)) });
    } catch (err) {
      fail(res, err);
    }
  }

  /** Uma versão, como foi publicada: nada é relido do cadastro de agora. [5x2-4A] */
  async verVersao(req: Request, res: Response) {
    try {
      const alcance = await alcanceDe(req);
      const numero = /^[1-9]\d{0,5}$/.test(req.params.numero) ? Number(req.params.numero) : null;
      const v =
        numero === null
          ? null
          : await prisma.scheduleVersion.findFirst({
              where: { scheduleId: req.params.id, organizationId: alcance.organizationId, number: numero, schedule: escalasDoAlcance(alcance) },
              select: { ...DA_VERSAO, content: true },
            });
      if (!v) throw new Erro(404, "Versão não encontrada.");
      res.json({ versao: { ...versaoParaSaida(v, await nomesDe([v])), conteudo: v.content } });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Publicada ou aprovada volta a rascunho: o aviso ativo sai do mural pelo
   * mesmo código do mural, com motivo fixo. Se o mural já o retirou, só
   * desliga. A aprovação não vale para o que mudar depois. [P1] [5x2-4B]
   */
  async voltarParaRascunho(req: Request, res: Response) {
    try {
      const a = ator(req);
      const alcance = await alcanceDe(req);
      const r = await prisma.$transaction(async (tx) => {
        const e = await travar(tx, req.params.id, alcance);
        exigirPasso("VOLTAR", e);
        let retirado: Awaited<ReturnType<typeof retirarAvisoNaTransacao>> | null = null;
        if (e.announcementId) {
          const atual = await tx.announcement.findFirst({
            where: { id: e.announcementId, organizationId: a.organizationId },
            select: { id: true, withdrawnAt: true },
          });
          if (atual && !atual.withdrawnAt) retirado = await retirarAvisoNaTransacao(tx, atual.id, a.userId, MOTIVO_DA_RETIRADA);
        }
        await tx.schedule.update({
          where: { id: e.id },
          data: { status: "DRAFT", publishedAt: null, publishedById: null, announcementId: null, updatedById: a.userId, ...SEM_APROVACAO },
        });
        return { situacao: e.status, aviso: e.announcementId, retirado };
      });
      await writeAudit({
        organizationId: a.organizationId,
        actorId: a.userId,
        action: "SCHEDULE_UNPUBLISHED",
        entityType: "Schedule",
        entityId: req.params.id,
        before: { situacao: r.situacao, aviso: r.aviso },
        after: { situacao: "DRAFT", aviso_retirado: r.retirado !== null },
      });
      if (r.retirado) await depoisDeRetirarAviso(r.retirado, a.organizationId, a.userId);
      res.json({ situacao: "DRAFT", aviso_retirado: r.retirado !== null });
    } catch (err) {
      fail(res, err);
    }
  }

  /**
   * Novo rascunho do mês pedido, com o padrão congelado e o "trabalha em
   * feriado" da origem. As pessoas passam pela validação da criação; as
   * células manuais não vêm. O ciclo continua sozinho: a posição é contada
   * desde 1970. [F2-2]
   */
  async duplicar(req: Request, res: Response) {
    try {
      const a = ator(req);
      const alcance = await alcanceDe(req);
      const pedido = validarDuplicacao(req.body);
      const criada = await prisma.$transaction(async (tx) => {
        const origem = await travar(tx, req.params.id, alcance);
        if (pedido.mes === origem.month) throw new Recusa("Escolha um mês diferente do da escala de origem.");
        const { est, sec } = await this.filialESetor(alcance, origem.establishmentId, origem.sectorId);
        return this.criarComGrade(tx, a, {
          est,
          sec,
          mes: pedido.mes,
          patternId: origem.patternId,
          padrao: ((p) => (e5x2(p) ? ("5X2" as const) : (p as Padrao)))(padraoCongelado(origem.patternSnapshot)),
          pessoas: pedido.pessoas,
          trabalhaFeriado: origem.worksHolidays,
          coberturaMinima: pedido.coberturaMinima === undefined ? origem.minCoverage : pedido.coberturaMinima,
          copiadoDe: origem.id,
        });
      });
      await writeAudit(criada.auditoria);
      res.status(201).json({ escala: { id: criada.id } });
    } catch (err) {
      fail(res, err);
    }
  }
}

export default new FerramentaEscalaController();
