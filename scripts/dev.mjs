import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const BACKEND_DIR = path.join(ROOT_DIR, "backend");
const FRONTEND_DIR = path.join(ROOT_DIR, "frontend");
const IS_WIN = process.platform === "win32";

const COLORS = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  cyan: "\x1b[36m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
};

function getVenvPython() {
  return IS_WIN
    ? path.join(BACKEND_DIR, ".venv", "Scripts", "python.exe")
    : path.join(BACKEND_DIR, ".venv", "bin", "python");
}

function findSystemPython() {
  const candidates = IS_WIN ? ["python", "py"] : ["python3", "python"];
  for (const cmd of candidates) {
    const res = spawnSync(cmd, ["--version"], { stdio: "ignore" });
    if (res.status === 0) return cmd;
  }
  return null;
}

function runStepSync(cmd, args, cwd, label) {
  console.log(`${COLORS.yellow}[setup]${COLORS.reset} ${label}`);
  const res = spawnSync(cmd, args, {
    cwd,
    stdio: "inherit",
    shell: IS_WIN && cmd === "npm",
  });
  if (res.status !== 0) {
    console.error(
      `${COLORS.red}[setup]${COLORS.reset} Falló: ${cmd} ${args.join(" ")}`,
    );
    process.exit(res.status ?? 1);
  }
}

function ensureBackendReady() {
  const venvPython = getVenvPython();

  if (!existsSync(venvPython)) {
    const sysPython = findSystemPython();
    if (!sysPython) {
      console.error(
        `${COLORS.red}[backend]${COLORS.reset} No se encontró Python en el PATH. Instala Python 3.10+.`,
      );
      process.exit(1);
    }
    runStepSync(
      sysPython,
      ["-m", "venv", ".venv"],
      BACKEND_DIR,
      "Creando entorno virtual backend/.venv…",
    );
    runStepSync(
      venvPython,
      ["-m", "pip", "install", "-r", "requirements.txt"],
      BACKEND_DIR,
      "Instalando dependencias de Python…",
    );
  }

  const backendEnv = path.join(BACKEND_DIR, ".env");
  const rootEnvExample = path.join(ROOT_DIR, ".env.example");
  if (!existsSync(backendEnv) && existsSync(rootEnvExample)) {
    copyFileSync(rootEnvExample, backendEnv);
    console.log(
      `${COLORS.yellow}[setup]${COLORS.reset} Creado backend/.env desde .env.example`,
    );
  }

  return venvPython;
}

function ensureFrontendReady() {
  const nodeModules = path.join(FRONTEND_DIR, "node_modules");
  if (!existsSync(nodeModules)) {
    runStepSync(
      "npm",
      ["ci"],
      FRONTEND_DIR,
      "Instalando dependencias del frontend (npm ci)…",
    );
  }

  const frontendEnv = path.join(FRONTEND_DIR, ".env.local");
  const frontendEnvExample = path.join(FRONTEND_DIR, ".env.example");
  if (!existsSync(frontendEnv) && existsSync(frontendEnvExample)) {
    copyFileSync(frontendEnvExample, frontendEnv);
    console.log(
      `${COLORS.yellow}[setup]${COLORS.reset} Creado frontend/.env.local desde frontend/.env.example`,
    );
  }
}

function pipePrefixed(stream, prefix, target) {
  if (!stream) return;
  let buffer = "";
  stream.on("data", (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      target.write(`${prefix} ${line}\n`);
    }
  });
  stream.on("end", () => {
    if (buffer) target.write(`${prefix} ${buffer}\n`);
  });
}

function killTree(child) {
  if (!child || child.killed || !child.pid) return;
  if (IS_WIN) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
    });
  } else {
    child.kill("SIGTERM");
  }
}

function spawnService({ name, color, cmd, args, cwd, single }) {
  const child = spawn(cmd, args, {
    cwd,
    stdio: single ? "inherit" : ["ignore", "pipe", "pipe"],
    shell: IS_WIN && cmd === "npm",
    env: {
      ...process.env,
      PYTHONUNBUFFERED: "1",
      FORCE_COLOR: "1",
    },
  });

  if (!single) {
    const tag = `${color}[${name}]${COLORS.reset}`;
    pipePrefixed(child.stdout, tag, process.stdout);
    pipePrefixed(child.stderr, tag, process.stderr);
  }

  return child;
}

const args = new Set(process.argv.slice(2));
const onlyBackend = args.has("--backend");
const onlyFrontend = args.has("--frontend");
const onlySetup = args.has("--setup");
const testBackend = args.has("--test-backend");

if (testBackend) {
  const venvPython = ensureBackendReady();
  const res = spawnSync(venvPython, ["-m", "pytest", "-v"], {
    cwd: BACKEND_DIR,
    stdio: "inherit",
  });
  process.exit(res.status ?? 1);
}

if (onlySetup) {
  ensureBackendReady();
  ensureFrontendReady();
  console.log(
    `${COLORS.green}[setup]${COLORS.reset} Entorno listo. Ejecuta ${COLORS.cyan}npm run dev${COLORS.reset} para arrancar WikiDev.`,
  );
  process.exit(0);
}

const runBackend = !onlyFrontend;
const runFrontend = !onlyBackend;
const single = runBackend !== runFrontend;

const children = [];

if (runBackend) {
  const venvPython = ensureBackendReady();
  console.log(
    `${COLORS.cyan}[backend]${COLORS.reset} Arrancando FastAPI en http://127.0.0.1:8000 (usando backend/.venv)`,
  );
  children.push(
    spawnService({
      name: "backend",
      color: COLORS.cyan,
      cmd: venvPython,
      args: ["-m", "uvicorn", "main:app", "--reload"],
      cwd: BACKEND_DIR,
      single,
    }),
  );
}

if (runFrontend) {
  ensureFrontendReady();
  console.log(
    `${COLORS.green}[frontend]${COLORS.reset} Arrancando Next.js en http://localhost:3000`,
  );
  children.push(
    spawnService({
      name: "frontend",
      color: COLORS.green,
      cmd: "npm",
      args: ["run", "dev"],
      cwd: FRONTEND_DIR,
      single,
    }),
  );
}

let shuttingDown = false;
function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${COLORS.dim}Deteniendo servicios…${COLORS.reset}`);
  for (const child of children) {
    killTree(child);
  }
  process.exit(exitCode);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

for (const child of children) {
  child.on("exit", (code) => {
    if (!shuttingDown) {
      shutdown(code ?? 0);
    }
  });
}
