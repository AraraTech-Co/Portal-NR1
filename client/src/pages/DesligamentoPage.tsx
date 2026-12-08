import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  abrirChecklist,
  apagarModeloDeChecklist,
  atualizarModeloDeChecklist,
  criarModeloDeChecklist,
  criarModeloInicial,
  fetchChecklistsAbertos,
  fetchModelosDeChecklist,
  type ChecklistAberto,
  type ItemDoModelo,
  type ModeloDeChecklist,
} from "@/api/ferramenta-desligamento";
import { fetchEmployees, type EmployeeRow } from "@/api/people";
import { ComAjuda, RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { EmptyState } from "@/components/EmptyState";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import { AprendaComoFazer } from "@/components/AprendaComoFazer";
import { useModuleAccess } from "@/lib/module-access";
import { dataBr } from "./custo-comum";
import "@/components/data-table.css";
import "./desligamento.css";

/**
 * Checklist de desligamento (ferramentas de RH, fase 1B): os checklists em
 * aberto e os modelos da empresa. O desligamento em si continua na ficha;
 * aqui só se acompanha o que vem depois dele. [F1B]
 */
export const AVISO_DE_APOIO = "Modelo de apoio. Revise com seu contador/advogado antes de usar.";
export const AVISO_A_VALIDAR = "Itens, prazos e fundamentação A VALIDAR JURIDICAMENTE.";

export function DesligamentoPage() {
  const [aba, setAba] = useState<"abertos" | "modelos">("abertos");
  const [modelos, setModelos] = useState<ModeloDeChecklist[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const recarregarModelos = useCallback(async () => {
    try {
      setModelos((await fetchModelosDeChecklist()).modelos);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao carregar os modelos.");
    }
  }, []);
  useEffect(() => {
    void recarregarModelos();
  }, [recarregarModelos]);

  return (
    <div className="deslig-pagina">
      <PageHeader title="Checklist de desligamento" description="O que fazer depois de registrar o desligamento, com quem fez e quando." />
      <AprendaComoFazer tela="desligamento" />
      <div className="form-actions" role="tablist">
        <Button type="button" variant={aba === "abertos" ? undefined : "secondary"} onClick={() => setAba("abertos")}>
          Em aberto
        </Button>
        <Button type="button" variant={aba === "modelos" ? undefined : "secondary"} onClick={() => setAba("modelos")}>
          Modelos
        </Button>
      </div>
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      {aba === "abertos" && <Abertos modelos={modelos} />}
      {aba === "modelos" && modelos && <Modelos modelos={modelos} aoMudar={recarregarModelos} />}
    </div>
  );
}

function Abertos({ modelos }: { modelos: ModeloDeChecklist[] | null }) {
  const [dados, setDados] = useState<{ hoje: string; checklists: ChecklistAberto[] } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    fetchChecklistsAbertos()
      .then(setDados)
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar."));
  }, []);

  return (
    <>
      <AbrirChecklist modelos={modelos} />
      <section className="form-section">
        <h2>Em aberto</h2>
        {erro && (
          <p className="form-error" role="alert">
            {erro}
          </p>
        )}
        {!dados && !erro && <LoadingState label="Carregando…" />}
        {dados && dados.checklists.length === 0 && (
          <EmptyState title="Nenhum checklist em aberto" description="Abra um checklist para quem já teve o desligamento registrado." />
        )}
        {dados && dados.checklists.length > 0 && (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Pessoa</th>
                  <th>Modelo</th>
                  <th>Desligamento</th>
                  <th>Feitos</th>
                  <th>Vencidos</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {dados.checklists.map((c) => (
                  <tr key={c.id}>
                    <td>{c.pessoa.nome}</td>
                    <td>{c.modelo}</td>
                    <td>
                      {dataBr(c.desligamento_contado)}
                      {c.desligamento_atual === null && (
                        <>
                          {" "}
                          <Chip tone="warning">desligamento revertido</Chip>
                        </>
                      )}
                      {c.desligamento_atual !== null && c.desligamento_atual !== c.desligamento_contado && (
                        <>
                          {" "}
                          <Chip tone="warning">data mudou</Chip>
                        </>
                      )}
                    </td>
                    <td>
                      {c.feitos} de {c.total}
                    </td>
                    <td>{c.vencidos > 0 ? <Chip tone="danger">{c.vencidos}</Chip> : "—"}</td>
                    <td>
                      <Link to={`/desligamento/${encodeURIComponent(c.id)}`}>Abrir</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

/** Abrir para quem já está desligado, com um modelo ativo. */
function AbrirChecklist({ modelos }: { modelos: ModeloDeChecklist[] | null }) {
  const { canWrite } = useModuleAccess("ferramenta_desligamento");
  const navigate = useNavigate();
  const [pessoas, setPessoas] = useState<EmployeeRow[]>([]);
  /* Vindo da ficha (?pessoa=), a pessoa já vem escolhida, se estiver na lista de desligados. [F1B] */
  const [busca] = useSearchParams();
  const daFicha = busca.get("pessoa") ?? "";
  const [pessoa, setPessoa] = useState("");
  const [modelo, setModelo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const ajudaPessoa = useAjuda("deslig.pessoa");
  const ajudaModelo = useAjuda("deslig.modelo");
  const ativos = (modelos ?? []).filter((m) => m.ativo);

  useEffect(() => {
    fetchEmployees(true)
      .then((lista) => {
        const desligadas = lista.filter((p) => p.dismissedAt);
        setPessoas(desligadas);
        if (daFicha && desligadas.some((p) => p.id === daFicha)) setPessoa(daFicha);
      })
      .catch(() => setPessoas([]));
  }, [daFicha]);
  useEffect(() => {
    if (!ativos.some((m) => m.id === modelo)) setModelo(ativos[0]?.id ?? "");
  }, [ativos, modelo]);

  if (!canWrite) return null;
  async function abrir() {
    setEnviando(true);
    setErro(null);
    try {
      const r = await abrirChecklist(pessoa, modelo);
      navigate(`/desligamento/${encodeURIComponent(r.checklist.id)}`);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível abrir.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section className="form-section">
      <h2>Abrir checklist</h2>
      <p className="muted">Só para quem já teve o desligamento registrado na ficha.</p>
      <div className="deslig-grid">
        <label className="form-field">
          <RotuloDoCampo ajuda={ajudaPessoa}>Pessoa desligada</RotuloDoCampo>
          <select value={pessoa} {...ajudaPessoa.campo} onChange={(e) => setPessoa(e.target.value)}>
            <option value="">— escolha —</option>
            {pessoas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.user.name} (desligado em {dataBr(p.dismissedAt!)})
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          <RotuloDoCampo ajuda={ajudaModelo}>Modelo</RotuloDoCampo>
          <select value={modelo} {...ajudaModelo.campo} onChange={(e) => setModelo(e.target.value)} disabled={ativos.length === 0}>
            {ativos.length === 0 && <option value="">— nenhum modelo ativo —</option>}
            {ativos.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nome}
              </option>
            ))}
          </select>
        </label>
      </div>
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      <div className="form-actions">
        <Button type="button" disabled={!pessoa || !modelo || enviando} onClick={() => void abrir()}>
          {enviando ? "Abrindo…" : "Abrir checklist"}
        </Button>
      </div>
    </section>
  );
}

const ITEM_NOVO: ItemDoModelo = { titulo: "", descricao: null, obrigatorio: true, prazo_dias: null, fundamentacao: null };

function Modelos({ modelos, aoMudar }: { modelos: ModeloDeChecklist[]; aoMudar: () => Promise<void> }) {
  const { canWrite } = useModuleAccess("ferramenta_desligamento");
  const [editando, setEditando] = useState<string | "novo" | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function inicial() {
    setErro(null);
    try {
      const r = await criarModeloInicial();
      await aoMudar();
      setEditando(r.modelo.id);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível criar.");
    }
  }

  return (
    <section className="form-section">
      <h2>Modelos</h2>
      <p className="custo-aviso deslig-aviso" role="note">
        {AVISO_A_VALIDAR} O portal não traz prazo nem base legal: a empresa preenche depois da validação.
      </p>
      {canWrite && (
        <div className="form-actions">
          <Button type="button" onClick={() => setEditando("novo")}>
            Novo modelo
          </Button>
          <Button type="button" variant="secondary" onClick={() => void inicial()}>
            Criar modelo inicial
          </Button>
        </div>
      )}
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      {editando === "novo" && (
        <EditorDeModelo
          inicial={{ nome: "", ativo: true, itens: [{ ...ITEM_NOVO }] }}
          aoSalvar={async (m) => {
            await criarModeloDeChecklist(m);
            await aoMudar();
            setEditando(null);
          }}
          aoFechar={() => setEditando(null)}
        />
      )}
      {modelos.length === 0 && editando !== "novo" && (
        <EmptyState title="Nenhum modelo" description="Crie o modelo inicial, com oito itens de exemplo para ajustar, ou comece um do zero." />
      )}
      {modelos.map((m) => (
        <div key={m.id} className="deslig-modelo">
          <div className="deslig-modelo-cabeca">
            <strong>{m.nome}</strong> {!m.ativo && <Chip>desativado</Chip>} <span className="muted">{m.itens.length} itens</span>
            {canWrite && editando !== m.id && (
              <Button type="button" variant="secondary" onClick={() => setEditando(m.id)}>
                Editar
              </Button>
            )}
          </div>
          {editando === m.id && (
            <EditorDeModelo
              inicial={m}
              aoSalvar={async (novo) => {
                await atualizarModeloDeChecklist(m.id, novo);
                await aoMudar();
                setEditando(null);
              }}
              aoApagar={async () => {
                await apagarModeloDeChecklist(m.id);
                await aoMudar();
                setEditando(null);
              }}
              aoFechar={() => setEditando(null)}
            />
          )}
        </div>
      ))}
    </section>
  );
}

type Rascunho = { nome: string; ativo: boolean; itens: ItemDoModelo[] };

function EditorDeModelo({
  inicial,
  aoSalvar,
  aoApagar,
  aoFechar,
}: {
  inicial: Rascunho;
  aoSalvar: (m: Rascunho) => Promise<void>;
  aoApagar?: () => Promise<void>;
  aoFechar: () => void;
}) {
  const [r, setR] = useState<Rascunho>(() => ({ nome: inicial.nome, ativo: inicial.ativo, itens: inicial.itens.map((i) => ({ ...i })) }));
  const [prazos, setPrazos] = useState<string[]>(() => inicial.itens.map((i) => (i.prazo_dias === null ? "" : String(i.prazo_dias))));
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const ajudaAtivo = useAjuda("deslig.modelo_ativo");

  const mudarItem = (n: number, parte: Partial<ItemDoModelo>) =>
    setR((x) => ({ ...x, itens: x.itens.map((i, k) => (k === n ? { ...i, ...parte } : i)) }));
  const mover = (n: number, d: -1 | 1) => {
    const troca = <T,>(lista: T[]) => {
      const l = [...lista];
      [l[n], l[n + d]] = [l[n + d], l[n]];
      return l;
    };
    setR((x) => ({ ...x, itens: troca(x.itens) }));
    setPrazos(troca);
  };
  const remover = (n: number) => {
    setR((x) => ({ ...x, itens: x.itens.filter((_, k) => k !== n) }));
    setPrazos((p) => p.filter((_, k) => k !== n));
  };
  const acrescentar = () => {
    setR((x) => ({ ...x, itens: [...x.itens, { ...ITEM_NOVO }] }));
    setPrazos((p) => [...p, ""]);
  };

  async function salvar() {
    setErro(null);
    const itens: ItemDoModelo[] = [];
    for (let n = 0; n < r.itens.length; n++) {
      const t = prazos[n].trim();
      if (t !== "" && !/^\d+$/.test(t)) {
        setErro(`Prazo do item ${n + 1}: dias inteiros, ou vazio.`);
        return;
      }
      const i = r.itens[n];
      itens.push({
        ...i,
        descricao: i.descricao?.trim() ? i.descricao : null,
        fundamentacao: i.fundamentacao?.trim() ? i.fundamentacao : null,
        prazo_dias: t === "" ? null : Number(t),
      });
    }
    setSalvando(true);
    try {
      await aoSalvar({ ...r, itens });
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível salvar.");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="deslig-editor">
      <div className="deslig-grid">
        <label className="form-field">
          Nome do modelo
          <input value={r.nome} maxLength={120} onChange={(e) => setR((x) => ({ ...x, nome: e.target.value }))} />
        </label>
        <label className="form-field deslig-marcar">
          <input type="checkbox" {...ajudaAtivo.campo} checked={r.ativo} onChange={(e) => setR((x) => ({ ...x, ativo: e.target.checked }))} />
          <RotuloDoCampo ajuda={ajudaAtivo}>Ativo (aparece para abrir checklist)</RotuloDoCampo>
        </label>
      </div>
      <ol className="deslig-itens-editor">
        {r.itens.map((i, n) => (
          <li key={n} className="deslig-item-editor">
            <div className="deslig-grid">
              <label className="form-field">
                Título
                <input value={i.titulo} maxLength={200} onChange={(e) => mudarItem(n, { titulo: e.target.value })} />
              </label>
              <ComAjuda chave="deslig.item_prazo">
                {(a) => (
                  <label className="form-field">
                    <RotuloDoCampo ajuda={a}>Prazo em dias corridos depois do desligamento</RotuloDoCampo>
                    <input
                      {...a.campo}
                      inputMode="numeric"
                      placeholder="sem prazo"
                      value={prazos[n]}
                      onChange={(e) => setPrazos((p) => p.map((x, k) => (k === n ? e.target.value : x)))}
                    />
                  </label>
                )}
              </ComAjuda>
              <ComAjuda chave="deslig.item_obrigatorio">
                {(a) => (
                  <label className="form-field deslig-marcar">
                    <input type="checkbox" {...a.campo} checked={i.obrigatorio} onChange={(e) => mudarItem(n, { obrigatorio: e.target.checked })} />
                    <RotuloDoCampo ajuda={a}>Obrigatório para concluir</RotuloDoCampo>
                  </label>
                )}
              </ComAjuda>
            </div>
            <label className="form-field">
              Descrição
              <textarea rows={2} maxLength={2000} value={i.descricao ?? ""} onChange={(e) => mudarItem(n, { descricao: e.target.value })} />
            </label>
            <ComAjuda chave="deslig.item_fundamentacao">
              {(a) => (
                <label className="form-field">
                  <RotuloDoCampo ajuda={a}>Fundamentação (A VALIDAR JURIDICAMENTE)</RotuloDoCampo>
                  <textarea {...a.campo} rows={2} maxLength={2000} value={i.fundamentacao ?? ""} onChange={(e) => mudarItem(n, { fundamentacao: e.target.value })} />
                </label>
              )}
            </ComAjuda>
            <div className="form-actions">
              <Button type="button" variant="secondary" disabled={n === 0} onClick={() => mover(n, -1)}>
                Subir
              </Button>
              <Button type="button" variant="secondary" disabled={n === r.itens.length - 1} onClick={() => mover(n, 1)}>
                Descer
              </Button>
              <Button type="button" variant="secondary" disabled={r.itens.length === 1} onClick={() => remover(n)}>
                Remover item
              </Button>
            </div>
          </li>
        ))}
      </ol>
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      <div className="form-actions">
        <Button type="button" variant="secondary" disabled={r.itens.length >= 50} onClick={acrescentar}>
          Adicionar item
        </Button>
        <Button type="button" disabled={salvando} onClick={() => void salvar()}>
          {salvando ? "Salvando…" : "Salvar modelo"}
        </Button>
        {aoApagar && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              if (window.confirm("Apagar este modelo? Os checklists já abertos com ele não mudam.")) void aoApagar().catch((e) => setErro(e instanceof Error ? e.message : "Não foi possível apagar."));
            }}
          >
            Apagar modelo
          </Button>
        )}
        <Button type="button" variant="secondary" onClick={aoFechar}>
          Fechar
        </Button>
      </div>
    </div>
  );
}
