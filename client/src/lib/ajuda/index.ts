import { AJUDA_FERRAMENTAS } from "./ferramentas";

/** Todos os textos do "i", por área. Uma chave errada na tela é erro de tsc. */
export const CATALOGO_DE_AJUDA = { ...AJUDA_FERRAMENTAS } as const;

export type ChaveDeAjuda = keyof typeof CATALOGO_DE_AJUDA;

export function textoDeAjuda(chave: ChaveDeAjuda): string {
  return CATALOGO_DE_AJUDA[chave];
}
