import { Request, Response } from "express";
import bcrypt from "bcryptjs";
import prisma from "../model/prisma";
import { writeAudit } from "../helper/audit";
import { User } from "../model/schema/User/User";
import { Token } from "../model/schema/Token/Token";
import {
  hashToken,
  signToken,
  tokenExpiresAt,
} from "../model/lib/Auth";
import {
  listAccessibleAccounts,
  resolveAccountAccess,
} from "../helper/account-access";
import { effectivePermission } from "../helper/auth";
import { ownConsultationOnly, ownSendModules } from "../helper/module-access";
import { modulosDaSessao } from "../helper/modulo-de-plano";
import { hasActiveProfile } from "../helper/active-profile";
import { unitScopeOf } from "../helper/unit-scope";
import type { AuthRequest } from "../types/auth";
import { AuthAttemptKind } from "@prisma/client";
import {
  ACCOUNT_MAX_FAILURES,
  IP_MAX_FAILURES,
  IP_WINDOW_MS,
  LOCK_MS,
  accountKey,
  canonicalRegistration,
  clearFailures,
  clientIp,
  identifierKey,
  ipKey,
  lockIfAtLimit,
  minutesLeft,
  pseudonym,
  recordAttempt,
  releaseAttempt,
  reserveAttempt,
} from "../helper/auth-attempts";
import { filialDoLogin, loginEstablishments, loginOrganizationId } from "../helper/login-org";
import { randomBytes } from "crypto";

/**
 * Hash de uma senha que ninguém conhece, com o mesmo custo das senhas reais
 * (10). Serve só para gastar o mesmo tempo quando não há quem comparar. [C3-2b]
 */
const HASH_FIXO = bcrypt.hashSync(randomBytes(24).toString("base64url"), 10);

/** Senhas provisórias da carga inicial — forçam troca no próximo acesso. */
const PROVISIONAL_PASSWORDS = new Set(["123456"]);

/**
 * Módulos que a pessoa alcança só pela consulta própria (ficha ativa, papel
 * sem o módulo): o menu mostra a tela, e ela vê só o que é seu. [C2-1]
 */
async function consultaPropria(
  permission: string,
  organizationId: string,
  userId: string,
): Promise<{ own_modules: string[]; send_own_modules: string[] }> {
  const ativa = await hasActiveProfile(organizationId, userId);
  return {
    own_modules: ownConsultationOnly(permission, ativa),
    /* Onde a tela oferece o envio do próprio registro (o atestado). [C4-4] */
    send_own_modules: ownSendModules(permission, ativa),
  };
}

/**
 * Recorte por unidade da sessão: as unidades geridas e se falta atribuir
 * alguma (o aviso para regularizar o vínculo). [C2-13]
 */
async function recorteDaSessao(permission: string, organizationId: string, userId: string) {
  const escopo = await unitScopeOf({ permission, organizationId, userId });
  return {
    managed_units: escopo.managed,
    needs_units: escopo.needsUnits,
    /* A filial da ficha: o padrão do registro de ocorrência. */
    work_unit: escopo.work,
  };
}

/**
 * Aviso ao Master quando a tela de login não sabe de qual empresa mostrar as
 * filiais (mais de uma empresa ativa e sem LOGIN_ORG_ID): a tela fica só
 * com "Externo" e ninguém entra pela matrícula. [C3-2b] (R5)
 */
async function avisoDoLogin(permission: string) {
  if (permission !== "master") return {};
  return { login_without_establishments: (await loginOrganizationId()) === null };
}

async function publicUser(actor: NonNullable<AuthRequest["actor"]>) {
  return {
    id: actor.userId,
    login: actor.login,
    email: actor.email,
    name: actor.name,
    is_master: actor.isMaster,
    role: actor.role,
    permission: actor.permission,
    must_change_password: actor.mustChangePassword,
    modules: await modulosDaSessao(actor.permission, actor.organizationId),
    ...(await consultaPropria(actor.permission, actor.organizationId, actor.userId)),
    ...(await recorteDaSessao(actor.permission, actor.organizationId, actor.userId)),
    ...(await avisoDoLogin(actor.permission)),
    organization: {
      id: actor.organizationId,
      name: actor.organizationName,
    },
    account: {
      id: actor.accountId,
      name: actor.accountName,
    },
  };
}

async function sessionUserFromAccess(
  access: NonNullable<Awaited<ReturnType<typeof resolveAccountAccess>>>,
) {
  const permission = effectivePermission(access.orgRole);
  return {
    id: access.user.id,
    login: access.user.login,
    email: access.user.email,
    name: access.user.name,
    is_master: access.isMaster,
    role: access.orgRole,
    permission,
    must_change_password: access.user.mustChangePassword,
    modules: await modulosDaSessao(permission, access.organizationId),
    ...(await consultaPropria(permission, access.organizationId, access.user.id)),
    ...(await recorteDaSessao(permission, access.organizationId, access.user.id)),
    ...(await avisoDoLogin(permission)),
    organization: {
      id: access.organizationId,
      name: access.organizationName,
    },
    account: {
      id: access.accountId,
      name: access.accountName,
    },
  };
}

/** "Bloqueado, e por quanto tempo" — a mesma resposta para qualquer conta. [C1-7] */
function bloqueioDoLogin(ate: Date) {
  const minutos = minutesLeft(ate);
  return {
    message: `Muitas tentativas erradas. O acesso está bloqueado por ${minutos} ${
      minutos === 1 ? "minuto" : "minutos"
    }. Tente de novo depois ou procure o RH.`,
    code: "LOGIN_LOCKED",
    retry_after_seconds: Math.ceil((ate.getTime() - Date.now()) / 1000),
  };
}

class AuthController {
  /**
   * POST /api/auth — login.
   * Contas disponíveis = memberships + todas as contas das empresas onde é MASTER.
   */
  /**
   * As filiais da tela de login, sem sessão. Não recebe parâmetro: a
   * empresa é resolvida no servidor. Só id e nome, de filial ativa e não
   * arquivada; sem contagem de pessoas. "Externo" é a tela que acrescenta.
   * [C3-2b] (R4)
   */
  async filiais(_req: Request, res: Response) {
    res.json({ establishments: await loginEstablishments() });
  }

  async signin(req: Request, res: Response) {
    const { login, password, account_id, establishment_id } = req.body as {
      login?: string;
      password?: string;
      account_id?: string;
      /** A filial escolhida na tela; vazio ou "externo" é Externo. [C3-2b] */
      establishment_id?: string;
    };

    if (!login?.trim() || !password) {
      res.status(400).json({ message: "Informe login e senha." });
      return;
    }

    const users = new User();
    /*
      Login, e-mail, matrícula ou CPF: o portal descobre o que foi digitado.
      Matrícula é única dentro de uma empresa, não entre empresas, então
      pode haver mais de um candidato — quem decide é a senha. A resposta é
      a mesma para nenhum, um ou vários candidatos. [B2-1-F]
    */
    const filial = await filialDoLogin(establishment_id);
    const candidatos = await users.custom.read.candidatesForLogin(login, filial);

    /*
      Limite de tentativas. Quando o que foi digitado aponta para UMA conta,
      a contagem é da conta — login, e-mail, CPF e matrícula dela contam
      juntos. Quando não aponta para nenhuma ou aponta para várias (matrícula
      repetida entre empresas), é do que foi digitado, para não travar a
      conta de outra empresa nem revelar quem existe. [C1-7]
    */
    const ip = clientIp(req);
    const umaSo = candidatos.length === 1 ? candidatos[0] : null;
    /*
      Com filial escolhida, a chave sem conta única é a filial com a
      matrícula canônica, e não o texto: senão travar "000153" numa filial
      errada mudaria a resposta na certa e revelaria onde a matrícula
      existe. [C3-2b] (R2)
    */
    const chaveDaConta = umaSo
      ? accountKey(umaSo.id)
      : filial.kind === "externo"
        ? identifierKey(login)
        : identifierKey(`filial:${filial.id}:${canonicalRegistration(login)}`);
    const chaveDoIp = ipKey(ip);
    const tentativa = {
      kind: AuthAttemptKind.LOGIN,
      subject: pseudonym(login),
      userId: umaSo?.id ?? null,
      ip,
    };
    /*
      A tentativa é RESERVADA antes de conferir a senha: só as 5 primeiras
      (20 por IP) chegam ao bcrypt, mesmo numa rajada simultânea.
    */
    const [daConta, doIp] = await Promise.all([
      reserveAttempt(chaveDaConta, ACCOUNT_MAX_FAILURES, null),
      reserveAttempt(chaveDoIp, IP_MAX_FAILURES, IP_WINDOW_MS),
    ]);
    if (!daConta.ok || !doIp.ok) {
      await recordAttempt({ ...tentativa, success: false });
      res.status(429).json(
        bloqueioDoLogin(daConta.lockedUntil ?? doIp.lockedUntil ?? new Date(Date.now() + LOCK_MS)),
      );
      return;
    }

    let user: (typeof candidatos)[number] | null = null;
    let comparou = false;
    for (const candidato of candidatos) {
      if (!candidato.active) continue;
      comparou = true;
      if (await users.custom.auth.verifyPassword(candidato, password)) {
        if (user) {
          // Duas pessoas com a mesma matrícula e a mesma senha: não há como
          // saber quem é, e escolher uma seria entrar na conta errada.
          // A senha conferiu: não é erro, a reserva sai. [C1-7]
          await clearFailures(chaveDaConta);
          await releaseAttempt(chaveDoIp);
          res.status(401).json({
            message:
              "Não foi possível identificar você por este número. Entre com o seu login ou e-mail.",
            code: "LOGIN_AMBIGUOUS",
          });
          return;
        }
        user = candidato;
      }
    }
    /*
      Ninguém chegou à comparação (filial errada, número que não existe,
      conta inativa): compara com um hash fixo de mesmo custo, uma vez,
      para o tempo de resposta não dizer se a pessoa existe. [C3-2b] (R1)
    */
    if (!comparou) await bcrypt.compare(password, HASH_FIXO);
    if (!user) {
      const [bloqueouConta, bloqueouIp] = await Promise.all([
        lockIfAtLimit(chaveDaConta, ACCOUNT_MAX_FAILURES),
        lockIfAtLimit(chaveDoIp, IP_MAX_FAILURES),
      ]);
      await recordAttempt({ ...tentativa, success: false });
      const bloqueou = bloqueouConta ?? bloqueouIp;
      if (bloqueou) {
        res.status(429).json(bloqueioDoLogin(bloqueou));
        return;
      }
      res.status(401).json({ message: "Credenciais inválidas." });
      return;
    }
    /* Acertou: os erros seguidos desta conta zeram, e a vaga do IP volta. */
    await clearFailures(chaveDaConta);
    await clearFailures(accountKey(user.id));
    await releaseAttempt(chaveDoIp);
    await recordAttempt({ ...tentativa, userId: user.id, success: true });

    // Senha provisória da carga: marca troca obrigatória antes de emitir sessão.
    let mustChange = user.mustChangePassword;
    if (!mustChange && PROVISIONAL_PASSWORDS.has(password)) {
      await prisma.user.update({
        where: { id: user.id },
        data: { mustChangePassword: true },
      });
      mustChange = true;
    }

    const accounts = await listAccessibleAccounts(user.id);
    if (accounts.length === 0) {
      res.status(403).json({ message: "Usuário sem conta acessível." });
      return;
    }

    let chosen = accounts[0];
    if (account_id) {
      const match = accounts.find((a) => a.id === account_id);
      if (!match) {
        res.status(403).json({ message: "Conta não permitida." });
        return;
      }
      chosen = match;
    }

    const access = await resolveAccountAccess(user.id, chosen.id);
    if (!access) {
      /*
        Prazo vencido, desligamento e suspensão davam o mesmo recado
        ("fale com a empresa para renovar"), e quem foi desligado não tem o
        que renovar. Cada um diz o que é — sem expor motivo de
        desligamento a quem está do lado de fora. [CB-39]
      */
      const membership = await prisma.membership.findFirst({
        where: { userId: user.id, organizationId: chosen.organization.id },
        select: { accessExpiresAt: true, suspendedAt: true, suspensionReason: true },
      });
      const dia = (d: Date) =>
        d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

      if (membership?.suspendedAt) {
        res.status(403).json({
          message:
            membership.suspensionReason === "DISMISSAL"
              ? `Seu acesso foi encerrado em ${dia(membership.suspendedAt)} porque seu vínculo com a empresa terminou.`
              : `Seu acesso está suspenso desde ${dia(membership.suspendedAt)}. Fale com a empresa.`,
          code:
            membership.suspensionReason === "DISMISSAL"
              ? "ACCESS_DISMISSED"
              : "ACCESS_SUSPENDED",
        });
        return;
      }
      if (membership?.accessExpiresAt && membership.accessExpiresAt <= new Date()) {
        res.status(403).json({
          message: `Seu acesso terminou em ${dia(membership.accessExpiresAt)}. Fale com a empresa para renovar.`,
          code: "ACCESS_ENDED",
        });
        return;
      }
      res.status(403).json({ message: "Conta não permitida." });
      return;
    }

    const rawToken = signToken({
      userId: user.id,
      organizationId: access.organizationId,
      accountId: access.accountId,
    });

    const tokens = new Token();
    await tokens.custom.create.save({
      userId: user.id,
      tokenHash: hashToken(rawToken),
      expiresAt: tokenExpiresAt(),
    });

    const sessionUser = await sessionUserFromAccess({
      ...access,
      user: { ...access.user, mustChangePassword: mustChange },
    });

    /*
      A entrada no portal ficava fora da trilha: o fiscal aparecia abrindo
      telas sem nunca ter entrado. Quem entrou e quando é o começo de
      qualquer histórico de acesso. [OB-5]
    */
    await writeAudit({
      organizationId: access.organizationId,
      actorId: user.id,
      action: "session.signin",
      entityType: "User",
      entityId: user.id,
      after: { accountId: access.accountId },
    });

    res.json({
      token: rawToken,
      user: sessionUser,
      accounts,
    });
  }

  async get(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    if (!authReq.actor) {
      res.status(401).json({ message: "Não autenticado." });
      return;
    }

    const accounts = await listAccessibleAccounts(authReq.actor.userId);

    res.json({
      user: await publicUser(authReq.actor),
      accounts,
    });
  }

  /**
   * POST /api/auth/password — troca senha (libera mustChangePassword).
   */
  async changePassword(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    if (!authReq.actor) {
      res.status(401).json({ message: "Não autenticado." });
      return;
    }

    const { current_password, new_password } = req.body as {
      current_password?: string;
      new_password?: string;
    };

    if (!current_password || !new_password) {
      res.status(400).json({
        message: "Informe current_password e new_password.",
      });
      return;
    }
    if (new_password.length < 8) {
      res.status(400).json({
        message: "A nova senha deve ter pelo menos 8 caracteres.",
      });
      return;
    }
    if (new_password === current_password) {
      res.status(400).json({
        message: "A nova senha deve ser diferente da atual.",
      });
      return;
    }
    if (PROVISIONAL_PASSWORDS.has(new_password)) {
      res.status(400).json({
        message: "Escolha uma senha diferente da provisória.",
      });
      return;
    }

    const users = new User();
    const user = await users.read.one({ id: authReq.actor.userId });
    if (!user) {
      res.status(401).json({ message: "Não autenticado." });
      return;
    }

    const ok = await users.custom.auth.verifyPassword(user, current_password);
    if (!ok) {
      res.status(401).json({ message: "Senha atual incorreta." });
      return;
    }

    const passwordHash = await bcrypt.hash(new_password, 10);
    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        mustChangePassword: false,
        /* Senha definida pela própria pessoa: a conta está ativada. [C1-7] */
        ...(user.activatedAt ? {} : { activatedAt: new Date() }),
        firstAccessUntil: null,
      },
    });

    const access = await resolveAccountAccess(
      authReq.actor.userId,
      authReq.actor.accountId,
    );
    if (!access) {
      res.status(403).json({ message: "Conta não permitida." });
      return;
    }

    res.json({
      user: await sessionUserFromAccess({
        ...access,
        user: { ...access.user, mustChangePassword: false },
      }),
    });
  }

  /**
   * POST /api/auth/switch — troca a conta ativa (membro ou MASTER da empresa).
   */
  async switchAccount(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    if (!authReq.actor || !authReq.token) {
      res.status(401).json({ message: "Não autenticado." });
      return;
    }

    const { account_id } = req.body as { account_id?: string };
    if (!account_id) {
      res.status(400).json({ message: "Informe account_id." });
      return;
    }

    const access = await resolveAccountAccess(
      authReq.actor.userId,
      account_id,
    );
    if (!access) {
      res.status(403).json({ message: "Conta não permitida." });
      return;
    }

    const tokens = new Token();
    await tokens.custom.delete.byHash(hashToken(authReq.token));

    const rawToken = signToken({
      userId: access.user.id,
      organizationId: access.organizationId,
      accountId: access.accountId,
    });

    await tokens.custom.create.save({
      userId: access.user.id,
      tokenHash: hashToken(rawToken),
      expiresAt: tokenExpiresAt(),
    });

    /*
      A lista vai junto: a troca de conta saiu de dentro de Conta e usuários
      e agora acontece em qualquer tela, pelo rodapé do menu. [S1-K]
    */
    const accounts = await listAccessibleAccounts(access.user.id);

    res.json({
      token: rawToken,
      user: await sessionUserFromAccess(access),
      accounts,
    });
  }

  async signout(req: Request, res: Response) {
    const authReq = req as AuthRequest;
    if (authReq.token) {
      const tokens = new Token();
      await tokens.custom.delete.byHash(hashToken(authReq.token));
    }
    res.json({ ok: true });
  }
}

export default new AuthController();
