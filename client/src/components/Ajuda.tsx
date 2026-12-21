import { useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from "react";
// Caminho relativo: o teste do servidor renderiza este arquivo, sem o "@" do cliente.
import { textoDeAjuda, type ChaveDeAjuda } from "../lib/ajuda";
import {
  BALAO_FECHADO,
  esconderBalao,
  modoDoBalao,
  mostrarBalao,
  posicaoDoBalao,
  proximoEstado,
  type ModoDoBalao,
  type Ponteiro,
} from "../lib/ajuda/balao";
import "./ajuda.css";

/**
 * O "i" de ajuda ao lado do rótulo. O campo é nomeado só pelo texto do rótulo
 * (aria-labelledby) e descrito pelo texto da ajuda, num span oculto que existe
 * sempre (aria-describedby). O balão é só visual. Nada sai da tela: o texto
 * vem do catálogo, sem rede nem registro. [U3]
 */
export type Ajuda = {
  chave: ChaveDeAjuda | undefined;
  idDoRotulo: string;
  idDoTexto: string;
  /** Para espalhar no campo: <input {...ajuda.campo} />. */
  campo: { "aria-labelledby"?: string; "aria-describedby"?: string };
};

export function useAjuda(chave: ChaveDeAjuda | undefined): Ajuda {
  const id = useId();
  const idDoRotulo = `${id}rotulo`;
  const idDoTexto = `${id}ajuda`;
  return {
    chave,
    idDoRotulo,
    idDoTexto,
    campo: chave ? { "aria-labelledby": idDoRotulo, "aria-describedby": idDoTexto } : {},
  };
}

/** Para campo dentro de .map(): o hook fica num componente. */
export function ComAjuda({ chave, children }: { chave: ChaveDeAjuda; children: (ajuda: Ajuda) => ReactNode }) {
  return <>{children(useAjuda(chave))}</>;
}

/**
 * O texto do rótulo com o "i". Vai dentro do <label>. O texto oculto existe
 * sempre; o balão fica como filho direto do <label>, para, sem Popover API,
 * cair abaixo do campo.
 */
export function RotuloDoCampo({ ajuda, children }: { ajuda: Ajuda; children: ReactNode }) {
  const i = useBalao(ajuda.chave, ajuda.idDoRotulo, ajuda.idDoTexto);
  if (!ajuda.chave) return <span>{children}</span>;
  return (
    <>
      <span className="ajuda-rotulo">
        <span id={ajuda.idDoRotulo}>{children}</span>
        {i.botao}
      </span>
      <span id={ajuda.idDoTexto} className="sr-only">
        {textoDeAjuda(ajuda.chave)}
      </span>
      {i.balao}
    </>
  );
}

/** O "i" solto, para título de bloco ou coluna: o nome vem do `rotulo`. */
export function AjudaSolta({ chave, rotulo }: { chave: ChaveDeAjuda; rotulo: string }) {
  const id = useId();
  const i = useBalao(chave, `${id}rotulo`, `${id}ajuda`);
  return (
    <span className="ajuda-solta">
      {/* hidden: o leitor usa pelo id, mas o texto não entra no nome do título onde o "i" mora. */}
      <span id={`${id}rotulo`} hidden>
        {rotulo}
      </span>
      {i.botao}
      <span id={`${id}ajuda`} hidden>
        {textoDeAjuda(chave)}
      </span>
      {i.balao}
    </span>
  );
}

const ESPERA_PARA_ABRIR = 150;
const ESPERA_PARA_FECHAR = 120;

function useBalao(chave: ChaveDeAjuda | undefined, idDoRotulo: string, idDoTexto: string) {
  const idDoBotao = useId();
  const [estado, enviar] = useReducer(proximoEstado, BALAO_FECHADO);
  const [modo] = useState<ModoDoBalao>(() => modoDoBalao(typeof HTMLElement === "undefined" ? null : HTMLElement.prototype));
  const botao = useRef<HTMLButtonElement>(null);
  const balao = useRef<HTMLSpanElement>(null);
  const espera = useRef<number | undefined>(undefined);

  const agendar = (ms: number, acao: () => void) => {
    window.clearTimeout(espera.current);
    espera.current = window.setTimeout(acao, ms);
  };
  useEffect(() => () => window.clearTimeout(espera.current), []);

  // Mostrar e posicionar; no modo em linha, o estado basta.
  useLayoutEffect(() => {
    const el = balao.current;
    const ancora = botao.current;
    if (!el || !ancora || modo !== "popover") return;
    if (!estado.aberto) {
      esconderBalao(el, modo);
      return;
    }
    mostrarBalao(el, modo);
    const r = ancora.getBoundingClientRect();
    const p = posicaoDoBalao(r, { width: el.offsetWidth, height: el.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
    el.style.top = `${p.top}px`;
    el.style.left = `${p.left}px`;
    el.dataset.lado = p.lado;
  }, [estado.aberto, modo]);

  // Aberto: Esc, toque ou clique fora e rolar a tela fecham.
  useEffect(() => {
    if (!estado.aberto) return;
    const dentro = (alvo: EventTarget | null) =>
      alvo instanceof Node && (botao.current?.contains(alvo) || balao.current?.contains(alvo));
    const tecla = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault(); // não fecha a janela (Dialog) junto
      e.stopPropagation();
      enviar({ tipo: "esc" });
    };
    const fora = (e: PointerEvent) => {
      if (!dentro(e.target)) enviar({ tipo: "fora" });
    };
    const rolar = (e: Event) => {
      if (modo === "popover" && !dentro(e.target)) enviar({ tipo: "fora" });
    };
    document.addEventListener("keydown", tecla, true);
    document.addEventListener("pointerdown", fora, true);
    window.addEventListener("scroll", rolar, true);
    window.addEventListener("resize", rolar);
    return () => {
      document.removeEventListener("keydown", tecla, true);
      document.removeEventListener("pointerdown", fora, true);
      window.removeEventListener("scroll", rolar, true);
      window.removeEventListener("resize", rolar);
    };
  }, [estado.aberto, modo]);

  const ponteiro = (t: string): Ponteiro => (t === "touch" || t === "pen" ? t : "mouse");

  if (!chave) return { botao: null, balao: null };
  return {
    botao: (
      <button
        ref={botao}
        id={idDoBotao}
        type="button"
        className="ajuda-i"
        aria-label="Ajuda:"
        aria-labelledby={`${idDoBotao} ${idDoRotulo}`}
        aria-describedby={idDoTexto}
        aria-expanded={estado.aberto}
        data-chave={chave}
        onPointerDown={(e) => enviar({ tipo: "ponteiro", ponteiro: ponteiro(e.pointerType) })}
        onPointerEnter={(e) => {
          const p = ponteiro(e.pointerType);
          if (p === "mouse") agendar(ESPERA_PARA_ABRIR, () => enviar({ tipo: "entrar", ponteiro: p }));
          else enviar({ tipo: "entrar", ponteiro: p });
        }}
        onPointerLeave={(e) => {
          const p = ponteiro(e.pointerType);
          if (p === "mouse") agendar(ESPERA_PARA_FECHAR, () => enviar({ tipo: "sair", ponteiro: p }));
        }}
        onKeyDown={() => enviar({ tipo: "tecla" })}
        onFocus={() => enviar({ tipo: "foco" })}
        onBlur={() => enviar({ tipo: "desfoco" })}
        onClick={() => enviar({ tipo: "clique" })}
      >
        <span aria-hidden="true">i</span>
      </button>
    ),
    balao:
      modo === "popover" || estado.aberto ? (
        <span
          ref={balao}
          className={`ajuda-balao${modo === "em-linha" ? " ajuda-em-linha" : ""}`}
          aria-hidden="true"
          {...(modo === "popover" ? { popover: "manual" as const } : {})}
          onPointerEnter={(e) => {
            if (ponteiro(e.pointerType) === "mouse") window.clearTimeout(espera.current);
          }}
          onPointerLeave={(e) => {
            const p = ponteiro(e.pointerType);
            if (p === "mouse") agendar(ESPERA_PARA_FECHAR, () => enviar({ tipo: "sair", ponteiro: p }));
          }}
          // O balão mora dentro do <label>: sem isto, clicar no texto ativaria o campo.
          onClick={(e) => e.preventDefault()}
        >
          {textoDeAjuda(chave)}
        </span>
      ) : null,
  };
}
