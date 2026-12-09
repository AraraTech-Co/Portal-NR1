import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  createInviteLink,
  deactivateInviteLink,
  decideJoinRequest,
  fetchInviteLinks,
  fetchJoinRequests,
  type AssignableRoles,
  type InviteLink,
  type JoinRequest,
} from "@/api/invites";
import { ApiError } from "@/api/client";
import { useAuth } from "@/auth/AuthContext";
import { AjudaSolta, ComAjuda, RotuloDoCampo } from "@/components/Ajuda";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { canalPath, canalUrl } from "@/lib/canal";
import { parteAberta, partesDaConta, ROTULO_DA_PARTE, type Parte } from "@/lib/partes-da-conta";
import { avisoDoPapel, formatDay, ORG_ROLE_LABEL } from "@/lib/labels";
import "@/components/data-table.css";
import "@/components/form.css";
import "./conta.css";
import { LoadingState } from "@/components/LoadingState";
import { ConsultaAcessos, FiscaisComAcesso } from "./ConsultaAcessos";
import { ImportPeople } from "./ImportPeople";
import { CadastrarUmaPessoa } from "./CadastrarUmaPessoa";
import { EthicsCommitteeSection } from "./EthicsCommitteeSection";
import { PessoasEAcessos } from "./PessoasEAcessos";
import { FeriadosDoPrazo } from "./FeriadosDoPrazo";

/** Hoje no fuso de Brasília, em AAAA-MM-DD. */
function todayIso(): string {
  return new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
}

/** O fiscal entra por 30 dias se ninguém disser outra data. [S7-A] */
function defaultFiscalUntil(): string {
  return new Date(Date.now() - 3 * 3_600_000 + 30 * 86_400_000).toISOString().slice(0, 10);
}

function inviteUrl(path: string): string {
  return `${window.location.origin}${path}`;
}

function menorPapelNaEmpresa(papeis: string[]): string {
  if (papeis.includes("COLABORADOR")) return "COLABORADOR";
  return papeis[0] ?? "COLABORADOR";
}

export function AccountPage() {
  /*
    As contas acessíveis vêm da sessão, não de uma busca desta tela: a troca
    também acontece pelo rodapé do menu, e as duas precisam concordar.
    [S1-K]
  */
  const { user, accounts, switchAccount } = useAuth();
  /** Muda depois de cadastrar uma pessoa, para a lista de pessoas recarregar. */
  const [versaoDasPessoas, setVersaoDasPessoas] = useState(0);
  const [links, setLinks] = useState<InviteLink[]>([]);
  const [requests, setRequests] = useState<JoinRequest[]>([]);
  const [assignable, setAssignable] = useState<AssignableRoles>({
    org_roles: ["COLABORADOR"],
  });
  const [parametros, setParametros] = useSearchParams();
  const [canManage, setCanManage] = useState(false);
  const [canDecide, setCanDecide] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [switching, setSwitching] = useState<string | null>(null);

  const [label, setLabel] = useState("");
  const [maxUses, setMaxUses] = useState("");
  const [roleMode, setRoleMode] = useState<"ON_APPROVE" | "FIXED">("ON_APPROVE");
  /** Último dia em que o link funciona. [S1-L] */
  const [expiresAt, setExpiresAt] = useState("");
  const [fixedOrgRole, setFixedOrgRole] = useState("COLABORADOR");
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [canalCopiado, setCanalCopiado] = useState(false);

  /**
   * A recusa de cada pedido, na linha dele. Ia para o aviso do topo da
   * página, fora da vista de quem estava na lista de pedidos. [B3-1-A]
   */
  const [recusaDoPedido, setRecusaDoPedido] = useState<
    Record<string, { message: string; code: string | null }>
  >({});
  const [decideRoles, setDecideRoles] = useState<
    Record<
      string,
      {
        org_role: string;
        /** Definidos por quem aprova, não por quem se cadastrou. [S1-M] */
        registration?: string;
        is_external?: boolean;
        access_until?: string;
        /** Só para o pedido antigo, que chegou sem eles. */
        tax_id?: string;
        birth_date?: string;
      }
    >
  >({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    let manageOk = false;
    let decideOk = false;
    try {
      const data = await fetchInviteLinks();
      setLinks(data.links);
      setAssignable(data.assignable);
      manageOk = true;
      /*
        O formulário pegava o primeiro papel da lista, que para o master é
        OWNER: quem ajustasse só o papel na empresa entregava acesso total da
        conta a todo mundo que usasse o link. O padrão é o menor. [B2-1-A]
      */
      setFixedOrgRole(menorPapelNaEmpresa(data.assignable.org_roles));
    } catch {
      setLinks([]);
    }
    try {
      const data = await fetchJoinRequests();
      setRequests(data.requests);
      setAssignable((prev) => data.assignable ?? prev);
      decideOk = true;
      const next: Record<string, { org_role: string }> = {};
      for (const r of data.requests) {
        next[r.id] = {
          org_role:
            r.suggested_org_role ?? menorPapelNaEmpresa(data.assignable.org_roles),
        };
      }
      setDecideRoles(next);
    } catch {
      setRequests([]);
    }
    setCanManage(manageOk);
    setCanDecide(decideOk);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    reload()
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Falha ao carregar");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reload, user?.account.id]);

  /*
    Um lugar só: o endereço mostrado e o endereço copiado têm de ser o mesmo,
    e é a empresa da sessão que abre o canal — não a conta, que está ali ao
    lado na mesma tela. [CB-63]
  */
  const canalDaEmpresa = user
    ? canalUrl(window.location.origin, user.organization.id)
    : "";

  async function onSwitch(accountId: string) {
    if (accountId === user?.account.id) return;
    setSwitching(accountId);
    try {
      await switchAccount(accountId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao trocar conta");
    } finally {
      setSwitching(null);
    }
  }

  async function onCreateLink(e: FormEvent) {
    e.preventDefault();
    setCreating(true);
    setFormError(null);
    try {
      const created = await createInviteLink({
        label: label.trim() || undefined,
        max_uses: maxUses ? Number(maxUses) : null,
        expires_at: expiresAt || null,
        role_mode: roleMode,
        org_role: roleMode === "FIXED" ? fixedOrgRole : undefined,
      });
      setLabel("");
      setMaxUses("");
      setRoleMode("ON_APPROVE");
      await navigator.clipboard.writeText(inviteUrl(created.link.path)).catch(() => {});
      setCopiedId(created.link.id);
      await reload();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Falha ao criar link");
    } finally {
      setCreating(false);
    }
  }

  async function onDeactivate(id: string) {
    setBusyId(id);
    try {
      await deactivateInviteLink(id);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao desativar");
    } finally {
      setBusyId(null);
    }
  }

  function limparRecusa(id: string) {
    setRecusaDoPedido((prev) => {
      if (!prev[id]) return prev;
      const { [id]: _, ...resto } = prev;
      return resto;
    });
  }

  async function onDecide(id: string, action: "approve" | "reject") {
    setBusyId(id);
    limparRecusa(id);
    try {
      const roles = decideRoles[id];
      await decideJoinRequest(id, {
        action,
        ...(action === "approve"
          ? {
              org_role: roles?.org_role,
              registration: roles?.is_external
                ? undefined
                : roles?.registration?.trim() || undefined,
              is_external: roles?.is_external ?? false,
              ...(roles?.tax_id?.trim() ? { tax_id: roles.tax_id.trim() } : {}),
              ...(roles?.birth_date ? { birth_date: roles.birth_date } : {}),
              ...(roles?.org_role === "FISCAL"
                ? { access_until: roles.access_until || defaultFiscalUntil() }
                : {}),
            }
          : {}),
      });
      await reload();
    } catch (err) {
      setRecusaDoPedido((prev) => ({
        ...prev,
        [id]: {
          message: err instanceof Error ? err.message : "Falha ao decidir",
          code: err instanceof ApiError ? err.code : null,
        },
      }));
    } finally {
      setBusyId(null);
    }
  }

  const partes = partesDaConta({ gerenciar: canManage, decidirPedidos: canDecide });
  const parte = parteAberta(partes, parametros.get("parte"));
  function abrirParte(p: Parte) {
    setParametros(p === partes[0] ? {} : { parte: p }, { replace: true });
  }

  return (
    <div>
      <PageHeader
        title="Conta e usuários"
        description="A sua sessão e, em partes, as pessoas e os acessos da empresa."
      />

      {user && (
        <section className="form-section">
          <h2>Sessão</h2>
          <div className="data-table-wrap">
            <table className="data-table">
              <tbody>
                <tr>
                  <th>Nome</th>
                  <td>{user.name}</td>
                </tr>
                <tr>
                  <th>Login</th>
                  <td>{user.login}</td>
                </tr>
                <tr>
                  <th>Papel</th>
                  <td>
                    {/* Papel em palavra, não em código. [B2-1-C] */}
                    <Chip>{ORG_ROLE_LABEL[user.role] ?? user.role}</Chip>
                    {user.is_master ? (
                      <span style={{ marginLeft: "0.4rem" }}>
                        <Chip tone="info">Alcança todas as contas</Chip>
                      </span>
                    ) : null}
                  </td>
                </tr>
                <tr>
                  <th>Organização</th>
                  <td>{user.organization.name}</td>
                </tr>
                <tr>
                  <th>Senha</th>
                  <td>
                    {/* Trocar a própria senha, sem depender de ninguém. [B2-1-G] */}
                    {/* Parecia texto comum. [B2-1-G] */}
                    <Link to="/trocar-senha" className="btn btn-secondary btn-compact">
                      Trocar minha senha
                    </Link>
                  </td>
                </tr>
                <tr>
                  <th aria-label="Conta ativa">
                    Conta ativa <AjudaSolta chave="conta.conta_ativa" rotulo="Conta ativa" />
                  </th>
                  <td>{user.account.name}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* A sessão fica à vista; o resto, em partes. [B2-1-I] */}
      <nav className="conta-partes" aria-label="Partes de Conta e usuários">
        {partes.map((p) => (
          <button
            key={p}
            type="button"
            className={`conta-parte${p === parte ? " is-ativa" : ""}`}
            aria-current={p === parte ? "page" : undefined}
            onClick={() => abrirParte(p)}
          >
            {ROTULO_DA_PARTE[p]}
            {p === "entrada" && requests.length > 0 && (
              <span className="conta-parte-conta">{requests.length}</span>
            )}
          </button>
        ))}
      </nav>

      {parte === "canal" && user && (
        <section className="form-section">
          <h2>Canal de denúncia</h2>
          <p className="muted">
            {/*
              O canal existia e o endereço não aparecia em tela nenhuma: o
              identificador da empresa é um código de 36 caracteres, e a
              empresa tinha de pedir o link ao suporte para divulgá-lo.
              [CB-63]
            */}
            Este é o endereço do canal de {user.organization.name}. Ele abre
            sem login: quem denuncia não precisa ter conta no portal, e o
            relato anônimo não guarda quem escreveu. Divulgue onde a sua gente
            vê — quadro de avisos, contracheque, intranet, contrato de
            terceiro.
          </p>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "0.75rem",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "0.7rem 0.8rem",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              background: "var(--muted)",
            }}
          >
            <code style={{ wordBreak: "break-all", fontSize: "0.85rem" }}>
              {canalDaEmpresa}
            </code>
            <div className="form-actions">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(canalDaEmpresa)
                    .then(() => setCanalCopiado(true));
                }}
              >
                {canalCopiado ? "Copiado" : "Copiar"}
              </Button>
              <Link
                to={canalPath(user.organization.id)}
                target="_blank"
                rel="noreferrer"
              >
                Abrir o canal
              </Link>
            </div>
          </div>
        </section>
      )}

      {loading && <LoadingState />}
      {!loading && error && (
        <p className="page-error" role="alert">
          {error}
        </p>
      )}

      {parte === "contas" && !loading && accounts.length > 0 && (
        <section className="form-section">
          <h2>Contas acessíveis</h2>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Conta</th>
                  <th>Organização</th>
                  <th>Papel</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => {
                  const active = a.id === user?.account.id;
                  return (
                    <tr key={a.id}>
                      <td>
                        <strong>{a.name}</strong>
                      </td>
                      <td>{a.organization.name}</td>
                      <td className="muted">
                        {a.via_master
                          ? "Por ser master da empresa"
                          : (ORG_ROLE_LABEL[a.org_role ?? ""] ?? a.org_role ?? "—")}
                      </td>
                      <td>
                        {active ? (
                          <Chip tone="success">Ativa</Chip>
                        ) : (
                          <Button
                            type="button"
                            disabled={switching === a.id}
                            onClick={() => onSwitch(a.id)}
                          >
                            {switching === a.id ? "Trocando…" : "Usar"}
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {parte === "entrada" && canDecide && (
        <section className="form-section">
          <h2>Pedidos de entrada</h2>
          {requests.length === 0 ? (
            <EmptyState
              title="Nenhum pedido pendente"
              description="Quando alguém usar um link de convite, o pedido aparece aqui."
            />
          ) : (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Pessoa</th>
                    <th>Cadastro</th>
                    <th>Conta</th>
                    <th>Papéis</th>
                    <th>Pedido</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {requests.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.name}</strong>
                        <div className="muted">{r.email ?? "sem e-mail"}</div>
                      </td>
                      {/* A pessoa não escolhe mais estes dois; quem aprova
                          define. [S1-M] [S1-Q] */}
                      <td>
                        <ComAjuda chave="conta.pedido_externo">
                          {(aj) => (
                            <label
                              className="form-field"
                              style={{ flexDirection: "row", alignItems: "center", gap: "0.4rem" }}
                            >
                              <input
                                {...aj.campo}
                                type="checkbox"
                                checked={decideRoles[r.id]?.is_external ?? false}
                                onChange={(e) =>
                                  setDecideRoles((prev) => ({
                                    ...prev,
                                    [r.id]: {
                                      ...prev[r.id],
                                      org_role: prev[r.id]?.org_role ?? "COLABORADOR",
                                      is_external: e.target.checked,
                                    },
                                  }))
                                }
                              />
                              <RotuloDoCampo ajuda={aj}>Externo</RotuloDoCampo>
                            </label>
                          )}
                        </ComAjuda>
                        {/* Matrícula e CPF não têm rótulo visível: o i fica ao lado de cada um. */}
                        {!decideRoles[r.id]?.is_external && (
                          <span className="pedido-com-ajuda">
                            <input
                              value={decideRoles[r.id]?.registration ?? ""}
                              placeholder="Matrícula (obrigatória)"
                              aria-label={`Matrícula de ${r.name}`}
                              aria-invalid={
                                recusaDoPedido[r.id]?.code === "REGISTRATION_TAKEN" || undefined
                              }
                              aria-describedby={
                                recusaDoPedido[r.id] ? `recusa-${r.id}` : undefined
                              }
                              onChange={(e) => {
                                limparRecusa(r.id);
                                setDecideRoles((prev) => ({
                                  ...prev,
                                  [r.id]: {
                                    ...prev[r.id],
                                    org_role: prev[r.id]?.org_role ?? "COLABORADOR",
                                    registration: e.target.value,
                                  },
                                }));
                              }}
                            />
                            <AjudaSolta chave="conta.pedido_matricula" rotulo="Matrícula" />
                          </span>
                        )}
                        {/*
                          Quem ganha ficha entra com matrícula, CPF e nascimento.
                          O CPF chega mascarado; o pedido antigo, sem os dois,
                          recebe-os aqui. (23/11/2026)
                        */}
                        {!decideRoles[r.id]?.is_external &&
                          decideRoles[r.id]?.org_role !== "FISCAL" && (
                            <div className="muted" style={{ marginTop: "0.3rem" }}>
                              <span className="pedido-com-ajuda">
                                {r.tax_id ? (
                                  <div>CPF {r.tax_id}</div>
                                ) : (
                                  <input
                                    value={decideRoles[r.id]?.tax_id ?? ""}
                                    placeholder="CPF (obrigatório)"
                                    inputMode="numeric"
                                    aria-label={`CPF de ${r.name}`}
                                    onChange={(e) => {
                                      limparRecusa(r.id);
                                      setDecideRoles((prev) => ({
                                        ...prev,
                                        [r.id]: {
                                          ...prev[r.id],
                                          org_role: prev[r.id]?.org_role ?? "COLABORADOR",
                                          tax_id: e.target.value,
                                        },
                                      }));
                                    }}
                                  />
                                )}
                                <AjudaSolta chave="conta.pedido_cpf" rotulo="CPF" />
                              </span>
                              {r.has_birth_date ? (
                                <div>Nascimento informado</div>
                              ) : (
                                <label className="form-field">
                                  Nascimento
                                  <input
                                    type="date"
                                    value={decideRoles[r.id]?.birth_date ?? ""}
                                    aria-label={`Data de nascimento de ${r.name}`}
                                    onChange={(e) => {
                                      limparRecusa(r.id);
                                      setDecideRoles((prev) => ({
                                        ...prev,
                                        [r.id]: {
                                          ...prev[r.id],
                                          org_role: prev[r.id]?.org_role ?? "COLABORADOR",
                                          birth_date: e.target.value,
                                        },
                                      }));
                                    }}
                                  />
                                </label>
                              )}
                            </div>
                          )}
                      </td>
                      <td>
                        {r.account_name}
                        {r.invite_label ? (
                          <div className="muted">{r.invite_label}</div>
                        ) : null}
                      </td>
                      <td>
                        {
                          /*
                            O papel fixo no link vira sugestão: quem aprova
                            pode revê-lo. Antes, o pedido chegava com o papel
                            travado — e o que o link disse valia mesmo que a
                            pessoa fosse outra coisa. [S1-P]
                          */
                          <div className="form-grid">
                            {r.role_mode === "FIXED" && (
                              <span className="form-hint">
                                O link sugeria{" "}
                                {ORG_ROLE_LABEL[r.suggested_org_role ?? ""] ??
                                  r.suggested_org_role}
                                .
                              </span>
                            )}
                            <ComAjuda chave="conta.pedido_papel">
                              {(aj) => (
                                <label className="form-field">
                                  <RotuloDoCampo ajuda={aj}>Papel</RotuloDoCampo>
                                  <select
                                    {...aj.campo}
                                    value={decideRoles[r.id]?.org_role ?? "COLABORADOR"}
                                    onChange={(e) =>
                                      setDecideRoles((prev) => ({
                                        ...prev,
                                        [r.id]: {
                                          ...prev[r.id],
                                          org_role: e.target.value,
                                        },
                                      }))
                                    }
                                  >
                                    {assignable.org_roles.map((role) => (
                                      <option key={role} value={role}>
                                        {ORG_ROLE_LABEL[role] ?? role}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                            </ComAjuda>
                            {avisoDoPapel(decideRoles[r.id]?.org_role) && (
                              <span className="form-hint is-warning" role="note">
                                {avisoDoPapel(decideRoles[r.id]?.org_role)}
                              </span>
                            )}
                            {decideRoles[r.id]?.org_role === "FISCAL" && (
                              <ComAjuda chave="conta.pedido_acesso_ate">
                                {(aj) => (
                                  <label className="form-field">
                                    <RotuloDoCampo ajuda={aj}>Acesso até</RotuloDoCampo>
                                    <input
                                      {...aj.campo}
                                      type="date"
                                      min={todayIso()}
                                      value={decideRoles[r.id]?.access_until || defaultFiscalUntil()}
                                      onChange={(e) =>
                                        setDecideRoles((prev) => ({
                                          ...prev,
                                          [r.id]: {
                                            ...prev[r.id],
                                            org_role: "FISCAL",
                                            access_until: e.target.value,
                                          },
                                        }))
                                      }
                                    />
                                  </label>
                                )}
                              </ComAjuda>
                            )}
                          </div>
                        }
                      </td>
                      <td className="muted">{formatDay(r.created_at)}</td>
                      <td>
                        <div className="form-actions">
                          <Button
                            type="button"
                            disabled={busyId === r.id}
                            onClick={() => onDecide(r.id, "approve")}
                          >
                            {busyId === r.id ? "Aceitando…" : "Aceitar"}
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={busyId === r.id}
                            onClick={() => onDecide(r.id, "reject")}
                          >
                            Recusar
                          </Button>
                        </div>
                        {recusaDoPedido[r.id] && (
                          <p
                            id={`recusa-${r.id}`}
                            className="form-error"
                            role="alert"
                            style={{ minWidth: "24ch", maxWidth: "32ch", marginTop: "0.4rem" }}
                          >
                            {recusaDoPedido[r.id].message}
                          </p>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {parte === "entrada" && canManage && (
        <section className="form-section">
          <h2>Links de convite</h2>
          <p className="muted">
            Gere um link público. Quem se cadastra fica pendente até aprovação.
            O link vale para a conta ativa ({user?.account.name}).
          </p>
          <form className="form-grid" onSubmit={onCreateLink}>
            <div className="form-grid cols-2">
              <ComAjuda chave="conta.link_rotulo">
                {(aj) => (
                  <label className="form-field">
                    <RotuloDoCampo ajuda={aj}>Rótulo (opcional)</RotuloDoCampo>
                    <input
                      {...aj.campo}
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      placeholder="Ex.: turma da manutenção"
                      disabled={creating}
                    />
                  </label>
                )}
              </ComAjuda>
              <ComAjuda chave="conta.link_usos">
                {(aj) => (
                  <label className="form-field">
                    <RotuloDoCampo ajuda={aj}>Usos máximos (opcional)</RotuloDoCampo>
                    <input
                      {...aj.campo}
                      type="number"
                      min={1}
                      value={maxUses}
                      onChange={(e) => setMaxUses(e.target.value)}
                      disabled={creating}
                    />
                    <span className="form-hint">Em branco, quantas vierem.</span>
                  </label>
                )}
              </ComAjuda>
            </div>
            <ComAjuda chave="conta.link_vale_ate">
              {(aj) => (
                <label className="form-field">
                  <RotuloDoCampo ajuda={aj}>Vale até (opcional)</RotuloDoCampo>
                  <input
                    {...aj.campo}
                    type="date"
                    min={todayIso()}
                    value={expiresAt}
                    onChange={(e) => setExpiresAt(e.target.value)}
                    disabled={creating}
                  />
                  {/*
                    O portal já recusava link vencido; só não havia como informar
                    a validade. [S1-L]
                  */}
                  <span className="form-hint">
                    Depois desse dia o link para de funcionar. Em branco, vale até
                    alguém desativar.
                  </span>
                </label>
              )}
            </ComAjuda>
            <ComAjuda chave="conta.link_papeis">
              {(aj) => (
                <label className="form-field">
                  <RotuloDoCampo ajuda={aj}>Papéis</RotuloDoCampo>
                  <select
                    {...aj.campo}
                    value={roleMode}
                    onChange={(e) =>
                      setRoleMode(e.target.value as "ON_APPROVE" | "FIXED")
                    }
                    disabled={creating}
                  >
                    <option value="ON_APPROVE">Definir na aprovação</option>
                    <option value="FIXED">Fixos no link</option>
                  </select>
                </label>
              )}
            </ComAjuda>
            {roleMode === "FIXED" && (
              /* Um papel só: o da empresa. [OB-3] [S1-C] */
              <div className="form-grid">
                <label className="form-field">
                  Papel na empresa
                  <select
                    value={fixedOrgRole}
                    onChange={(e) => setFixedOrgRole(e.target.value)}
                    disabled={creating}
                  >
                    {assignable.org_roles.map((role) => (
                      <option key={role} value={role}>
                        {ORG_ROLE_LABEL[role] ?? role}
                      </option>
                    ))}
                  </select>
                </label>
                {avisoDoPapel(fixedOrgRole) && (
                  <p className="form-hint is-warning" role="note">
                    {avisoDoPapel(fixedOrgRole)} Quem aprova vê este papel já escolhido e pode trocá-lo.
                  </p>
                )}
              </div>
            )}
            {formError && <p className="form-error">{formError}</p>}
            <div className="form-actions">
              <Button type="submit" disabled={creating}>
                {creating ? "Criando…" : "Criar link"}
              </Button>
            </div>
          </form>

          {links.length === 0 ? (
            <EmptyState
              title="Nenhum link"
              description="Crie um link para compartilhar o auto-cadastro."
            />
          ) : (
            <div className="data-table-wrap" style={{ marginTop: "1.25rem" }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Link</th>
                    <th>Papel</th>
                    <th aria-label="Usos">
                      Usos <AjudaSolta chave="conta.link_usos" rotulo="Usos" />
                    </th>
                    {/* Quem entrou por cada link, e até quando ele vale. [S5-I] */}
                    <th>Quem usou</th>
                    <th aria-label="Situação">
                      Situação <AjudaSolta chave="conta.link_situacao" rotulo="Situação" />
                    </th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {links.map((link) => (
                    <tr key={link.id}>
                      <td>
                        <strong>{link.label ?? "Sem rótulo"}</strong>
                        <div className="muted" style={{ wordBreak: "break-all" }}>
                          {inviteUrl(link.path)}
                        </div>
                      </td>
                      <td className="muted">
                        {link.role_mode === "FIXED"
                          ? (ORG_ROLE_LABEL[link.org_role ?? ""] ?? link.org_role)
                          : "Na aprovação"}
                      </td>
                      <td className="muted">
                        {link.used_count}
                        {link.max_uses != null ? ` / ${link.max_uses}` : ""}
                      </td>
                      <td className="muted">
                        {link.used_by.length === 0 ? (
                          "ninguém ainda"
                        ) : (
                          <ul style={{ margin: 0, paddingLeft: "1rem" }}>
                            {link.used_by.map((u, i) => (
                              <li key={`${link.id}-${i}`}>
                                {u.name}
                                {u.status === "PENDING" && " (esperando aprovação)"}
                                {u.status === "REJECTED" && " (recusado)"}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td>
                        {/* A situação vem do servidor: era calculada em dois lugares. */}
                        {link.situation === "off" ? (
                          <Chip>Desligado</Chip>
                        ) : link.situation === "exhausted" ? (
                          <Chip tone="neutral">Esgotado</Chip>
                        ) : link.situation === "expired" ? (
                          <Chip tone="neutral">Vencido</Chip>
                        ) : (
                          <Chip tone="success">Ativo</Chip>
                        )}
                        {link.expires_at && (
                          <div className="muted" style={{ fontSize: "0.78rem" }}>
                            vale até {formatDay(link.expires_at)}
                          </div>
                        )}
                        {copiedId === link.id ? (
                          <span className="muted"> · Copiado</span>
                        ) : null}
                      </td>
                      <td>
                        <div className="form-actions">
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => {
                              void navigator.clipboard
                                .writeText(inviteUrl(link.path))
                                .then(() => setCopiedId(link.id));
                            }}
                          >
                            Copiar
                          </Button>
                          {link.active ? (
                            <Button
                              type="button"
                              variant="ghost"
                              disabled={busyId === link.id}
                              onClick={() => onDeactivate(link.id)}
                            >
                              Desativar
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {parte === "pessoas" && canManage && <PessoasEAcessos key={versaoDasPessoas} />}
      {/* Uma pessoa sem planilha; a lista acima recarrega depois. */}
      {parte === "pessoas" && canManage && (
        <CadastrarUmaPessoa onCadastrada={() => setVersaoDasPessoas((v) => v + 1)} />
      )}
      {parte === "pessoas" && canManage && <ImportPeople />}
      {/* Quem é o comitê de ética é decisão de acesso. [CB-27] */}
      {parte === "canal" && canManage && <EthicsCommitteeSection />}
      {parte === "canal" && canManage && <FeriadosDoPrazo />}
      {parte === "fiscalizacao" && canManage && <FiscaisComAcesso />}
      {parte === "fiscalizacao" && canManage && <ConsultaAcessos />}
    </div>
  );
}
