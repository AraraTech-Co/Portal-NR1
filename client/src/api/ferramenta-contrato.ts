import { request } from "./client";

/** Contrato e regimento (ferramentas de RH, fase 3). O salário nunca vai daqui. [F3] */
const C = "/api/ferramentas/contrato";

export type SituacaoJuridica = "PENDING" | "APPROVED";
export type TipoDeModelo = "CONTRACT" | "INTERNAL_RULES";

export const ROTULO_DO_TIPO: Record<TipoDeModelo, string> = { CONTRACT: "Contrato", INTERNAL_RULES: "Regimento interno" };

export type SecaoDoModeloBase = { titulo: string; corpo: string };

/** O regimento traz o preâmbulo e as seções, para o assistente. [R1] */
export type ModeloBase = { chave: string; nome: string; versao: number; tipo: TipoDeModelo; preambulo?: string; secoes?: SecaoDoModeloBase[] };

export type ModeloNaLista = {
  id: string;
  nome: string;
  tipo: TipoDeModelo;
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
  tipo: TipoDeModelo;
  modelo: { id: string | null; nome: string; versao: number };
  situacao_juridica: SituacaoJuridica;
  pessoa: { id: string | null; nome: string | null };
  filial: { id: string; nome: string } | null;
  gerado_por: string | null;
  gerado_em: string;
};

export type Documento = DocumentoNaLista & { conteudo: string };

const id = (x: string) => encodeURIComponent(x);
const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });

export const fetchModelosBase = () => request<{ modelos: ModeloBase[] }>(`${C}/modelos-base`);
export const fetchModelos = (filtro: { arquivados?: boolean; tipo?: TipoDeModelo } = {}) => {
  const q = new URLSearchParams();
  if (filtro.arquivados) q.set("arquivados", "1");
  if (filtro.tipo) q.set("tipo", filtro.tipo);
  const qs = q.toString();
  return request<{ modelos: ModeloNaLista[] }>(`${C}/modelos${qs ? `?${qs}` : ""}`);
};
export const fetchModelo = (modelo: string) => request<{ modelo: Modelo }>(`${C}/modelos/${id(modelo)}`);
export const copiarModeloBase = (base: string) => request<{ modelo: Modelo }>(`${C}/modelos`, json("POST", { base }));
export const criarModeloEmBranco = (nome: string, corpo: string) =>
  request<{ modelo: Modelo }>(`${C}/modelos`, json("POST", { nome, tipo: "CONTRACT", corpo }));
/** O assistente do regimento: o corpo montado a partir do modelo-base, que fica registrado como origem. [R4] */
export const criarDoAssistente = (base: string, nome: string, corpo: string) =>
  request<{ modelo: Modelo }>(`${C}/modelos`, json("POST", { base, nome, corpo }));
export const atualizarModelo = (modelo: string, corpo: { versao: number; nome?: string; corpo?: string }) =>
  request<{ modelo: Modelo }>(`${C}/modelos/${id(modelo)}`, json("PATCH", corpo));
export const arquivarModelo = (modelo: string) =>
  request<{ modelo: ModeloNaLista }>(`${C}/modelos/${id(modelo)}/arquivar`, json("POST", {}));

export const buscarPessoas = (busca: string) => request<{ pessoas: PessoaDoContrato[] }>(`${C}/pessoas?busca=${id(busca)}`);

/** Para quem: a pessoa, no contrato; a filial ou a empresa inteira (null), no regimento. [N1] */
export type Destino = { pessoa: string } | { filial: string | null };

export const fetchPrevia = (modelo: string, corpo: { versao: number; campos: Record<string, string> } & Destino) =>
  request<Previa>(`${C}/modelos/${id(modelo)}/previa`, json("POST", corpo));
export const gerarDocumento = (corpo: { modelo: string; versao: number; campos: Record<string, string> } & Destino) =>
  request<{ documento: Documento }>(`${C}/documentos`, json("POST", corpo));

export const fetchDocumentos = (pagina: { limit: number; offset: number; tipo?: TipoDeModelo }) =>
  request<{ documentos: DocumentoNaLista[]; total: number }>(
    `${C}/documentos?limit=${pagina.limit}&offset=${pagina.offset}${pagina.tipo ? `&tipo=${pagina.tipo}` : ""}`,
  );
export const fetchDocumento = (documento: string) => request<{ documento: Documento }>(`${C}/documentos/${id(documento)}`);
