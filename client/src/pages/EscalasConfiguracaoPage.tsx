import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  atualizarPadraoDeEscala,
  criarPadraoDeEscala,
  criarPadroesIniciais,
  fetchPadroesDeEscala,
  fetchRegrasDaEscala,
  gravarRegrasDaEscala,
  type CorpoDoPadrao,
  type PadraoDeEscala,
  type RegrasDaEscala,
} from "@/api/ferramenta-escala";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import { AVISO_DAS_REGRAS, AVISO_DE_APOIO, DIAS_DA_SEMANA, descricaoDoPadrao, horas } from "@/lib/escala";
import { useModuleAccess } from "@/lib/module-access";
import "@/components/data-table.css";
import "./escala.css";

/**
 * Padrões de escala e os limites dos alertas da empresa. Os limites nascem
 * vazios (alerta desligado) e ficam marcados A VALIDAR JURIDICAMENTE. [F2]
 */
export function EscalasConfiguracaoPage() {
  const { canWrite } = useModuleAccess("ferramenta_escala");
  const [padroes, setPadroes] = useState<PadraoDeEscala[] | null>(null);
  const [editando, setEditando] = useState<PadraoDeEscala | "novo" | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      setPadroes((await fetchPadroesDeEscala()).padroes);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao carregar os padrões.");
    }
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function iniciais() {
    setErro(null);
    try {
      await criarPadroesIniciais();
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível criar os padrões.");
    }
  }

  return (
    <div className="escala-pagina">
      <PageHeader title="Padrões e regras da escala" description="Os formatos de escala da empresa e os limites dos alertas." />
      <p className="escala-aviso">{AVISO_DE_APOIO}</p>
      <div className="form-actions">
        <Link className="btn btn-secondary" to="/escalas">
          Voltar às escalas
        </Link>
      </div>
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}

      <section className="form-section">
        <h2>Padrões</h2>
        <p className="muted">Mudar um padrão não muda as escalas já geradas: cada escala guarda o padrão que usou.</p>
        {!padroes && <LoadingState label="Carregando…" />}
        {padroes && padroes.length === 0 && (
          <p>
            Nenhum padrão ainda.{" "}
            {canWrite && (
              <Button type="button" onClick={iniciais}>
                Criar os padrões iniciais (5x2, 6x1, 12x36, 4x2)
              </Button>
            )}
          </p>
        )}
        {padroes && padroes.length > 0 && (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Formato</th>
                  <th>Horas por dia</th>
                  <th>Situação</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {padroes.map((p) => (
                  <tr key={p.id}>
                    <td>{p.nome}</td>
                    <td>{descricaoDoPadrao(p)}</td>
                    <td>{p.minutos_por_dia ? horas(p.minutos_por_dia) : "—"}</td>
                    <td>{p.ativo ? <Chip tone="success">Ativo</Chip> : <Chip>Desativado</Chip>}</td>
                    <td>
                      {canWrite && (
                        <Button type="button" variant="secondary" onClick={() => setEditando(p)}>
                          Editar
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canWrite && padroes && padroes.length > 0 && !editando && (
          <div className="form-actions">
            <Button type="button" onClick={() => setEditando("novo")}>
              Novo padrão
            </Button>
          </div>
        )}
        {editando && (
          <EditorDePadrao
            key={editando === "novo" ? "novo" : editando.id}
            atual={editando === "novo" ? null : editando}
            aoFechar={() => setEditando(null)}
            aoSalvar={async () => {
              setEditando(null);
              await carregar();
            }}
          />
        )}
      </section>

      <Regras podeGravar={canWrite} />
    </div>
  );
}

function EditorDePadrao(props: { atual: PadraoDeEscala | null; aoFechar: () => void; aoSalvar: () => Promise<void> }) {
  const a = props.atual;
  const [nome, setNome] = useState(a?.nome ?? "");
  const [tipo, setTipo] = useState<"WEEKLY" | "CYCLE">(a?.tipo ?? "WEEKLY");
  const [dias, setDias] = useState<number[]>(a?.dias_da_semana.length ? a.dias_da_semana : [1, 2, 3, 4, 5]);
  const [ciclo, setCiclo] = useState(a?.ciclo ?? "TTTTTTF");
  const [minutos, setMinutos] = useState(a?.minutos_por_dia ? String(a.minutos_por_dia) : "");
  const [observacao, setObservacao] = useState(a?.observacao ?? "");
  const [ativo, setAtivo] = useState(a?.ativo ?? true);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    setSalvando(true);
    setErro(null);
    const corpo: CorpoDoPadrao = {
      nome,
      tipo,
      ...(tipo === "WEEKLY" ? { dias_da_semana: dias, ciclo: null } : { ciclo: ciclo.toUpperCase(), dias_da_semana: [] }),
      minutos_por_dia: minutos === "" ? null : Number(minutos),
      observacao: observacao.trim() || null,
      ativo,
    };
    try {
      if (a) await atualizarPadraoDeEscala(a.id, corpo);
      else await criarPadraoDeEscala(corpo);
      await props.aoSalvar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível salvar.");
      setSalvando(false);
    }
  }

  return (
    <div className="escala-editor">
      <h3>{a ? `Editar ${a.nome}` : "Novo padrão"}</h3>
      <div className="escala-form">
        <label className="form-field">
          Nome
          <input type="text" maxLength={80} value={nome} onChange={(e) => setNome(e.target.value)} />
        </label>
        <label className="form-field">
          Formato
          <select value={tipo} onChange={(e) => setTipo(e.target.value as "WEEKLY" | "CYCLE")}>
            <option value="WEEKLY">Dias fixos da semana</option>
            <option value="CYCLE">Ciclo que se repete</option>
          </select>
        </label>
        <label className="form-field">
          Minutos por dia (opcional)
          <input type="number" min={1} max={1440} value={minutos} onChange={(e) => setMinutos(e.target.value)} placeholder="sem horas" />
        </label>
        <label className="escala-check">
          <input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} />
          Ativo
        </label>
      </div>
      {tipo === "WEEKLY" ? (
        <fieldset className="escala-dias">
          <legend>Dias de trabalho</legend>
          {DIAS_DA_SEMANA.map((rotulo, d) => (
            <label key={d} className="escala-check">
              <input
                type="checkbox"
                checked={dias.includes(d)}
                onChange={(e) => setDias(e.target.checked ? [...dias, d].sort() : dias.filter((x) => x !== d))}
              />
              {rotulo}
            </label>
          ))}
        </fieldset>
      ) : (
        <label className="form-field">
          Ciclo: T trabalha, F folga (de 2 a 28 posições)
          <input type="text" maxLength={28} value={ciclo} onChange={(e) => setCiclo(e.target.value)} placeholder="TTTTTTF" />
        </label>
      )}
      <label className="form-field">
        Observação (opcional)
        <input type="text" maxLength={500} value={observacao} onChange={(e) => setObservacao(e.target.value)} />
      </label>
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      <div className="form-actions">
        <Button type="button" onClick={salvar} disabled={salvando}>
          {salvando ? "Salvando…" : "Salvar padrão"}
        </Button>
        <Button type="button" variant="secondary" onClick={props.aoFechar} disabled={salvando}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}

function Regras({ podeGravar }: { podeGravar: boolean }) {
  const [regras, setRegras] = useState<RegrasDaEscala | null>(null);
  const [form, setForm] = useState({ dias: "", domingos: "", minutos: "" });
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  useEffect(() => {
    fetchRegrasDaEscala()
      .then((r) => {
        setRegras(r.regras);
        const t = (n: number | null) => (n === null ? "" : String(n));
        setForm({ dias: t(r.regras.max_dias_seguidos), domingos: t(r.regras.max_domingos_seguidos), minutos: t(r.regras.max_minutos_na_semana) });
      })
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar as regras."));
  }, []);

  async function salvar() {
    setErro(null);
    setOk(false);
    const n = (v: string) => (v === "" ? null : Number(v));
    try {
      const r = await gravarRegrasDaEscala({ max_dias_seguidos: n(form.dias), max_domingos_seguidos: n(form.domingos), max_minutos_na_semana: n(form.minutos) });
      setRegras(r.regras);
      setOk(true);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível salvar.");
    }
  }

  return (
    <section className="form-section">
      <h2>{regras?.nome ?? "Regras"}</h2>
      <p className="escala-aviso">{AVISO_DAS_REGRAS}</p>
      <p className="muted">Campo vazio desliga o alerta. Nenhum número vem preenchido: os limites são da empresa.</p>
      {!regras && !erro && <LoadingState label="Carregando…" />}
      {regras && (
        <div className="escala-form">
          <label className="form-field">
            Dias seguidos de trabalho, no máximo
            <input type="number" min={1} max={10000} value={form.dias} disabled={!podeGravar} onChange={(e) => setForm({ ...form, dias: e.target.value })} />
          </label>
          <label className="form-field">
            Domingos trabalhados seguidos, no máximo
            <input
              type="number"
              min={1}
              max={10000}
              value={form.domingos}
              disabled={!podeGravar}
              onChange={(e) => setForm({ ...form, domingos: e.target.value })}
            />
          </label>
          <label className="form-field">
            Minutos na semana, no máximo
            <input
              type="number"
              min={1}
              max={10000}
              value={form.minutos}
              disabled={!podeGravar}
              onChange={(e) => setForm({ ...form, minutos: e.target.value })}
            />
          </label>
        </div>
      )}
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      {ok && <p className="escala-ok">Regras salvas.</p>}
      {podeGravar && regras && (
        <div className="form-actions">
          <Button type="button" onClick={salvar}>
            Salvar regras
          </Button>
        </div>
      )}
    </section>
  );
}
