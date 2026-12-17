import { existsSync } from "node:fs";
import { join } from "node:path";
import { hindsightUrl, type InstanceConfig, type ManagedConfig, type ManagedHindsight } from "./config";
import { realExec, type Exec } from "./exec";
import type { InstancePaths } from "./home";
import { hindsightBaseUrl } from "./memory-model";
import type { ChildSpec } from "./supervisor";
import { ensureUv as realEnsureUv, type EnsureUvResult } from "./uv";
import { MEMORY, memoryDependencyPins } from "./version";

export interface EnsureHindsightInput {
  paths: InstancePaths;
  config: InstanceConfig;
  env: NodeJS.ProcessEnv;
  log: (line: string) => void;
  say: (line: string) => void;
  /** Defaults to the platform this process runs on. A test passes the platform it is simulating. */
  platform?: NodeJS.Platform | undefined;
}

export interface EnsureHindsightResult {
  url: string;
  /** Present when the CLI starts the memory service itself; the supervisor owns it. */
  child: ChildSpec | null;
  source: "external" | "fake" | "bundled" | "uvx" | "docker" | "source";
  /**
   * The environment that child would get now. A sign-in captured in the wizard lands after the service is running,
   * and a process reads its environment once, so the supervisor restarts it with this (the shape differs per source:
   * a container is handed its variables by name).
   */
  envFor?: ((config: ManagedConfig, env: NodeJS.ProcessEnv) => NodeJS.ProcessEnv) | undefined;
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

/** What a memory service says to an API key: it reads banks, it refuses the key, it does not answer, or another status. */
export type MemoryAccess = { ok: true } | { ok: false; reason: "refused" | "unreachable" } | { ok: false; reason: "status"; status: number };

/**
 * Asks the memory service for its banks with the API key. The health check answers without a key, so only a call that
 * needs the key shows a wrong one.
 */
export async function memoryAccess(url: string, apiKey: string | undefined, timeoutMs = 5000): Promise<MemoryAccess> {
  try {
    const headers: Record<string, string> = { "User-Agent": "flywheel" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(new URL("/v1/default/banks", url), { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) return { ok: true };
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "refused" };
    return { ok: false, reason: "status", status: res.status };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

/**
 * How each model provider the memory service can be configured with signs in. Exactly the variable for the configured
 * provider is forwarded: a `claude-code` memory service that also saw ANTHROPIC_API_KEY would quietly bill every call
 * per token instead of using the subscription the user signed in with, and the other keys are none of its business.
 * `openai-codex` (and `claude-code` without a token) sign in from the user's home, which is forwarded below.
 */
const PROVIDER_CREDENTIALS: Record<ManagedHindsight["llmProvider"], readonly string[]> = {
  "claude-code": ["CLAUDE_CODE_OAUTH_TOKEN"],
  "openai-codex": [],
  openai: ["OPENAI_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY"],
  gemini: ["GEMINI_API_KEY"],
  ollama: [],
};

/**
 * The memory service's own variables: everything HINDSIGHT_API_* the operator set passes through, plus the sign-in its
 * configured provider uses; the rest is derived from the config. Nothing else of the environment reaches it.
 */
/** Every variable any provider signs in with; the docker command line names them all so a later sign-in needs no new flags. */
export const ALL_PROVIDER_CREDENTIALS: readonly string[] = [...new Set(Object.values(PROVIDER_CREDENTIALS).flat())];

/** Variables the memory service reads that mean the same thing on every platform. */
const PASSTHROUGH_ON_EVERY_PLATFORM = ["LANG", "LC_ALL", "XDG_CACHE_HOME", "HF_HOME"] as const;

/**
 * The variables that carry the search path, the home directory and the temporary directory. Windows spells the search
 * path `Path`. It has no HOME or TMPDIR. It needs SystemRoot and PATHEXT to start a program at all.
 */
function passthroughVariables(platform: NodeJS.Platform): readonly string[] {
  const platformSpecific = platform === "win32" ? ["Path", "PATHEXT", "SystemRoot", "USERPROFILE", "TEMP", "TMP"] : ["PATH", "HOME", "TMPDIR"];
  return [...platformSpecific, ...PASSTHROUGH_ON_EVERY_PLATFORM];
}

/**
 * The value of one variable. Windows stores variable names case-insensitively. The system usually spells the search
 * path `Path`, so a variable the shell set as `path` still answers for `Path`. POSIX names are case-sensitive. There
 * the match is exact, and a differently spelled variable is a different variable. When an environment holds more than
 * one spelling, the exact spelling wins. The child then holds one name for names that differ only in case.
 */
function lookupVariable(env: NodeJS.ProcessEnv, name: string, caseInsensitive: boolean): string | undefined {
  const exact = env[name];
  if (exact !== undefined) return exact;
  if (!caseInsensitive) return undefined;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(env)) if (value !== undefined && key.toLowerCase() === wanted) return value;
  return undefined;
}

/** The search path entry a child of this platform needs: one variable, spelled the way this platform spells it. */
function searchPath(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): NodeJS.ProcessEnv {
  const windows = platform === "win32";
  const name = windows ? "Path" : "PATH";
  const value = lookupVariable(env, name, windows);
  return value === undefined ? {} : { [name]: value };
}

export function providerCredentials(config: ManagedConfig, env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const key of PROVIDER_CREDENTIALS[config.hindsight.llmProvider]) {
    const value = lookupVariable(env, key, platform === "win32");
    if (value !== undefined) out[key] = value;
  }
  return out;
}

export function hindsightChildEnv(config: ManagedConfig, env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  const caseInsensitive = platform === "win32";
  for (const [k, v] of Object.entries(env)) if (v !== undefined && k.startsWith("HINDSIGHT_API_")) out[k] = v;
  // Write the name from the list below. The child then holds one variable per name, and the docker command line can
  // name it whatever case the shell used.
  for (const name of [...PROVIDER_CREDENTIALS[config.hindsight.llmProvider], ...passthroughVariables(platform)]) {
    const value = lookupVariable(env, name, caseInsensitive);
    if (value !== undefined) out[name] = value;
  }
  out.HINDSIGHT_API_HOST = "127.0.0.1";
  out.HINDSIGHT_API_PORT = String(config.hindsight.port);
  // pg0: the memory service's own Postgres with pgvector, named per instance; the port is the free one `onboard`
  // found above the control plane's (config.hindsight.pg0Port).
  out.HINDSIGHT_API_DATABASE_URL ??= `pg0://${config.hindsight.pg0Instance}:${config.hindsight.pg0Port}`;
  out.HINDSIGHT_API_LLM_PROVIDER ??= config.hindsight.llmProvider;
  // The model and address a person chose. A value the operator set in the environment wins.
  if (config.hindsight.llmModel) out.HINDSIGHT_API_LLM_MODEL ??= config.hindsight.llmModel;
  const baseUrl = hindsightBaseUrl({ provider: config.hindsight.llmProvider, baseUrl: config.hindsight.llmBaseUrl });
  if (baseUrl) out.HINDSIGHT_API_LLM_BASE_URL ??= baseUrl;
  if (env.FLYWHEEL_LOG_LEVEL) out.HINDSIGHT_API_LOG_LEVEL ??= env.FLYWHEEL_LOG_LEVEL;
  // Python writes its startup banner to a pipe in the console code page. It stops at a character that code page holds
  // no name for, and the service dies before it listens. UTF-8 mode makes the pipe UTF-8. A value the operator set wins.
  if (caseInsensitive) out.PYTHONUTF8 = lookupVariable(env, "PYTHONUTF8", true) ?? "1";
  return out;
}

/** What `-e NAME` would carry into the container: the memory service's own variables plus the provider's sign-in. */
export function hindsightContainerEnv(config: ManagedConfig, env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const containerOwned = ["HINDSIGHT_API_DATABASE_URL", "HINDSIGHT_API_HOST", "HINDSIGHT_API_PORT"];
  return {
    ...Object.fromEntries(Object.entries(hindsightChildEnv(config, env, platform)).filter(([k]) => k.startsWith("HINDSIGHT_API_") && !containerOwned.includes(k))),
    ...providerCredentials(config, env, platform),
  };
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
  const { env, log, paths, say } = input;
  const platform = input.platform ?? process.platform;

  if (input.config.hindsight.mode === "fake") return { url: env.FLYWHEEL_HINDSIGHT_URL ?? hindsightUrl(input.config), child: null, source: "fake" };

  // 1. Something the operator pointed at, if it answers.
  const external = env.FLYWHEEL_HINDSIGHT_URL ?? (input.config.hindsight.mode === "external" ? input.config.hindsight.url : undefined);
  if (external && (await isHealthy(external))) {
    say(`memory service reachable at ${external}`);
    return { url: external, child: null, source: "external" };
  }
  if (input.config.hindsight.mode === "external") {
    const url = external ?? input.config.hindsight.url;
    say(`memory service not reachable at ${url}; memory features answer 502 until it is`);
    return { url, child: null, source: "external" };
  }
  // From here the CLI starts the memory service itself.
  const config: ManagedConfig = { ...input.config, hindsight: input.config.hindsight };
  const managedUrl = hindsightUrl(config);
  // 2. Our own from a previous start (the supervisor restarted but the child outlived it: adopt it).
  if (await isHealthy(managedUrl)) {
    say(`memory service already running at ${managedUrl}`);
    return { url: managedUrl, child: null, source: "external" };
  }
  const childEnv = hindsightChildEnv(config, env, platform);
  // Container releases install the pinned service at build time. Keep the supervisor, readiness
  // checks, credential filtering, and managed Postgres settings identical to the desktop install.
  if (env.FLYWHEEL_BUNDLED_MEMORY) {
    const command = env.FLYWHEEL_BUNDLED_MEMORY;
    if (!existsSync(command)) throw new Error(`Bundled memory executable is missing: ${command}`);
    return {
      url: managedUrl,
      source: "bundled",
      envFor: hindsightChildEnv,
      child: hindsightSpec({ command, args: ["--host", "127.0.0.1", "--port", String(config.hindsight.port)], env: childEnv, port: config.hindsight.port, log: input.log }),
    };
  }
  // 3. uvx from PyPI.
  try {
    const uv = await ensureUv(paths);
    const uvx = uv.uv === "uv" ? "uvx" : join(paths.bin, "uvx");
    const command = (await exec(uvx, ["--version"])).code === 0 ? uvx : uv.uv;
    const dependencies = memoryDependencyPins(config.hindsight.package).flatMap((pin) => ["--with", pin]);
    const prefix = command === uv.uv ? ["tool", "run"] : [];
    // What is starting is all the screen needs; the package spec, the runner and the resolution chain are
    // diagnostics and go to the log file that `doctor` reads.
    say("starting the memory service (the first start downloads several GB and can take several minutes)");
    log(`memory service: ${config.hindsight.package} via ${command} (uv ${uv.version}, ${uv.source})`);
    return {
      url: managedUrl,
      source: "uvx",
      envFor: hindsightChildEnv,
      child: hindsightSpec({
        command,
        args: [...prefix, "--python", "3.12", ...dependencies, "--from", config.hindsight.package, "hindsight-api", "--host", "127.0.0.1", "--port", String(config.hindsight.port)],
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
    // Every variable the container needs goes by name, not value: `-e NAME` takes the value from this process's
    // environment, so nothing — the provider sign-in and HINDSIGHT_API_LLM_API_KEY least of all — appears in a command
    // line, which `ps` shows to every user on the machine. The values travel in the child's environment instead.
    // The host's view of where the service listens is not the container's: the mapping below publishes the host port
    // from the container's own 8888, so HINDSIGHT_API_PORT and HINDSIGHT_API_HOST stay the container's defaults —
    // overriding them would make it listen where nothing is published and the health probe could never pass. The same
    // reasoning already excludes HINDSIGHT_API_DATABASE_URL, whose pg0 instance lives inside the container.
    const containerEnv = hindsightContainerEnv(config, env, platform);
    // Every provider's sign-in variable is named, not only the configured one's: `-e NAME` passes nothing when the
    // variable is unset, and naming them all keeps the command line the same when a sign-in arrives later and the
    // supervisor restarts this child with a different provider's credential in its environment.
    const envFlags = [...new Set([...Object.keys(containerEnv), ...ALL_PROVIDER_CREDENTIALS])].flatMap((k) => ["-e", k]);
    // A fixed tag, so the memory service changes only when a release changes it.
    const image = config.hindsight.image ?? MEMORY.memoryImage;
    say("starting the memory service (the first start downloads several GB and can take several minutes)");
    log(`memory service: docker container ${name} from ${image}`);
    await exec("docker", ["rm", "-f", name]);
    return {
      url: managedUrl,
      source: "docker",
      envFor: (c, e) => ({ ...searchPath(e, platform), ...hindsightContainerEnv(c, e, platform) }),
      child: hindsightSpec({
        command: "docker",
        args: ["run", "--rm", "--name", name, "-p", `127.0.0.1:${config.hindsight.port}:8888`, "-v", `${name}:/home/hindsight/.pg0`, ...envFlags, image],
        // This search path is for the docker CLI that runs the command. The container is Linux and takes its own.
        // Spell it the way this platform spells it. It stays out of the `-e` flags above.
        env: { ...searchPath(env, platform), ...containerEnv },
        port: config.hindsight.port,
        log: input.log,
      }),
    };
  }
  // 5. A source checkout (developers).
  const source = env.FLYWHEEL_HINDSIGHT_SOURCE_DIR;
  if (source && existsSync(join(source, "pyproject.toml")) && (await exec("uv", ["--version"])).code === 0) {
    say("starting the memory service");
    log(`memory service: source checkout at ${source}`);
    return {
      url: managedUrl,
      source: "source",
      envFor: hindsightChildEnv,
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
    "Could not start the memory service: uv could not be installed, Docker is not available, and FLYWHEEL_HINDSIGHT_SOURCE_DIR does not point at a checkout.\n" +
      "Fix one of: install uv (https://docs.astral.sh/uv/), start Docker, or set FLYWHEEL_HINDSIGHT_URL to a running memory service and rerun.",
  );
}
