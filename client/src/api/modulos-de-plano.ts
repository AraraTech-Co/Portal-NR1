import { request } from "./client";

/** Módulo de plano (ferramentas de RH) e se a empresa ativa o contratou. [F0] */
export type ModuloDePlano = { id: string; ligado: boolean; ligado_em: string | null };

export function fetchModulosDePlano() {
  return request<{ modulos: ModuloDePlano[] }>("/api/modulos-de-plano");
}

export function definirModuloDePlano(id: string, ligado: boolean) {
  return request<{ id: string; ligado: boolean }>(`/api/modulos-de-plano/${id}`, {
    method: "PUT",
    body: JSON.stringify({ ligado }),
  });
}
