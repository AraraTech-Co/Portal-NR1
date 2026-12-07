import prisma from "../model/prisma";
import { modulesForRole } from "./module-access";

/**
 * Módulos de plano: as ferramentas de RH, vendidas à parte (decisão do Léo,
 * 04/12/2026). Abrem só quando o papel os lê na matriz E a empresa os
 * contratou (`OrganizationModule`). Os outros módulos não passam por aqui.
 *
 * Regra: todo canReadModule/canWriteModule/canManageModule com um módulo
 * desta lista fora da guarda de rota passa também por `moduloContratado`. [F0]
 */
export const MODULOS_DE_PLANO: ReadonlySet<string> = new Set([
  "ferramenta_custo",
  "ferramenta_desligamento",
  "ferramenta_escala",
  "ferramenta_contrato",
  /* Trilha de prevenção trabalhista, contratada à parte (decisão do Léo, 07/12/2026). [F4-2] */
  "ferramenta_trilha",
]);

export const NAO_CONTRATADO = "Módulo não contratado pela empresa.";
export const CONTRATO_INDISPONIVEL = "Não foi possível conferir o módulo agora. Tente de novo.";

/** A empresa contratou o módulo. Falha de leitura sobe como exceção: quem chama decide. */
export async function moduloContratado(organizationId: string, moduleId: string): Promise<boolean> {
  if (!MODULOS_DE_PLANO.has(moduleId)) return false;
  const linha = await prisma.organizationModule.findUnique({
    where: { organizationId_moduleId: { organizationId, moduleId } },
    select: { id: true },
  });
  return linha !== null;
}

/** Os módulos de plano que a empresa contratou. Falha de leitura sobe como exceção. */
export async function modulosContratados(organizationId: string): Promise<Set<string>> {
  const linhas = await prisma.organizationModule.findMany({
    where: { organizationId, moduleId: { in: [...MODULOS_DE_PLANO] } },
    select: { moduleId: true },
  });
  return new Set(linhas.map((l) => l.moduleId));
}

/** Tira do mapa do papel os módulos de plano que a empresa não contratou. */
export function semPlanoNaoContratado<T>(
  modulos: Record<string, T>,
  contratados: ReadonlySet<string>,
): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [id, nivel] of Object.entries(modulos)) {
    if (MODULOS_DE_PLANO.has(id) && !contratados.has(id)) continue;
    out[id] = nivel;
  }
  return out;
}

/**
 * Os contratados para montar a sessão. Se a leitura falhar, nenhum: a sessão
 * sai sem os módulos de plano, e o login não cai por isso.
 */
export async function contratadosParaASessao(organizationId: string): Promise<Set<string>> {
  try {
    return await modulosContratados(organizationId);
  } catch {
    return new Set();
  }
}

/** O mapa `modules` da sessão: o do papel, sem os módulos de plano não contratados. */
export async function modulosDaSessao(
  permission: string,
  organizationId: string,
): Promise<Record<string, "read" | "write">> {
  return semPlanoNaoContratado(modulesForRole(permission), await contratadosParaASessao(organizationId));
}
