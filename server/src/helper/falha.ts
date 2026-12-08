import type { Response } from "express";
import { Prisma } from "@prisma/client";

/**
 * Resposta de erro das rotas.
 *
 * - Erro com `status` entre 400 e 599: é um erro pensado para a pessoa, e a
 *   resposta leva o status e a mensagem dele (e o `code`, quando a rota pede).
 * - Qualquer outro erro: 500 com "Erro interno." O detalhe vai para o log do
 *   processo, resumido por `resumoDoErro`.
 */
export const MENSAGEM_DO_ERRO_INTERNO = "Erro interno.";

type ErroComStatus = { status: number; message?: unknown; code?: unknown };

function temStatusDeResposta(err: unknown): err is ErroComStatus {
  if (err === null || typeof err !== "object") return false;
  const status = (err as { status?: unknown }).status;
  return typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599;
}

const TETO_DA_MENSAGEM = 300;
const TETO_DE_LINHAS_DA_PILHA = 15;

/** Só as linhas `at …` da pilha: as primeiras repetem a mensagem. */
function linhasDaPilha(stack: unknown): string[] {
  if (typeof stack !== "string") return [];
  return stack
    .split("\n")
    .filter((linha) => /^\s+at\s/.test(linha))
    .slice(0, TETO_DE_LINHAS_DA_PILHA)
    .map((linha) => linha.trim());
}

function primeiraLinha(texto: unknown): string {
  if (typeof texto !== "string") return "";
  const linha = texto.split("\n").find((l) => l.trim() !== "");
  return (linha ?? "").trim().slice(0, TETO_DA_MENSAGEM);
}

function ehErroDoPrisma(err: unknown): err is Error {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError ||
    err instanceof Prisma.PrismaClientUnknownRequestError ||
    err instanceof Prisma.PrismaClientValidationError ||
    err instanceof Prisma.PrismaClientInitializationError ||
    err instanceof Prisma.PrismaClientRustPanicError ||
    (err instanceof Error && err.name.startsWith("PrismaClient"))
  );
}

/**
 * O que vai para o log. Nunca a mensagem inteira de um erro do Prisma: ela
 * repete os argumentos da chamada, com os valores gravados.
 */
export function resumoDoErro(err: unknown): Record<string, unknown> {
  if (ehErroDoPrisma(err)) {
    const e = err as Error & { code?: unknown; errorCode?: unknown; meta?: unknown };
    const resumo: Record<string, unknown> = { erro: e.name };
    const code = typeof e.code === "string" ? e.code : typeof e.errorCode === "string" ? e.errorCode : undefined;
    if (code) resumo.code = code;
    if (e.meta !== null && typeof e.meta === "object") {
      const meta = e.meta as Record<string, unknown>;
      resumo.meta = Object.keys(meta);
      const target = meta.target;
      if (Array.isArray(target) && target.every((t) => typeof t === "string")) {
        resumo.target = target;
      }
    }
    resumo.mensagem = primeiraLinha(e.message);
    resumo.pilha = linhasDaPilha(e.stack);
    return resumo;
  }
  if (err instanceof Error) {
    return {
      erro: err.name,
      mensagem: err.message.slice(0, TETO_DA_MENSAGEM),
      pilha: linhasDaPilha(err.stack),
    };
  }
  return { erro: typeof err };
}

/**
 * A mensagem de um erro pensado para a pessoa (status entre 400 e 599), ou
 * `null` quando o erro é inesperado.
 */
export function mensagemParaAPessoa(err: unknown): string | null {
  if (!temStatusDeResposta(err)) return null;
  return typeof err.message === "string" && err.message !== "" ? err.message : MENSAGEM_DO_ERRO_INTERNO;
}

/**
 * Grava o erro inesperado no log do processo. `onde` diz de que parte veio;
 * nunca leva dado da requisição.
 */
export function registrarErroInesperado(err: unknown, onde: string): void {
  console.error("[erro inesperado]", JSON.stringify({ onde, ...resumoDoErro(err) }));
}

export function responderFalha(
  res: Response,
  err: unknown,
  opcoes: { comCode?: boolean } = {},
): void {
  const message = mensagemParaAPessoa(err);
  if (message !== null) {
    const e = err as ErroComStatus;
    const code = opcoes.comCode && e.code ? { code: e.code } : {};
    res.status(e.status).json({ message, ...code });
    return;
  }
  responderErroInesperado(res, err);
}

/**
 * 500 "Erro interno." com o detalhe no log, seja qual for o erro. Para a rota
 * que já tratou os erros dela e responde 500 a qualquer outro, inclusive a um
 * erro com status vindo de helper.
 */
export function responderErroInesperado(res: Response, err: unknown): void {
  // O padrão da rota (`/api/invites/:token`), não o caminho: o caminho pode
  // levar token, e a query string pode levar qualquer coisa.
  const req = res.req as { method?: string; route?: { path?: unknown } } | undefined;
  const rota = typeof req?.route?.path === "string" ? req.route.path : "(fora de rota)";
  registrarErroInesperado(err, `${req?.method ?? "?"} ${rota}`);
  res.status(500).json({ message: MENSAGEM_DO_ERRO_INTERNO });
}
