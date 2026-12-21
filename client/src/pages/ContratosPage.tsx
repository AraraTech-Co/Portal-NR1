import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  copiarModeloBase,
  criarModeloEmBranco,
  fetchDocumentos,
  fetchModelos,
  fetchModelosBase,
  ROTULO_DO_TIPO,
  type DocumentoNaLista,
  type ModeloBase,
  type ModeloNaLista,
  type TipoDeModelo,
} from "@/api/ferramenta-contrato";
import { RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { Dialog } from "@/components/Dialog";
import { EmptyState } from "@/components/EmptyState";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import { AprendaComoFazer } from "@/components/AprendaComoFazer";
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

/** O filtro de tipo das duas abas: vazio = os dois. [R5] */
function FiltroDeTipo({ valor, onChange }: { valor: TipoDeModelo | ""; onChange: (v: TipoDeModelo | "") => void }) {
  return (
    <label className="form-field">
      Tipo
      <select value={valor} onChange={(e) => onChange(e.target.value as TipoDeModelo | "")}>
        <option value="">Todos</option>
        <option value="CONTRACT">{ROTULO_DO_TIPO.CONTRACT}</option>
        <option value="INTERNAL_RULES">{ROTULO_DO_TIPO.INTERNAL_RULES}</option>
      </select>
    </label>
  );
}

/** Para quem o documento foi gerado: a pessoa, a filial ou a empresa inteira. [R5] */
export const paraQuem = (d: DocumentoNaLista) => d.pessoa.nome ?? d.filial?.nome ?? (d.tipo === "INTERNAL_RULES" ? "Empresa inteira" : "—");

/**
 * Contrato e regimento (ferramentas de RH, fase 3): os modelos da empresa e
 * os documentos gerados. Todo documento sai como rascunho, com marca d'água,
 * até alguém validar o modelo juridicamente. Cada modelo abre o fluxo do seu
 * tipo: pessoa no contrato, filial ou empresa no regimento. [F3] [R5] [N3]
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
      <AprendaComoFazer tela="contratos" />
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
  const [tipo, setTipo] = useState<TipoDeModelo | "">("");
  const [modelos, setModelos] = useState<ModeloNaLista[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [novo, setNovo] = useState(false);

  useEffect(() => {
    setModelos(null);
    setErro(null);
    fetchModelos({ arquivados, tipo: tipo || undefined })
      .then((r) => setModelos(r.modelos))
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar os modelos."));
  }, [arquivados, tipo]);

  return (
    <section className="form-section">
      <div className="form-actions">
        {canWrite && (
          <Button type="button" onClick={() => setNovo(true)}>
            Novo modelo
          </Button>
        )}
        <FiltroDeTipo valor={tipo} onChange={setTipo} />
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
        <EmptyState title="Nenhum modelo ainda" description="Copie um modelo-base de contrato ou monte o regimento pelo assistente." />
      )}
      {modelos && modelos.length > 0 && (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Modelo</th>
                <th>Tipo</th>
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
                  <td>{ROTULO_DO_TIPO[m.tipo]}</td>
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
  const ajudaBase = useAjuda("contrato.modelo_base");

  useEffect(() => {
    fetchModelosBase()
      .then((r) => {
        const contratos = r.modelos.filter((b) => b.tipo === "CONTRACT");
        setBases(contratos);
        setBase(contratos[0]?.chave ?? "");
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
    <Dialog title="Novo modelo" description="Contrato a partir de um modelo-base ou em branco; regimento pelo assistente por seções." onClose={onClose}>
      <div className="form-section">
        <h3>Regimento interno</h3>
        <p>Escolha as seções (jornada, ponto, conduta, equipamentos, canal de denúncia, advertências) e ajuste o texto de cada uma.</p>
        <div className="form-actions">
          <Link className="btn btn-primary" to="/contratos/regimento/novo">
            Abrir o assistente
          </Link>
        </div>
      </div>
      <div className="form-section">
        <h3>Contrato: copiar um modelo-base</h3>
        {!bases && <LoadingState label="Carregando…" />}
        {bases && (
          <label className="form-field">
            <RotuloDoCampo ajuda={ajudaBase}>Modelo-base (A VALIDAR JURIDICAMENTE)</RotuloDoCampo>
            <select value={base} {...ajudaBase.campo} onChange={(e) => setBase(e.target.value)}>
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
        <h3>Contrato em branco</h3>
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
  const [tipo, setTipo] = useState<TipoDeModelo | "">("");
  const [docs, setDocs] = useState<{ documentos: DocumentoNaLista[]; total: number } | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    setDocs(null);
    setErro(null);
    fetchDocumentos({ limit: POR_PAGINA, offset, tipo: tipo || undefined })
      .then(setDocs)
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar os documentos."));
  }, [offset, tipo]);

  return (
    <section className="form-section">
      <div className="form-actions">
        <FiltroDeTipo
          valor={tipo}
          onChange={(v) => {
            setOffset(0);
            setTipo(v);
          }}
        />
      </div>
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
                  <th>Para</th>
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
                    <td>{paraQuem(d)}</td>
                    <td>
                      {d.modelo.nome}, versão {d.modelo.versao}
                    </td>
                    <td>
                      <SeloJuridico situacao={d.situacao_juridica} />
                      {d.ciencia && <small className="contrato-ciencia-na-lista">Enviado para ciência em {formatDay(d.ciencia.enviado_em)}</small>}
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
