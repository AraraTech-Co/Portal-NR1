import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { criarDoAssistente, fetchModelosBase, type ModeloBase } from "@/api/ferramenta-contrato";
import { Button } from "@/components/Button";
import { DocumentoMarkdown } from "@/components/DocumentoMarkdown";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import { AprendaComoFazer } from "@/components/AprendaComoFazer";
import { AVISO_DE_APOIO } from "@/lib/escala";
import { escaparMarkdown } from "@/lib/markdown";
import { montarRegimento, nadaTocado } from "@/lib/regimento";
import "./contrato.css";

type Secao = { titulo: string; base: string; texto: string; incluida: boolean };

/** A prévia: cada variável aparece pelo nome, entre colchetes, como no editor. */
const comExemplo = (corpo: string) => corpo.replace(/\{\{([a-z][a-z0-9_]*)\}\}/g, (_t, k: string) => escaparMarkdown(`[${k}]`));

/**
 * O assistente do regimento interno: as seções do modelo-base, cada uma com
 * "Incluir" e o texto editável. Criar manda o corpo montado; a partir daí o
 * regimento é um texto só, no editor do modelo. Se nada foi tocado, vai sem
 * corpo e o servidor copia o texto-base, para o modelo ser idêntico ao
 * validado. O servidor não conhece seção: a regra de ter ao menos uma é desta
 * tela. [R1] [R5] [A2]
 */
export function RegimentoAssistentePage() {
  const navigate = useNavigate();
  const [base, setBase] = useState<ModeloBase | null>(null);
  const [nome, setNome] = useState("");
  const [preambulo, setPreambulo] = useState("");
  const [secoes, setSecoes] = useState<Secao[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    fetchModelosBase()
      .then((r) => {
        const b = r.modelos.find((m) => m.tipo === "INTERNAL_RULES" && m.secoes);
        if (!b) return setErro("Modelo-base do regimento não encontrado.");
        setBase(b);
        setNome(b.nome);
        setPreambulo(b.preambulo ?? "");
        setSecoes((b.secoes ?? []).map((s) => ({ titulo: s.titulo, base: s.corpo, texto: s.corpo, incluida: true })));
      })
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar o modelo-base."));
  }, []);

  const corpo = useMemo(() => montarRegimento(preambulo, secoes), [preambulo, secoes]);
  const algumaIncluida = secoes.some((s) => s.incluida);

  const mudar = (i: number, parte: Partial<Secao>) => setSecoes((atual) => atual.map((s, j) => (j === i ? { ...s, ...parte } : s)));

  async function criar() {
    if (!base) return;
    setErro(null);
    setEnviando(true);
    try {
      const intocado = nadaTocado({ preambulo: base.preambulo ?? "", secoes: base.secoes ?? [] }, preambulo, secoes);
      const r = await criarDoAssistente(base.chave, nome, intocado ? undefined : corpo);
      navigate(`/contratos/modelos/${encodeURIComponent(r.modelo.id)}`);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao criar o modelo.");
      setEnviando(false);
    }
  }

  if (!base) {
    return erro ? (
      <p className="form-error" role="alert">
        {erro}
      </p>
    ) : (
      <LoadingState label="Carregando o modelo-base…" />
    );
  }

  return (
    <div className="contrato-pagina">
      <PageHeader title="Regimento interno: assistente" description={`A partir do modelo-base, versão ${base.versao}. Depois de criado, o texto se edita no editor do modelo.`} />
      <div className="form-actions">
        <Link to="/contratos">← Modelos</Link>
      </div>
      <p className="contrato-aviso">
        {AVISO_DE_APOIO} O texto-base é um esqueleto A VALIDAR JURIDICAMENTE. Jornada, horários e a forma do ponto entram como campos, preenchidos ao
        gerar.
      </p>
      <AprendaComoFazer tela="regimento" />

      <div className="contrato-editor">
        <div>
          <label className="form-field">
            Nome do modelo
            <input value={nome} maxLength={120} onChange={(e) => setNome(e.target.value)} />
          </label>
          <label className="form-field">
            Abertura
            <textarea className="regimento-texto" value={preambulo} onChange={(e) => setPreambulo(e.target.value)} />
          </label>
          {secoes.map((s, i) => (
            <fieldset key={s.titulo} className="form-section regimento-secao">
              <legend>
                <label className="form-check">
                  <input type="checkbox" checked={s.incluida} onChange={(e) => mudar(i, { incluida: e.target.checked })} /> {s.titulo}
                </label>
              </legend>
              {s.incluida && (
                <>
                  <textarea className="regimento-texto" aria-label={`Texto da seção ${s.titulo}`} value={s.texto} onChange={(e) => mudar(i, { texto: e.target.value })} />
                  {s.texto !== s.base && (
                    <Button type="button" variant="secondary" onClick={() => mudar(i, { texto: s.base })}>
                      Voltar ao texto-base
                    </Button>
                  )}
                </>
              )}
            </fieldset>
          ))}
        </div>
        <div>
          <strong>Prévia</strong>
          <div className="contrato-previa">
            <DocumentoMarkdown>{comExemplo(corpo)}</DocumentoMarkdown>
          </div>
        </div>
      </div>

      {!algumaIncluida && <p className="form-hint">Inclua ao menos uma seção.</p>}
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      <div className="form-actions">
        <Button type="button" disabled={!algumaIncluida || !nome.trim() || enviando} onClick={() => void criar()}>
          Criar modelo
        </Button>
      </div>
    </div>
  );
}
