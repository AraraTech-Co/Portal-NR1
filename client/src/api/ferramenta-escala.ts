import { request } from "./client";

/** Gerador de escalas (ferramentas de RH, fase 2). [F2] */
const E = "/api/ferramentas/escala";

export type TipoDeDia = "WORK" | "OFF" | "HOLIDAY" | "HOLIDAY_WORKED" | "COMP_OFF" | "LEAVE";

export type PadraoDeEscala = {
  id: string;
  nome: string;
  tipo: "WEEKLY" | "CYCLE";
  dias_da_semana: number[];
  ciclo: string | null;
  minutos_por_dia: number | null;
  observacao: string | null;
  ativo: boolean;
  atualizado_em: string;
};
export type CorpoDoPadrao = {
  nome: string;
  tipo: "WEEKLY" | "CYCLE";
  dias_da_semana?: number[];
  ciclo?: string | null;
  minutos_por_dia: number | null;
  observacao: string | null;
  ativo: boolean;
};

export type RegrasDaEscala = {
  nome: string;
  max_dias_seguidos: number | null;
  max_domingos_seguidos: number | null;
  max_minutos_na_semana: number | null;
};

export type PessoaCandidata = { id: string; nome: string; funcao: string | null };

export type SituacaoDaEscala = "DRAFT" | "PUBLISHED";

export type EscalaNaLista = {
  id: string;
  mes: string;
  situacao: SituacaoDaEscala;
  filial: { id: string; name: string };
  setor: { id: string; name: string } | null;
  padrao: string;
  pessoas: number;
  criada_em: string;
};

export type CelulaDaEscala = {
  pessoa: string;
  dia: string;
  tipo: TipoDeDia;
  inicio: string | null;
  fim: string | null;
  observacao: string | null;
  manual: boolean;
  /** Só nas células de afastamento: o tipo lido do pedido na hora. */
  afastamento?: string;
};

export type AlertaDaEscala = { tipo: string; pessoa: string | null; dia: string | null; mensagem: string };

/** O aviso da publicação no mural: "lido" é a leitura do mural, como lá. [F2-2] */
export type AvisoDaEscala = { id: string; retirado: boolean; corrigido: boolean; lidos: number; pessoas: number };

export type Escala = {
  id: string;
  mes: string;
  situacao: SituacaoDaEscala;
  filial: { id: string; name: string };
  setor: { id: string; name: string } | null;
  padrao: { nome: string; tipo: "WEEKLY" | "CYCLE"; diasDaSemana: number[]; ciclo: string | null; minutosPorDia: number | null };
  trabalha_feriado: boolean;
  cobertura_minima: number | null;
  criada_em: string;
  atualizada_em: string;
  copiada_de: string | null;
  /** Só na publicada. */
  publicada_em?: string;
  publicada_por?: string | null;
  aviso?: AvisoDaEscala | null;
  dias: { dia: string; dia_da_semana: number; feriado: boolean }[];
  pessoas: { id: string; nome: string; funcao: string | null; defasagem: number; desligado_em: string | null }[];
  celulas: CelulaDaEscala[];
  regras: RegrasDaEscala;
  resumo: {
    pessoas: number;
    dias: number;
    por_pessoa: { pessoa: string; folgas: number; domingos_trabalhados: number; minutos: number; dias_sem_horas: number }[];
    por_dia: { dia: string; trabalhando: number }[];
  };
  alertas: AlertaDaEscala[];
};

/** A versão de impressão: só da publicada, sem observação, sem tipo de afastamento, sem resumo nem alertas. [P2] */
export type EscalaParaImprimir = Omit<Escala, "regras" | "resumo" | "alertas">;

export type CelulaEditada = { pessoa: string; dia: string; tipo: TipoDeDia; inicio: string | null; fim: string | null; observacao: string | null };

const id = (x: string) => encodeURIComponent(x);
const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });

export const fetchPadroesDeEscala = () => request<{ padroes: PadraoDeEscala[] }>(`${E}/padroes`);
export const criarPadraoDeEscala = (p: CorpoDoPadrao) => request<{ padrao: PadraoDeEscala }>(`${E}/padroes`, json("POST", p));
/** Sem `nomes`, o servidor cria os quatro; com `nomes`, só os escolhidos. [U1] */
export const criarPadroesIniciais = (nomes?: string[]) =>
  request<{ padroes: PadraoDeEscala[] }>(`${E}/padroes/iniciais`, json("POST", nomes ? { nomes } : {}));
export const atualizarPadraoDeEscala = (padrao: string, p: Partial<CorpoDoPadrao>) =>
  request<{ padrao: PadraoDeEscala }>(`${E}/padroes/${id(padrao)}`, json("PATCH", p));

export const fetchRegrasDaEscala = () => request<{ regras: RegrasDaEscala }>(`${E}/regras`);
export const gravarRegrasDaEscala = (r: Omit<RegrasDaEscala, "nome">) => request<{ regras: RegrasDaEscala }>(`${E}/regras`, json("PUT", r));

export const fetchCandidatos = (filial: string, setor: string | null) =>
  request<{ pessoas: PessoaCandidata[] }>(`${E}/pessoas?filial=${id(filial)}${setor ? `&setor=${id(setor)}` : ""}`);

export const fetchEscalas = (mes?: string) => request<{ escalas: EscalaNaLista[] }>(`${E}/escalas${mes ? `?mes=${id(mes)}` : ""}`);
export const criarEscala = (corpo: {
  filial: string;
  setor: string | null;
  mes: string;
  padrao: string;
  pessoas: { id: string; defasagem: number | null }[];
  trabalha_feriado: boolean;
  cobertura_minima: number | null;
}) => request<{ escala: { id: string } }>(`${E}/escalas`, json("POST", corpo));
export const fetchEscala = (escala: string) => request<{ escala: Escala }>(`${E}/escalas/${id(escala)}`);
export const gerarEscalaDeNovo = (escala: string) =>
  request<{ manuais_mantidas: number; apagadas_fora_da_escala: number }>(`${E}/escalas/${id(escala)}/gerar-de-novo`, json("POST", {}));
export const editarCelulas = (escala: string, celulas: CelulaEditada[]) =>
  request<{ celulas: number }>(`${E}/escalas/${id(escala)}/celulas`, json("PATCH", { celulas }));
export const fetchEscalaParaImprimir = (escala: string) =>
  request<{ escala: EscalaParaImprimir }>(`${E}/escalas/${id(escala)}?para=impressao`);
export const publicarEscala = (escala: string, mural: boolean) =>
  request<{ situacao: "PUBLISHED"; aviso: string | null; avisados: number }>(`${E}/escalas/${id(escala)}/publicar`, json("POST", { mural }));
export const voltarParaRascunho = (escala: string) =>
  request<{ situacao: "DRAFT"; aviso_retirado: boolean }>(`${E}/escalas/${id(escala)}/rascunho`, json("POST", {}));
export const duplicarEscala = (
  escala: string,
  corpo: { mes: string; pessoas: { id: string; defasagem: number | null }[]; cobertura_minima?: number | null },
) => request<{ escala: { id: string } }>(`${E}/escalas/${id(escala)}/duplicar`, json("POST", corpo));
export const excluirEscala = (escala: string) => request<{ ok: true }>(`${E}/escalas/${id(escala)}`, { method: "DELETE" });
