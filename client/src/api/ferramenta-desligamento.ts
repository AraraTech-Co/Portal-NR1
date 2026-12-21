import { request } from "./client";

/** Checklist de desligamento (ferramentas de RH, fase 1B). [F1B] */
const D = "/api/ferramentas/desligamento";

export type ItemDoModelo = {
  titulo: string;
  descricao: string | null;
  obrigatorio: boolean;
  prazo_dias: number | null;
  fundamentacao: string | null;
};
export type ModeloDeChecklist = { id: string; nome: string; ativo: boolean; itens: ItemDoModelo[]; atualizado_em: string };

export type ChecklistAberto = {
  id: string;
  modelo: string;
  pessoa: { id: string; nome: string };
  desligamento_contado: string;
  desligamento_atual: string | null;
  feitos: number;
  total: number;
  vencidos: number;
};

export type ItemDoChecklist = {
  id: string;
  titulo: string;
  descricao: string | null;
  obrigatorio: boolean;
  fundamentacao: string | null;
  prazo: string | null;
  vencido: boolean;
  feito: boolean;
  feito_por: string | null;
  feito_em: string | null;
  observacao: string | null;
};
export type Checklist = {
  id: string;
  modelo: string;
  modelo_id: string | null;
  pessoa: { id: string; nome: string };
  desligamento_contado: string;
  desligamento_atual: string | null;
  aberto_em: string;
  aberto_por: string | null;
  concluido_em: string | null;
  concluido_por: string | null;
  cancelado_em: string | null;
  cancelado_por: string | null;
  motivo_do_cancelamento: string | null;
  itens: ItemDoChecklist[];
};

/** Uma linha do histórico de checklists de uma pessoa (ficha). [F1B] */
export type ChecklistDaPessoa = {
  id: string;
  modelo: string;
  aberto_em: string;
  aberto_por: string | null;
  concluido_em: string | null;
  cancelado_em: string | null;
  feitos: number;
  total: number;
};

const id = (x: string) => encodeURIComponent(x);
const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });

export const fetchModelosDeChecklist = () => request<{ modelos: ModeloDeChecklist[] }>(`${D}/modelos`);
export const criarModeloDeChecklist = (m: { nome: string; ativo: boolean; itens: ItemDoModelo[] }) =>
  request<{ modelo: ModeloDeChecklist }>(`${D}/modelos`, json("POST", m));
export const criarModeloInicial = () => request<{ modelo: ModeloDeChecklist }>(`${D}/modelos/inicial`, json("POST", {}));
export const atualizarModeloDeChecklist = (modelo: string, m: { nome?: string; ativo?: boolean; itens?: ItemDoModelo[] }) =>
  request<{ modelo: ModeloDeChecklist }>(`${D}/modelos/${id(modelo)}`, json("PATCH", m));
export const apagarModeloDeChecklist = (modelo: string) => request<{ ok: true }>(`${D}/modelos/${id(modelo)}`, { method: "DELETE" });

export const fetchChecklistsDaPessoa = (pessoa: string) =>
  request<{ checklists: ChecklistDaPessoa[] }>(`${D}/checklists?pessoa=${id(pessoa)}`);
export const fetchChecklistsAbertos = () => request<{ hoje: string; checklists: ChecklistAberto[] }>(`${D}/checklists/abertos`);
export const fetchChecklist = (checklist: string) => request<{ hoje: string; checklist: Checklist }>(`${D}/checklists/${id(checklist)}`);
export const abrirChecklist = (pessoa: string, modelo: string) =>
  request<{ checklist: { id: string } }>(`${D}/checklists`, json("POST", { pessoa, modelo }));
export const marcarItemDoChecklist = (checklist: string, item: string, corpo: { feito: boolean; observacao?: string | null }) =>
  request<{ item: { id: string; feito: boolean } }>(`${D}/checklists/${id(checklist)}/itens/${id(item)}`, json("PATCH", corpo));
export const concluirChecklist = (checklist: string) => request<{ ok: true }>(`${D}/checklists/${id(checklist)}/concluir`, json("POST", {}));
export const cancelarChecklist = (checklist: string, motivo: string) =>
  request<{ ok: true }>(`${D}/checklists/${id(checklist)}/cancelar`, json("POST", { motivo }));
