/**
 * Quais papéis alcançam a empresa inteira. Mora fora do `unit-scope` para que
 * um teste possa trocar `temEmpresaInteira` e o `unit-scope` enxergar a troca:
 * quem importa vê o módulo trocado, e o `unit-scope` importa daqui. [C2-13] [A3]
 */

/** Gestão central: a empresa inteira. */
export const CENTRAL_PERMISSIONS: readonly string[] = ["master", "owner", "rh"];

/**
 * Sem recorte por unidade: a central, e SST e fiscal, que ficam com a
 * abrangência técnica que já tinham. O colaborador NÃO está aqui: ele vê o
 * próprio e o coletivo da sua unidade de trabalho.
 */
export const WHOLE_ORG_PERMISSIONS: readonly string[] = [...CENTRAL_PERMISSIONS, "sst", "fiscal", "gerente_geral"];

export function temEmpresaInteira(permission: string): boolean {
  return WHOLE_ORG_PERMISSIONS.includes(permission);
}
