import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { resolve } from "node:path";
import { writePerfDevConfig } from "./dev-config.ts";
import { PerfServerError } from "./errors.ts";

export { PerfServerError } from "./errors.ts";

const BUILD_TIMEOUT_MS = 10 * 60 * 1000;
const MIGRATIONS_TIMEOUT_MS = 120000;
const KILL_VERIFY_TIMEOUT_MS = 10000;
const READINESS_POLL_INTERVAL_MS = 500;
const READINESS_REQUEST_TIMEOUT_MS = 3000;

interface ChildOutput {
  logStream: ReturnType<typeof createWriteStream>;
  tailLines: string[];
}

function spawnLogged(
  command: string,
  args: string[],
  options: { cwd: string; logPath: string; env?: Record<string, string | undefined> },
): { child: ChildProcess; output: ChildOutput } {
  const logStream = createWriteStream(options.logPath, { flags: "w" });
  const tailLines: string[] = [];
  const append = (chunk: Buffer | string): void => {
    const text = chunk.toString();
    logStream.write(text);
    for (const line of text.split(/\r?\n/)) {
      if (line.trim().length === 0) continue;
      tailLines.push(line);
      if (tailLines.length > 60) tailLines.shift();
    }
  };
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    shell: process.platform === "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", append);
  child.stderr?.on("data", append);
  child.on("error", (error) => {
    append(`[perf] spawn error: ${error.message}\n`);
  });
  return { child, output: { logStream, tailLines } };
}

function waitForExit(
  child: ChildProcess,
  timeoutMs: number,
  label: string,
  output: ChildOutput,
): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => {
      reject(
        new PerfServerError(
          `${label} did not finish within ${timeoutMs} ms. Last output:\n${output.tailLines.join("\n")}`,
        ),
      );
    }, timeoutMs);
    child.once("exit", (code) => {
      clearTimeout(timer);
      output.logStream.end();
      if (code === 0) {
        resolvePromise();
      } else {
        reject(
          new PerfServerError(
            `${label} failed with exit code ${code}. Last output:\n${output.tailLines.join("\n")}`,
          ),
        );
      }
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      output.logStream.end();
      reject(new PerfServerError(`${label} could not be started: ${error.message}`));
    });
  });
}

export async function ensurePortAvailable(host: string, port: number): Promise<void> {
  const occupied = await new Promise<boolean>((resolvePromise) => {
    const socket = connect({ host, port });
    socket.once("connect", () => {
      socket.destroy();
      resolvePromise(true);
    });
    socket.once("error", () => {
      socket.destroy();
      resolvePromise(false);
    });
    const timer = setTimeout(() => {
      socket.destroy();
      resolvePromise(false);
    }, 2000);
    timer.unref();
  });
  if (occupied) {
    throw new PerfServerError(
      `Port ${port} on ${host} is already in use. Stop the other server or set PERF_PORT.`,
    );
  }
}

export async function runManagedBuild(rootDir: string, resultsDir: string): Promise<void> {
  const { child, output } = spawnLogged("pnpm", ["run", "build"], {
    cwd: rootDir,
    logPath: resolve(resultsDir, "build.log"),
  });
  try {
    await waitForExit(child, BUILD_TIMEOUT_MS, "pnpm build", output);
  } finally {
    output.logStream.end();
  }
  if (!existsSync(resolve(rootDir, "dist", "server", "wrangler.json"))) {
    throw new PerfServerError("build finished but dist/server/wrangler.json is missing");
  }
}

export async function applyLocalMigrations(
  rootDir: string,
  databaseName: string,
  resultsDir: string,
): Promise<void> {
  const { child, output } = spawnLogged(
    "pnpm",
    [
      "exec",
      "wrangler",
      "d1",
      "migrations",
      "apply",
      databaseName,
      "--local",
      "--config",
      "dist/server/wrangler.json",
    ],
    {
      cwd: rootDir,
      logPath: resolve(resultsDir, "migrations.log"),
      env: { CI: "true", WRANGLER_SEND_METRICS: "false" },
    },
  );
  try {
    await waitForExit(child, MIGRATIONS_TIMEOUT_MS, "wrangler d1 migrations apply", output);
  } finally {
    output.logStream.end();
  }
}

export function rewriteDevVarsUrls(rootDir: string, host: string, port: number): void {
  const devVarsPath = resolve(rootDir, "dist", "server", ".dev.vars");
  if (!existsSync(devVarsPath)) {
    throw new PerfServerError("dist/server/.dev.vars not found — run the build first");
  }
  const original = readFileSync(devVarsPath, "utf8");
  const target = `http://${host}:${port}`;
  const updated = original
    .split(/\r?\n/)
    .map((line) => {
      const match = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
      if (!match) return line;
      const [, key, value] = match;
      if (key === "BETTER_AUTH_URL" || key === "NEXT_PUBLIC_APP_URL") {
        return `${key}=${target}`;
      }
      return line;
    })
    .join("\n");
  if (updated !== original) {
    writeFileSync(devVarsPath, updated, "utf8");
  }
}

export interface ManagedServerParams {
  rootDir: string;
  host: string;
  port: number;
  readinessPath: string;
  startTimeoutMs: number;
  resultsDir: string;
}

export interface ManagedServer {
  baseURL: string;
  stop(): Promise<void>;
}

async function pollReadiness(
  baseURL: string,
  readinessPath: string,
  timeoutMs: number,
  abort: AbortController,
): Promise<void> {
  const url = `${baseURL}${readinessPath}`;
  const deadline = Date.now() + timeoutMs;
  let lastDetail = "no response yet";
  while (Date.now() < deadline && !abort.signal.aborted) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(READINESS_REQUEST_TIMEOUT_MS),
      });
      if (response.status === 200) {
        return;
      }
      lastDetail = `HTTP ${response.status}`;
    } catch (error) {
      lastDetail = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, READINESS_POLL_INTERVAL_MS));
  }
  if (abort.signal.aborted) return;
  throw new PerfServerError(
    `server did not become ready at ${url} within ${timeoutMs} ms (last result: ${lastDetail})`,
  );
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      // process may have exited already
    }
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      // process may have exited already
    }
  }
}

async function stopServer(child: ChildProcess, output: ChildOutput): Promise<void> {
  if (child.exitCode !== null) {
    output.logStream.end();
    return;
  }
  const exited = new Promise<void>((resolvePromise) => {
    child.once("exit", () => resolvePromise());
  });
  killTree(child);
  const exitedInTime = await Promise.race([
    exited.then(() => true),
    new Promise<boolean>((resolvePromise) =>
      setTimeout(() => resolvePromise(false), KILL_VERIFY_TIMEOUT_MS),
    ),
  ]);
  if (!exitedInTime) {
    killTree(child);
    const exitedSecondTime = await Promise.race([
      exited.then(() => true),
      new Promise<boolean>((resolvePromise) =>
        setTimeout(() => resolvePromise(false), KILL_VERIFY_TIMEOUT_MS),
      ),
    ]);
    output.logStream.end();
    if (!exitedSecondTime) {
      throw new PerfServerError(
        `server process (pid ${String(child.pid)}) could not be terminated`,
      );
    }
    return;
  }
  output.logStream.end();
}

export async function startManagedServer(params: ManagedServerParams): Promise<ManagedServer> {
  const configPath = writePerfDevConfig(params.rootDir);
  const { child, output } = spawnLogged(
    "pnpm",
    [
      "exec",
      "wrangler",
      "dev",
      "--config",
      configPath,
      "--port",
      String(params.port),
      "--ip",
      params.host,
    ],
    {
      cwd: params.rootDir,
      logPath: resolve(params.resultsDir, "server.log"),
      env: { CI: "true", WRANGLER_SEND_METRICS: "false" },
    },
  );

  const baseURL = `http://${params.host}:${params.port}`;
  let earlyExitCode: number | null = null;
  child.once("exit", (code) => {
    earlyExitCode = code;
  });

  const readinessAbort = new AbortController();
  const readiness = pollReadiness(
    baseURL,
    params.readinessPath,
    params.startTimeoutMs,
    readinessAbort,
  );
  const earlyExit = new Promise<never>((_, reject) => {
    const check = setInterval(() => {
      if (readinessAbort.signal.aborted) {
        clearInterval(check);
        return;
      }
      if (earlyExitCode !== null) {
        clearInterval(check);
        reject(
          new PerfServerError(
            `server exited before becoming ready (code ${String(earlyExitCode)}). Last output:\n${output.tailLines.join("\n")}`,
          ),
        );
      }
    }, 200);
  });

  try {
    await Promise.race([readiness, earlyExit]);
    readinessAbort.abort();
  } catch (error) {
    readinessAbort.abort();
    await stopServer(child, output).catch(() => undefined);
    throw error;
  }

  return {
    baseURL,
    stop: () => stopServer(child, output),
  };
}
