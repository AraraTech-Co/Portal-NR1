import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  abrirChecklist,
  cancelarChecklist,
  concluirChecklist,
  fetchChecklist,
  marcarItemDoChecklist,
  type Checklist,
  type ItemDoChecklist,
} from "@/api/ferramenta-desligamento";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import { formatDayTime } from "@/lib/labels";
import { useModuleAccess } from "@/lib/module-access";
import { dataBr } from "./custo-comum";
import { AVISO_A_VALIDAR, AVISO_DE_APOIO } from "./DesligamentoPage";
import "./desligamento.css";

/**
 * Um checklist de desligamento: marcar os itens, concluir ou cancelar, e
 * imprimir com quem fez cada item e quando. Concluído ou cancelado, é só
 * leitura. [F1B] [D5]
 */
export function ChecklistDeDesligamentoPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { canWrite } = useModuleAccess("ferramenta_desligamento");
  const [c, setC] = useState<Checklist | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [cancelando, setCancelando] = useState(false);
  const [motivo, setMotivo] = useState("");

  const carregar = useCallback(async () => {
    try {
      setC((await fetchChecklist(id)).checklist);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao carregar o checklist.");
    }
  }, [id]);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function agir(f: () => Promise<unknown>) {
    setOcupado(true);
    setAviso(null);
    try {
      await f();
      await carregar();
    } catch (e) {
      setAviso(e instanceof Error ? e.message : "Não foi possível concluir a ação.");
      await carregar();
    } finally {
      setOcupado(false);
    }
  }

  if (erro && !c) {
    return (
      <div>
        <p className="page-error" role="alert">
          {erro}
        </p>
        <Link to="/desligamento">Voltar aos checklists</Link>
      </div>
    );
  }
  if (!c) return <LoadingState label="Carregando o checklist…" />;

  const aberto = !c.concluido_em && !c.cancelado_em;
  const editavel = aberto && canWrite;
  const dataMudou = c.desligamento_atual !== null && c.desligamento_atual !== c.desligamento_contado;
  const obrigatoriosPendentes = c.itens.filter((i) => i.obrigatorio && !i.feito).length;

  async function cancelarEAbrirDeNovo() {
    await cancelarChecklist(c!.id, "data do desligamento alterada");
    if (c!.modelo_id) {
      try {
        const novo = await abrirChecklist(c!.pessoa.id, c!.modelo_id);
        navigate(`/desligamento/${encodeURIComponent(novo.checklist.id)}`);
        return;
      } catch {
        /* Modelo desativado ou apagado: fica cancelado e a pessoa escolhe outro modelo. */
      }
    }
    navigate("/desligamento");
  }

  return (
    <div className="deslig-pagina">
      <Link to="/desligamento" className="people-back deslig-nao-imprime">
        ← Checklists de desligamento
      </Link>
      <PageHeader title={`Checklist de desligamento — ${c.pessoa.nome}`} description={`Modelo: ${c.modelo}`} />

      <p className="custo-aviso deslig-aviso" role="note">
        {AVISO_DE_APOIO} {AVISO_A_VALIDAR}
      </p>

      <section className="form-section">
        <dl className="deslig-resumo">
          <div>
            <dt>Desligamento</dt>
            <dd>{dataBr(c.desligamento_contado)} (os prazos contam deste dia)</dd>
          </div>
          <div>
            <dt>Aberto</dt>
            <dd>
              {formatDayTime(c.aberto_em)}
              {c.aberto_por ? ` por ${c.aberto_por}` : ""}
            </dd>
          </div>
          <div>
            <dt>Situação</dt>
            <dd>
              {aberto && <Chip tone="info">Em aberto</Chip>}
              {c.concluido_em && (
                <>
                  <Chip tone="success">Concluído</Chip> em {formatDayTime(c.concluido_em)}
                  {c.concluido_por ? ` por ${c.concluido_por}` : ""}
                </>
              )}
              {c.cancelado_em && (
                <>
                  <Chip>Cancelado</Chip> em {formatDayTime(c.cancelado_em)}
                  {c.cancelado_por ? ` por ${c.cancelado_por}` : ""}. Motivo: {c.motivo_do_cancelamento}
                </>
              )}
            </dd>
          </div>
        </dl>
        {aberto && c.desligamento_atual === null && (
          <p className="form-hint is-warning" role="note">
            O desligamento desta pessoa foi revertido. Se o checklist não vale mais, cancele-o.
          </p>
        )}
        {aberto && dataMudou && (
          <div className="deslig-nao-imprime">
            <p className="form-hint is-warning" role="note">
              A data do desligamento mudou para {dataBr(c.desligamento_atual!)}; os prazos foram contados de {dataBr(c.desligamento_contado)}.
            </p>
            {canWrite && (
              <div className="form-actions">
                <Button type="button" variant="secondary" disabled={ocupado} onClick={() => void agir(cancelarEAbrirDeNovo)}>
                  Cancelar e abrir de novo
                </Button>
              </div>
            )}
          </div>
        )}
      </section>

      <ol className="deslig-itens">
        {c.itens.map((i) => (
          <Item key={i.id} item={i} editavel={editavel} ocupado={ocupado} aoMarcar={(corpo) => agir(() => marcarItemDoChecklist(c.id, i.id, corpo))} />
        ))}
      </ol>

      {aviso && (
        <p className="form-error" role="alert">
          {aviso}
        </p>
      )}

      <div className="form-actions deslig-nao-imprime">
        {editavel && (
          <>
            <Button
              type="button"
              disabled={ocupado || obrigatoriosPendentes > 0}
              aria-describedby={obrigatoriosPendentes > 0 ? "deslig-faltam" : undefined}
              onClick={() => void agir(() => concluirChecklist(c.id))}
            >
              Concluir checklist
            </Button>
            <Button type="button" variant="secondary" disabled={ocupado} onClick={() => setCancelando((x) => !x)}>
              Cancelar checklist
            </Button>
          </>
        )}
        <Button type="button" variant="secondary" onClick={() => window.print()}>
          Imprimir
        </Button>
      </div>
      {editavel && obrigatoriosPendentes > 0 && (
        <p className="form-hint deslig-nao-imprime" id="deslig-faltam">
          {obrigatoriosPendentes === 1 ? "Falta 1 item obrigatório" : `Faltam ${obrigatoriosPendentes} itens obrigatórios`} para concluir. O desligamento já está
          registrado e não depende do checklist.
        </p>
      )}
      {editavel && cancelando && (
        <section className="form-section deslig-nao-imprime">
          <label className="form-field">
            Motivo do cancelamento
            <input value={motivo} maxLength={500} onChange={(e) => setMotivo(e.target.value)} />
          </label>
          <div className="form-actions">
            <Button type="button" disabled={ocupado || !motivo.trim()} onClick={() => void agir(() => cancelarChecklist(c.id, motivo))}>
              Confirmar cancelamento
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}

function Item({
  item,
  editavel,
  ocupado,
  aoMarcar,
}: {
  item: ItemDoChecklist;
  editavel: boolean;
  ocupado: boolean;
  aoMarcar: (corpo: { feito: boolean; observacao?: string | null }) => Promise<void>;
}) {
  const [obs, setObs] = useState(item.observacao ?? "");
  useEffect(() => setObs(item.observacao ?? ""), [item.observacao]);
  const obsMudou = obs !== (item.observacao ?? "");

  return (
    <li className={`deslig-item${item.vencido ? " is-vencido" : ""}`}>
      <label className="deslig-marcar">
        <input type="checkbox" checked={item.feito} disabled={!editavel || ocupado} onChange={(e) => void aoMarcar({ feito: e.target.checked })} />
        <span className="deslig-item-titulo">
          {item.titulo}
          {item.obrigatorio ? <Chip tone="warning">obrigatório</Chip> : <Chip>opcional</Chip>}
        </span>
      </label>
      {item.descricao && <p className="deslig-texto">{item.descricao}</p>}
      {item.fundamentacao && (
        <p className="deslig-texto muted">
          <strong>Fundamentação:</strong> {item.fundamentacao}
        </p>
      )}
      <p className="deslig-linha muted">
        {item.prazo ? (
          <>
            Prazo: {dataBr(item.prazo)} {item.vencido && <Chip tone="danger">vencido</Chip>}
          </>
        ) : (
          "Sem prazo"
        )}
        {item.feito && (
          <>
            {" · "}Feito {item.feito_em ? `em ${formatDayTime(item.feito_em)}` : ""}
            {item.feito_por ? ` por ${item.feito_por}` : ""}
          </>
        )}
      </p>
      {editavel ? (
        <div className="deslig-obs deslig-nao-imprime">
          <label className="form-field">
            Observação
            <textarea rows={2} maxLength={2000} value={obs} onChange={(e) => setObs(e.target.value)} />
          </label>
          {obsMudou && (
            <Button type="button" variant="secondary" disabled={ocupado} onClick={() => void aoMarcar({ feito: item.feito, observacao: obs })}>
              Salvar observação
            </Button>
          )}
        </div>
      ) : null}
      {item.observacao && (
        <p className={`deslig-texto${editavel ? " deslig-so-imprime" : ""}`}>
          <strong>Observação:</strong> {item.observacao}
        </p>
      )}
    </li>
  );
}
