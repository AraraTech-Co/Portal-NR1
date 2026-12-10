import type { ImportResult, ImportRow } from "@/api/people";

/**
 * O formulário "Cadastrar uma pessoa" de Conta e usuários: o que ele exige
 * e como vira a pessoa que a rota de importar recebe. Nome, nascimento, CPF
 * e matrícula: o primeiro acesso pede os três últimos na mesma ficha.
 */
export type Formulario = {
  nome: string;
  nascimento: string;
  cpf: string;
  matricula: string;
  admissao: string;
  filialId: string;
  funcaoId: string;
  papel: string;
  vinculo: string;
  contratadaId: string;
  email: string;
};

export const FORMULARIO_VAZIO: Formulario = {
  nome: "",
  nascimento: "",
  cpf: "",
  matricula: "",
  admissao: "",
  filialId: "",
  funcaoId: "",
  papel: "COLABORADOR",
  vinculo: "EMPLOYEE",
  contratadaId: "",
  email: "",
};

/** O que falta para conferir; nulo quando o formulário pode ir ao servidor. */
export function faltaNoFormulario(f: Formulario, quantasFiliais: number): string | null {
  if (!f.nome.trim()) return "Informe o nome.";
  if (!f.nascimento.trim()) return "Informe a data de nascimento: é com ela que a pessoa faz o primeiro acesso.";
  if (!f.cpf.trim()) return "Informe o CPF: o primeiro acesso pede matrícula, CPF e data de nascimento.";
  if (!f.matricula.trim()) return "Informe a matrícula: o primeiro acesso pede matrícula, CPF e data de nascimento.";
  if (quantasFiliais > 1 && !f.filialId) return "Escolha a filial.";
  if (f.vinculo === "CONTRACTOR" && !f.contratadaId) return "Escolha a empresa contratada.";
  return null;
}

/** A pessoa como a rota recebe: só o que foi preenchido. */
export function pessoaDoFormulario(f: Formulario): ImportRow {
  const se = (v: string) => (v.trim() ? v.trim() : undefined);
  return {
    name: f.nome.trim(),
    birth_date: se(f.nascimento),
    tax_id: se(f.cpf),
    registration: se(f.matricula),
    admitted_at: se(f.admissao),
    establishment_id: se(f.filialId),
    job_role_id: se(f.funcaoId),
    org_role: se(f.papel),
    bond: se(f.vinculo),
    contractor_id: f.vinculo === "CONTRACTOR" ? se(f.contratadaId) : undefined,
    email: se(f.email),
  };
}

/** As funções da filial escolhida; sem filial, nenhuma. */
export function funcoesDaFilial<T extends { establishment?: { id: string } }>(funcoes: T[], filialId: string): T[] {
  return filialId ? funcoes.filter((f) => f.establishment?.id === filialId) : [];
}

/** Os papéis que quem cadastra pode dar, sem Fiscal: ele entra pelo pedido de entrada, com prazo. */
export function papeisDoFormulario(podeDar: string[]): string[] {
  return podeDar.filter((p) => p !== "FISCAL");
}

/**
 * Os dados que foram conferidos. "Cadastrar" só vale para eles: mudar um
 * campo apaga a conferência.
 */
export function chaveDoFormulario(f: Formulario): string {
  return JSON.stringify(pessoaDoFormulario(f));
}

/**
 * O que a tela diz depois de Conferir (gravou = false) ou de Cadastrar
 * (gravou = true), a partir da resposta do servidor. `erro` é o que não
 * gravou nada e pede uma ação: a tela mantém o formulário preenchido.
 */
export function avisoDoResultado(r: ImportResult, gravou: boolean): { texto: string; erro: boolean } {
  if (r.status === "error") return { texto: r.message ?? "Não foi possível cadastrar esta pessoa.", erro: true };
  if (r.status === "created") {
    return gravou
      ? { texto: `${r.name} cadastrada. Login: ${r.login}. Aguarda o primeiro acesso por 30 dias.`, erro: false }
      : { texto: `Pronto para entrar. Login previsto: ${r.login}.`, erro: false };
  }
  const diferencas = r.divergences?.length
    ? ` Dados diferentes do portal, que este formulário não muda: ${r.divergences
        .map((d) => `${d.rotulo} (no portal: ${d.portal}; aqui: ${d.planilha})`)
        .join("; ")}.`
    : "";
  if (r.status === "completed") {
    const o_que = r.filled?.length ? ` (${r.filled.join(", ")})` : "";
    return gravou
      ? { texto: `${r.name} já estava no portal: a ficha foi completada${o_que}.${diferencas}`, erro: false }
      : { texto: `${r.name} já está no portal: a ficha seria completada${o_que}.${diferencas}`, erro: false };
  }
  if (r.nada_gravado) return { texto: `Nada foi gravado. ${r.message ?? ""}`.trim(), erro: true };
  if (diferencas) return { texto: `${r.name} já está no portal.${diferencas} Nada foi gravado.`, erro: true };
  return { texto: `${r.name} já está no portal, sem nada a mudar.`, erro: false };
}
