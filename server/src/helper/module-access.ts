import moduleAccess from "../../config/module-access.json";

export type AccessLevel = "none" | "read" | "write";

export type ModuleId = string;

const matrix = moduleAccess as Record<string, Record<string, AccessLevel>>;

/** Alias legado: `user` ≡ `colaborador`. */
function normalizeRoleKey(roleKey: string): string {
  if (roleKey === "user") return "colaborador";
  if (roleKey === "admin") return "gerente";
  return roleKey;
}

const LEVEL_RANK: Record<AccessLevel, number> = {
  none: 0,
  read: 1,
  write: 2,
};

export function accessLevel(roleKey: string, moduleId: ModuleId): AccessLevel {
  const role = normalizeRoleKey(roleKey);
  const level = matrix[role]?.[moduleId];
  return level ?? "none";
}

export function canReadModule(roleKey: string, moduleId: ModuleId): boolean {
  return LEVEL_RANK[accessLevel(roleKey, moduleId)] >= LEVEL_RANK.read;
}

export function canWriteModule(roleKey: string, moduleId: ModuleId): boolean {
  return LEVEL_RANK[accessLevel(roleKey, moduleId)] >= LEVEL_RANK.write;
}

/**
 * Módulos em que a escrita do papel é sobre o PRÓPRIO registro, não sobre o
 * dos outros.
 *
 * A matriz tem três níveis (none/read/write) e não distingue "envio o meu" de
 * "cuido do de todos". Escrever para enviar o próprio registro não pode dar
 * acesso ao dos colegas nem poder de decidir sobre eles. [S4-A] [S4-J]
 *
 * Enquanto a matriz não tiver essa dimensão, a exceção fica aqui, explícita.
 */
const SELF_SERVICE_ONLY: Record<string, readonly ModuleId[]> = {
  colaborador: ["aep", "ocorrencias", "atestados", "denuncia", "clima", "ideias"],
};

/**
 * Pode administrar o módulo — ver e decidir sobre o registro DE OUTRA PESSOA.
 * É o que separa o RH do colaborador onde os dois escrevem.
 */
export function canManageModule(roleKey: string, moduleId: ModuleId): boolean {
  if (!canWriteModule(roleKey, moduleId)) return false;
  const role = normalizeRoleKey(roleKey);
  return !(SELF_SERVICE_ONLY[role] ?? []).includes(moduleId);
}

/**
 * Desligar corta o acesso na hora, e CPF e matrícula são a identidade da
 * pessoa dentro do portal: quem entra pela matrícula entra por esse número.
 * Escrever em Colaboradores não dá esses dois poderes — eles ficam com quem
 * responde pelo quadro de pessoal. [OB-8]
 */
const PERSONNEL_RECORD_ROLES: readonly string[] = ["master", "owner", "rh"];

export function canChangePersonnelRecord(roleKey: string): boolean {
  return PERSONNEL_RECORD_ROLES.includes(normalizeRoleKey(roleKey));
}

/**
 * Encerrar a análise da ocorrência. Quem está no fato relata; quem responde
 * tecnicamente analisa e encerra — a mesma separação que já vale na avaliação
 * de risco e na validação da ação. [S3-E]
 */
/**
 * Responder a queixa ergonômica — transformá-la em avaliação ou encerrá-la
 * com um motivo.
 *
 * Queixa de dor é informação de saúde, e a decisão técnica é do SST: o
 * supervisor e o gerente escrevem no módulo, mas nem leem a queixa dos
 * outros nem decidem sobre ela. [P1]
 */
const ERGONOMIC_COMPLAINT_ROLES: readonly string[] = ["master", "owner", "sst"];

export function canHandleErgonomicComplaint(roleKey: string): boolean {
  return ERGONOMIC_COMPLAINT_ROLES.includes(normalizeRoleKey(roleKey));
}

const OCCURRENCE_ANALYSIS_ROLES: readonly string[] = ["master", "owner", "sst"];

export function canCloseOccurrenceAnalysis(roleKey: string): boolean {
  return OCCURRENCE_ANALYSIS_ROLES.includes(normalizeRoleKey(roleKey));
}

/**
 * Validar a ação — aprovar a evidência e dar a medida por eficaz.
 *
 * Validava qualquer pessoa com escrita no Plano de ação que não fosse o
 * executor, e com isso um supervisor validava a ação de outro supervisor.
 * Quem afere se a medida funcionou é quem responde tecnicamente pelo GRO, a
 * mesma separação da análise da ocorrência. [OB-6]
 */
const ACTION_VALIDATION_ROLES: readonly string[] = ["master", "owner", "sst"];

export function canValidateAction(roleKey: string): boolean {
  return ACTION_VALIDATION_ROLES.includes(normalizeRoleKey(roleKey));
}

/**
 * Papéis só de consulta: leem, nunca gravam — nem o próprio registro. O
 * bloqueio de gravação fica no `authenticate`, para valer em toda rota. [S7-A]
 */
const READ_ONLY_ROLES: readonly string[] = ["fiscal"];

export function isReadOnlyRole(roleKey: string): boolean {
  return READ_ONLY_ROLES.includes(normalizeRoleKey(roleKey));
}

/**
 * Onde a consulta vê o registro de TODOS, não só o próprio. Nos módulos de
 * pessoas, "ler" quer dizer "ler o que é meu"; a fiscalização precisa ver
 * quem fez o treinamento, quem está com exame em dia, quem deu ciência.
 */
const SEES_ALL_READ_ONLY: Record<string, readonly ModuleId[]> = {
  /*
    O supervisor deixou de ESCREVER em Colaboradores [P3], mas continua sendo
    quem conhece o chão: precisa ver a ficha de quem está sob ele — função,
    treinamento, ordem de serviço. Sem isto, "read" viraria "só a minha".
  */
  supervisor: ["colaboradores"],
  /*
    Holerites: só o RH publica e responde dúvida. O Dono vê o que foi
    publicado, e o Master o acompanha para dar suporte. O arquivo continua
    abrindo só para o titular. Decisão 5 do Léo, 15/12/2026. [PL-1]
  */
  master: ["holerites"],
  owner: ["holerites"],
  /*
    Sem Documentos do RH: pela decisão, o fiscal deixa de ver a pasta. A
    ciência da ordem de serviço continua aberta pela rota dela. [CB-43]
  */
  fiscal: [
    "colaboradores",
    "saude",
    "treinamentos",
    "convocacoes",
    /// A ciência da ordem de serviço é a prova de que o trabalhador foi
    /// informado — sem a lista por pessoa, a fiscalização não tem o que ver.
    "documentos_pgr",
  ],
};

/** Vê o registro de outras pessoas no módulo: quem administra, ou a consulta. */
export function canSeeAllInModule(roleKey: string, moduleId: ModuleId): boolean {
  if (canManageModule(roleKey, moduleId)) return true;
  const role = normalizeRoleKey(roleKey);
  return (SEES_ALL_READ_ONLY[role] ?? []).includes(moduleId);
}

/**
 * Consulta própria: todo funcionário ativo vê os próprios holerites, férias
 * e atestados, qualquer que seja o papel — inclusive gerente, supervisor e
 * SST, que a matriz deixa sem o módulo. O "sem acesso" da matriz é sobre o
 * registro DOS OUTROS. [C2-1]
 *
 * É só consulta (ver e baixar o que é seu). Não dá escrita, não dá o
 * registro de colega e não vale para o fiscal, que não tem ficha na empresa.
 * Pedir férias, enviar atestado ou perguntar sobre o holerite continuam
 * seguindo a matriz.
 */
export const OWN_CONSULTATION_MODULES: readonly ModuleId[] = ["holerites", "ferias", "atestados"];

/**
 * Pode consultar o próprio registro no módulo. `hasActiveProfile` é a ficha
 * ativa nesta empresa (sem desligamento), conferida por quem chama.
 */
export function canConsultOwn(
  roleKey: string,
  moduleId: ModuleId,
  hasActiveProfile: boolean,
): boolean {
  if (canReadModule(roleKey, moduleId)) return true;
  if (!hasActiveProfile || isReadOnlyRole(roleKey)) return false;
  return OWN_CONSULTATION_MODULES.includes(moduleId);
}

/**
 * Enviar o PRÓPRIO registro (o atestado): quem escreve no módulo, ou quem
 * tem ficha ativa e consulta o próprio registro — qualquer papel menos o
 * fiscal. A porta da rota e a sessão da tela usam esta mesma regra: o
 * gerente, que LÊ o módulo, passava na rota e não via o formulário. [C4-4]
 */
export const OWN_SEND_MODULES: readonly ModuleId[] = ["atestados"];

export function canSendOwn(
  roleKey: string,
  moduleId: ModuleId,
  hasActiveProfile: boolean,
): boolean {
  if (canWriteModule(roleKey, moduleId)) return true;
  return hasActiveProfile && canConsultOwn(roleKey, moduleId, true);
}

/** Módulos em que a pessoa envia o próprio registro — para a tela. [C4-4] */
export function ownSendModules(roleKey: string, hasActiveProfile: boolean): ModuleId[] {
  return OWN_SEND_MODULES.filter((m) => canSendOwn(roleKey, m, hasActiveProfile));
}

/** Módulos que o papel só alcança pela consulta própria — para o menu. [C2-1] */
export function ownConsultationOnly(roleKey: string, hasActiveProfile: boolean): ModuleId[] {
  return OWN_CONSULTATION_MODULES.filter(
    (m) => !canReadModule(roleKey, m) && canConsultOwn(roleKey, m, hasActiveProfile),
  );
}

/** Mapa módulo → read|write (omite none) para a sessão do client. */
export function modulesForRole(
  roleKey: string,
): Record<string, "read" | "write"> {
  const role = normalizeRoleKey(roleKey);
  const row = matrix[role] ?? {};
  const out: Record<string, "read" | "write"> = {};
  for (const [moduleId, level] of Object.entries(row)) {
    if (level === "read" || level === "write") {
      out[moduleId] = level;
    }
  }
  return out;
}

export function listModuleIds(): string[] {
  const first = Object.values(matrix)[0];
  return first ? Object.keys(first) : [];
}

/**
 * Copiar setores, funções, atividades, perigos, riscos e medidas de uma
 * filial para outra: Master, SST, RH e Gerente geral (Master e SST pela
 * resposta C, 10/11; RH e Gerente geral desde 10/12/2026). O Dono não, mesmo
 * escrevendo no Inventário. [C3-8]
 */
const UNIT_COPY_ROLES: readonly string[] = ["master", "sst", "rh", "gerente_geral"];

export function canCopyBetweenUnits(roleKey: string): boolean {
  return UNIT_COPY_ROLES.includes(normalizeRoleKey(roleKey));
}

/**
 * Criar e arquivar filial, e mudar o CNPJ, a razão social, o código da folha
 * e o endereço dela: Master, Dono, RH e Gerente geral. Saem no PGR e na
 * ordem de serviço, e o código da folha liga a planilha à filial. O nome e
 * os feriados seguem com quem edita a Operação. Decisão D6-5 [C6-11]; RH e
 * Gerente geral por decisão do Leonardo em 10/12/2026.
 */
const ESTABLISHMENT_ROLES: readonly string[] = ["master", "owner", "rh", "gerente_geral"];

export function cuidaDaFilial(roleKey: string): boolean {
  return ESTABLISHMENT_ROLES.includes(normalizeRoleKey(roleKey));
}

/**
 * Os dados da planilha da folha (documentos, endereço, dependentes,
 * rescisão): Master, Dono e RH leem e editam os de todos; a própria pessoa
 * lê os seus, sem editar; ninguém mais. Decisão do Leonardo em 12/11/2026,
 * nem o ADM loja. [PF-2] O Gerente geral também, que
 * importa a planilha da folha: decisão do Leonardo em 17/11/2026. [GG]
 */
const PAYROLL_DATA_ROLES: readonly string[] = ["master", "owner", "rh", "gerente_geral"];

export function canManagePayrollData(roleKey: string): boolean {
  return PAYROLL_DATA_ROLES.includes(normalizeRoleKey(roleKey));
}

export function canReadPayrollData(
  actor: { permission: string; userId: string },
  profile: { userId: string },
): boolean {
  return canManagePayrollData(actor.permission) || profile.userId === actor.userId;
}

/**
 * Painel da fiscalização: Master, Dono, SST, RH e fiscal. Mostra as
 * pendências da empresa e o nome dos responsáveis; o colaborador e os
 * gestores leem o PGR, mas não o painel. Decisão P-2 do Léo. [C4-13]
 */
const INSPECTION_PANEL_ROLES: readonly string[] = ["master", "owner", "sst", "rh", "fiscal"];

export function canSeeInspectionPanel(roleKey: string): boolean {
  return INSPECTION_PANEL_ROLES.includes(normalizeRoleKey(roleKey));
}

/**
 * Ordens de serviço de todas as funções: todos menos o colaborador, que vê
 * só a da própria função (P-2, opção c). [C4-13]
 */
export function canSeeAllServiceOrders(roleKey: string): boolean {
  return normalizeRoleKey(roleKey) !== "colaborador";
}

/**
 * Ocorrências: o colaborador vê só as que ele mesmo relatou (decisão P-5 do
 * Léo, opção c; "caso contrário, mudamos depois"). Os demais papéis seguem o
 * recorte por unidade da C2-13. [C4-14]
 */
export function seesOnlyOwnOccurrences(roleKey: string): boolean {
  return normalizeRoleKey(roleKey) === "colaborador";
}
