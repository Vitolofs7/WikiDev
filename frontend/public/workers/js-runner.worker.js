const MAX_OUTPUT_CHARS = 65_536;
const MAX_LINES = 500;

function formatValue(value, depth = 0, seen = new WeakSet()) {
  if (value === null) return "null";
  if (value === undefined) return "undefined";

  const type = typeof value;
  if (type === "string") return depth === 0 ? value : `'${value}'`;
  if (type === "number" || type === "boolean" || type === "bigint") {
    return String(value);
  }
  if (type === "symbol") return value.toString();
  if (type === "function") {
    return `[Function${value.name ? `: ${value.name}` : " (anonymous)"}]`;
  }

  if (value instanceof Error) {
    return value.stack || `${value.name}: ${value.message}`;
  }
  if (value instanceof Date) return value.toISOString();
  if (value instanceof RegExp) return value.toString();

  if (typeof value === "object") {
    if (seen.has(value)) return "[Circular]";
    if (depth > 4) return Array.isArray(value) ? "[Array]" : "[Object]";
    seen.add(value);

    if (value instanceof Map) {
      const entries = Array.from(value.entries())
        .map(
          ([k, v]) =>
            `${formatValue(k, depth + 1, seen)} => ${formatValue(v, depth + 1, seen)}`,
        )
        .join(", ");
      return `Map(${value.size}) { ${entries} }`;
    }

    if (value instanceof Set) {
      const items = Array.from(value.values())
        .map((v) => formatValue(v, depth + 1, seen))
        .join(", ");
      return `Set(${value.size}) { ${items} }`;
    }

    if (Array.isArray(value)) {
      const items = value.map((v) => formatValue(v, depth + 1, seen));
      return `[ ${items.join(", ")} ]`;
    }

    const keys = Object.keys(value);
    if (keys.length === 0) return "{}";
    const pairs = keys.map(
      (k) => `${k}: ${formatValue(value[k], depth + 1, seen)}`,
    );
    return `{ ${pairs.join(", ")} }`;
  }

  return String(value);
}

self.onmessage = async (event) => {
  const { id, code, stdin = "" } = event.data || {};
  const startedAt = performance.now();

  const stdoutLines = [];
  const stderrLines = [];
  let totalChars = 0;
  let truncated = false;

  const pushLine = (target, args) => {
    if (truncated) return;
    if (target.length >= MAX_LINES || totalChars >= MAX_OUTPUT_CHARS) {
      truncated = true;
      target.push("… [salida truncada por límite de tamaño]");
      return;
    }
    const line = args.map((arg) => formatValue(arg, 0)).join(" ");
    totalChars += line.length + 1;
    target.push(line);
  };

  const sandboxConsole = Object.freeze({
    log: (...args) => pushLine(stdoutLines, args),
    info: (...args) => pushLine(stdoutLines, args),
    debug: (...args) => pushLine(stdoutLines, args),
    dir: (obj) => pushLine(stdoutLines, [obj]),
    table: (data) => pushLine(stdoutLines, [data]),
    warn: (...args) => pushLine(stderrLines, args),
    error: (...args) => pushLine(stderrLines, args),
    clear: () => {
      stdoutLines.length = 0;
      stderrLines.length = 0;
      totalChars = 0;
      truncated = false;
    },
  });

  // Seguimos temporizadores pendientes para soportar Promises/setTimeout
  // (por ejemplo, main() sin await) sin esperar al timeout máximo.
  const nativeSetTimeout = self.setTimeout.bind(self);
  const nativeClearTimeout = self.clearTimeout.bind(self);
  const pendingTimers = new Set();
  const timerErrors = [];
  let notifyTimersDrained = null;

  const checkTimersDrained = () => {
    if (pendingTimers.size === 0 && notifyTimersDrained) {
      const resolve = notifyTimersDrained;
      notifyTimersDrained = null;
      resolve();
    }
  };

  const trackedSetTimeout = (fn, delay = 0, ...args) => {
    const safeDelay = Math.max(0, Math.min(Number(delay) || 0, 4500));
    let timerId;
    timerId = nativeSetTimeout(() => {
      pendingTimers.delete(timerId);
      try {
        if (typeof fn === "function") {
          fn(...args);
        }
      } catch (err) {
        timerErrors.push(err);
      } finally {
        Promise.resolve().then(checkTimersDrained);
      }
    }, safeDelay);
    pendingTimers.add(timerId);
    return timerId;
  };

  const trackedClearTimeout = (timerId) => {
    pendingTimers.delete(timerId);
    nativeClearTimeout(timerId);
    checkTimersDrained();
  };

  const stdinLines = String(stdin).split(/\r?\n/);
  let stdinCursor = 0;
  const readline = () =>
    stdinCursor < stdinLines.length ? stdinLines[stdinCursor++] : "";

  const onUnhandledRejection = (rejectionEvent) => {
    rejectionEvent.preventDefault();
    const reason = rejectionEvent.reason;
    const message =
      reason instanceof Error
        ? `${reason.name}: ${reason.message}`
        : formatValue(reason, 0);
    pushLine(stderrLines, [message]);
  };
  self.addEventListener("unhandledrejection", onUnhandledRejection);

  let exitCode = 0;

  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const runner = new AsyncFunction(
      "console",
      "setTimeout",
      "clearTimeout",
      "stdin",
      "readline",
      // Sombreado defensivo de APIs de red/almacenamiento/worker
      "fetch",
      "XMLHttpRequest",
      "importScripts",
      "WebSocket",
      "EventSource",
      "indexedDB",
      "caches",
      "BroadcastChannel",
      "postMessage",
      "close",
      "self",
      `"use strict";\n${code}`,
    );

    await runner(
      sandboxConsole,
      trackedSetTimeout,
      trackedClearTimeout,
      String(stdin),
      readline,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    );

    // Drenamos microtareas y esperamos a que terminen todos los setTimeout encadenados.
    while (true) {
      await Promise.resolve();
      if (pendingTimers.size > 0) {
        await new Promise((resolve) => {
          notifyTimersDrained = resolve;
        });
      }
      await new Promise((resolve) => nativeSetTimeout(resolve, 0));
      if (pendingTimers.size === 0) break;
    }

    if (timerErrors.length > 0) {
      exitCode = 1;
      for (const err of timerErrors) {
        pushLine(stderrLines, [
          err instanceof Error ? `${err.name}: ${err.message}` : String(err),
        ]);
      }
    }
  } catch (err) {
    exitCode = 1;
    const msg =
      err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    pushLine(stderrLines, [msg]);
  } finally {
    self.removeEventListener("unhandledrejection", onUnhandledRejection);
  }

  const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
  self.postMessage({
    type: "result",
    id,
    stdout: stdoutLines.join("\n"),
    stderr: stderrLines.join("\n"),
    code: exitCode,
    durationMs,
  });
};
