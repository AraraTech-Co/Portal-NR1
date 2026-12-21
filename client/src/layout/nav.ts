export type NavItem = {
  href: string;
  label: string;
  /** Id do módulo — filtro por permissão entra depois. */
  moduleId: string;
};

export type NavGroup = {
  title: string;
  items: NavItem[];
};

/**
 * Nome da tela de um módulo — a primeira que o menu mostra para ele. O
 * Início precisava disso para dizer do que o papel cuida. [S2-I]
 */
export function moduleEntry(moduleId: string): NavItem | undefined {
  for (const group of NAV_GROUPS) {
    const found = group.items.find((item) => item.moduleId === moduleId);
    if (found) return found;
  }
  return undefined;
}

export const NAV_GROUPS: NavGroup[] = [
  {
    title: "Riscos e segurança",
    items: [
      { href: "/operacao", label: "Operação", moduleId: "operacao" },
      { href: "/aep", label: "Avaliação ergonômica", moduleId: "aep" },
      { href: "/inventario", label: "Inventário de riscos", moduleId: "inventario" },
      { href: "/acoes", label: "Plano de ação", moduleId: "acoes" },
      { href: "/ocorrencias", label: "Ocorrências", moduleId: "ocorrencias" },
      { href: "/emergencias", label: "Emergências", moduleId: "emergencias" },
      { href: "/documentos", label: "Documentos do PGR", moduleId: "documentos_pgr" },
      { href: "/ordens-servico", label: "Ordens de serviço", moduleId: "documentos_pgr" },
      { href: "/fiscalizacao", label: "Painel da fiscalização", moduleId: "documentos_pgr" },
      { href: "/terceiros", label: "Terceiros", moduleId: "terceiros" },
    ],
  },
  {
    title: "Pessoas",
    items: [
      { href: "/colaboradores", label: "Colaboradores", moduleId: "colaboradores" },
      { href: "/documentos-rh", label: "Documentos", moduleId: "documentos_rh" },
      { href: "/holerites", label: "Holerites", moduleId: "holerites" },
      { href: "/ferias", label: "Férias e licenças", moduleId: "ferias" },
      { href: "/ponto", label: "Banco de horas", moduleId: "ponto" },
      { href: "/onboarding", label: "Onboarding", moduleId: "onboarding" },
      { href: "/talentos", label: "Banco de talentos", moduleId: "talentos" },
    ],
  },
  {
    title: "Saúde e conformidade",
    items: [
      { href: "/saude", label: "Saúde e exigências", moduleId: "saude" },
      { href: "/atestados", label: "Atestados", moduleId: "atestados" },
      { href: "/treinamentos", label: "Treinamentos", moduleId: "treinamentos" },
      { href: "/participacao", label: "Participação", moduleId: "participacao" },
    ],
  },
  {
    title: "Escuta e engajamento",
    items: [
      { href: "/denuncia", label: "Fazer denúncia", moduleId: "denuncia" },
      { href: "/comite", label: "Comitê de ética", moduleId: "comite" },
      { href: "/clima", label: "Clima organizacional", moduleId: "clima" },
      { href: "/ideias", label: "Ideias", moduleId: "ideias" },
      { href: "/mural", label: "Mural de avisos", moduleId: "mural" },
      { href: "/gamificacao", label: "Gamificação", moduleId: "gamificacao" },
      { href: "/convocacoes", label: "Convocações", moduleId: "convocacoes" },
    ],
  },
  {
    /* Plano à parte: só aparece com o módulo contratado na sessão. [F1A] */
    title: "Ferramentas de RH",
    items: [
      { href: "/custo-funcionario", label: "Custo do funcionário", moduleId: "ferramenta_custo" },
      /* Checklist de desligamento. [F1B] */
      { href: "/desligamento", label: "Checklist de desligamento", moduleId: "ferramenta_desligamento" },
      /* Gerador de escalas. [F2] */
      { href: "/escalas", label: "Gerador de escalas", moduleId: "ferramenta_escala" },
      /* Contrato e regimento. [F3] */
      { href: "/contratos", label: "Contrato e regimento", moduleId: "ferramenta_contrato" },
      /* Trilha de prevenção trabalhista. [F4-2] */
      { href: "/trilha", label: "Trilha de prevenção", moduleId: "ferramenta_trilha" },
    ],
  },
  {
    title: "Administração",
    items: [
      { href: "/conta", label: "Conta e usuários", moduleId: "conta" },
      /* Quem já entrou e quem aguarda o primeiro acesso. [C1-7] */
      { href: "/ativacao", label: "Ativação de contas", moduleId: "ativacao" },
      /* Registros de antes da unidade gravada, para a central classificar. [C3-7] */
      { href: "/historico-sem-unidade", label: "Histórico sem unidade", moduleId: "conta" },
      { href: "/configuracoes", label: "Configurações", moduleId: "configuracoes" },
    ],
  },
];
