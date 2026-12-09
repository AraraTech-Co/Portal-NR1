import { useAuth } from "@/auth/AuthContext";
import { AjudaSolta } from "@/components/Ajuda";
import { Chip } from "@/components/Chip";
import { PageHeader } from "@/components/PageHeader";
import { PERMISSION_LABEL } from "@/lib/labels";
import { OrganizationForm } from "./OrganizationForm";
import { ModulosContratados } from "./ModulosContratados";
import "@/components/data-table.css";
import "./organization.css";

export function SettingsPage() {
  const { user } = useAuth();

  return (
    <div>
      <PageHeader
        title="Configurações"
        description="Dados da empresa, responsável pelo PGR e contexto da sessão."
      />

      <OrganizationForm />
      {user?.is_master && <ModulosContratados />}
      {user && (
        <section className="form-section">
          <h2>Contexto</h2>
          <div className="data-table-wrap">
            <table className="data-table">
              <tbody>
                <tr>
                  <th>Organização</th>
                  <td>{user.organization.name}</td>
                </tr>
                <tr>
                  <th>Conta</th>
                  <td>{user.account.name}</td>
                </tr>
                <tr>
                  <th aria-label="Permissão">
                    Permissão <AjudaSolta chave="empresa.permissao" rotulo="Permissão" />
                  </th>
                  <td>
                    <Chip>
                      {PERMISSION_LABEL[user.permission] ?? user.permission}
                    </Chip>
                  </td>
                </tr>
                <tr>
                  <th>Troca de senha</th>
                  <td>
                    {user.must_change_password ? (
                      <Chip tone="warning">Obrigatória</Chip>
                    ) : (
                      <Chip tone="success">Em dia</Chip>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ marginTop: "1rem" }}>
            Cadastros avançados de metodologias entram depois.
          </p>
        </section>
      )}
    </div>
  );
}
