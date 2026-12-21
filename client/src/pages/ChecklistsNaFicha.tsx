import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchChecklistsDaPessoa, type ChecklistDaPessoa } from "@/api/ferramenta-desligamento";
import { Chip } from "@/components/Chip";
import { formatDayTime } from "@/lib/labels";
import { useModuleAccess } from "@/lib/module-access";
import "./desligamento.css";

/**
 * Checklist de desligamento na ficha: o botão de abrir (ou ver o aberto) e o
 * histórico da pessoa. Só com o módulo na sessão, ou seja, com papel e
 * contrato. O resto da ficha e o reverter não mudam. [F1B]
 */
export function ChecklistsNaFicha({ profileId, desligado }: { profileId: string; desligado: boolean }) {
  const { canRead, canWrite } = useModuleAccess("ferramenta_desligamento");
  const [lista, setLista] = useState<ChecklistDaPessoa[] | null>(null);
  const [erro, setErro] = useState(false);

  useEffect(() => {
    if (!canRead) return;
    let cancelado = false;
    setErro(false);
    fetchChecklistsDaPessoa(profileId)
      .then((r) => {
        if (!cancelado) setLista(r.checklists);
      })
      .catch(() => {
        if (!cancelado) setErro(true);
      });
    return () => {
      cancelado = true;
    };
  }, [canRead, profileId, desligado]);

  /*
    Sem leitura (contrato desligado no meio da sessão, rede), a seção não
    aparece: a ficha é a tela principal da pessoa e segue igual sem ela.
  */
  if (!canRead || erro || lista === null) return null;
  if (!desligado && lista.length === 0) return null;

  const aberto = lista.find((c) => !c.concluido_em && !c.cancelado_em);

  return (
    <section className="form-section deslig-na-ficha" aria-labelledby="deslig-na-ficha-titulo">
      <div className="deslig-na-ficha-cabeca">
        <h2 id="deslig-na-ficha-titulo">Checklist de desligamento</h2>
        {aberto ? (
          <Link className="btn btn-secondary" to={`/desligamento/${encodeURIComponent(aberto.id)}`}>
            Ver checklist
          </Link>
        ) : (
          desligado &&
          canWrite && (
            <Link className="btn btn-secondary" to={`/desligamento?pessoa=${encodeURIComponent(profileId)}`}>
              Abrir checklist de desligamento
            </Link>
          )
        )}
      </div>
      {lista.length === 0 ? (
        <p className="muted">Nenhum checklist de desligamento para esta pessoa ainda.</p>
      ) : (
        <ul className="deslig-na-ficha-lista">
          {lista.map((c) => (
            <li key={c.id}>
              <Link to={`/desligamento/${encodeURIComponent(c.id)}`}>{c.modelo}</Link>
              {c.concluido_em ? (
                <Chip tone="success">Concluído</Chip>
              ) : c.cancelado_em ? (
                <Chip>Cancelado</Chip>
              ) : (
                <Chip tone="info">Em aberto</Chip>
              )}
              <span className="muted">
                {c.feitos} de {c.total} itens · aberto em {formatDayTime(c.aberto_em)}
                {c.aberto_por ? ` por ${c.aberto_por}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
