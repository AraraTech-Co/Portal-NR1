import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { fetchEscala, fetchEscalaParaImprimir, fetchEscalas, type PadraoDaImpressao } from "@/api/ferramenta-escala";
import { Button } from "@/components/Button";
import {
  ROTULO_DA_VISAO,
  SEM_FUNCAO,
  SEM_TURNO,
  VISOES,
  andar,
  coresDosTurnos,
  diasDoRecorte,
  lerFiltros,
  lerRecorte,
  mesesDe,
  opcoesDosFiltros,
  paraBusca,
  periodoPorExtenso,
  trocarVisao,
  type Filtros,
  type Recorte,
  type Visao,
} from "@/lib/escala-recorte";
import { acharVizinha, type EscalaBase, type Vizinha } from "@/lib/escala-vizinha";

export { avisoDaVizinha, colunasDoRecorte, turnoDaPessoa, type Coluna } from "@/lib/escala-vizinha";

/** Semana, quinzena ou mês, os filtros e o mês vizinho, na tela e na impressão (fatia 5x2-5B). [5x2-5B] */

/** O recorte e os filtros vivem na URL: o link abre igual. */
export function useRecorte(mes: string | undefined) {
  const [busca, setBusca] = useSearchParams();
  const recorte = useMemo<Recorte>(() => (mes ? lerRecorte(busca, mes) : { visao: "mes", inicio: null }), [busca, mes]);
  const filtros = useMemo(() => lerFiltros(busca), [busca]);
  const mudar = (r: Recorte, f: Filtros) => setBusca(paraBusca(r, f), { replace: true });
  const dias = useMemo(() => (mes ? diasDoRecorte(recorte, mes) : []), [recorte, mes]);
  return { recorte, filtros, mudar, dias, busca: paraBusca(recorte, filtros).toString() };
}

/** Cor de cada turno da escala, a mesma na tela e na impressão. */
export function useCoresDosTurnos(padrao: PadraoDaImpressao | undefined) {
  return useMemo(
    () => coresDosTurnos(Object.values(padrao?.pessoas ?? {}).flatMap((p) => (p.turno ? [{ nome: p.turno.nome, entrada: p.turno.entrada }] : []))),
    [padrao],
  );
}

export function MarcaDoTurno({ nome, cor }: { nome: string; cor: number | undefined }) {
  return (
    <span className={`turno-marca${cor === undefined ? "" : ` turno-cor-${cor}`}`}>
      <span className="turno-ponto" aria-hidden="true" />
      {nome}
    </span>
  );
}

/**
 * A escala da mesma filial e setor no outro mês que aparece na semana ou na
 * quinzena. Na impressão, só a publicada. A lista de escalas já vem no
 * alcance de quem pede. Nunca grava.
 */
export function useVizinha<E extends EscalaBase>(escala: EscalaBase | null, dias: string[], paraImprimir: boolean): Vizinha<E> | null {
  const mes = useMemo(() => (escala ? mesesDe(dias).find((m) => m !== escala.mes) ?? null : null), [escala, dias]);
  const [vizinha, setVizinha] = useState<Vizinha<E> | null>(null);
  const filial = escala?.filial.id;
  const setor = escala?.setor?.id ?? null;
  useEffect(() => {
    if (!mes || !filial) return void setVizinha(null);
    let vale = true;
    setVizinha({ mes, estado: "carregando" });
    (async () => {
      const achada = acharVizinha((await fetchEscalas(mes)).escalas, filial, setor, paraImprimir);
      if (achada.estado !== "buscar") return { mes, ...achada };
      const e = paraImprimir ? (await fetchEscalaParaImprimir(achada.id)).escala : (await fetchEscala(achada.id)).escala;
      return { mes, estado: "ok", escala: e as unknown as E } as const;
    })()
      .then((v) => vale && setVizinha(v))
      .catch(() => vale && setVizinha({ mes, estado: "falhou" }));
    return () => {
      vale = false;
    };
  }, [mes, filial, setor, paraImprimir]);
  return vizinha;
}

/** Os controles: a visão, as setas, os filtros e o agrupamento. */
export function ControlesDoRecorte(props: {
  mes: string;
  recorte: Recorte;
  filtros: Filtros;
  dias: string[];
  pessoas: { id: string; nome: string; funcao: string | null }[];
  turnoDe: (id: string) => string | null;
  aoMudar: (r: Recorte, f: Filtros) => void;
}) {
  const { mes, recorte, filtros, dias, aoMudar } = props;
  const opcoes = useMemo(() => opcoesDosFiltros(props.pessoas, props.turnoDe), [props.pessoas, props.turnoDe]);
  const anterior = andar(recorte, -1, mes);
  const proxima = andar(recorte, 1, mes);
  const comTurno = opcoes.turnos.some((t) => t !== SEM_TURNO);
  const filtro = (f: Partial<Filtros>) => aoMudar(recorte, { ...filtros, ...f });
  return (
    <div className="recorte" role="group" aria-label="O que mostrar na grade">
      <div className="recorte-linha">
        <label className="form-field recorte-campo">
          Ver
          <select value={recorte.visao} onChange={(e) => aoMudar(trocarVisao(recorte, e.target.value as Visao, mes), filtros)}>
            {VISOES.map((v) => (
              <option key={v} value={v}>
                {ROTULO_DA_VISAO[v]}
              </option>
            ))}
          </select>
        </label>
        {recorte.visao !== "mes" && (
          <div className="recorte-andar">
            <Button type="button" variant="secondary" disabled={!anterior} onClick={() => anterior && aoMudar(anterior, filtros)} aria-label={`${ROTULO_DA_VISAO[recorte.visao]} anterior`}>
              ←
            </Button>
            <strong aria-live="polite">{periodoPorExtenso(dias)}</strong>
            <Button type="button" variant="secondary" disabled={!proxima} onClick={() => proxima && aoMudar(proxima, filtros)} aria-label={`Próxima ${ROTULO_DA_VISAO[recorte.visao].toLowerCase()}`}>
              →
            </Button>
          </div>
        )}
      </div>
      <div className="recorte-linha">
        <label className="form-field recorte-campo">
          Função
          <select value={filtros.funcao} onChange={(e) => filtro({ funcao: e.target.value })}>
            <option value="">Todas</option>
            {opcoes.funcoes.map((f) => (
              <option key={f} value={f}>
                {f === SEM_FUNCAO ? "Sem função" : f}
              </option>
            ))}
          </select>
        </label>
        {comTurno && (
          <label className="form-field recorte-campo">
            Turno
            <select value={filtros.turno} onChange={(e) => filtro({ turno: e.target.value })}>
              <option value="">Todos</option>
              {opcoes.turnos.map((t) => (
                <option key={t} value={t}>
                  {t === SEM_TURNO ? "Sem turno" : t}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="form-field recorte-campo">
          Pessoa
          <select value={filtros.pessoa} onChange={(e) => filtro({ pessoa: e.target.value })}>
            <option value="">Todas</option>
            {opcoes.pessoas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome}
              </option>
            ))}
          </select>
        </label>
        <label className="escala-check recorte-agrupar">
          <input type="checkbox" checked={filtros.agrupar} onChange={(e) => filtro({ agrupar: e.target.checked })} />
          Agrupar por função
        </label>
      </div>
    </div>
  );
}
