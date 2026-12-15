import { LoadingState } from "@/components/LoadingState";
import { AuthProvider, useAuth } from "@/auth/AuthContext";
import { AppShell } from "@/layout/AppShell";
import { NAV_GROUPS } from "@/layout/nav";
import { CANAL_BASE } from "@/lib/canal";
import { canOpenModule } from "@/lib/module-access";
import { AccountPage } from "@/pages/AccountPage";
import { ActionsPage } from "@/pages/ActionsPage";
import { AepPage } from "@/pages/AepPage";
import { AnnouncementDetailPage } from "@/pages/AnnouncementDetailPage";
import { AnnouncementsPage } from "@/pages/AnnouncementsPage";
import { ChangePasswordPage } from "@/pages/ChangePasswordPage";
import { ClimatePage } from "@/pages/ClimatePage";
import { ContractorsPage } from "@/pages/ContractorsPage";
import { ConvitePage } from "@/pages/ConvitePage";
import { DocumentsPage } from "@/pages/DocumentsPage";
import { DocumentViewPage } from "@/pages/DocumentViewPage";
import { EmergenciesPage } from "@/pages/EmergenciesPage";
import { EmployeeFilePage } from "@/pages/EmployeeFilePage";
import { EmployeesPage } from "@/pages/EmployeesPage";
import { EthicsPage } from "@/pages/EthicsPage";
import { EthicsReportDetailPage } from "@/pages/EthicsReportDetailPage";
import { EthicsReportPage } from "@/pages/EthicsReportPage";
import { FirstAccessPage } from "@/pages/FirstAccessPage";
import { ActivationPanelPage } from "@/pages/ActivationPanelPage";
import { HistoricoSemUnidadePage } from "@/pages/HistoricoSemUnidadePage";
import { AnnouncementPosterPage } from "@/pages/AnnouncementPosterPage";
import { EthicsListPrintPage } from "@/pages/EthicsListPrintPage";
import { EthicsReportPrintPage } from "@/pages/EthicsReportPrintPage";
import { GamificationPage } from "@/pages/GamificationPage";
import { HealthPage } from "@/pages/HealthPage";
import { HomePage } from "@/pages/HomePage";
import { HrDocumentsPage } from "@/pages/HrDocumentsPage";
import { InspectionPage } from "@/pages/InspectionPage";
import { IdeasPage } from "@/pages/IdeasPage";
import { HazardFormPage } from "@/pages/HazardFormPage";
import { InventoryPage } from "@/pages/InventoryPage";
import { LeavesPage } from "@/pages/LeavesPage";
import { LoginPage } from "@/pages/LoginPage";
import { MedicalCertificatesPage } from "@/pages/MedicalCertificatesPage";
import { OccurrenceDetailPage } from "@/pages/OccurrenceDetailPage";
import { OccurrencesPage } from "@/pages/OccurrencesPage";
import { OnboardingPage } from "@/pages/OnboardingPage";
import { OperationPage } from "@/pages/OperationPage";
import { ParticipationsPage } from "@/pages/ParticipationsPage";
import { PayslipDetailPage } from "@/pages/PayslipDetailPage";
import { PayslipsPage } from "@/pages/PayslipsPage";
import { ReferralsPage } from "@/pages/ReferralsPage";
import { ServiceOrdersPage } from "@/pages/ServiceOrdersPage";
import { ServiceOrderViewPage } from "@/pages/ServiceOrderViewPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { SummonsPage } from "@/pages/SummonsPage";
import { TimeEntriesPage } from "@/pages/TimeEntriesPage";
import { TrainingPage } from "@/pages/TrainingPage";
import { CertificatePage } from "@/pages/CertificatePage";
import { PublicEthicsHomePage } from "@/pages/PublicEthicsHomePage";
import { PublicEthicsPage } from "@/pages/PublicEthicsPage";
import { CustoFuncionarioPage } from "@/pages/CustoFuncionarioPage";
import { DesligamentoPage } from "@/pages/DesligamentoPage";
import { ChecklistDeDesligamentoPage } from "@/pages/ChecklistDeDesligamentoPage";
import { EscalasPage } from "@/pages/EscalasPage";
import { EscalaPage } from "@/pages/EscalaPage";
import { EscalaImpressaoPage } from "@/pages/EscalaImpressaoPage";
import { EscalaVersaoPage } from "@/pages/EscalaVersaoPage";
import { ContratosPage } from "@/pages/ContratosPage";
import { ContratoModeloPage } from "@/pages/ContratoModeloPage";
import { ContratoGerarPage } from "@/pages/ContratoGerarPage";
import { ContratoImpressaoPage } from "@/pages/ContratoImpressaoPage";
import { RegimentoAssistentePage } from "@/pages/RegimentoAssistentePage";
import { TrilhaPage } from "@/pages/TrilhaPage";
import { EscalasConfiguracaoPage } from "@/pages/EscalasConfiguracaoPage";
import { EscalasPainelPage } from "@/pages/EscalasPainelPage";
import { TrainingsPage } from "@/pages/TrainingsPage";
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";

/** path prefix (sem /) → moduleId */
const PATH_TO_MODULE: Record<string, string> = Object.fromEntries(
  NAV_GROUPS.flatMap((g) =>
    g.items.map((item) => [item.href.replace(/^\//, ""), item.moduleId]),
  ),
);

function BootScreen() {
  return <LoadingState fullscreen />;
}

function RequireAuth() {
  const { user, booting } = useAuth();
  if (booting) return <BootScreen />;
  if (!user) return <Navigate to="/login" replace />;
  return <Outlet />;
}

function RequirePasswordOk() {
  const { user } = useAuth();
  if (user?.must_change_password) {
    return <Navigate to="/trocar-senha" replace />;
  }
  return <Outlet />;
}

/** Bloqueia rotas cujo módulo está em X (none) na matriz. */
function RequireModuleAccess() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const segment = pathname.replace(/^\//, "").split("/")[0] ?? "";
  const moduleId = PATH_TO_MODULE[segment];
  if (moduleId && !canOpenModule(user, moduleId)) {
    return <Navigate to="/" replace />;
  }
  return <Outlet />;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      {/* Sem sessão: é como quem nunca entrou cria a senha. [C1-7] */}
      <Route path="/primeiro-acesso" element={<FirstAccessPage />} />
      <Route path="/convite/:token" element={<ConvitePage />} />
      {/* O canal de denúncia fora do portal, sem login: é o que torna o
          anonimato verificável por quem denuncia. [S4-L] */}
      <Route
        path={`${CANAL_BASE}/:organizationId`}
        element={<PublicEthicsPage />}
      />
      {/* Sem a empresa no endereço: é para onde a tela de entrada aponta,
          porque ela não sabe de qual empresa é quem está olhando. [CB-63] */}
      <Route path={CANAL_BASE} element={<PublicEthicsHomePage />} />
      <Route element={<RequireAuth />}>
        <Route path="/trocar-senha" element={<ChangePasswordPage />} />
        <Route element={<RequirePasswordOk />}>
          <Route element={<AppShell />}>
            <Route element={<RequireModuleAccess />}>
              <Route index element={<HomePage />} />
              <Route path="operacao" element={<OperationPage />} />
              <Route path="aep" element={<AepPage />} />
              <Route path="inventario" element={<InventoryPage />} />
              <Route path="inventario/registrar" element={<HazardFormPage />} />
              <Route path="acoes" element={<ActionsPage />} />
              <Route path="ocorrencias" element={<OccurrencesPage />} />
              <Route path="ocorrencias/:id" element={<OccurrenceDetailPage />} />
              <Route path="emergencias" element={<EmergenciesPage />} />
              <Route path="documentos" element={<DocumentsPage />} />
              <Route path="documentos/:id" element={<DocumentViewPage />} />
              <Route path="ordens-servico" element={<ServiceOrdersPage />} />
              <Route path="ordens-servico/:id" element={<ServiceOrderViewPage />} />
              <Route path="fiscalizacao" element={<InspectionPage />} />
              <Route path="terceiros" element={<ContractorsPage />} />
              <Route path="colaboradores" element={<EmployeesPage />} />
              <Route path="colaboradores/:id" element={<EmployeeFilePage />} />
              <Route path="documentos-rh" element={<HrDocumentsPage />} />
              <Route path="holerites" element={<PayslipsPage />} />
              <Route path="holerites/:id" element={<PayslipDetailPage />} />
              <Route path="ferias" element={<LeavesPage />} />
              <Route path="ponto" element={<TimeEntriesPage />} />
              <Route path="onboarding" element={<OnboardingPage />} />
              <Route path="talentos" element={<ReferralsPage />} />
              <Route path="saude" element={<HealthPage />} />
              <Route path="atestados" element={<MedicalCertificatesPage />} />
              <Route path="treinamentos" element={<TrainingsPage />} />
              <Route path="treinamentos/:id" element={<TrainingPage />} />
              {/* O certificado como documento, para abrir e imprimir. [B2-3-C] */}
              <Route
                path="certificados/:enrollmentId"
                element={<CertificatePage />}
              />
              <Route path="participacao" element={<ParticipationsPage />} />
              <Route path="denuncia" element={<EthicsReportPage />} />
              <Route path="comite" element={<EthicsPage />} />
              <Route path="comite/relatorio" element={<EthicsListPrintPage />} />
              <Route path="comite/:id" element={<EthicsReportDetailPage />} />
              <Route path="comite/:id/imprimir" element={<EthicsReportPrintPage />} />
              <Route path="clima" element={<ClimatePage />} />
              <Route path="ideias" element={<IdeasPage />} />
              <Route path="mural" element={<AnnouncementsPage />} />
              <Route path="mural/:id" element={<AnnouncementDetailPage />} />
              <Route path="mural/:id/cartaz" element={<AnnouncementPosterPage />} />
              <Route path="gamificacao" element={<GamificationPage />} />
              <Route path="convocacoes" element={<SummonsPage />} />
              <Route path="conta" element={<AccountPage />} />
              <Route path="ativacao" element={<ActivationPanelPage />} />
              <Route path="historico-sem-unidade" element={<HistoricoSemUnidadePage />} />
              <Route path="configuracoes" element={<SettingsPage />} />
              <Route path="custo-funcionario" element={<CustoFuncionarioPage />} />
              <Route path="desligamento" element={<DesligamentoPage />} />
              <Route path="desligamento/:id" element={<ChecklistDeDesligamentoPage />} />
              <Route path="escalas" element={<EscalasPage />} />
              <Route path="escalas/configuracao" element={<EscalasConfiguracaoPage />} />
              <Route path="escalas/painel" element={<EscalasPainelPage />} />
              <Route path="escalas/:id" element={<EscalaPage />} />
              <Route path="escalas/:id/imprimir" element={<EscalaImpressaoPage />} />
              <Route path="escalas/:id/versoes/:numero" element={<EscalaVersaoPage />} />
              <Route path="contratos" element={<ContratosPage />} />
              <Route path="contratos/regimento/novo" element={<RegimentoAssistentePage />} />
              <Route path="contratos/modelos/:id" element={<ContratoModeloPage />} />
              <Route path="contratos/modelos/:id/gerar" element={<ContratoGerarPage />} />
              <Route path="contratos/documentos/:id/imprimir" element={<ContratoImpressaoPage />} />
              <Route path="trilha" element={<TrilhaPage />} />
            </Route>
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  );
}
