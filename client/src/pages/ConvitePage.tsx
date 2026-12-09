import { FormEvent, useEffect, useId, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { acceptPublicInvite, fetchPublicInvite } from "@/api/invites";
import { Button } from "@/components/Button";
import { ComAjuda, RotuloDoCampo } from "@/components/Ajuda";
import "./login.css";
import "@/components/form.css";
import { LoadingState } from "@/components/LoadingState";

export function ConvitePage() {
  const { token = "" } = useParams();
  const [meta, setMeta] = useState<{
    account_name: string;
    organization_name: string;
    label: string | null;
  } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [cpf, setCpf] = useState("");
  const [nascimento, setNascimento] = useState("");
  const [password, setPassword] = useState("");
  const [confirma, setConfirma] = useState("");
  const [verSenha, setVerSenha] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  // O mínimo da senha descreve o campo junto com o texto do "i". [U3-4]
  const idDicaSenha = useId();

  useEffect(() => {
    let cancelled = false;
    fetchPublicInvite(token)
      .then((data) => {
        if (!cancelled) setMeta(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : "Convite inválido",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (password !== confirma) {
      setFormError("As duas senhas não estão iguais.");
      return;
    }
    if (password.length < 8) {
      setFormError("A senha precisa de pelo menos 8 caracteres.");
      return;
    }
    setSaving(true);
    try {
      /*
        Matrícula e vínculo saíram daqui: quem aprova é que define. Marcar-se
        externo mudava o próprio vínculo, e matrícula é número que o RH
        atribui. [S1-M] [S1-Q]
      */
      await acceptPublicInvite(token, { name, email, password, tax_id: cpf, birth_date: nascimento });
      setDone(true);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Falha ao enviar");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-panel">
        <p className="login-eyebrow label-cond">Arara · SST</p>
        <h1 className="login-brand">Convite</h1>

        {loadError && (
          <>
            <p className="login-error">{loadError}</p>
            <p className="muted">
              <Link to="/login">Ir para o login</Link>
            </p>
          </>
        )}

        {!loadError && !meta && <LoadingState label="Carregando convite…" />}

        {!loadError && meta && done && (
          <>
            <p className="login-lead">
              Pedido enviado para <strong>{meta.account_name}</strong>. Aguarde
              a aprovação de um gestor para entrar.
            </p>
            <p className="muted">
              <Link to="/login">Ir para o login</Link>
            </p>
          </>
        )}

        {!loadError && meta && !done && (
          <>
            <p className="login-lead muted">
              {meta.organization_name} · {meta.account_name}
              {meta.label ? ` · ${meta.label}` : ""}
            </p>
            <form className="login-form" onSubmit={onSubmit}>
              <label className="login-field">
                Nome
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  autoComplete="name"
                />
              </label>
              <ComAjuda chave="convite.email">
                {(aj) => (
                  <label className="login-field">
                    {/* O portal não envia nem confirma e-mail, e metade do chão
                        de fábrica não tem e-mail corporativo. [OB-1] */}
                    <RotuloDoCampo ajuda={aj}>
                      E-mail <span className="muted">(se tiver)</span>
                    </RotuloDoCampo>
                    <input
                      {...aj.campo}
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      autoComplete="email"
                    />
                  </label>
                )}
              </ComAjuda>
              <ComAjuda chave="convite.cpf">
                {(aj) => (
                  <label className="login-field">
                    <RotuloDoCampo ajuda={aj}>CPF</RotuloDoCampo>
                    <input
                      {...aj.campo}
                      value={cpf}
                      onChange={(e) => setCpf(e.target.value)}
                      required
                      inputMode="numeric"
                      placeholder="000.000.000-00"
                    />
                  </label>
                )}
              </ComAjuda>
              <label className="login-field">
                Data de nascimento
                <input
                  type="date"
                  value={nascimento}
                  onChange={(e) => setNascimento(e.target.value)}
                  required
                  autoComplete="bday"
                />
              </label>
              <ComAjuda chave="convite.senha">
                {(aj) => (
                  <label className="login-field">
                    <RotuloDoCampo ajuda={aj}>Senha</RotuloDoCampo>
                    <input
                      {...aj.campo}
                      aria-describedby={`${aj.campo["aria-describedby"]} ${idDicaSenha}`}
                      type={verSenha ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      minLength={8}
                      autoComplete="new-password"
                    />
                    {/*
                      O mínimo de 8 só aparecia ao tentar enviar, e não havia
                      como ver o que foi digitado nem confirmar. [S1-N]
                    */}
                    <span className="login-hint" id={idDicaSenha}>
                      Pelo menos 8 caracteres.
                    </span>
                  </label>
                )}
              </ComAjuda>
              <label className="login-field">
                Repita a senha
                <input
                  type={verSenha ? "text" : "password"}
                  value={confirma}
                  onChange={(e) => setConfirma(e.target.value)}
                  required
                  minLength={8}
                  autoComplete="new-password"
                />
                {confirma && confirma !== password && (
                  <span className="login-hint">As duas não estão iguais.</span>
                )}
              </label>
              <label className="login-check">
                <input
                  type="checkbox"
                  checked={verSenha}
                  onChange={(e) => setVerSenha(e.target.checked)}
                />
                Mostrar a senha
              </label>
              {formError && <p className="login-error">{formError}</p>}
              <Button
                type="submit"
                disabled={saving || !password || password !== confirma}
              >
                {saving ? "Enviando…" : "Pedir acesso"}
              </Button>
            </form>
          </>
        )}
      </div>
      <div className="login-aside" aria-hidden>
        <div className="login-aside-mark" />
      </div>
    </div>
  );
}
