/**
 * O comportamento do balão do "i", em funções puras: o estado, onde ele
 * aparece e como ele se mostra quando o navegador não tem Popover API.
 */

export type Ponteiro = "mouse" | "touch" | "pen";

export type EstadoDoBalao = { aberto: boolean; fixo: boolean; ultimo: Ponteiro | null };

/**
 * `entrar`/`sair` com `ponteiro` vêm de pointerenter/pointerleave; sem
 * `ponteiro`, são o mouseenter/mouseleave de compatibilidade que o toque
 * também dispara.
 */
export type EventoDoBalao =
  | { tipo: "ponteiro"; ponteiro: Ponteiro }
  | { tipo: "entrar"; ponteiro?: Ponteiro }
  | { tipo: "sair"; ponteiro?: Ponteiro }
  | { tipo: "tecla" }
  | { tipo: "clique" }
  | { tipo: "foco" }
  | { tipo: "desfoco" }
  | { tipo: "esc" }
  | { tipo: "fora" };

export const BALAO_FECHADO: EstadoDoBalao = { aberto: false, fixo: false, ultimo: null };

const deToque = (e: EstadoDoBalao) => e.ultimo === "touch" || e.ultimo === "pen";

/** Só o mouse abre e fecha por passar em cima; o toque abre e fecha no clique. */
function eMouse(e: EstadoDoBalao, ponteiro: Ponteiro | undefined): boolean {
  if (ponteiro) return ponteiro === "mouse";
  return !deToque(e);
}

export function proximoEstado(e: EstadoDoBalao, ev: EventoDoBalao): EstadoDoBalao {
  switch (ev.tipo) {
    case "ponteiro":
      return { ...e, ultimo: ev.ponteiro };
    case "tecla":
      return { ...e, ultimo: null };
    case "entrar":
      return eMouse(e, ev.ponteiro) ? { ...e, aberto: true } : e;
    case "sair":
      return eMouse(e, ev.ponteiro) && !e.fixo ? { ...e, aberto: false } : e;
    case "foco":
      return deToque(e) ? e : { ...e, aberto: true };
    case "desfoco":
      return e.fixo ? e : { ...e, aberto: false };
    case "clique":
      if (deToque(e)) return { ...e, aberto: !e.aberto, fixo: false };
      return e.fixo ? { ...e, aberto: false, fixo: false } : { ...e, aberto: true, fixo: true };
    case "esc":
    case "fora":
      return { ...e, aberto: false, fixo: false };
  }
}

type Caixa = { top: number; left: number; width: number; height: number };
type Tamanho = { width: number; height: number };

export const ESPACO_DO_BALAO = 6;
export const MARGEM_DA_TELA = 8;

/** Acima do "i"; abaixo se não couber; sempre dentro da tela. */
export function posicaoDoBalao(ancora: Caixa, balao: Tamanho, janela: Tamanho) {
  const acima = ancora.top - ESPACO_DO_BALAO - balao.height;
  const lado = acima >= MARGEM_DA_TELA ? ("acima" as const) : ("abaixo" as const);
  const top = lado === "acima" ? acima : ancora.top + ancora.height + ESPACO_DO_BALAO;
  const centro = ancora.left + ancora.width / 2 - balao.width / 2;
  const maximo = Math.max(MARGEM_DA_TELA, janela.width - balao.width - MARGEM_DA_TELA);
  const left = Math.min(Math.max(centro, MARGEM_DA_TELA), maximo);
  return { top, left, lado };
}

export type ModoDoBalao = "popover" | "em-linha";

type ComPopover = { showPopover?: unknown; hidePopover?: unknown };

/** Sem a API (navegador antigo), o texto aparece abaixo do campo, no fluxo da página. */
export function modoDoBalao(el: ComPopover | null | undefined): ModoDoBalao {
  return el && typeof el.showPopover === "function" ? "popover" : "em-linha";
}

export function mostrarBalao(el: ComPopover, modo: ModoDoBalao): void {
  if (modo === "popover" && typeof el.showPopover === "function") el.showPopover();
}

export function esconderBalao(el: ComPopover, modo: ModoDoBalao): void {
  if (modo === "popover" && typeof el.hidePopover === "function") el.hidePopover();
}

/** Junta ids de aria-describedby, sem vazios. */
export function juntarIds(...ids: (string | null | undefined | false)[]): string | undefined {
  const lista = ids.filter((x): x is string => typeof x === "string" && x.length > 0);
  return lista.length ? lista.join(" ") : undefined;
}
