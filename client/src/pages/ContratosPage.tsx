import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  copiarModeloBase,
  criarModeloEmBranco,
  fetchDocumentos,
  fetchModelos,
  fetchModelosBase,
  type DocumentoNaLista,
  type ModeloBase,
  type ModeloNaLista,
} from "@/api/ferramenta-contrato";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { Dialog } from "@/components/Dialog";
import { EmptyState } from "@/components/EmptyState";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import { AVISO_DE_APOIO } from "@/lib/escala";
import { formatDay } from "@/lib/labels";
import { useModuleAccess } from "@/lib/module-access";
import "@/components/data-table.css";
import "./contrato.css";

const POR_PAGINA = 50;

/** O selo de todo modelo enquanto ninguém valida: a 3-1 não aprova. [F3] */
export function SeloJuridico({ situacao }: { situacao: "PENDING" | "APPROVED" }) {
  return situacao === "APPROVED" ? <Chip tone="success">Validado juridicamente</Chip> : <Chip tone="warning">Pendente de validação jurídica</Chip>;
}

/**
 * Contrato e regimento (ferramentas de RH, fase 3): os modelos da empresa e
 * os documentos gerados. Todo documento sai como rascunho, com marca d'água,
 * até alguém validar o modelo juridicamente. [F3]
 */
export function ContratosPage() {
  const [params, setParams] = useSearchParams();
  const aba = params.get("aba") === "documentos" ? "documentos" : "modelos";

  return (
    <div className="contrato-pagina">
      <PageHeader title="Contrato e regimento" description="Modelos da empresa e documentos gerados a partir da ficha." />
      <p className="contrato-aviso">
        {AVISO_DE_APOIO} Os modelos ainda não foram validados juridicamente: todo documento sai como rascunho, com marca d'água.
      </p>
      <div className="contrato-abas" role="tablist">
        <button type="button" role="tab" aria-selected={aba === "modelos"} onClick={() => setParams({})}>
          Modelos
        </button>
        <button type="button" role="tab" aria-selected={aba === "documentos"} onClick={() => setParams({ aba: "documentos" })}>
          Documentos gerados
        </button>
      </div>
      {aba === "modelos" ? <Modelos /> : <Documentos />}
    </div>
  );
}

function Modelos() {
  const { canWrite } = useModuleAccess("ferramenta_contrato");
  const [arquivados, setArquivados] = useState(false);
  const [modelos, setModelos] = useState<ModeloNaLista[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [novo, setNovo] = useState(false);

  useEffect(() => {
    setModelos(null);
    setErro(null);
    fetchModelos(arquivados)
      .then((r) => setModelos(r.modelos))
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar os modelos."));
  }, [arquivados]);

  return (
    <section className="form-section">
      <div className="form-actions">
        {canWrite && (
          <Button type="button" onClick={() => setNovo(true)}>
            Novo modelo
          </Button>
        )}
        <label className="form-check">
          <input type="checkbox" checked={arquivados} onChange={(e) => setArquivados(e.target.checked)} /> Mostrar arquivados
        </label>
      </div>
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      {!modelos && !erro && <LoadingState label="Carregando…" />}
      {modelos && modelos.length === 0 && (
        <EmptyState title="Nenhum modelo ainda" description="Copie um modelo-base de contrato e ajuste ao jeito da empresa." />
      )}
      {modelos && modelos.length > 0 && (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Modelo</th>
                <th>Versão</th>
                <th>Validação</th>
                <th>Atualizado em</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {modelos.map((m) => (
                <tr key={m.id}>
                  <td>
                    {m.nome} {m.arquivado_em && <Chip>Arquivado</Chip>}
                  </td>
                  <td>{m.versao}</td>
                  <td>
                    <SeloJuridico situacao={m.situacao_juridica} />
                  </td>
                  <td>{formatDay(m.atualizado_em)}</td>
                  <td>
                    <Link to={`/contratos/modelos/${encodeURIComponent(m.id)}`}>Abrir</Link>
                    {!m.arquivado_em && canWrite && (
                      <>
                        {" · "}
                        <Link to={`/contratos/modelos/${encodeURIComponent(m.id)}/gerar`}>Gerar documento</Link>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {novo && <NovoModelo onClose={() => setNovo(false)} />}
    </section>
  );
}

function NovoModelo({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [bases, setBases] = useState<ModeloBase[] | null>(null);
  const [base, setBase] = useState("");
  const [nome, setNome] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    fetchModelosBase()
      .then((r) => {
        setBases(r.modelos);
        setBase(r.modelos[0]?.chave ?? "");
      })
      .catch(() => setBases([]));
  }, []);

  async function criar(deBase: boolean) {
    setErro(null);
    setEnviando(true);
    try {
      const r = deBase ? await copiarModeloBase(base) : await criarModeloEmBranco(nome, `# ${nome || "Novo modelo"}\n\nEscreva aqui. Use {{nome}}, {{cpf}}, {{cargo}}...\n`);
      navigate(`/contratos/modelos/${encodeURIComponent(r.modelo.id)}`);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao criar o modelo.");
      setEnviando(false);
    }
  }

  return (
    <Dialog title="Novo modelo de contrato" description="Comece por um modelo-base, que você ajusta depois, ou por uma folha em branco." onClose={onClose}>
      <div className="form-section">
        <h3>Copiar um modelo-base</h3>
        {!bases && <LoadingState label="Carregando…" />}
        {bases && (
          <label className="form-field">
            Modelo-base (A VALIDAR JURIDICAMENTE)
            <select value={base} onChange={(e) => setBase(e.target.value)}>
              {bases.map((b) => (
                <option key={b.chave} value={b.chave}>
                  {b.nome} (versão {b.versao})
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="form-actions">
          <Button type="button" disabled={!base || enviando} onClick={() => criar(true)}>
            Copiar para a empresa
          </Button>
        </div>
      </div>
      <div className="form-section">
        <h3>Em branco</h3>
        <label className="form-field">
          Nome do modelo
          <input value={nome} maxLength={120} onChange={(e) => setNome(e.target.value)} />
        </label>
        <div className="form-actions">
          <Button type="button" variant="secondary" disabled={!nome.trim() || enviando} onClick={() => criar(false)}>
            Criar em branco
          </Button>
        </div>
      </div>
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
    </Dialog>
  );
}

function Documentos() {
  const [offset, setOffset] = useState(0);
  const [docs, setDocs] = useState<{ documentos: DocumentoNaLista[]; total: number } | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    setDocs(null);
    setErro(null);
    fetchDocumentos({ limit: POR_PAGINA, offset })
      .then(setDocs)
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar os documentos."));
  }, [offset]);

  return (
    <section className="form-section">
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      {!docs && !erro && <LoadingState label="Carregando…" />}
      {docs && docs.total === 0 && <EmptyState title="Nenhum documento gerado" description="Abra um modelo e escolha “Gerar documento”." />}
      {docs && docs.documentos.length > 0 && (
        <>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Pessoa</th>
                  <th>Modelo</th>
                  <th>Validação</th>
                  <th>Gerado em</th>
                  <th>Por</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {docs.documentos.map((d) => (
                  <tr key={d.id}>
                    <td>{d.pessoa.nome ?? "—"}</td>
                    <td>
                      {d.modelo.nome}, versão {d.modelo.versao}
                    </td>
                    <td>
                      <SeloJuridico situacao={d.situacao_juridica} />
                    </td>
                    <td>{formatDay(d.gerado_em)}</td>
                    <td>{d.gerado_por ?? "—"}</td>
                    <td>
                      <Link to={`/contratos/documentos/${encodeURIComponent(d.id)}/imprimir`}>Abrir e imprimir</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="form-actions">
            <Button type="button" variant="secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - POR_PAGINA))}>
              Anteriores
            </Button>
            <span>
              {offset + 1}–{offset + docs.documentos.length} de {docs.total}
            </span>
            <Button type="button" variant="secondary" disabled={offset + POR_PAGINA >= docs.total} onClick={() => setOffset(offset + POR_PAGINA)}>
              Seguintes
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
