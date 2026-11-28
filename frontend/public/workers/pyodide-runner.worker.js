const PYODIDE_VERSION = "0.27.5";
const PYODIDE_INDEX_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

let pyodideInstance = null;
let pyodideLoadingPromise = null;

const PYTHON_EXEC_HARNESS = `
import io
import sys
import traceback

MAX_OUTPUT_CHARS = 65536

class _CappedStringIO(io.StringIO):
    def __init__(self, limit=MAX_OUTPUT_CHARS):
        super().__init__()
        self._limit = limit
        self._truncated = False

    def write(self, s):
        if self._truncated:
            return 0
        remaining = self._limit - self.tell()
        if len(s) > remaining:
            super().write(s[:max(0, remaining)])
            super().write("\\n… [salida truncada por límite de tamaño]")
            self._truncated = True
            return remaining
        return super().write(s)

def __wikidev_exec__(user_code, stdin_text):
    out_buf = _CappedStringIO()
    err_buf = _CappedStringIO()
    old_stdout, old_stderr, old_stdin = sys.stdout, sys.stderr, sys.stdin
    sys.stdout = out_buf
    sys.stderr = err_buf
    sys.stdin = io.StringIO(stdin_text)
    exit_code = 0

    try:
        compiled = compile(user_code, "<main>", "exec")
        namespace = {"__name__": "__main__"}
        exec(compiled, namespace)
    except SystemExit as exc:
        if isinstance(exc.code, int):
            exit_code = exc.code
        elif exc.code:
            err_buf.write(str(exc.code) + "\\n")
            exit_code = 1
    except SyntaxError:
        exit_code = 1
        err_buf.write("".join(traceback.format_exception_only(*sys.exc_info()[:2])))
    except BaseException:
        exit_code = 1
        exc_type, exc_value, exc_tb = sys.exc_info()
        tb = exc_tb
        # Saltamos el marco interno del harness para mostrar solo las líneas del alumno.
        while tb is not None and tb.tb_frame.f_code.co_filename != "<main>":
            tb = tb.tb_next
        err_buf.write("".join(traceback.format_exception(exc_type, exc_value, tb)))
    finally:
        sys.stdout, sys.stderr, sys.stdin = old_stdout, old_stderr, old_stdin

    return out_buf.getvalue(), err_buf.getvalue(), exit_code
`;

async function ensurePyodide(requestId) {
  if (pyodideInstance) return pyodideInstance;
  if (pyodideLoadingPromise) return pyodideLoadingPromise;

  pyodideLoadingPromise = (async () => {
    self.postMessage({
      type: "status",
      id: requestId,
      message: "Descargando entorno Python (WebAssembly)…",
    });

    importScripts(`${PYODIDE_INDEX_URL}pyodide.js`);

    self.postMessage({
      type: "status",
      id: requestId,
      message: "Inicializando intérprete Python…",
    });

    const instance = await self.loadPyodide({
      indexURL: PYODIDE_INDEX_URL,
    });

    await instance.runPythonAsync(PYTHON_EXEC_HARNESS);
    pyodideInstance = instance;
    return instance;
  })();

  try {
    return await pyodideLoadingPromise;
  } catch (err) {
    pyodideLoadingPromise = null;
    throw err;
  }
}

self.onmessage = async (event) => {
  const { id, code, stdin = "" } = event.data || {};

  try {
    const pyodide = await ensurePyodide(id);

    self.postMessage({
      type: "running",
      id,
      message: "Ejecutando Python en el navegador…",
    });

    const startedAt = performance.now();
    const execFn = pyodide.globals.get("__wikidev_exec__");
    const pyResult = execFn(String(code), String(stdin));
    const [stdout, stderr, exitCode] = pyResult.toJs();
    pyResult.destroy();
    execFn.destroy();

    const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
    self.postMessage({
      type: "result",
      id,
      stdout: stdout ?? "",
      stderr: stderr ?? "",
      code: typeof exitCode === "number" ? exitCode : 0,
      durationMs,
    });
  } catch (err) {
    self.postMessage({
      type: "error",
      id,
      message:
        err instanceof Error
          ? `No se pudo ejecutar Python en el navegador: ${err.message}`
          : "No se pudo ejecutar Python en el navegador.",
    });
  }
};
