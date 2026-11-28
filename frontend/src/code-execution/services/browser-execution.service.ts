import type { ExecutionResult } from "./execution.service";

const JS_TIMEOUT_MS = 5_000;
const PYTHON_INIT_TIMEOUT_MS = 45_000;
const PYTHON_EXEC_TIMEOUT_MS = 10_000;

let nextRequestId = 1;
let pyodideWorker: Worker | null = null;
let pyodideQueue: Promise<unknown> = Promise.resolve();

function resetPyodideWorker() {
  if (pyodideWorker) {
    pyodideWorker.terminate();
    pyodideWorker = null;
  }
}

function getPyodideWorker(): Worker {
  if (!pyodideWorker) {
    pyodideWorker = new Worker("/workers/pyodide-runner.worker.js");
  }
  return pyodideWorker;
}

export function runJavaScriptInBrowser(
  code: string,
  stdin = "",
  onStatus?: (message: string) => void,
): Promise<ExecutionResult> {
  if (typeof window === "undefined" || typeof Worker === "undefined") {
    return Promise.reject(
      new Error("Tu navegador no soporta Web Workers para ejecutar código."),
    );
  }

  onStatus?.("Ejecutando JavaScript en Web Worker…");

  return new Promise((resolve, reject) => {
    const id = nextRequestId++;
    const worker = new Worker("/workers/js-runner.worker.js");
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      worker.terminate();
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        stdout: "",
        stderr: `Tiempo límite excedido (${JS_TIMEOUT_MS / 1000} s). Revisa si hay un bucle infinito.`,
        code: 124,
        signal: "TIMEOUT",
        engine: "browser",
        durationMs: JS_TIMEOUT_MS,
      });
    }, JS_TIMEOUT_MS);

    worker.onmessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || data.id !== id || settled) return;
      settled = true;
      cleanup();
      resolve({
        stdout: data.stdout ?? "",
        stderr: data.stderr ?? "",
        code: data.code ?? 0,
        signal: null,
        engine: "browser",
        durationMs: data.durationMs,
      });
    };

    worker.onerror = (event: ErrorEvent) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new Error(
          event.message || "Error al iniciar el Web Worker de JavaScript.",
        ),
      );
    };

    worker.postMessage({ id, code, stdin });
  });
}

function executePythonOnce(
  code: string,
  stdin: string,
  onStatus?: (message: string) => void,
): Promise<ExecutionResult> {
  if (typeof window === "undefined" || typeof Worker === "undefined") {
    return Promise.reject(
      new Error("Tu navegador no soporta Web Workers para ejecutar Python."),
    );
  }

  return new Promise((resolve, reject) => {
    const id = nextRequestId++;
    const worker = getPyodideWorker();
    let settled = false;
    let execTimer: number | null = null;

    const clearTimers = () => {
      window.clearTimeout(initTimer);
      if (execTimer !== null) window.clearTimeout(execTimer);
    };

    const detach = () => {
      clearTimers();
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
    };

    const initTimer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      detach();
      resetPyodideWorker();
      reject(
        new Error(
          "No se pudo cargar Pyodide (WebAssembly) a tiempo. Comprueba tu conexión o cambia al modo Servidor.",
        ),
      );
    }, PYTHON_INIT_TIMEOUT_MS);

    const startExecTimer = () => {
      window.clearTimeout(initTimer);
      execTimer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        detach();
        resetPyodideWorker();
        resolve({
          stdout: "",
          stderr: `Tiempo límite excedido (${PYTHON_EXEC_TIMEOUT_MS / 1000} s). Revisa si hay un bucle infinito.`,
          code: 124,
          signal: "TIMEOUT",
          engine: "browser",
          durationMs: PYTHON_EXEC_TIMEOUT_MS,
        });
      }, PYTHON_EXEC_TIMEOUT_MS);
    };

    const handleMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || data.id !== id || settled) return;

      if (data.type === "status") {
        onStatus?.(data.message);
        return;
      }

      if (data.type === "running") {
        onStatus?.(data.message);
        startExecTimer();
        return;
      }

      if (data.type === "result") {
        settled = true;
        detach();
        resolve({
          stdout: data.stdout ?? "",
          stderr: data.stderr ?? "",
          code: data.code ?? 0,
          signal: null,
          engine: "browser",
          durationMs: data.durationMs,
        });
        return;
      }

      if (data.type === "error") {
        settled = true;
        detach();
        resetPyodideWorker();
        reject(new Error(data.message || "Error ejecutando Python (WASM)."));
      }
    };

    const handleError = (event: ErrorEvent) => {
      if (settled) return;
      settled = true;
      detach();
      resetPyodideWorker();
      reject(
        new Error(
          event.message || "Error al cargar el Web Worker de Python (Pyodide).",
        ),
      );
    };

    worker.addEventListener("message", handleMessage);
    worker.addEventListener("error", handleError);
    worker.postMessage({ id, code, stdin });
  });
}

export function runPythonInBrowser(
  code: string,
  stdin = "",
  onStatus?: (message: string) => void,
): Promise<ExecutionResult> {
  // Serializamos ejecuciones sobre el singleton Pyodide para evitar solapes
  // si el usuario pulsa Ejecutar en dos bloques seguidos.
  const task = pyodideQueue.then(
    () => executePythonOnce(code, stdin, onStatus),
    () => executePythonOnce(code, stdin, onStatus),
  );
  pyodideQueue = task.catch(() => {});
  return task;
}

export function runCodeInBrowser(
  language: "javascript" | "python",
  code: string,
  stdin = "",
  onStatus?: (message: string) => void,
): Promise<ExecutionResult> {
  if (language === "javascript") {
    return runJavaScriptInBrowser(code, stdin, onStatus);
  }
  return runPythonInBrowser(code, stdin, onStatus);
}
