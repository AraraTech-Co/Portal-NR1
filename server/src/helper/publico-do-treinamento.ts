import { TrainingAudience } from "@prisma/client";
import { canManageModule } from "./module-access";

/*
  O curso da gestão (advertência, desligamento, horas extras) é só de quem
  administra treinamentos. O colaborador não o vê, e o fiscal também não: é
  material interno sobre como conduzir pessoas, não um registro que a NR-1
  peça. Quem não vê recebe o mesmo 404 do curso inexistente. [F4-1]
*/
export function veCursoDaGestao(papel: string | null | undefined): boolean {
  return Boolean(papel) && canManageModule(papel as string, "treinamentos");
}

export function veTreinamento(
  papel: string | null | undefined,
  audience: TrainingAudience,
): boolean {
  return audience === TrainingAudience.ALL || veCursoDaGestao(papel);
}

/** O filtro do Prisma que corresponde a `veTreinamento`, para o `where` de Training. */
export function filtroDePublico(
  papel: string | null | undefined,
): { audience?: TrainingAudience } {
  return veCursoDaGestao(papel) ? {} : { audience: TrainingAudience.ALL };
}
