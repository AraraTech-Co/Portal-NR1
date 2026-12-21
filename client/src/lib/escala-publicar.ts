import type { Conferencia, GrupoConferido } from "@/api/ferramenta-escala";

/** A janela de publicar (fatia 5x2-4A): o que falta para o botão abrir. Sem rede e sem React. [5x2-4A] */

export const MIN_JUSTIFICATIVA = 10;
export const MAX_JUSTIFICATIVA = 500;

export const contarItens = (grupos: GrupoConferido[]) => grupos.reduce((n, g) => n + g.itens.length, 0);

/**
 * Nada sai com ponto que impede, e o que pede justificativa espera o motivo.
 * O motivo dado na aprovação vale enquanto a lista for a mesma. [5x2-4B]
 */
export function podePublicar(c: Conferencia | null, justificativa: string, jaJustificada: string | null = null): boolean {
  if (!c || c.impede.length > 0) return false;
  return c.libera.length === 0 || jaJustificada !== null || justificativa.trim().length >= MIN_JUSTIFICATIVA;
}

/** A conferência nova que vem junto da recusa do servidor, quando vem. */
export function conferenciaDaRecusa(corpo: Record<string, unknown>): Conferencia | null {
  const c = corpo.conferencia as Conferencia | undefined;
  return c && Array.isArray(c.impede) && Array.isArray(c.libera) && typeof c.assinatura === "string" ? c : null;
}

/** "1h30", "11h"; vazio é limite sem preencher. */
export function limiteEmHoras(minutos: number | null): string {
  if (minutos === null) return "sem limite";
  const m = minutos % 60;
  return `${Math.floor(minutos / 60)}h${m ? String(m).padStart(2, "0") : ""}`;
}
