/**
 * Quem abre cada rota da escala, escrito à mão: o teste do inventário e o dos
 * papéis leem daqui, e rota nova sem linha aqui falha nos dois. [5x2-4B]
 */
export const E = "/api/ferramentas/escala";
const CENTRAL = ["master", "owner", "rh"];
const MONTAM = [...CENTRAL, "gerente_geral", "gerente"];
const ACOMPANHAM = [...MONTAM, "supervisor"];
const LEEM_A_PUBLICADA = [...ACOMPANHAM, "adm_loja"];

export const QUEM_ABRE: Record<string, string[]> = {
  "get /acesso": LEEM_A_PUBLICADA,
  "get /escalas": LEEM_A_PUBLICADA,
  "get /escalas/:id": LEEM_A_PUBLICADA,

  "get /escalas/painel": ACOMPANHAM,
  "get /escalas/:id/versoes": ACOMPANHAM,
  "get /escalas/:id/versoes/:numero": ACOMPANHAM,
  "get /escalas/:id/cobertura": ACOMPANHAM,

  "get /padroes": MONTAM,
  "get /pessoas": MONTAM,
  "post /escalas": MONTAM,
  "post /escalas/:id/gerar-de-novo": MONTAM,
  "patch /escalas/:id/celulas": MONTAM,
  "post /escalas/:id/pessoas": MONTAM,
  "delete /escalas/:id/pessoas/:pessoa": MONTAM,
  "put /escalas/:id/pessoas/:pessoa/saida": MONTAM,
  "delete /escalas/:id": MONTAM,
  "get /escalas/:id/conferencia": MONTAM,
  "post /escalas/:id/enviar": MONTAM,
  "post /escalas/:id/retirar-envio": MONTAM,
  "post /escalas/:id/duplicar": MONTAM,

  "post /escalas/:id/aprovar": CENTRAL,
  "post /escalas/:id/devolver": CENTRAL,
  "post /escalas/:id/publicar": CENTRAL,
  "post /escalas/:id/rascunho": CENTRAL,

  "post /padroes": CENTRAL,
  "post /padroes/iniciais": CENTRAL,
  "patch /padroes/:id": CENTRAL,
  "get /regras": CENTRAL,
  "put /regras": CENTRAL,
  "get /turnos": CENTRAL,
  "post /turnos": CENTRAL,
  "post /turnos/referencia": CENTRAL,
  "patch /turnos/:id": CENTRAL,
  "get /folgas": CENTRAL,
  "put /folgas/:funcao": CENTRAL,
  "delete /folgas/:funcao": CENTRAL,
  "get /fichas": CENTRAL,
  "put /fichas/:pessoa": CENTRAL,
  "post /fichas/importacao/previa": CENTRAL,
  "post /fichas/importacao": CENTRAL,
  "get /jornada": CENTRAL,
  "put /jornada": CENTRAL,
  "get /cobertura": CENTRAL,
  "post /cobertura/faixas": CENTRAL,
  "patch /cobertura/faixas/:id": CENTRAL,
  "patch /cobertura/minimos": CENTRAL,
};
