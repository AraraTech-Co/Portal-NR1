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

export type PessoaCandidata = { id: string; nome: string; funcao: string | null; admitido_em: string | null };

/** Rascunho, enviada, aprovada e publicada. [5x2-4B] */
export type SituacaoDaEscala = "DRAFT" | "IN_REVIEW" | "APPROVED" | "PUBLISHED";

/** O que o papel pode fazer com esta escala, na situação dela. Quem decide é o servidor. [5x2-4B] */
export type PassosDaEscala = Record<"editar" | "enviar" | "retirar" | "aprovar" | "devolver" | "publicar" | "voltar" | "duplicar" | "acompanhar" | "regras", boolean>;

/** O que o papel faz no gerador e em que lojas. [5x2-4B] */
export type AcessoAsEscalas = {
  montar: boolean;
  acompanhar: boolean;
  aprovar: boolean;
  regras: boolean;
  lojas: { id: string; name: string }[];
  sem_loja: boolean;
};

/** A situação no painel do RH: a devolvida é o rascunho com o motivo da devolução. [5x2-5A] */
export type SituacaoNoPainel = SituacaoDaEscala | "RETURNED";

/** Os pontos da conferência; nulo na publicada, que não é conferida de novo. [5x2-5A] */
export type PontosNoPainel = { impede: number; libera: number } | { falhou: true } | null;

export type EscalaNoPainel = {
  id: string;
  loja: string;
  setor: { id: string; nome: string } | null;
  situacao: SituacaoNoPainel;
  pontos: PontosNoPainel;
  pessoas: number;
  envio: { em: string | null; por: string | null } | null;
  devolucao: { em: string | null; por: string | null; motivo: string | null } | null;
};

export type PainelDasLojas = {
  mes: string;
  lojas: { id: string; nome: string; escalas: EscalaNoPainel[] }[];
  totais: {
    lojas: number;
    sem_escala: number;
    situacoes: Record<SituacaoNoPainel, number>;
    com_impedimento: number;
    sem_conferir: number;
  };
};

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
  /** O almoço do turno, em minutos (5x2). [5x2-2] */
  intervalo?: number | null;
  /** "HH:MM" em que o almoço começa. [5x2-3] [5x2-5C] */
  almoco?: string | null;
  observacao: string | null;
  manual: boolean;
  /** Só nas células de afastamento: o tipo lido do pedido na hora. */
  afastamento?: string;
};

/** O turno de cada pessoa na 5x2, como ficou guardado ao gerar. [5x2-2] */
export type TurnoNaEscala = { nome: string; entrada: string; saida: string; almocoMinutos: number; almocos?: string[] };

/** O padrão guardado na escala: o semanal ou em ciclo, ou a 5x2 pelas regras de folga. [5x2-2] */
export type PadraoGuardado = {
  nome: string;
  tipo: "WEEKLY" | "CYCLE" | "FIVE_TWO";
  diasDaSemana: number[];
  ciclo: string | null;
  minutosPorDia: number | null;
  ancora?: string | null;
  pessoas?: Record<string, { turno: TurnoNaEscala | null }>;
};

export type AlertaDaEscala = { tipo: string; pessoa: string | null; dia: string | null; mensagem: string; /** [5x2-3B] */ nivel: "CRITICO" | "ATENCAO" };

/** O aviso da publicação no mural: "lido" é a leitura do mural, como lá. [F2-2] */
export type AvisoDaEscala = { id: string; retirado: boolean; corrigido: boolean; lidos: number; pessoas: number };

export type Escala = {
  id: string;
  mes: string;
  situacao: SituacaoDaEscala;
  filial: { id: string; name: string };
  setor: { id: string; name: string } | null;
  padrao: PadraoGuardado;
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
  pessoas: {
    id: string;
    nome: string;
    funcao: string | null;
    defasagem: number;
    /** O dia em que começa: a admissão ou, se for depois, a entrada na escala. [5x2-4C] */
    admitido_em: string | null;
    desligado_em: string | null;
    /** "Sai a partir de": o primeiro dia fora desta escala, como na transferência entre lojas. */
    sai_em?: string | null;
    /** Só no rascunho: não está em nenhuma versão guardada. [5x2-4C] */
    pode_tirar?: boolean;
  }[];
  celulas: CelulaDaEscala[];
  regras: RegrasDaEscala;
  resumo: {
    pessoas: number;
    dias: number;
    por_pessoa: { pessoa: string; folgas: number; domingos_trabalhados: number; minutos: number; dias_sem_horas: number }[];
    por_dia: { dia: string; trabalhando: number }[];
  };
  alertas: AlertaDaEscala[];
  /** Os limites vazios em Padrões e regras e as fichas sem carga: o que eles conferem não foi conferido. [5x2-3B] */
  nao_conferido: { limites: string[]; sem_carga: string[] };
  /** Quantas vezes já foi publicada. Com versão guardada, a escala não é excluída. [5x2-4A] */
  versoes: number;
  pode: PassosDaEscala;
  /** Ausente para quem só lê a publicada. [5x2-4B] */
  caminho?: {
    envio: { em: string; por: string | null } | null;
    aprovacao: { em: string | null; por: string | null; justificativa: string | null } | null;
    devolucao: { em: string | null; por: string | null; motivo: string } | null;
  };
};

/** Um tipo de ponto da conferência, com cada ocorrência. [5x2-4A] */
export type GrupoConferido = { tipo: string; titulo: string; itens: { pessoa: string | null; dia: string | null; mensagem: string }[] };
export type Conferencia = { impede: GrupoConferido[]; libera: GrupoConferido[]; avisos: string[]; assinatura: string };

export type VersaoDaEscala = {
  numero: number;
  publicada_em: string;
  publicada_por: string | null;
  aprovada_por: string | null;
  justificativa: string | null;
  liberados: GrupoConferido[];
};
export type ConteudoDaVersao = {
  filial: { id: string; name: string };
  setor: { id: string; name: string } | null;
  mes: string;
  padrao: PadraoGuardado;
  trabalha_feriado: boolean;
  cobertura_minima: number | null;
  dias: { dia: string; dia_da_semana: number; feriado: boolean }[];
  pessoas: { id: string; nome: string; funcao: string | null; turno: { nome: string; entrada: string; saida: string } | null; carga_semanal: number | null }[];
  celulas: { pessoa: string; dia: string; tipo: TipoDeDia; inicio: string | null; fim: string | null; intervalo: number | null; almoco: string | null }[];
  limites: {
    max_dias_seguidos: number | null;
    max_domingos_seguidos: number | null;
    max_minutos_na_semana: number | null;
    descanso_entre_jornadas: number | null;
    descanso_semanal: number | null;
  };
  faixas: { nome: string; inicio: string; fim: string; dias_da_semana: number[]; minimos: { funcao: string; setor: string; minimo: number }[] }[];
};

/** O padrão na impressão: na 5x2, o turno como foi publicado (sem o almoço do cadastro). [5x2-5C] */
export type PadraoDaImpressao = Omit<PadraoGuardado, "pessoas"> & {
  pessoas?: Record<string, { turno: { nome: string; entrada: string; saida: string } | null }>;
};

/**
 * A versão de impressão: só da publicada, sem observação, sem tipo de
 * afastamento, sem resumo nem alertas. Sai da última versão publicada, com o
 * almoço; `versao` é nula na publicada antes das versões. [P2] [5x2-5C]
 */
export type EscalaParaImprimir = Omit<Escala, "regras" | "resumo" | "alertas" | "nao_conferido" | "versoes" | "pode" | "caminho" | "padrao" | "pessoas"> & {
  padrao: PadraoDaImpressao;
  pessoas: Omit<Escala["pessoas"][number], "defasagem" | "pode_tirar">[];
  versao?: { numero: number; publicada_em: string } | null;
};

export type CelulaEditada = { pessoa: string; dia: string; tipo: TipoDeDia; inicio: string | null; fim: string | null; almoco?: string | null; observacao: string | null };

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

export const fetchAcessoAsEscalas = () => request<AcessoAsEscalas>(`${E}/acesso`);
export const fetchPainelDasLojas = (mes: string) => request<PainelDasLojas>(`${E}/escalas/painel?mes=${id(mes)}`);
export const fetchEscalas = (mes?: string) => request<{ escalas: EscalaNaLista[] }>(`${E}/escalas${mes ? `?mes=${id(mes)}` : ""}`);
export const criarEscala = (corpo: {
  filial: string;
  setor: string | null;
  mes: string;
  /** Ausente na 5x2 pelas regras de folga, que vai com `geracao`. [5x2-2] */
  padrao?: string;
  geracao?: "5X2";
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
export const fetchConferencia = (escala: string) => request<{ conferencia: Conferencia; justificativa_aprovada: string | null }>(`${E}/escalas/${id(escala)}/conferencia`);
export const enviarEscala = (escala: string) => request<{ situacao: "IN_REVIEW" }>(`${E}/escalas/${id(escala)}/enviar`, json("POST", {}));
export const retirarEnvioDaEscala = (escala: string) => request<{ situacao: "DRAFT" }>(`${E}/escalas/${id(escala)}/retirar-envio`, json("POST", {}));
export const devolverEscala = (escala: string, motivo: string) => request<{ situacao: "DRAFT" }>(`${E}/escalas/${id(escala)}/devolver`, json("POST", { motivo }));
export const aprovarEscala = (escala: string, corpo: { justificativa: string | null; assinatura: string }) =>
  request<{ situacao: "APPROVED" }>(`${E}/escalas/${id(escala)}/aprovar`, json("POST", corpo));
/** A assinatura é a da lista que está na tela: se ela mudou, o servidor recusa e devolve a nova. [5x2-4A] */
export const publicarEscala = (escala: string, corpo: { mural: boolean; justificativa: string | null; assinatura: string }) =>
  request<{ situacao: "PUBLISHED"; aviso: string | null; avisados: number; versao: number }>(`${E}/escalas/${id(escala)}/publicar`, json("POST", corpo));
export const fetchVersoes = (escala: string) => request<{ versoes: VersaoDaEscala[] }>(`${E}/escalas/${id(escala)}/versoes`);
export const fetchVersao = (escala: string, numero: string) =>
  request<{ versao: VersaoDaEscala & { conteudo: ConteudoDaVersao } }>(`${E}/escalas/${id(escala)}/versoes/${id(numero)}`);
export const voltarParaRascunho = (escala: string) =>
  request<{ situacao: "DRAFT"; aviso_retirado: boolean }>(`${E}/escalas/${id(escala)}/rascunho`, json("POST", {}));
export const duplicarEscala = (
  escala: string,
  corpo: { mes: string; pessoas: { id: string; defasagem: number | null }[]; cobertura_minima?: number | null },
) => request<{ escala: { id: string } }>(`${E}/escalas/${id(escala)}/duplicar`, json("POST", corpo));
export const incluirPessoaNaEscala = (escala: string, corpo: { pessoa: string; entra_em: string; defasagem: number | null }) =>
  request<{ pessoa: { id: string; entra_em: string; defasagem: number; dias: number } }>(`${E}/escalas/${id(escala)}/pessoas`, json("POST", corpo));
export const tirarPessoaDaEscala = (escala: string, pessoa: string) =>
  request<{ ok: true }>(`${E}/escalas/${id(escala)}/pessoas/${id(pessoa)}`, { method: "DELETE" });
export const marcarSaidaDaEscala = (escala: string, pessoa: string, sai_em: string | null) =>
  request<{ pessoa: { id: string; sai_em: string | null; dias_apagados: number; dias_criados: number } }>(
    `${E}/escalas/${id(escala)}/pessoas/${id(pessoa)}/saida`,
    json("PUT", { sai_em }),
  );
export const excluirEscala = (escala: string) => request<{ ok: true }>(`${E}/escalas/${id(escala)}`, { method: "DELETE" });

// ------------------------------------------------ escala 5x2, cadastro [5x2-1]

export type ModoDeDomingo = "FIXED_OFF" | "ALTERNATE" | "WORKS";

export type TurnoDaLoja = {
  id: string;
  filial: string;
  nome: string;
  entrada: string;
  saida: string;
  almoco_minutos: number;
  /** Os horários em que o almoço pode começar, uma turma em cada. [5x2-3] */
  almoco_inicios: string[];
  ativo: boolean;
  presenca_minutos: number;
  trabalho_minutos: number;
};
export type CorpoDoTurno = { nome: string; entrada: string; saida: string; almoco_minutos: number; almoco_inicios?: string[]; ativo?: boolean };

export type RegraDeFolga = { folga_fixa: number | null; domingo: ModoDeDomingo; dias_complementares: number[] };
export type FuncaoComFolga = { id: string; nome: string; setor: string; regra: RegraDeFolga | null };

export type FichaDeEscala = {
  carga_semanal_minutos: number | null;
  turno: string | null;
  folga_fixa: number | null;
  grupo_domingo: "A" | "B" | null;
  restricoes: string | null;
  /** A turma fixa do almoço, pelo horário. [5x2-3] */
  turma_almoco: string | null;
  /** Autorizada a responder pela loja em que está. [5x2-3B] */
  pode_responder: boolean;
};
export type PessoaComFicha = {
  id: string;
  nome: string;
  funcao: { id: string; nome: string } | null;
  domingo_da_funcao: ModoDeDomingo | null;
  folga_fixa: { dia: number | null; origem: "pessoa" | "funcao" | null };
  ficha: (Omit<FichaDeEscala, "turno"> & { turno: { id: string; nome: string | null; ativo: boolean } | null }) | null;
};
export type PaginaDeFichas = { total: number; pagina: number; por_pagina: number; pessoas: PessoaComFicha[] };

export type JornadaDaEscala = {
  nome: string;
  descanso_entre_jornadas_minutos: number | null;
  descanso_semanal_minutos: number | null;
  minutos_por_dia: number | null;
  domingo_ancora: string | null;
};

export const fetchTurnos = (filial: string) => request<{ turnos: TurnoDaLoja[] }>(`${E}/turnos?filial=${id(filial)}`);
export const criarTurno = (filial: string, t: CorpoDoTurno) => request<{ turno: TurnoDaLoja }>(`${E}/turnos`, json("POST", { filial, ...t }));
export const criarTurnosDeReferencia = (filial: string) => request<{ turnos: TurnoDaLoja[] }>(`${E}/turnos/referencia`, json("POST", { filial }));
export const atualizarTurno = (turno: string, t: Partial<CorpoDoTurno>) => request<{ turno: TurnoDaLoja }>(`${E}/turnos/${id(turno)}`, json("PATCH", t));

export const fetchFolgas = (filial: string) => request<{ funcoes: FuncaoComFolga[] }>(`${E}/folgas?filial=${id(filial)}`);
export const gravarFolga = (funcao: string, r: RegraDeFolga) => request<{ regra: RegraDeFolga }>(`${E}/folgas/${id(funcao)}`, json("PUT", r));
export const removerFolga = (funcao: string) => request<void>(`${E}/folgas/${id(funcao)}`, { method: "DELETE" });

export const fetchFichas = (filial: string, funcao: string | null, pagina: number) =>
  request<PaginaDeFichas>(`${E}/fichas?filial=${id(filial)}${funcao ? `&funcao=${id(funcao)}` : ""}&pagina=${pagina}`);
export const gravarFicha = (pessoa: string, f: FichaDeEscala) => request<{ ficha: FichaDeEscala }>(`${E}/fichas/${id(pessoa)}`, json("PUT", f));

// ------------------------------------------- importar fichas por planilha [5x2-6]

export type LinhaDeFicha = {
  linha: number;
  matricula: string;
  nome: string;
  codigo_empresa: string;
  carga: string;
  turno: string;
  folga: string;
  grupo: string;
  restricoes: string;
};
export type CampoDaImportacao = "carga" | "turno" | "folga" | "grupo" | "restricoes";
export type SituacaoDaLinha = "revisao" | "erro" | "nova" | "completa" | "diverge" | "igual" | "sem_dado";
export type LinhaConferida = {
  linha: number;
  matricula: string;
  nome: string;
  situacao: SituacaoDaLinha;
  motivos: string[];
  pessoa: { id: string; nome: string } | null;
  campos: { campo: CampoDaImportacao; estado: "falta" | "igual" | "diverge" | "invalido"; portal: number | string | null; planilha: number | string | null; motivo?: string }[];
};
export type PreviaDaImportacao = {
  filial: { id: string; nome: string; codigo_da_folha: string | null };
  resumo: Record<SituacaoDaLinha, number>;
  linhas: LinhaConferida[];
};
export const previaDaImportacao = (filial: string, linhas: LinhaDeFicha[]) =>
  request<PreviaDaImportacao>(`${E}/fichas/importacao/previa`, json("POST", { filial, linhas }));
export const importarFichas = (filial: string, linhas: LinhaDeFicha[], pessoas: string[]) =>
  request<{ gravadas: { linha: number; nome: string }[]; mudaram: { linha: number; nome: string }[] }>(
    `${E}/fichas/importacao`,
    json("POST", { filial, linhas, pessoas }),
  );

export const fetchJornada = () => request<{ jornada: JornadaDaEscala }>(`${E}/jornada`);
export const gravarJornada = (j: Omit<JornadaDaEscala, "nome">) => request<{ jornada: JornadaDaEscala }>(`${E}/jornada`, json("PUT", j));

// ------------------------------------------------ cobertura da loja [5x2-3]

export type FaixaDaLoja = { id: string; filial: string; nome: string; inicio: string; fim: string; dias_da_semana: number[]; ativa: boolean };
export type CorpoDaFaixa = { nome: string; inicio: string; fim: string; dias_da_semana: number[]; ativa?: boolean };
export type MinimoDaFaixa = { faixa: string; funcao: string; minimo: number };
export type CadastroDaCobertura = {
  faixas: FaixaDaLoja[];
  funcoes: { id: string; nome: string; setor: string; arquivada: boolean }[];
  minimos: MinimoDaFaixa[];
  repetidas: string[];
};

export type FuncaoNaLoja = { funcao: string; setor: string };
export type CoberturaDoMes = {
  filial: { id: string; name: string };
  mes: string;
  tem_faixas: boolean;
  tem_minimos: boolean;
  /** FORA_DA_ESCALA: há autorizado na loja, mas não nas escalas do mês. [5x2-3B] */
  responsavel: "CONFERIDO" | "FORA_DA_ESCALA" | "NINGUEM_MARCADO";
  sem_responsavel: { dia: string; trechos: number }[];
  horarios_sem_faixa: { inicio: string; fim: string; dias_da_semana: number[] }[];
  dias_sem_faixa: number[];
  escalas: { id: string; setor: string | null; situacao: SituacaoDaEscala }[];
  dias: { dia: string; trechos: number; maior_falta: number; funcoes: string[] }[];
  feriados_sem_trabalho: string[];
  funcoes_sem_ninguem: FuncaoNaLoja[];
  funcoes_arquivadas: FuncaoNaLoja[];
  funcoes_repetidas: string[];
  sem_horario: string[];
  sem_almoco: string[];
  ausentes_na_grade: string[];
};
export type TrechoEmFalta = FuncaoNaLoja & { faixa: string; inicio: string; fim: string; minimo: number; disponiveis: number; faltam: number; no_almoco: number };
export type TrechoSemResponsavel = { inicio: string; fim: string; no_almoco: number };
export type CoberturaDoDia = { dia: string; trechos: TrechoEmFalta[]; sem_responsavel: TrechoSemResponsavel[] };

export const fetchCadastroDaCobertura = (filial: string) => request<CadastroDaCobertura>(`${E}/cobertura?filial=${id(filial)}`);
export const criarFaixa = (filial: string, f: CorpoDaFaixa) => request<{ faixa: FaixaDaLoja }>(`${E}/cobertura/faixas`, json("POST", { filial, ...f }));
export const atualizarFaixa = (faixa: string, f: Partial<CorpoDaFaixa>) => request<{ faixa: FaixaDaLoja }>(`${E}/cobertura/faixas/${id(faixa)}`, json("PATCH", f));
/** Só os que mudaram; `minimo` nulo apaga. */
export const gravarMinimos = (filial: string, minimos: { faixa: string; funcao: string; minimo: number | null }[]) =>
  request<{ minimos: number }>(`${E}/cobertura/minimos`, json("PATCH", { filial, minimos }));

export const fetchCobertura = (escala: string) => request<{ cobertura: CoberturaDoMes }>(`${E}/escalas/${id(escala)}/cobertura`);
export const fetchCoberturaDoDia = (escala: string, dia: string) =>
  request<CoberturaDoDia>(`${E}/escalas/${id(escala)}/cobertura?dia=${id(dia)}`);
