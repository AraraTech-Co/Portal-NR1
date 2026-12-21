import { request } from "./client";

/** Um módulo aprovado da trilha e as cópias dele na empresa. [F4-2] */
export type ModuloDaTrilha = {
  chave: string;
  nome: string;
  ordem: number;
  versao: number;
  aprovado_em: string;
  duracao_minutos: number;
  slides: number;
  questoes: number;
  adicionados: { training_id: string; versao: number; arquivado: boolean }[];
};

export function fetchTrilha() {
  return request<{ modulos: ModuloDaTrilha[]; pendentes: number }>("/api/ferramentas/trilha");
}

export function adicionarModulo(chave: string) {
  return request<{ training: { id: string; title: string } }>(
    `/api/ferramentas/trilha/${encodeURIComponent(chave)}/adicionar`,
    { method: "POST" },
  );
}
