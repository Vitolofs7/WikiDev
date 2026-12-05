"use client";

import { useRef, useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Logo } from "@/shared/components/Logo";
import { useAuth } from "../context/AuthProvider";

type AccessMode = "login" | "register";

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent-light)";

const INPUT_CLASS = `w-full rounded-xl border border-(--border) bg-(--bg) px-4 py-2.5 text-sm text-(--text) transition-colors placeholder:text-(--text-muted) focus:border-(--accent)/70 ${FOCUS_RING}`;

export function PrivateAppGuard({ children }: { children: React.ReactNode }) {
  const { user, loading, login, register } = useAuth();
  const [mode, setMode] = useState<AccessMode>("login");
  const [identifier, setIdentifier] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingMessage, setPendingMessage] = useState<string | null>(null);

  const loginTabRef = useRef<HTMLButtonElement>(null);
  const registerTabRef = useRef<HTMLButtonElement>(null);

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-(--bg) px-4 text-(--text)">
        <div
          role="status"
          aria-live="polite"
          className="inline-flex items-center gap-3 rounded-xl border border-(--border) bg-(--bg-2) px-5 py-3.5 text-sm text-(--text-secondary)"
        >
          <Loader2
            aria-hidden="true"
            className="h-4 w-4 animate-spin text-(--accent-light)"
          />
          <span>Verificando sesión…</span>
        </div>
      </main>
    );
  }

  if (user !== null) {
    return <>{children}</>;
  }

  const switchMode = (nextMode: AccessMode) => {
    setMode(nextMode);
    setError(null);
    setPendingMessage(null);
  };

  const handleTabKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    current: AccessMode,
  ) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const nextMode: AccessMode = current === "login" ? "register" : "login";
    switchMode(nextMode);
    if (nextMode === "login") {
      loginTabRef.current?.focus();
    } else {
      registerTabRef.current?.focus();
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === "login") {
        await login(identifier, password);
        setPassword("");
      } else {
        const outcome = await register(username, email, password);
        setPassword("");
        if (outcome.status === "pending") {
          setPendingMessage(outcome.message);
          setUsername("");
          setEmail("");
        }
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Error inesperado de autenticación",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-(--bg) px-4 py-12 text-(--text)">
      <div className="w-full max-w-md">
        <div className="mb-8 flex justify-center">
          <Logo />
        </div>

        <section
          aria-labelledby="private-access-title"
          className="rounded-2xl border border-(--border) bg-(--bg-2) p-6 sm:p-8"
        >
          <h1
            id="private-access-title"
            className="font-display text-2xl font-semibold tracking-[-0.02em] text-(--text)"
          >
            Acceso privado
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-(--text-secondary)">
            Inicia sesión con tu cuenta o solicita acceso al administrador.
          </p>

          <div
            role="tablist"
            aria-label="Opciones de acceso"
            className="mt-6 grid grid-cols-2 gap-1 rounded-xl border border-(--border) bg-(--bg) p-1"
          >
            <button
              ref={loginTabRef}
              id="private-tab-login"
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              aria-controls="private-access-panel"
              tabIndex={mode === "login" ? 0 : -1}
              onClick={() => switchMode("login")}
              onKeyDown={(e) => handleTabKeyDown(e, "login")}
              className={`h-9 rounded-lg px-3 text-sm font-medium transition-colors ${FOCUS_RING} ${
                mode === "login"
                  ? "bg-(--accent-soft) text-(--accent-light)"
                  : "text-(--text-muted) hover:text-(--text)"
              }`}
            >
              Iniciar sesión
            </button>
            <button
              ref={registerTabRef}
              id="private-tab-register"
              type="button"
              role="tab"
              aria-selected={mode === "register"}
              aria-controls="private-access-panel"
              tabIndex={mode === "register" ? 0 : -1}
              onClick={() => switchMode("register")}
              onKeyDown={(e) => handleTabKeyDown(e, "register")}
              className={`h-9 rounded-lg px-3 text-sm font-medium transition-colors ${FOCUS_RING} ${
                mode === "register"
                  ? "bg-(--accent-soft) text-(--accent-light)"
                  : "text-(--text-muted) hover:text-(--text)"
              }`}
            >
              Solicitar acceso
            </button>
          </div>

          <div
            id="private-access-panel"
            role="tabpanel"
            aria-labelledby={
              mode === "login" ? "private-tab-login" : "private-tab-register"
            }
            className="mt-6"
          >
            {pendingMessage ? (
              <div className="space-y-4">
                <div className="flex items-start gap-3.5 rounded-xl border border-(--border) bg-(--bg) p-4">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-(--accent-soft) text-(--accent-light)">
                    <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="font-display text-base font-semibold text-(--text)">
                      Solicitud enviada
                    </h2>
                    <p className="mt-1 text-sm leading-relaxed text-(--text-secondary)">
                      {pendingMessage}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => switchMode("login")}
                  className={`h-10 w-full rounded-lg bg-(--accent) px-4 text-sm font-semibold text-(--accent-fg) transition-colors hover:bg-(--accent-light) ${FOCUS_RING}`}
                >
                  Volver a iniciar sesión
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                {mode === "login" ? (
                  <div>
                    <label
                      htmlFor="private-guard-identifier"
                      className="mb-1.5 block text-xs font-medium text-(--text-secondary)"
                    >
                      Usuario o correo electrónico
                    </label>
                    <input
                      id="private-guard-identifier"
                      name="identifier"
                      type="text"
                      required
                      minLength={3}
                      maxLength={255}
                      autoComplete="username"
                      spellCheck={false}
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      className={INPUT_CLASS}
                      placeholder="usuario o correo@ejemplo.com"
                    />
                  </div>
                ) : (
                  <>
                    <div>
                      <label
                        htmlFor="private-guard-username"
                        className="mb-1.5 block text-xs font-medium text-(--text-secondary)"
                      >
                        Nombre de usuario
                      </label>
                      <input
                        id="private-guard-username"
                        name="username"
                        type="text"
                        required
                        minLength={3}
                        maxLength={50}
                        pattern="^[a-zA-Z0-9_-]{3,50}$"
                        title="Entre 3 y 50 caracteres: letras, números, guion o guion bajo"
                        autoComplete="username"
                        spellCheck={false}
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        className={INPUT_CLASS}
                        placeholder="mi_usuario"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="private-guard-email"
                        className="mb-1.5 block text-xs font-medium text-(--text-secondary)"
                      >
                        Correo electrónico
                      </label>
                      <input
                        id="private-guard-email"
                        name="email"
                        type="email"
                        required
                        maxLength={255}
                        autoComplete="email"
                        spellCheck={false}
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className={INPUT_CLASS}
                        placeholder="correo@ejemplo.com"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label
                    htmlFor="private-guard-password"
                    className="mb-1.5 block text-xs font-medium text-(--text-secondary)"
                  >
                    Contraseña
                  </label>
                  <input
                    id="private-guard-password"
                    name="password"
                    type="password"
                    required
                    minLength={mode === "register" ? 10 : 1}
                    maxLength={128}
                    autoComplete={
                      mode === "login" ? "current-password" : "new-password"
                    }
                    aria-describedby={
                      mode === "register"
                        ? "private-guard-password-hint"
                        : undefined
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={INPUT_CLASS}
                    placeholder="••••••••••"
                  />
                  {mode === "register" && (
                    <p
                      id="private-guard-password-hint"
                      className="mt-1.5 text-xs tabular-nums text-(--text-muted)"
                    >
                      Mínimo 10 caracteres con mayúsculas, minúsculas, números y
                      símbolo.
                    </p>
                  )}
                </div>

                {error && (
                  <div
                    role="alert"
                    className="rounded-xl border border-(--error)/30 bg-(--error)/10 px-3.5 py-2.5 text-xs leading-relaxed text-(--error)"
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className={`h-10 w-full rounded-lg bg-(--accent) px-4 text-sm font-semibold text-(--accent-fg) transition-colors hover:bg-(--accent-light) disabled:opacity-50 ${FOCUS_RING}`}
                >
                  {submitting
                    ? "Procesando…"
                    : mode === "login"
                      ? "Iniciar sesión"
                      : "Solicitar acceso"}
                </button>
              </form>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
