import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { archiveJobRole, fetchCanArchive, fetchJobRolesOfEstablishment, type Establishment } from "@/api/operation";
import { RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { EmptyState } from "@/components/EmptyState";
import { LoadingState } from "@/components/LoadingState";
import { conferirEArquivar } from "@/lib/arquivar";
import { agruparFuncoes, contarRepetidas, type FuncaoDaFilial } from "@/lib/funcoes-da-filial";
import "@/components/data-table.css";

/**
 * Todas as funções de uma filial numa tabela só: a Operação mostra um setor
 * por vez, e duas funções iguais em setores diferentes — ou uma num setor
 * arquivado — não apareciam juntas. Agrupa pela mesma regra do "Conferir"
 * da planilha, então "Repetida" aqui é exatamente o que a importação recusa.
 */
export function FuncoesDaFilial({
  establishments,
  establishmentId,
  onEstablishment,
  onIrAoSetor,
}: {
  establishments: Establishment[];
  establishmentId: string | null;
  onEstablishment: (id: string) => void;
  onIrAoSetor: (sectorId: string) => void;
}) {
  const [funcoes, setFuncoes] = useState<FuncaoDaFilial[]>([]);
  const [cortada, setCortada] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const ajudaFilial = useAjuda("operacao.funcoes_filial");
  const ajudaBusca = useAjuda("operacao.funcoes_busca");
  const [erroDaLinha, setErroDaLinha] = useState<Record<string, string>>({});

  const carregar = useCallback(async () => {
    if (!establishmentId) return;
    setCarregando(true);
    setErro(null);
    try {
      const r = await fetchJobRolesOfEstablishment(establishmentId);
      setFuncoes(r.job_roles);
      setCortada(r.truncated);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Falha ao carregar as funções");
    } finally {
      setCarregando(false);
    }
  }, [establishmentId]);

  useEffect(() => {
    setErroDaLinha({});
    void carregar();
  }, [carregar]);

  const grupos = useMemo(() => agruparFuncoes(funcoes, busca), [funcoes, busca]);
  const repetidas = useMemo(() => contarRepetidas(funcoes), [funcoes]);

  async function arquivar(f: FuncaoDaFilial) {
    const falha = await conferirEArquivar({
      tipo: "job_role",
      nome: f.name,
      conferir: () => fetchCanArchive("job-roles", f.id),
      arquivar: async () => {
        await archiveJobRole(f.id);
      },
    });
    if (falha) {
      setErroDaLinha((e) => ({ ...e, [f.id]: falha }));
      return;
    }
    await carregar();
  }

  return (
    <section className="op-funcoes" aria-label="Todas as funções da filial">
      <div className="op-funcoes-filtros">
        <label className="form-field">
          <RotuloDoCampo ajuda={ajudaFilial}>Filial</RotuloDoCampo>
          <select {...ajudaFilial.campo} value={establishmentId ?? ""} onChange={(e) => onEstablishment(e.target.value)}>
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          <RotuloDoCampo ajuda={ajudaBusca}>Buscar função</RotuloDoCampo>
          <input
            {...ajudaBusca.campo}
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Ex.: repositora"
          />
        </label>
      </div>

      {carregando ? (
        <LoadingState label="Carregando funções…" />
      ) : erro ? (
        <p className="page-error" role="alert">
          {erro}
        </p>
      ) : funcoes.length === 0 ? (
        <EmptyState
          title="Nenhuma função nesta filial"
          description="Crie em Por setor, ou pelo quadro Cargos sem função da importação."
        />
      ) : (
        <>
          <p className={repetidas > 0 ? "op-funcoes-aviso" : "muted"} role="status">
            {funcoes.length} função(ões) nesta filial.{" "}
            {repetidas > 0
              ? `${repetidas} repetida(s): a importação não sabe em qual delas pôr a pessoa. Deixe uma de cada e arquive as outras.`
              : "Nenhuma repetida."}
          </p>
          {cortada && (
            <p className="op-funcoes-aviso">A lista foi cortada: há mais funções do que esta tela mostra.</p>
          )}
          {grupos.length === 0 ? (
            <p className="muted">Nenhuma função com esse nome nesta filial.</p>
          ) : (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Função</th>
                    <th>Setor</th>
                    <th>Pessoas</th>
                    <th>Atividades</th>
                    <th>Cargos da folha</th>
                    <th>CBO 2002</th>
                    <th>
                      <span className="sr-only">Ações</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {grupos.map((g) => (
                    <Fragment key={g.chave}>
                      {g.funcoes.map((f, i) => (
                        <tr key={f.id} className={g.repetida ? "op-funcao-repetida" : undefined}>
                          <td>
                            {f.name}
                            {g.repetida && i === 0 && (
                              <>
                                {" "}
                                <Chip tone="warning">Repetida</Chip>
                              </>
                            )}
                          </td>
                          <td>
                            {f.sector_name}
                            {f.sector_archived && (
                              <>
                                {" "}
                                <Chip tone="neutral">setor arquivado</Chip>
                              </>
                            )}
                          </td>
                          <td>{f.people}</td>
                          <td>{f.activities}</td>
                          <td>{f.aliases.length > 0 ? f.aliases.join(", ") : "—"}</td>
                          <td>{f.cbo2002 ?? "—"}</td>
                          <td>
                            <div className="op-row-actions">
                              <Button
                                type="button"
                                variant="ghost"
                                size="compact"
                                disabled={f.sector_archived}
                                title={f.sector_archived ? "O setor está arquivado" : undefined}
                                onClick={() => onIrAoSetor(f.sector_id)}
                              >
                                Ir ao setor
                              </Button>
                              <Button type="button" variant="ghost" size="compact" onClick={() => void arquivar(f)}>
                                Arquivar
                              </Button>
                            </div>
                            {erroDaLinha[f.id] && (
                              <p className="form-error" role="alert">
                                {erroDaLinha[f.id]}
                              </p>
                            )}
                          </td>
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
