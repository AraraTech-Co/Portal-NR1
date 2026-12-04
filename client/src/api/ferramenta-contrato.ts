import { request } from "./client";

/** Contrato e regimento (ferramentas de RH, fase 3). O salário nunca vai daqui. [F3] */
const C = "/api/ferramentas/contrato";

export type SituacaoJuridica = "PENDING" | "APPROVED";

export type ModeloBase = { chave: string; nome: string; versao: number };

export type ModeloNaLista = {
  id: string;
  nome: string;
  tipo: "CONTRACT" | "INTERNAL_RULES";
  versao: number;
  situacao_juridica: SituacaoJuridica;
  base: { chave: string; versao: number | null } | null;
  arquivado_em: string | null;
  atualizado_em: string;
};

export type VariaveisDoModelo = { da_ficha: string[]; livres: string[]; tem_salario: boolean };

export type Modelo = ModeloNaLista & { corpo: string; variaveis: VariaveisDoModelo };

export type PessoaDoContrato = { id: string; nome: string; matricula: string | null; cargo: string | null; filial: string | null };

export type Previa = {
  conteudo: string;
  faltando: string[];
  pedidos: { chave: string; da_ficha: boolean }[];
  tem_salario: boolean;
  versao: number;
};

export type DocumentoNaLista = {
  id: string;
  titulo: string;
  tipo: "CONTRACT" | "INTERNAL_RULES";
  modelo: { id: string | null; nome: string; versao: number };
  situacao_juridica: SituacaoJuridica;
  pessoa: { id: string | null; nome: string | null };
  gerado_por: string | null;
  gerado_em: string;
};

export type Documento = DocumentoNaLista & { conteudo: string };

const id = (x: string) => encodeURIComponent(x);
const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });

export const fetchModelosBase = () => request<{ modelos: ModeloBase[] }>(`${C}/modelos-base`);
export const fetchModelos = (arquivados = false) =>
  request<{ modelos: ModeloNaLista[] }>(`${C}/modelos${arquivados ? "?arquivados=1" : ""}`);
export const fetchModelo = (modelo: string) => request<{ modelo: Modelo }>(`${C}/modelos/${id(modelo)}`);
export const copiarModeloBase = (base: string) => request<{ modelo: Modelo }>(`${C}/modelos`, json("POST", { base }));
export const criarModeloEmBranco = (nome: string, corpo: string) =>
  request<{ modelo: Modelo }>(`${C}/modelos`, json("POST", { nome, tipo: "CONTRACT", corpo }));
export const atualizarModelo = (modelo: string, corpo: { versao: number; nome?: string; corpo?: string }) =>
  request<{ modelo: Modelo }>(`${C}/modelos/${id(modelo)}`, json("PATCH", corpo));
export const arquivarModelo = (modelo: string) =>
  request<{ modelo: ModeloNaLista }>(`${C}/modelos/${id(modelo)}/arquivar`, json("POST", {}));

export const buscarPessoas = (busca: string) => request<{ pessoas: PessoaDoContrato[] }>(`${C}/pessoas?busca=${id(busca)}`);

export const fetchPrevia = (modelo: string, corpo: { versao: number; pessoa: string; campos: Record<string, string> }) =>
  request<Previa>(`${C}/modelos/${id(modelo)}/previa`, json("POST", corpo));
export const gerarDocumento = (corpo: { modelo: string; versao: number; pessoa: string; campos: Record<string, string> }) =>
  request<{ documento: Documento }>(`${C}/documentos`, json("POST", corpo));

export const fetchDocumentos = (pagina: { limit: number; offset: number }) =>
  request<{ documentos: DocumentoNaLista[]; total: number }>(`${C}/documentos?limit=${pagina.limit}&offset=${pagina.offset}`);
export const fetchDocumento = (documento: string) => request<{ documento: Documento }>(`${C}/documentos/${id(documento)}`);
