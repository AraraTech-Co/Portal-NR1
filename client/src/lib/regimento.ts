/** Uma seção do assistente: o título do modelo-base, o texto e se entra. */
export type SecaoMontada = { titulo: string; texto: string; incluida: boolean };

/**
 * O corpo do regimento montado pelo assistente: a abertura e as seções
 * incluídas, na ordem do modelo-base, cada uma a partir de "## Título". [R1] [R5]
 */
export function montarRegimento(preambulo: string, secoes: readonly SecaoMontada[]): string {
  const partes = [preambulo.trim(), ...secoes.filter((s) => s.incluida).map((s) => `## ${s.titulo}\n\n${s.texto.trim()}`)];
  return `${partes.filter(Boolean).join("\n\n")}\n`;
}
