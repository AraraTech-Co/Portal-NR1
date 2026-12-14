import type { SituacaoDaEscala } from "@/api/ferramenta-escala";

/** O caminho da escala até a publicação, como a tela o mostra. Sem rede e sem React. [5x2-4B] */

export const SITUACAO: Record<SituacaoDaEscala, { rotulo: string; tom: "info" | "warning" | "success" }> = {
  DRAFT: { rotulo: "Rascunho", tom: "info" },
  IN_REVIEW: { rotulo: "Aguardando aprovação", tom: "warning" },
  APPROVED: { rotulo: "Aprovada", tom: "success" },
  PUBLISHED: { rotulo: "Publicada", tom: "success" },
};

/** Publicar o que ninguém aprovou ainda é aprovar e publicar num passo só. */
export const rotuloDePublicar = (s: SituacaoDaEscala) => (s === "APPROVED" ? "Publicar" : "Aprovar e publicar");
