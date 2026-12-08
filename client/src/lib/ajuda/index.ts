import { AJUDA_FERRAMENTAS } from "./ferramentas";
import { AJUDA_RISCOS } from "./riscos";
import { AJUDA_PESSOAS } from "./pessoas";

/** Todos os textos do "i", por área. Uma chave errada na tela é erro de tsc. */
export const CATALOGO_DE_AJUDA = { ...AJUDA_FERRAMENTAS, ...AJUDA_RISCOS, ...AJUDA_PESSOAS } as const;

export type ChaveDeAjuda = keyof typeof CATALOGO_DE_AJUDA;

export function textoDeAjuda(chave: ChaveDeAjuda): string {
  return CATALOGO_DE_AJUDA[chave];
}
