/**
 * A linha do documento de texto-base validado (ferramentas de RH, fatia 3-3):
 * a mesma no papel (impressão) e no PDF da ciência, que o servidor monta. Sem
 * import com "@/": o teste do servidor confere que o texto é o mesmo. [C3] [B2]
 */
export const validadoEm = (iso: string) =>
  `Texto-base validado juridicamente em ${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}. Os campos preenchidos são de responsabilidade da empresa.`;
