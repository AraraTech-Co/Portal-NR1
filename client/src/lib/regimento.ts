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

/**
 * Nada foi tocado: a abertura igual à da base, todas as seções incluídas e
 * cada texto igual ao da base. Nesse caso a tela cria o modelo sem mandar
 * corpo, e o servidor copia o texto-base do arquivo. [A2]
 */
export function nadaTocado(
  base: { preambulo: string; secoes: readonly { titulo: string; corpo: string }[] },
  preambulo: string,
  secoes: readonly SecaoMontada[],
): boolean {
  return (
    preambulo === base.preambulo &&
    secoes.length === base.secoes.length &&
    secoes.every((s, i) => s.incluida && s.titulo === base.secoes[i].titulo && s.texto === base.secoes[i].corpo)
  );
}
