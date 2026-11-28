import { CheckCircle2, XCircle, Terminal } from "lucide-react";
import type { ExecutionResult } from "../services/execution.service";

interface CodeOutputProps {
  result: ExecutionResult | null;
  isRunning: boolean;
  statusMessage?: string | null;
  error: string | null;
}

export function CodeOutput({
  result,
  isRunning,
  statusMessage,
  error,
}: CodeOutputProps) {
  if (isRunning) {
    return (
      <div className="flex items-center gap-3 p-5">
        <div className="flex gap-1" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="h-2 w-2 animate-bounce rounded-full bg-(--accent-light)"
              style={{ animationDelay: `${i * 150}ms` }}
            />
          ))}
        </div>
        <span className="font-mono text-sm text-(--text-muted)">
          {statusMessage ?? "Ejecutando…"}
        </span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-start gap-2.5 p-5">
        <XCircle
          className="mt-0.5 h-5 w-5 shrink-0 text-(--error)"
          aria-hidden="true"
        />
        <span className="font-mono text-sm text-(--error)">{error}</span>
      </div>
    );
  }

  if (!result) {
    return (
      <div className="flex items-center gap-2.5 p-5 text-(--text-muted)">
        <Terminal className="h-4 w-4" aria-hidden="true" />
        <span className="font-mono text-sm">La salida aparecerá aquí…</span>
      </div>
    );
  }

  const engineLabel =
    result.engine === "server"
      ? "Servidor"
      : result.engine === "browser"
        ? "Navegador"
        : null;

  return (
    <div className="p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          {result.stdout && (
            <div className="flex items-start gap-3">
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-(--success)"
                aria-hidden="true"
              />
              <pre
                className="whitespace-pre-wrap font-mono text-sm leading-relaxed text-(--success)"
                data-code-output="stdout"
              >
                {result.stdout}
              </pre>
            </div>
          )}
          {result.stderr && (
            <div className="mt-2 flex items-start gap-3 first:mt-0">
              <XCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-(--error)"
                aria-hidden="true"
              />
              <pre
                className="whitespace-pre-wrap font-mono text-sm leading-relaxed text-(--error)"
                data-code-output="stderr"
              >
                {result.stderr}
              </pre>
            </div>
          )}
          {!result.stdout && !result.stderr && (
            <span className="font-mono text-sm text-(--text-muted)">
              (sin salida)
            </span>
          )}
        </div>

        {(engineLabel || result.durationMs !== undefined) && (
          <span className="shrink-0 rounded-md border border-(--border) bg-(--bg-2) px-2 py-0.5 font-mono text-[11px] tabular-nums text-(--text-muted)">
            {[
              engineLabel,
              result.durationMs !== undefined ? `${result.durationMs} ms` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
      </div>
    </div>
  );
}
