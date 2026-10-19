import { existsSync } from "node:fs";
import { join } from "node:path";
import type { InstanceConfig } from "./config";
import { realExec, type Exec } from "./exec";
import type { InstancePaths } from "./home";
import type { ChildSpec } from "./supervisor";
import { ensureUv as realEnsureUv, type EnsureUvResult } from "./uv";

export interface EnsureHindsightInput {
  paths: InstancePaths;
  config: InstanceConfig;
  env: NodeJS.ProcessEnv;
  log: (line: string) => void;
  say: (line: string) => void;
}

export interface EnsureHindsightResult {
  url: string;
  /** Present when the CLI starts the memory service itself; the supervisor owns it. */
  child: ChildSpec | null;
  source: "external" | "fake" | "uvx" | "docker" | "source";
}

export interface EnsureHindsightDeps {
  healthy?: (url: string) => Promise<boolean>;
  exec?: Exec;
  ensureUv?: (paths: InstancePaths) => Promise<EnsureUvResult>;
}

export async function healthy(url: string, timeoutMs = 2000): Promise<boolean> {
  try {
    return (await fetch(new URL("/health", url), { signal: AbortSignal.timeout(timeoutMs) })).ok;
  } catch {
    return false;
  }
}

/** The memory service's own variables: everything HINDSIGHT_API_* the operator set passes through; the rest is derived from the config. */
export function hindsightChildEnv(config: InstanceConfig, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env))
    if (v !== undefined && (k.startsWith("HINDSIGHT_API_") || ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "XDG_CACHE_HOME", "HF_HOME"].includes(k))) out[k] = v;
  out.HINDSIGHT_API_HOST = "127.0.0.1";
  out.HINDSIGHT_API_PORT = String(config.hindsight.port);
  // pg0: the memory service's own Postgres with pgvector, named per instance; the port is the free one `onboard`
  // found above the control plane's (config.hindsight.pg0Port).
  out.HINDSIGHT_API_DATABASE_URL ??= `pg0://${config.hindsight.pg0Instance}:${config.hindsight.pg0Port}`;
  out.HINDSIGHT_API_LLM_PROVIDER ??= config.hindsight.llmProvider;
  if (env.HOS_LOG_LEVEL) out.HINDSIGHT_API_LOG_LEVEL ??= env.HOS_LOG_LEVEL;
  return out;
}

export function hindsightSpec(input: {
  command: string;
  args: readonly string[];
  env: NodeJS.ProcessEnv;
  port: number;
  log: (line: string) => void;
  cwd?: string | undefined;
}): ChildSpec {
  return {
    name: "memory",
    command: input.command,
    args: input.args,
    env: input.env,
    cwd: input.cwd,
    ready: () => healthy(`http://127.0.0.1:${input.port}`),
    // The first start resolves several GB of wheels (torch via local-ml) and downloads two models; later starts take seconds.
    readyTimeoutMs: 20 * 60 * 1000,
    onOutput: input.log,
    stopGraceMs: 30_000,
  };
}

/**
 * Decides where the memory service comes from, in order: something already answering, PyPI through uvx (uv
 * downloaded when absent), the official image through Docker, a source checkout for developers. Returns the child
 * for the supervisor to own, or null when nothing needs starting.
 */
export async function ensureHindsight(input: EnsureHindsightInput, deps: EnsureHindsightDeps = {}): Promise<EnsureHindsightResult> {
  const isHealthy = deps.healthy ?? healthy;
  const exec = deps.exec ?? realExec;
  const ensureUv = deps.ensureUv ?? realEnsureUv;
  const { config, env, log, paths, say } = input;
  const managedUrl = `http://127.0.0.1:${config.hindsight.port}`;

  if (config.hindsight.mode === "fake") return { url: env.HOS_HINDSIGHT_URL ?? managedUrl, child: null, source: "fake" };

  // 1. Something the operator pointed at, if it answers.
  const external = env.HOS_HINDSIGHT_URL ?? config.hindsight.url;
  if (external && (await isHealthy(external))) {
    say(`memory service reachable at ${external}`);
    return { url: external, child: null, source: "external" };
  }
  if (config.hindsight.mode === "external") {
    say(`memory service not reachable at ${external ?? managedUrl}; memory features answer 502 until it is`);
    return { url: external ?? managedUrl, child: null, source: "external" };
  }
  // 2. Our own from a previous start (the supervisor restarted but the child outlived it: adopt it).
  if (await isHealthy(managedUrl)) {
    say(`memory service already running at ${managedUrl}`);
    return { url: managedUrl, child: null, source: "external" };
  }
  const childEnv = hindsightChildEnv(config, env);
  // 3. uvx from PyPI.
  try {
    const uv = await ensureUv(paths);
    const uvx = uv.uv === "uv" ? "uvx" : join(paths.bin, "uvx");
    const command = (await exec(uvx, ["--version"])).code === 0 ? uvx : uv.uv;
    const prefix = command === uv.uv ? ["tool", "run"] : [];
    // What is starting is all the screen needs; the package spec, the runner and the resolution chain are
    // diagnostics and go to the log file that `doctor` reads.
    say("starting the memory service (the first start downloads several GB and can take several minutes)");
    log(`memory service: ${config.hindsight.package} via ${command} (uv ${uv.version}, ${uv.source})`);
    return {
      url: managedUrl,
      source: "uvx",
      child: hindsightSpec({
        command,
        args: [...prefix, "--python", "3.12", "--from", config.hindsight.package, "hindsight-api", "--host", "127.0.0.1", "--port", String(config.hindsight.port)],
        env: childEnv,
        port: config.hindsight.port,
        log: input.log,
      }),
    };
  } catch (err) {
    log(`uv is unavailable (${err instanceof Error ? err.message : String(err)}); trying the next option`);
  }
  // 4. The official image.
  if ((await exec("docker", ["--version"])).code === 0) {
    const name = `${config.hindsight.pg0Instance}-memory`;
    const dockerEnv = Object.entries(childEnv)
      .filter(([k]) => k.startsWith("HINDSIGHT_API_") && k !== "HINDSIGHT_API_DATABASE_URL" && k !== "HINDSIGHT_API_HOST")
      .flatMap(([k, v]) => ["-e", `${k}=${v}`]);
    say("starting the memory service (the first start downloads several GB and can take several minutes)");
    log(`memory service: docker container ${name} from ghcr.io/vectorize-io/hindsight:latest`);
    await exec("docker", ["rm", "-f", name]);
    return {
      url: managedUrl,
      source: "docker",
      child: hindsightSpec({
        command: "docker",
        args: ["run", "--rm", "--name", name, "-p", `127.0.0.1:${config.hindsight.port}:8888`, "-v", `${name}:/home/hindsight/.pg0`, ...dockerEnv, "ghcr.io/vectorize-io/hindsight:latest"],
        env: { PATH: env.PATH },
        port: config.hindsight.port,
        log: input.log,
      }),
    };
  }
  // 5. A source checkout (developers).
  const source = env.HOS_HINDSIGHT_SOURCE_DIR;
  if (source && existsSync(join(source, "pyproject.toml")) && (await exec("uv", ["--version"])).code === 0) {
    say("starting the memory service");
    log(`memory service: source checkout at ${source}`);
    return {
      url: managedUrl,
      source: "source",
      child: hindsightSpec({
        command: "uv",
        args: ["run", "--project", source, "--no-sync", "hindsight-api", "--host", "127.0.0.1", "--port", String(config.hindsight.port)],
        env: childEnv,
        port: config.hindsight.port,
        log: input.log,
        cwd: paths.root,
      }),
    };
  }
  throw new Error(
    "Could not start the memory service: uv could not be installed, Docker is not available, and HOS_HINDSIGHT_SOURCE_DIR does not point at a checkout.\n" +
      "Fix one of: install uv (https://docs.astral.sh/uv/), start Docker, or set HOS_HINDSIGHT_URL to a running memory service and rerun.",
  );
}
