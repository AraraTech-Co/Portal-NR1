import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  criarEscala,
  fetchAcessoAsEscalas,
  fetchCandidatos,
  fetchEscalas,
  fetchPadroesDeEscala,
  type AcessoAsEscalas,
  type EscalaNaLista,
  type PadraoDeEscala,
  type PessoaCandidata,
} from "@/api/ferramenta-escala";
import { fetchSectors, type Sector } from "@/api/operation";
import { Button } from "@/components/Button";
import { RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import { EmptyState } from "@/components/EmptyState";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import { AprendaComoFazer } from "@/components/AprendaComoFazer";
import { AVISO_DE_APOIO, DESCRICAO_DO_5X2, NOME_DO_5X2, OPCAO_5X2, descricaoDoPadrao, mesPorExtenso, proximoMes } from "@/lib/escala";
import { ChipDaSituacao } from "./EscalaCaminho";
import { PadroesERegras } from "./EscalaCobertura";
import "@/components/data-table.css";
import "./escala.css";

/**
 * Gerador de escalas (ferramentas de RH, fase 2): as escalas por mês e a
 * criação de uma nova, por filial e setor opcional. A escala nasce em
 * rascunho, já com feriados e afastamentos aprovados. Cada um vê as lojas que
 * o servidor diz que são dele. [F2] [5x2-4B]
 */
export function EscalasPage() {
  const [acesso, setAcesso] = useState<AcessoAsEscalas | null>(null);
  const [mes, setMes] = useState(proximoMes());
  const [escalas, setEscalas] = useState<EscalaNaLista[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    fetchAcessoAsEscalas()
      .then(setAcesso)
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar as suas lojas."));
  }, []);

  useEffect(() => {
    setEscalas(null);
    setErro(null);
    fetchEscalas(mes || undefined)
      .then((r) => setEscalas(r.escalas))
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar as escalas."));
  }, [mes]);

  return (
    <div className="escala-pagina">
      <PageHeader title="Gerador de escalas" description="A escala do mês por filial, com folgas, feriados e afastamentos." />
      <p className="escala-aviso">{AVISO_DE_APOIO}</p>
      <AprendaComoFazer tela="escalas" />
      {(acesso?.regras || (acesso?.acompanhar && !acesso.sem_loja)) && (
        <div className="form-actions">
          {acesso.acompanhar && !acesso.sem_loja && (
            <Link className="btn btn-secondary" to="/escalas/painel">
              Painel das lojas
            </Link>
          )}
          {acesso.regras && (
            <Link className="btn btn-secondary" to="/escalas/configuracao">
              Padrões e regras
            </Link>
          )}
        </div>
      )}

      {acesso?.sem_loja && <EmptyState title="Nenhuma loja atribuída a você" description="As escalas aparecem por loja. Peça ao RH para atribuir a sua." />}
      {acesso?.montar && !acesso.sem_loja && <NovaEscala lojas={acesso.lojas} regras={acesso.regras} />}

      {!acesso?.sem_loja && (
        <section className="form-section">
          <div className="escala-cabeca">
            <h2>Escalas de {mes ? mesPorExtenso(mes) : "todos os meses"}</h2>
            <label className="form-field escala-campo-curto">
              Mês
              <input type="month" value={mes} onChange={(e) => setMes(e.target.value)} />
            </label>
          </div>
          {erro && (
            <p className="form-error" role="alert">
              {erro}
            </p>
          )}
          {!escalas && !erro && <LoadingState label="Carregando…" />}
          {escalas && escalas.length === 0 && <EmptyState title="Nenhuma escala neste mês" description={acesso?.montar ? "Monte uma escala nova acima." : acesso?.acompanhar ? undefined : "Aqui aparecem só as escalas publicadas."} />}
          {escalas && escalas.length > 0 && (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Filial</th>
                    <th>Setor</th>
                    <th>Mês</th>
                    <th>Padrão</th>
                    <th>Pessoas</th>
                    <th>Situação</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {escalas.map((e) => (
                    <tr key={e.id}>
                      <td>{e.filial.name}</td>
                      <td>{e.setor?.name ?? "Filial inteira"}</td>
                      <td>{mesPorExtenso(e.mes)}</td>
                      <td>{e.padrao}</td>
                      <td>{e.pessoas}</td>
                      <td><ChipDaSituacao situacao={e.situacao} /></td>
                      <td>
                        <Link to={`/escalas/${encodeURIComponent(e.id)}`}>Abrir</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function NovaEscala({ lojas, regras }: { lojas: AcessoAsEscalas["lojas"]; regras: boolean }) {
  const navigate = useNavigate();
  const [setores, setSetores] = useState<Sector[]>([]);
  const [padroes, setPadroes] = useState<PadraoDeEscala[] | null>(null);
  /* Com uma loja só, ela já vem escolhida. [5x2-4B] */
  const [filial, setFilial] = useState(lojas.length === 1 ? lojas[0].id : "");
  const [setor, setSetor] = useState("");
  const [mes, setMes] = useState(proximoMes());
  const [padrao, setPadrao] = useState("");
  const [trabalhaFeriado, setTrabalhaFeriado] = useState(false);
  const [cobertura, setCobertura] = useState("");
  const [pessoas, setPessoas] = useState<PessoaCandidata[] | null>(null);
  const [marcadas, setMarcadas] = useState<Record<string, boolean>>({});
  const [defasagem, setDefasagem] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const ajuda = {
    filial: useAjuda("escala.filial"),
    setor: useAjuda("escala.setor"),
    padrao: useAjuda("escala.padrao"),
    cobertura: useAjuda("escala.cobertura"),
    feriado: useAjuda("escala.trabalha_feriado"),
  };

  useEffect(() => {
    fetchPadroesDeEscala()
      .then((r) => setPadroes(r.padroes.filter((p) => p.ativo)))
      .catch(() => setPadroes([]));
  }, []);

  useEffect(() => {
    setSetor("");
    setSetores([]);
    if (!filial) return;
    fetchSectors(filial)
      .then((r) => setSetores(r.sectors))
      .catch(() => setSetores([]));
  }, [filial]);

  useEffect(() => {
    setPessoas(null);
    if (!filial) return;
    fetchCandidatos(filial, setor || null)
      .then((r) => {
        setPessoas(r.pessoas);
        setMarcadas(Object.fromEntries(r.pessoas.map((p) => [p.id, true])));
        setDefasagem({});
      })
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar as pessoas."));
  }, [filial, setor]);

  useEffect(() => {
    if (padroes && padrao !== OPCAO_5X2 && !padroes.some((p) => p.id === padrao)) setPadrao(padroes[0]?.id ?? OPCAO_5X2);
  }, [padroes, padrao]);

  const escolhido = padroes?.find((p) => p.id === padrao) ?? null;
  const tamanho = escolhido?.tipo === "CYCLE" && escolhido.ciclo ? escolhido.ciclo.length : 1;
  const pela5x2 = padrao === OPCAO_5X2;
  const selecionadas = useMemo(() => (pessoas ?? []).filter((p) => marcadas[p.id]), [pessoas, marcadas]);


  async function gerar() {
    setEnviando(true);
    setErro(null);
    try {
      const r = await criarEscala({
        filial,
        setor: setor || null,
        mes,
        ...(pela5x2 ? { geracao: OPCAO_5X2 } : { padrao }),
        pessoas: selecionadas.map((p) => ({
          id: p.id,
          defasagem: pela5x2 || defasagem[p.id] === undefined || defasagem[p.id] === "" ? null : Number(defasagem[p.id]),
        })),
        trabalha_feriado: trabalhaFeriado,
        cobertura_minima: cobertura === "" ? null : Number(cobertura),
      });
      navigate(`/escalas/${encodeURIComponent(r.escala.id)}`);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível gerar a escala.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section className="form-section">
      <h2>Nova escala</h2>
      <div className="escala-form">
        <label className="form-field">
          <RotuloDoCampo ajuda={ajuda.filial}>Filial</RotuloDoCampo>
          <select value={filial} {...ajuda.filial.campo} onChange={(e) => setFilial(e.target.value)}>
            <option value="">— escolha —</option>
            {lojas.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          <RotuloDoCampo ajuda={ajuda.setor}>Setor (opcional)</RotuloDoCampo>
          <select value={setor} {...ajuda.setor.campo} onChange={(e) => setSetor(e.target.value)} disabled={!filial}>
            <option value="">Filial inteira</option>
            {setores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          Mês
          <input type="month" value={mes} onChange={(e) => setMes(e.target.value)} />
        </label>
        <label className="form-field">
          <RotuloDoCampo ajuda={ajuda.padrao}>Padrão</RotuloDoCampo>
          <select value={padrao} {...ajuda.padrao.campo} onChange={(e) => setPadrao(e.target.value)}>
            {(padroes ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome}
              </option>
            ))}
            <option value={OPCAO_5X2}>{NOME_DO_5X2}</option>
          </select>
          {escolhido && <span className="muted">{descricaoDoPadrao(escolhido)}</span>}
          {pela5x2 && (
            <span className="muted">
              {DESCRICAO_DO_5X2}. O cadastro fica em <PadroesERegras abre={regras} />.
            </span>
          )}
        </label>
        <label className="form-field">
          <RotuloDoCampo ajuda={ajuda.cobertura}>Cobertura mínima por dia (opcional)</RotuloDoCampo>
          <input type="number" {...ajuda.cobertura.campo} min={1} max={200} value={cobertura} onChange={(e) => setCobertura(e.target.value)} placeholder="sem alerta" />
        </label>
        <label className="escala-check">
          <input type="checkbox" {...ajuda.feriado.campo} checked={trabalhaFeriado} onChange={(e) => setTrabalhaFeriado(e.target.checked)} />
          <RotuloDoCampo ajuda={ajuda.feriado}>A filial trabalha em feriado</RotuloDoCampo>
        </label>
      </div>

      {filial && !pessoas && <LoadingState label="Carregando as pessoas…" />}
      {pessoas && pessoas.length === 0 && <p className="muted">Nenhuma pessoa ativa nesta filial{setor ? " e setor" : ""}.</p>}
      {pessoas && pessoas.length > 0 && (
        <fieldset className="escala-pessoas">
          <legend>
            Pessoas ({selecionadas.length} de {pessoas.length})
          </legend>
          {tamanho > 1 && <p className="muted">Defasagem: em que ponto do ciclo cada pessoa começa (0 a {tamanho - 1}). Vazio espalha as folgas.</p>}
          <ul>
            {pessoas.map((p) => (
              <li key={p.id}>
                <label className="escala-check">
                  <input type="checkbox" checked={Boolean(marcadas[p.id])} onChange={(e) => setMarcadas({ ...marcadas, [p.id]: e.target.checked })} />
                  {p.nome}
                  {p.funcao && <span className="muted"> · {p.funcao}</span>}
                </label>
                {tamanho > 1 && marcadas[p.id] && (
                  <input
                    className="escala-defasagem"
                    type="number"
                    min={0}
                    max={tamanho - 1}
                    aria-label={`Defasagem de ${p.nome}`}
                    placeholder={String(selecionadas.findIndex((s) => s.id === p.id) % tamanho)}
                    value={defasagem[p.id] ?? ""}
                    onChange={(e) => setDefasagem({ ...defasagem, [p.id]: e.target.value })}
                  />
                )}
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      <div className="form-actions">
        <Button type="button" onClick={gerar} disabled={enviando || !filial || !padrao || !mes || selecionadas.length === 0}>
          {enviando ? "Gerando…" : "Gerar escala em rascunho"}
        </Button>
      </div>
    </section>
  );
}
