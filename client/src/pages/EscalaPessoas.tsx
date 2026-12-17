import { useEffect, useState } from "react";
import { fetchCandidatos, incluirPessoaNaEscala, marcarSaidaDaEscala, tirarPessoaDaEscala, type Escala, type PessoaCandidata } from "@/api/ferramenta-escala";
import { RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import { Button } from "@/components/Button";
import { Dialog } from "@/components/Dialog";
import { LoadingState } from "@/components/LoadingState";
import { entradaSugerida, hojeLocal, problemaDaEntrada } from "@/lib/escala-incluir";

const ddmm = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;

/** Inclui uma pessoa no rascunho, a partir de um dia do mês. Os dias dos outros não mudam. [5x2-4C] */
export function IncluirPessoa(props: { escala: Escala; aoFechar: () => void; aoIncluir: (mensagem: string) => void }) {
  const e = props.escala;
  const ultimoDia = e.dias[e.dias.length - 1].dia;
  const [candidatas, setCandidatas] = useState<PessoaCandidata[] | null>(null);
  const [pessoa, setPessoa] = useState("");
  const [dia, setDia] = useState("");
  const [defasagem, setDefasagem] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const ajudaPessoa = useAjuda("escala.incluir_pessoa");
  const ajudaEntrada = useAjuda("escala.incluir_entrada");
  const ciclo = e.padrao.tipo === "CYCLE" ? (e.padrao.ciclo?.length ?? 0) : 0;

  useEffect(() => {
    const naEscala = new Set(e.pessoas.map((p) => p.id));
    fetchCandidatos(e.filial.id, e.setor?.id ?? null)
      .then((r) => setCandidatas(r.pessoas.filter((p) => !naEscala.has(p.id))))
      .catch((x) => setErro(x instanceof Error ? x.message : "Falha ao carregar as pessoas."));
  }, [e]);

  const escolhida = (candidatas ?? []).find((p) => p.id === pessoa) ?? null;
  const depoisDoMes = escolhida !== null && entradaSugerida(e.mes, ultimoDia, hojeLocal(), escolhida.admitido_em) === null;
  const problema = !escolhida ? null : depoisDoMes ? `A admissão é ${ddmm(escolhida.admitido_em!)}, depois deste mês.` : problemaDaEntrada(dia, e.mes, escolhida.admitido_em);

  function escolher(id: string) {
    const p = (candidatas ?? []).find((c) => c.id === id);
    setPessoa(id);
    setDia(p ? (entradaSugerida(e.mes, ultimoDia, hojeLocal(), p.admitido_em) ?? "") : "");
  }

  async function incluir() {
    if (!escolhida) return;
    setEnviando(true);
    setErro(null);
    try {
      await incluirPessoaNaEscala(e.id, { pessoa, entra_em: dia, defasagem: defasagem === "" ? null : Number(defasagem) });
      props.aoIncluir(`${escolhida.nome} entrou na escala a partir de ${ddmm(dia)}. Os dias das outras pessoas não mudaram.`);
    } catch (x) {
      setErro(x instanceof Error ? x.message : "Não foi possível incluir a pessoa.");
      setEnviando(false);
    }
  }

  const onde = e.setor ? "do setor" : "da filial";
  return (
    <Dialog title="Incluir pessoa" description="Entram só os dias dela, pelas regras desta escala. Os dias das outras pessoas não mudam." onClose={props.aoFechar}>
      {!candidatas && !erro && <LoadingState label="Carregando as pessoas…" />}
      {candidatas && candidatas.length === 0 && <p>Todas as pessoas ativas {onde} já estão nesta escala.</p>}
      {candidatas && candidatas.length > 0 && (
        <>
          <div className="escala-form">
            <label className="form-field">
              <RotuloDoCampo ajuda={ajudaPessoa}>Pessoa</RotuloDoCampo>
              <select {...ajudaPessoa.campo} value={pessoa} onChange={(x) => escolher(x.target.value)}>
                <option value="">— escolha —</option>
                {candidatas.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome}
                    {p.funcao ? ` · ${p.funcao}` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="form-field">
              <RotuloDoCampo ajuda={ajudaEntrada}>Entra a partir de</RotuloDoCampo>
              <input
                type="date"
                {...ajudaEntrada.campo}
                min={e.dias[0].dia}
                max={ultimoDia}
                value={dia}
                disabled={!escolhida || depoisDoMes}
                onChange={(x) => setDia(x.target.value)}
              />
            </label>
            {ciclo > 1 && (
              <label className="form-field">
                Defasagem (opcional)
                <input type="number" min={0} max={ciclo - 1} value={defasagem} onChange={(x) => setDefasagem(x.target.value)} placeholder="a com menos gente" />
              </label>
            )}
          </div>
          {ciclo > 1 && <p className="muted">Defasagem: em que ponto do ciclo a pessoa começa (0 a {ciclo - 1}).</p>}
          {problema && <p className="form-error">{problema}</p>}
          {e.padrao.tipo === "FIVE_TWO" && <p className="muted">Se depois você usar Gerar de novo, as folgas de todos podem ser redistribuídas.</p>}
        </>
      )}
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      <div className="form-actions">
        {candidatas && candidatas.length > 0 && (
          <Button type="button" onClick={incluir} disabled={enviando || !escolhida || problema !== null}>
            {enviando ? "Incluindo…" : "Incluir"}
          </Button>
        )}
        <Button type="button" variant="secondary" onClick={props.aoFechar} disabled={enviando}>
          {candidatas && candidatas.length === 0 ? "Fechar" : "Cancelar"}
        </Button>
      </div>
    </Dialog>
  );
}

/** Tira do rascunho quem entrou por engano: só quem não está em nenhuma versão guardada. [5x2-4C] */
export function TirarPessoa(props: { escala: Escala; aoFechar: () => void; aoTirar: (mensagem: string) => void }) {
  const e = props.escala;
  const podem = e.pessoas.filter((p) => p.pode_tirar);
  const [pessoa, setPessoa] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const ajuda = useAjuda("escala.tirar_pessoa");
  const escolhida = podem.find((p) => p.id === pessoa) ?? null;

  async function tirar() {
    if (!escolhida) return;
    setEnviando(true);
    setErro(null);
    try {
      await tirarPessoaDaEscala(e.id, escolhida.id);
      props.aoTirar(`${escolhida.nome} saiu da escala. Os dias das outras pessoas não mudaram.`);
    } catch (x) {
      setErro(x instanceof Error ? x.message : "Não foi possível tirar a pessoa.");
      setEnviando(false);
    }
  }

  return (
    <Dialog title="Tirar da escala" description="Os dias da pessoa neste rascunho são apagados, inclusive os editados à mão. Os das outras não mudam." onClose={props.aoFechar}>
      <div className="escala-form">
        <label className="form-field">
          <RotuloDoCampo ajuda={ajuda}>Pessoa</RotuloDoCampo>
          <select {...ajuda.campo} value={pessoa} onChange={(x) => setPessoa(x.target.value)}>
            <option value="">— escolha —</option>
            {podem.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome}
                {p.funcao ? ` · ${p.funcao}` : ""}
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
        <Button type="button" onClick={tirar} disabled={enviando || !escolhida}>
          {enviando ? "Tirando…" : "Tirar da escala"}
        </Button>
        <Button type="button" variant="secondary" onClick={props.aoFechar} disabled={enviando}>
          Cancelar
        </Button>
      </div>
    </Dialog>
  );
}

/**
 * "Sai a partir de": a pessoa deixa esta escala num dia do mês, como na
 * transferência entre lojas. Os dias dela a partir da saída são apagados; os
 * anteriores e os dos outros não mudam. Cancelar devolve os dias.
 */
export function SaidaDaEscala(props: { escala: Escala; aoFechar: () => void; aoMudar: (mensagem: string) => void }) {
  const e = props.escala;
  const primeiro = e.dias[0].dia;
  const ultimo = e.dias[e.dias.length - 1].dia;
  const [pessoa, setPessoa] = useState("");
  const [dia, setDia] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const ajudaPessoa = useAjuda("escala.saida_pessoa");
  const ajudaDia = useAjuda("escala.saida_dia");
  const escolhida = e.pessoas.find((p) => p.id === pessoa) ?? null;
  const entrou = escolhida?.admitido_em && escolhida.admitido_em > primeiro ? escolhida.admitido_em : primeiro;
  const problema = !escolhida || !dia ? null : dia < primeiro || dia > ultimo ? "O dia da saída não é do mês da escala." : dia < entrou ? "O dia da saída é antes de a pessoa entrar na escala." : null;

  function escolher(id: string) {
    setPessoa(id);
    setDia(e.pessoas.find((p) => p.id === id)?.sai_em ?? "");
  }

  async function gravar(saiEm: string | null) {
    if (!escolhida) return;
    setEnviando(true);
    setErro(null);
    try {
      await marcarSaidaDaEscala(e.id, escolhida.id, saiEm);
      props.aoMudar(
        saiEm
          ? `${escolhida.nome} sai desta escala a partir de ${ddmm(saiEm)}. Os dias das outras pessoas não mudaram.`
          : `A saída de ${escolhida.nome} foi cancelada: os dias dela voltaram até o fim do mês.`,
      );
    } catch (x) {
      setErro(x instanceof Error ? x.message : "Não foi possível gravar a saída.");
      setEnviando(false);
    }
  }

  return (
    <Dialog
      title="Saída da escala"
      description="A partir do dia escolhido, os dias da pessoa nesta escala são apagados. Os dias anteriores e os das outras pessoas não mudam."
      onClose={props.aoFechar}
    >
      <div className="escala-form">
        <label className="form-field">
          <RotuloDoCampo ajuda={ajudaPessoa}>Pessoa</RotuloDoCampo>
          <select {...ajudaPessoa.campo} value={pessoa} onChange={(x) => escolher(x.target.value)}>
            <option value="">— escolha —</option>
            {e.pessoas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome}
                {p.funcao ? ` · ${p.funcao}` : ""}
                {p.sai_em ? ` · sai em ${ddmm(p.sai_em)}` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          <RotuloDoCampo ajuda={ajudaDia}>Sai a partir de</RotuloDoCampo>
          <input type="date" {...ajudaDia.campo} min={entrou} max={ultimo} value={dia} disabled={!escolhida} onChange={(x) => setDia(x.target.value)} />
        </label>
      </div>
      {problema && <p className="form-error">{problema}</p>}
      {escolhida && <p className="muted">Na transferência, use Incluir pessoa na escala da loja nova, a partir do mesmo dia.</p>}
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      <div className="form-actions">
        <Button type="button" onClick={() => gravar(dia)} disabled={enviando || !escolhida || !dia || problema !== null || dia === (escolhida?.sai_em ?? "")}>
          {enviando ? "Gravando…" : "Gravar a saída"}
        </Button>
        {escolhida?.sai_em && (
          <Button type="button" variant="secondary" onClick={() => gravar(null)} disabled={enviando}>
            Cancelar a saída
          </Button>
        )}
        <Button type="button" variant="secondary" onClick={props.aoFechar} disabled={enviando}>
          Fechar
        </Button>
      </div>
    </Dialog>
  );
}
