import { request } from "./client";

export type InspectionItem = {
  ok: boolean;
  label: string;
  detail?: string | null;
  who?: string | null;
  when?: string | null;
  link?: string | null;
  /** Nível do risco: documentação em dia não é risco sob controle. [B2-1-K] */
  level?: string | null;
  note?: string | null;
};

export type InspectionCheck = {
  id: string;
  title: string;
  requirement: string;
  status: "ok" | "pending" | "empty";
  summary: string;
  items: InspectionItem[];
};

export type InspectionOverview = {
  generated_at: string;
  organization: {
    name: string;
    taxId: string | null;
    responsibleName: string | null;
    responsibleRole: string | null;
    responsibleRegistration: string | null;
    assessmentReviewMonths: number;
    hasSstCertification: boolean;
  };
  /** Filtrado por uma filial com razão social, ela; senão, a empresa. [C3-4] */
  employer?: { name: string; taxId: string | null };
  establishments: { id: string; name: string; address: string | null; taxId: string | null }[];
  establishment_id: string | null;
  /** O painel traz nome por nome (quem responde pelo PGR e a fiscalização). */
  people_detail: boolean;
  checks: InspectionCheck[];
  totals: { checks: number; pending: number; empty: number; items_pending: number };
};

export type AuditEntry = {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  at: string;
  who: string;
};

export function fetchInspection(establishmentId?: string) {
  const qs = establishmentId
    ? `?establishment_id=${encodeURIComponent(establishmentId)}`
    : "";
  return request<InspectionOverview>(`/api/fiscalizacao${qs}`);
}

export function fetchInspectionHistory(limit = 50) {
  return request<{ events: AuditEntry[] }>(
    `/api/fiscalizacao/historico?limit=${limit}`,
  );
}

/** Fatos de auditoria em português — o fiscal não lê `assessment.validate`. */
export const AUDIT_ACTION_LABEL: Record<string, string> = {
  "establishment.update": "Estabelecimento alterado",
  "establishment.archive": "Estabelecimento arquivado",
  "sector.update": "Setor alterado",
  "sector.archive": "Setor arquivado",
  "job_role.update": "Função alterada",
  "job_role.archive": "Função arquivada",
  /* Trocar a função de lugar na lista do setor aparecia como código. [B2-1-C] */
  "job_role.reorder": "Ordem das funções alterada",
  "activity.update": "Atividade alterada",
  "activity.archive": "Atividade arquivada",
  "hazard.create": "Perigo registrado",
  "hazard.update": "Perigo alterado",
  "risk.create": "Risco registrado",
  "risk.update": "Risco alterado",
  "assessment.create": "Avaliação de risco feita",
  "assessment.validate": "Avaliação validada",
  "control.create": "Medida de controle registrada",
  "control.update": "Tipo da medida corrigido",
  "action.create": "Ação aberta",
  "change_event.create": "Mudança registrada",
  "pgr_document.issue": "Documento do PGR emitido",
  "service_order.issue": "Ordem de serviço emitida",
  "service_order.acknowledge": "Ciência da ordem de serviço",
  "aep.create": "Avaliação ergonômica aberta",
  "aep.update": "Avaliação ergonômica alterada",
  "aep.conclude": "Avaliação ergonômica concluída",
  "preliminary_survey.create": "Levantamento preliminar aberto",
  "preliminary_survey.add_item": "Item do levantamento preliminar",
  "occurrence.create": "Ocorrência registrada",
  "occurrence.update": "Ocorrência alterada",
  "occurrence.analyze": "Ocorrência analisada",
  "occurrence.add_action": "Ação aberta a partir da ocorrência",
  "emergency_procedure.create": "Procedimento de emergência criado",
  "emergency_procedure.update": "Procedimento de emergência alterado",
  "emergency_procedure.archive": "Procedimento de emergência arquivado",
  "emergency_drill.create": "Exercício simulado registrado",
  "participation.create": "Participação registrada",
  "participation.update": "Participação alterada",
  "contractor.create": "Terceiro cadastrado",
  "contractor.update": "Terceiro alterado",
  "contractor.archive": "Terceiro arquivado",
  "contractor.documents_received": "Documentos do terceiro recebidos",
  "contractor.risks_informed": "Riscos informados ao terceiro",
  "training.create": "Treinamento criado",
  "training.archive": "Treinamento arquivado",
  "training.certificate_data": "Dados do certificado do treinamento alterados",
  "training.session_update": "Local ou qualificação da turma alterados",
  "training.session_paper": "Papel assinado anexado à turma",
  "service_order.paper": "Comprovante assinado anexado à ordem de serviço",
  "summon.create": "Convocação criada",
  "occupational_exam.create": "Exame ocupacional registrado",
  "employee_profile.create": "Ficha de colaborador criada",
  "employee_profile.update": "Ficha de colaborador alterada",
  "employee_payroll_data.update": "Dados da folha da ficha alterados",
  "holiday.create": "Feriado cadastrado no prazo da denúncia",
  "holiday.delete": "Feriado excluído do prazo da denúncia",
  "establishment.holidays": "Sexta-feira Santa ou Corpus Christi da filial alterados",
  "employee_profile.dismiss": "Desligamento registrado",
  "employee_profile.reinstate": "Desligamento revertido",
  "establishment.create": "Estabelecimento cadastrado",
  "sector.create": "Setor cadastrado",
  "job_role.create": "Função cadastrada",
  "job_role_alias.create": "Cargo da folha juntado a uma função",
  "job_role_alias.delete": "Cargo da folha separado da função",
  "job_role_requirement.create": "Exigência da função criada",
  "activity.create": "Atividade cadastrada",
  "organization.update": "Dados da empresa alterados",
  "session.signin": "Entrou no portal",
  "training_session.create": "Turma presencial registrada",
  "people.import": "Pessoas cadastradas por planilha",
  "hr_document.create": "Documento de RH publicado",
  "hr_document.download": "Arquivo de documento pessoal de RH baixado",
  "announcement.create": "Aviso publicado",
  "time_entry.create": "Horas lançadas no banco de horas",
  "leave.request": "Férias ou licença pedida",
  "medical_certificate.send": "Atestado enviado",
  "gamification.points": "Pontos lançados",
  "gamification.reward": "Prêmio cadastrado",
  "gamification.redeem": "Resgate pedido",
  "gamification.redeem_decide": "Resgate decidido",
  "action.complete": "Ação concluída, à espera de validação",
  "action.evidence": "Prova da ação enviada",
  "action.validate": "Ação validada",
  "action.reject": "Prova da ação recusada",
  "action.criteria": "Critério de eficácia registrado",
  "announcement.edit": "Aviso corrigido",
  "announcement.withdraw": "Aviso retirado do mural",
  "idea.create": "Ideia registrada",
  "idea.decide": "Ideia decidida",
  "climate_survey.create": "Pesquisa de clima criada",
  "ethics_report.create": "Denúncia recebida",
  "ethics_report.update_status": "Denúncia teve a situação alterada",
  "medical_certificate.review": "Atestado analisado",
  "leave.decide": "Pedido de férias ou licença decidido",
  "payslip.create": "Holerite publicado",
  "payslip.replace": "Holerite substituído",
  "payslip.batch": "Folha do mês publicada em lote",
  "membership.role_changed": "Papel de uma pessoa alterado",
  "user.password_reset": "Senha redefinida",
  "user.password_reset_refused": "Redefinição de senha recusada: conta usada em outra empresa",
  "managed_units.set": "Unidades sob responsabilidade definidas",
  "user.first_access": "Conta ativada pelo primeiro acesso",
  "user.first_access_reopened": "Primeiro acesso reaberto",
  "user.legacy_classified": "Conta antiga classificada",
  /* A central deu unidade a um registro do histórico sem unidade. [C3-7] */
  "history.classify": "Registro antigo classificado numa unidade",
  /* Estrutura copiada de outra filial. [C3-8] */
  "establishment.copy": "Estrutura copiada de outra filial",
  "consulta.view": "Consulta abriu uma tela",
  /*
    Faltavam rótulo: o convite, a planilha e o que entrou depois. O Histórico
    é o que se mostra ao auditor, e ali saía "ACCOUNT_INVITE_LINK_CREATED".
    [B2-1-C] [B2-4-E]
  */
  ACCOUNT_INVITE_LINK_CREATED: "Link de convite criado",
  ACCOUNT_INVITE_LINK_DEACTIVATED: "Link de convite desativado",
  ACCOUNT_JOIN_APPROVED: "Pedido de entrada aprovado",
  ACCOUNT_JOIN_REJECTED: "Pedido de entrada recusado",
  PLAN_MODULE_ENABLED: "Módulo contratado ligado",
  PLAN_MODULE_DISABLED: "Módulo contratado desligado",
  COST_TABLE_CREATED: "Tabela de alíquotas criada",
  COST_TABLE_UPDATED: "Tabela de alíquotas alterada",
  COST_TABLE_DELETED: "Tabela de alíquotas apagada",
  TERMINATION_RULES_CREATED: "Regras de rescisão criadas",
  TERMINATION_RULES_UPDATED: "Regras de rescisão alteradas",
  TERMINATION_RULES_DELETED: "Regras de rescisão apagadas",
  CHECKLIST_TEMPLATE_CREATED: "Modelo de checklist de desligamento criado",
  CHECKLIST_TEMPLATE_UPDATED: "Modelo de checklist de desligamento alterado",
  CHECKLIST_TEMPLATE_DELETED: "Modelo de checklist de desligamento apagado",
  CHECKLIST_OPENED: "Checklist de desligamento aberto",
  CHECKLIST_CONCLUDED: "Checklist de desligamento concluído",
  CHECKLIST_CANCELED: "Checklist de desligamento cancelado",
  CHECKLIST_ITEM_DONE: "Item do checklist de desligamento marcado",
  CHECKLIST_ITEM_UNDONE: "Item do checklist de desligamento desmarcado",
  SHIFT_PATTERN_CREATED: "Padrão de escala criado",
  SHIFT_PATTERN_UPDATED: "Padrão de escala alterado",
  SCHEDULE_RULES_UPDATED: "Regras dos alertas da escala alteradas",
  SCHEDULE_CREATED: "Escala criada",
  SCHEDULE_REGENERATED: "Escala gerada de novo",
  SCHEDULE_CELLS_UPDATED: "Células da escala editadas",
  SCHEDULE_MEMBER_ADDED: "Pessoa incluída na escala",
  SCHEDULE_MEMBER_REMOVED: "Pessoa tirada da escala",
  SCHEDULE_MEMBER_LEAVES: "Saída da escala marcada ou mudada",
  SCHEDULE_DELETED: "Escala excluída",
  SCHEDULE_SUBMITTED: "Escala enviada para aprovação",
  SCHEDULE_SUBMISSION_WITHDRAWN: "Envio da escala retirado",
  SCHEDULE_APPROVED: "Escala aprovada",
  SCHEDULE_RETURNED: "Escala devolvida",
  SCHEDULE_PUBLISHED: "Escala publicada",
  SCHEDULE_UNPUBLISHED: "Escala voltou para rascunho",
  SHIFT_DEFINITION_CREATED: "Turno da loja criado",
  SHIFT_DEFINITION_UPDATED: "Turno da loja alterado",
  DAY_OFF_RULE_UPDATED: "Folga da função definida",
  DAY_OFF_RULE_REMOVED: "Folga da função removida",
  SCHEDULE_PROFILE_UPDATED: "Ficha de escala alterada",
  SCHEDULE_WORKDAY_RULES_UPDATED: "Parâmetros da jornada alterados",
  COVERAGE_BAND_CREATED: "Faixa de cobertura criada",
  COVERAGE_BAND_UPDATED: "Faixa de cobertura alterada",
  COVERAGE_MINIMUMS_UPDATED: "Mínimos de cobertura alterados",
  DOC_TEMPLATE_CREATED: "Modelo de documento criado",
  DOC_TEMPLATE_UPDATED: "Modelo de documento alterado",
  DOC_TEMPLATE_ARCHIVED: "Modelo de documento arquivado",
  GENERATED_DOCUMENT_CREATED: "Documento gerado a partir de modelo",
  GENERATED_DOCUMENT_SENT_FOR_ACK: "Regimento enviado para ciência",
  "aep.hazard.create": "Perigo levado da avaliação ergonômica ao inventário",
  "ergonomic_complaint.create": "Queixa ergonômica registrada",
  "ergonomic_complaint.evaluate": "Queixa ergonômica virou avaliação",
  "ergonomic_complaint.close": "Queixa ergonômica respondida",
  "ethics_committee.set": "Comitê de ética alterado",
  "ethics_report.cited": "Pessoa citada numa denúncia",
  "ethics_report.triage": "Denúncia devolvida ao comitê depois da triagem",
  "ethics_report.severity": "Gravidade de uma denúncia ajustada pelo comitê",
  "ethics_report.acknowledge": "Quem denunciou deu ciência do encerramento",
  "ethics_report.export_list": "Relatório de denúncias exportado em PDF",
  "ethics_report.export": "Denúncia exportada em PDF",
  "training_session.attendance": "Presença em turma registrada",
  /*
    Escritos como ternário, escapavam da varredura dos rótulos até ela ser
    alargada. [B2-1-C]
  */
  "fiscal.access_changed": "Prazo do fiscal alterado",
  "fiscal.access_ended": "Acesso do fiscal encerrado",
  "membership.suspend": "Acesso de uma pessoa suspenso",
  "membership.restore": "Acesso de uma pessoa devolvido",
};
