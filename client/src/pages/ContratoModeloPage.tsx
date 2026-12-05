import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ROTULO_DO_TIPO, arquivarModelo, atualizarModelo, fetchModelo, type Modelo } from "@/api/ferramenta-contrato";
import { Button } from "@/components/Button";
import { DocumentoMarkdown } from "@/components/DocumentoMarkdown";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import { AVISO_DE_APOIO } from "@/lib/escala";
import { escaparMarkdown } from "@/lib/markdown";
import { useModuleAccess } from "@/lib/module-access";
import { SeloJuridico } from "./ContratosPage";
import "./contrato.css";

/** O que cada tipo pode usar da ficha ou do cadastro, como o servidor confere. [R2] */
const DISPONIVEIS = {
  CONTRACT: "nome, cpf, matricula, cargo, admissao, nascimento, unidade, endereco_unidade, empregador, cnpj, rg, ctps, pis, endereco, data_de_hoje, canal_de_denuncia",
  INTERNAL_RULES: "empregador, cnpj, unidade, endereco_unidade, data_de_hoje, canal_de_denuncia. Dados de pessoa e salário não entram no regimento",
} as const;

/** A prévia do editor: cada variável aparece pelo nome, entre colchetes, sem dado de ninguém. */
const comExemplo = (corpo: string) => corpo.replace(/\{\{([a-z][a-z0-9_]*)\}\}/g, (_t, k: string) => escaparMarkdown(`[${k}]`));

/**
 * O editor do modelo: texto à esquerda, prévia à direita, e as variáveis que
 * o servidor reconheceu. Salvar manda a versão aberta; se outra pessoa salvou
 * antes, o servidor responde 409 e nada muda. [F3] [A1] [A5] [B2]
 */
export function ContratoModeloPage() {
  const { id = "" } = useParams();
  const { canWrite } = useModuleAccess("ferramenta_contrato");
  const [modelo, setModelo] = useState<Modelo | null>(null);
  const [nome, setNome] = useState("");
  const [corpo, setCorpo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  function carregar(m: Modelo) {
    setModelo(m);
    setNome(m.nome);
    setCorpo(m.corpo);
  }

  useEffect(() => {
    fetchModelo(id)
      .then((r) => carregar(r.modelo))
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar o modelo."));
  }, [id]);

  const previa = useMemo(() => comExemplo(corpo), [corpo]);

  if (!modelo) {
    return erro ? (
      <p className="form-error" role="alert">
        {erro}
      </p>
    ) : (
      <LoadingState label="Carregando o modelo…" />
    );
  }

  const arquivado = Boolean(modelo.arquivado_em);
  const mudou = nome !== modelo.nome || corpo !== modelo.corpo;
  const editavel = canWrite && !arquivado;

  async function salvar() {
    if (!modelo) return;
    setErro(null);
    setAviso(null);
    setEnviando(true);
    try {
      const r = await atualizarModelo(modelo.id, {
        versao: modelo.versao,
        ...(nome !== modelo.nome ? { nome } : {}),
        ...(corpo !== modelo.corpo ? { corpo } : {}),
      });
      carregar(r.modelo);
      setAviso(`Modelo salvo. Versão ${r.modelo.versao}.`);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao salvar.");
    } finally {
      setEnviando(false);
    }
  }

  async function arquivar() {
    if (!modelo || !window.confirm("Arquivar este modelo? Ele sai da lista para gerar; os documentos já gerados não mudam.")) return;
    setErro(null);
    try {
      await arquivarModelo(modelo.id);
      const r = await fetchModelo(modelo.id);
      carregar(r.modelo);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao arquivar.");
    }
  }

  return (
    <div className="contrato-pagina">
      <PageHeader title={modelo.nome} description={`${ROTULO_DO_TIPO[modelo.tipo]} · versão ${modelo.versao}${modelo.base ? ` · copiado do modelo-base ${modelo.base.chave}, versão ${modelo.base.versao}` : ""}`} />
      <div className="form-actions">
        <Link to="/contratos">← Modelos</Link>
        <SeloJuridico situacao={modelo.situacao_juridica} />
        {!arquivado && canWrite && (
          <Link className="btn btn-primary" to={`/contratos/modelos/${encodeURIComponent(modelo.id)}/gerar`}>
            Gerar documento
          </Link>
        )}
      </div>
      <p className="contrato-aviso">
        {AVISO_DE_APOIO} O texto-base é um esqueleto A VALIDAR JURIDICAMENTE. Prazos, jornada e valores entram como campos, preenchidos ao gerar.
      </p>
      {arquivado && <p className="contrato-aviso">Modelo arquivado: só leitura.</p>}

      <label className="form-field">
        Nome do modelo
        <input value={nome} maxLength={120} disabled={!editavel} onChange={(e) => setNome(e.target.value)} />
      </label>

      <div className="contrato-editor">
        <label className="form-field">
          Texto (Markdown)
          <textarea value={corpo} disabled={!editavel} spellCheck onChange={(e) => setCorpo(e.target.value)} />
        </label>
        <div>
          <strong>Prévia</strong>
          <div className="contrato-previa">
            <DocumentoMarkdown>{previa}</DocumentoMarkdown>
          </div>
        </div>
      </div>

      <section className="form-section">
        <h2>Variáveis deste modelo (como foi salvo)</h2>
        <p>
          Da ficha:{" "}
          {modelo.variaveis.da_ficha.length === 0 ? "nenhuma" : modelo.variaveis.da_ficha.map((k) => <code key={k}>{`{{${k}}}`} </code>)}
        </p>
        <p>
          Campos livres, pedidos ao gerar:{" "}
          {modelo.variaveis.livres.length === 0 ? "nenhum" : modelo.variaveis.livres.map((k) => <code key={k}>{`{{${k}}}`} </code>)}
        </p>
        {modelo.tipo === "CONTRACT" && (
          <p>
            Salário: {modelo.variaveis.tem_salario ? <code>{"{{salario}}"}</code> : "não aparece"}. Ele é digitado só na impressão e nunca é gravado.
          </p>
        )}
        <p className="form-hint">
          Disponíveis: {DISPONIVEIS[modelo.tipo]}. O canal de denúncia é preenchido com o endereço desta empresa ao gerar. Use sempre{" "}
          {"{{chave}}"}, em minúsculas e sem espaço.
        </p>
      </section>

      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      {aviso && <p className="form-success">{aviso}</p>}
      {editavel && (
        <div className="form-actions">
          <Button type="button" disabled={!mudou || enviando} onClick={salvar}>
            Salvar
          </Button>
          <Button type="button" variant="secondary" onClick={arquivar}>
            Arquivar
          </Button>
        </div>
      )}
    </div>
  );
}
