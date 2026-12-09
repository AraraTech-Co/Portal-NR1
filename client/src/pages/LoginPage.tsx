import { FormEvent, useEffect, useId, useRef, useState } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/auth/AuthContext";
import { Button } from "@/components/Button";
import { ComAjuda, RotuloDoCampo } from "@/components/Ajuda";
import { CANAL_BASE } from "@/lib/canal";
import { EXTERNO } from "@/api/auth";
import { lembrarFilial, useFiliaisDoLogin } from "@/lib/filial-do-login";
import "./login.css";

const MIN_SPEED = 18;
const MAX_SPEED = 110;
const ACCEL = 42;
const WALL_DAMP = 0.22;
const TURN_RATE = 0.22;
const REPEL_RADIUS = 150;
const REPEL_STRENGTH = 380;

function AsideWaves() {
  return (
    <>
      <span className="login-aside-wave login-aside-wave--a" />
      <span className="login-aside-wave login-aside-wave--b" />
      <span className="login-aside-wave login-aside-wave--c" />
    </>
  );
}

export function LoginPage() {
  const { user, booting, login } = useAuth();
  // A tela abre vazia: nenhum usuário nem senha vem escrito no código.
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  /*
    A filial vem primeiro, sempre: a mesma matrícula existe em CNPJs
    diferentes do grupo. Quem não tem ficha escolhe "Externo". [C3-2b]
  */
  const { filiais, carregando, escolhida, setEscolhida } = useFiliaisDoLogin(true);
  const externo = escolhida === EXTERNO;
  // A dica da filial descreve o seletor junto com o texto do "i". [U3-4]
  const idDicaFilial = useId();
  /* Recado de quem acabou de criar a senha no primeiro acesso. [C1-7] */
  const aviso = (useLocation().state as { aviso?: string } | null)?.aviso ?? null;

  const asideRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const mouseRef = useRef<{ x: number; y: number } | null>(null);
  const motionRef = useRef({
    x: 0,
    y: 0,
    angle: Math.PI * 0.28,
    speed: MIN_SPEED,
    ready: false,
  });

  useEffect(() => {
    const aside = asideRef.current;
    const mark = markRef.current;
    const surface = surfaceRef.current;
    if (!aside || !mark || !surface) return;

    const surfaceEl = surface;
    let rafId = 0;
    let lastTime = performance.now();

    function onPointerMove(e: PointerEvent) {
      const rect = aside!.getBoundingClientRect();
      mouseRef.current = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
    }

    function onPointerLeave() {
      mouseRef.current = null;
    }

    function ensureBounds() {
      const asideEl = aside!;
      const markEl = mark!;
      const maxX = Math.max(0, asideEl.clientWidth - markEl.offsetWidth);
      const maxY = Math.max(0, asideEl.clientHeight - markEl.offsetHeight);
      const motion = motionRef.current;

      if (!motion.ready) {
        motion.x = maxX * 0.55;
        motion.y = maxY * 0.18;
        motion.ready = true;
      }

      return { maxX, maxY };
    }

    function bounce(axis: "x" | "y") {
      const motion = motionRef.current;
      if (axis === "x") {
        motion.angle = Math.PI - motion.angle;
      } else {
        motion.angle = -motion.angle;
      }
      motion.speed = Math.max(MIN_SPEED, motion.speed * WALL_DAMP);
    }

    function tick(now: number) {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const { maxX, maxY } = ensureBounds();
      const motion = motionRef.current;
      const markEl = mark!;
      const size = markEl.offsetWidth;
      let cx = motion.x + size / 2;
      let cy = motion.y + size / 2;

      motion.angle += Math.sin(now * 0.00035) * TURN_RATE * dt;
      motion.speed = Math.min(MAX_SPEED, motion.speed + ACCEL * dt);

      let vx = Math.cos(motion.angle) * motion.speed;
      let vy = Math.sin(motion.angle) * motion.speed;

      const mouse = mouseRef.current;
      if (mouse) {
        const dx = cx - mouse.x;
        const dy = cy - mouse.y;
        const dist = Math.hypot(dx, dy) || 1;
        if (dist < REPEL_RADIUS) {
          const force = ((REPEL_RADIUS - dist) / REPEL_RADIUS) * REPEL_STRENGTH;
          vx += (dx / dist) * force;
          vy += (dy / dist) * force;
          motion.speed = Math.min(
            MAX_SPEED,
            Math.max(motion.speed, Math.hypot(vx, vy) * 0.55),
          );
        }
      }

      motion.x += vx * dt;
      motion.y += vy * dt;

      if (motion.x <= 0) {
        motion.x = 0;
        bounce("x");
      } else if (motion.x >= maxX) {
        motion.x = maxX;
        bounce("x");
      }

      if (motion.y <= 0) {
        motion.y = 0;
        bounce("y");
      } else if (motion.y >= maxY) {
        motion.y = maxY;
        bounce("y");
      }

      cx = motion.x + size / 2;
      cy = motion.y + size / 2;

      markEl.style.transform = `translate(${motion.x}px, ${motion.y}px)`;
      surfaceEl.style.transform = `translate(${cx}px, ${cy}px)`;
      surfaceEl.style.setProperty("--bubble-size", `${size}px`);

      rafId = requestAnimationFrame(tick);
    }

    aside.addEventListener("pointermove", onPointerMove);
    aside.addEventListener("pointerleave", onPointerLeave);
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      aside.removeEventListener("pointermove", onPointerMove);
      aside.removeEventListener("pointerleave", onPointerLeave);
    };
  }, []);

  if (!booting && user) {
    return (
      <Navigate
        to={user.must_change_password ? "/trocar-senha" : "/"}
        replace
      />
    );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(loginId, password, escolhida);
      lembrarFilial(escolhida);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha no login");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-panel">
        <p className="login-eyebrow label-cond">Arara · SST</p>
        <h1 className="login-brand">Portal NR-1</h1>
        <p className="login-lead muted">
          {/* Dizia só "login ou e-mail", e quem entrou pela planilha não tem
              esse login de cor. [B2-1-F] A filial vem antes. [C3-2b] */}
          Escolha onde você trabalha e entre com a sua matrícula ou o seu CPF.
        </p>
        {aviso && (
          <p className="login-notice" role="status">
            {aviso}
          </p>
        )}
        <form className="login-form" onSubmit={onSubmit}>
          <ComAjuda chave="entrada.filial">
            {(aj) => (
              <label className="login-field">
                <RotuloDoCampo ajuda={aj}>Onde você trabalha</RotuloDoCampo>
                <select
                  {...aj.campo}
                  aria-describedby={`${aj.campo["aria-describedby"]} ${idDicaFilial}`}
                  value={escolhida}
                  onChange={(e) => setEscolhida(e.target.value)}
                  disabled={carregando}
                  required
                >
                  <option value="" disabled>
                    {carregando ? "Carregando…" : "Escolha a filial"}
                  </option>
                  {filiais.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                  <option value={EXTERNO}>Externo</option>
                </select>
                <span className="muted" id={idDicaFilial}>
                  {externo
                    ? "Externo é para quem não tem ficha numa filial, como a administração central."
                    : "A mesma matrícula pode existir em outra filial: escolha a sua."}
                </span>
              </label>
            )}
          </ComAjuda>
          <ComAjuda chave="entrada.identificador">
            {(aj) => (
              <label className="login-field">
                {/* Dizia "Login ou e-mail", e quem entrou pela planilha precisava
                    decorar um nome.sobrenome que nunca viu. [B2-1-F] */}
                <RotuloDoCampo ajuda={aj}>
                  {externo ? "Login, e-mail ou CPF" : "Matrícula ou CPF"}
                </RotuloDoCampo>
                <input
                  {...aj.campo}
                  value={loginId}
                  onChange={(e) => setLoginId(e.target.value)}
                  autoComplete="username"
                  required
                />
              </label>
            )}
          </ComAjuda>
          <ComAjuda chave="entrada.senha">
            {(aj) => (
              <label className="login-field">
                <RotuloDoCampo ajuda={aj}>Senha</RotuloDoCampo>
                <input
                  {...aj.campo}
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </label>
            )}
          </ComAjuda>
          {error && <p className="login-error">{error}</p>}
          <Button type="submit" disabled={loading || booting || !escolhida}>
            {loading ? "Entrando…" : "Entrar"}
          </Button>
        </form>
        {/* Sem senha em papel: quem nunca entrou cria a própria. [C1-7] */}
        <p className="login-canal">
          <Link to="/primeiro-acesso">Primeiro acesso</Link>
          <span className="muted">
            {" "}
            — nunca entrou? Crie a sua senha com matrícula, CPF e nascimento.
          </span>
        </p>
        {/*
          Quem vai denunciar é muitas vezes quem não tem conta aqui —
          terceiro, candidato, quem já saiu — e a entrada não dizia que o
          canal existe. O endereço não leva a empresa: é a tela de lá que
          resolve, porque esta não sabe de quem é quem está olhando. [CB-63]
        */}
        <p className="login-canal">
          <Link to={CANAL_BASE}>Canal de denúncia</Link>
          <span className="muted">
            {" "}
            — enviar ou acompanhar um relato sem entrar.
          </span>
        </p>
      </div>
      <div className="login-aside login-aside-scene" aria-hidden ref={asideRef}>
        <svg className="login-aside-filters" aria-hidden>
          <filter
            id="login-water"
            x="-10%"
            y="-10%"
            width="120%"
            height="120%"
            filterUnits="objectBoundingBox"
          >
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.012 0.02"
              numOctaves="2"
              seed="3"
              result="noise"
            >
              <animate
                attributeName="baseFrequency"
                dur="14s"
                values="0.012 0.02;0.017 0.014;0.012 0.02"
                repeatCount="indefinite"
              />
            </feTurbulence>
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale="26"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </svg>

        <div className="login-aside-water">
          <div className="login-aside-caustics" />
          <div className="login-aside-waves">
            <AsideWaves />
          </div>
        </div>

        <div className="login-aside-surface" ref={surfaceRef}>
          <span className="login-aside-surface-ring login-aside-surface-ring--a" />
          <span className="login-aside-surface-ring login-aside-surface-ring--b" />
          <span className="login-aside-surface-ring login-aside-surface-ring--c" />
        </div>

        <div className="login-aside-mark" ref={markRef}>
          <div className="login-aside-mark-glass" />
        </div>
      </div>
    </div>
  );
}
