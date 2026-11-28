import {
  extractApiError,
  getApiBaseUrl,
  getCsrfToken,
} from "@/auth/services/auth.service";
import { runCodeInBrowser } from "./browser-execution.service";

export type ExecutionEngine = "browser" | "server";

export interface ExecutionResult {
  stdout: string;
  stderr: string;
  code: number | null;
  signal: string | null;
  engine?: ExecutionEngine;
  durationMs?: number;
}

export interface RunCodeParams {
  language: "javascript" | "python";
  code: string;
  stdin?: string;
  engine?: ExecutionEngine;
  onStatus?: (message: string) => void;
}

export async function runCodeOnServer({
  language,
  code,
  stdin,
  onStatus,
}: RunCodeParams): Promise<ExecutionResult> {
  onStatus?.("Ejecutando en el servidor…");
  const startedAt = performance.now();
  const csrf = getCsrfToken();
  const response = await fetch(`${getApiBaseUrl()}/api/execute`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
    },
    body: JSON.stringify({ language, code, stdin: stdin ?? "" }),
  });

  if (!response.ok) {
    throw await extractApiError(
      response,
      `Error ejecutando código (${response.status})`,
    );
  }

  const data = await response.json();

  return {
    stdout: data.stdout ?? "",
    stderr: data.stderr ?? "",
    code: data.exit_code ?? null,
    signal: null,
    engine: "server",
    durationMs: Math.max(1, Math.round(performance.now() - startedAt)),
  };
}

export async function runCode(params: RunCodeParams): Promise<ExecutionResult> {
  const engine = params.engine ?? "browser";
  if (engine === "server") {
    return runCodeOnServer(params);
  }
  return runCodeInBrowser(
    params.language,
    params.code,
    params.stdin ?? "",
    params.onStatus,
  );
}
