import { z } from "zod";

const EnvSchema = z.object({
  HOS_SERVER_PORT: z.coerce.number().int().min(1).max(65535).default(4800),
  /**
   * The address the API listens on. Loopback by default: this server holds the company's data, the agents' API keys,
   * and the operator's model sign-ins, and it runs on the operator's own machine, so nothing on the network reaches
   * it unless the operator says so here (a container that publishes the port needs `0.0.0.0`).
   */
  HOS_SERVER_HOST: z.string().min(1).default("127.0.0.1"),
  HOS_DATABASE_URL: z.url(),
  HOS_HINDSIGHT_URL: z.url().default("http://localhost:8888"),
  HOS_HINDSIGHT_API_KEY: z.string().min(1).optional(),
  /** With a value, a browser gets in only with this token. See `auth/access-gate.ts`. */
  HOS_ACCESS_TOKEN: z.string().min(32).optional(),
  HOS_HINDSIGHT_MODE: z.enum(["real", "fake"]).default("real"),
  HOS_LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  /** Cap on a run's stored output; past it the log keeps a truncation marker (Decisions: run logs). */
  HOS_RUN_LOG_MAX_BYTES: z.coerce.number().int().min(1024).default(8_388_608),
  /** `off` serves the API without the scheduler loop (nothing wakes, nothing runs). */
  HOS_PROCESS_ROLE: z.enum(["all", "api", "worker", "scheduler", "migrate"]).default("all"),
  HOS_WORKER_LEASE_MS: z.coerce.number().int().min(5000).default(30_000),
  HOS_RUNTIME: z.enum(["on", "off"]).default("on"),
  /** Scheduler interval; default 30 s, floor 10 s (an enqueue kicks a tick at once regardless). */
  HOS_RUNTIME_TICK_MS: z.coerce.number().int().min(10_000).default(30_000),
  /**
   * `1` registers the fake harness and makes it the recommendation (CI and the Playwright flow). It also
   * registers the fake **sandbox provider**, because the Playwright flow needs both and a second flag would be
   * a second thing to remember.
   */
  HOS_FAKE_ADAPTER: z.enum(["0", "1"]).default("0"),
  /** `1` serves every tool connection from the in-process stub connector (the Playwright flow only; never production). */
  HOS_STUB_MCP: z.enum(["0", "1"]).default("0"),
  /** What adapters hand agents as HOS_API_URL; defaults to this server's own port. */
  HOS_PUBLIC_URL: z.url().optional(),
  /** The web app's port. The CLI sets it; `next dev` defaults to 3200. */
  HOS_WEB_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  /** Where an agent on this host reaches the API. A firewall can refuse a VM's call to its own public address. Defaults to HOS_PUBLIC_URL. */
  HOS_AGENT_API_URL: z.url().optional(),
  /** Where a browser finds the web app. The OAuth callback sends a person back here. Defaults to localhost on HOS_WEB_PORT. */
  HOS_WEB_URL: z.url().optional(),
  /** Absolute path to a built hos-agent-mcp executable; unset runs the workspace's bin through tsx. */
  HOS_AGENT_MCP_BIN: z.string().min(1).optional(),
  /** `~/.hindsight-os/<instance>`: where the CLI keeps this instance's config, logs, and data. */
  HOS_SHARED_ASSET_DIR: z.string().min(1).optional(),
  HOS_INSTANCE_DIR: z.string().min(1).optional(),
  /** The instance secrets key on disk (mode 0600); the CLI's supervisor points the server at it. */
  HOS_SECRETS_KEY_FILE: z.string().min(1).optional(),
  /** The same key inline as 32 hex-encoded bytes, for containers with no writable instance directory. */
  HOS_SECRETS_KEY: z.string().regex(/^[0-9a-f]{64}$/, "must be 32 bytes as 64 hex characters").optional(),
  /** A browser relay (the hindsight-browser image) to start sessions through; set, this host needs no Chromium. */
  HOS_BROWSER_RELAY_URL: z.url().optional(),
  /** The relay's bearer token. Never logged. */
  HOS_BROWSER_RELAY_TOKEN: z.string().min(1).optional(),
  /**
   * `1`: the local Chromium starts with `--no-sandbox`. `hindsight-os browser install` sets it when Chrome cannot use
   * its sandbox on this machine: the server runs as root, or the kernel refuses the sandbox. Relay and ssh browsers
   * never read it.
   */
  HOS_CHROMIUM_NO_SANDBOX: z.enum(["0", "1"]).default("0"),
  /**
   * The version of the package that runs. The CLI sets it when it runs the built package. A server that runs from the
   * workspace gets none, and an empty value counts as none. Both report `development`.
   */
  HOS_VERSION: z.string().min(1).default("development"),
  /** `<instance>/release.json`: what the CLI's daily check found. The CLI sets it. */
  HOS_RELEASE_FILE: z.string().min(1).optional(),
  /** The package.json of the running package. Its `releaseNotes` say what this version changed. The CLI sets it. */
  HOS_RELEASE_NOTES_FILE: z.string().min(1).optional(),
  /** Where the decision model `hs-decide-1-flash` runs. A person can run it locally and point this at it. */
  HOS_DECIDE_URL: z.url().default("https://inference.hindsight.vectorize.io"),
  /**
   * The key of the hosted decision model. With none, HOS uses the Hindsight Cloud key, when memory runs on Hindsight
   * Cloud. With no key at all, a call to the hosted URL is not made.
   */
  HOS_DECIDE_API_KEY: z.string().min(1).optional(),
  /** `fake` answers from a map that a test sets. The default is `fake` when HOS_HINDSIGHT_MODE is `fake`. */
  HOS_DECIDE_MODE: z.enum(["real", "fake"]).optional(),
  /** A JSON file of thresholds for the decisions. The default is `services/decide-thresholds.json`. */
  HOS_DECIDE_THRESHOLDS: z.string().min(1).optional(),
}).refine((e) => e.HOS_BROWSER_RELAY_URL === undefined || e.HOS_BROWSER_RELAY_TOKEN !== undefined, {
  message: "HOS_BROWSER_RELAY_URL needs HOS_BROWSER_RELAY_TOKEN: the relay refuses every request without it",
  path: ["HOS_BROWSER_RELAY_TOKEN"],
});

export interface Config {
  serverPort: number;
  serverHost: string;
  databaseUrl: string;
  hindsightUrl: string;
  hindsightApiKey: string | undefined;
  hindsightMode: "real" | "fake";
  logLevel: "debug" | "info" | "warn" | "error";
  runLogMaxBytes: number;
  processRole?: "all" | "api" | "worker" | "scheduler" | "migrate";
  workerLeaseMs?: number;
  runtime: "on" | "off";
  runtimeTickMs: number;
  fakeAdapter: boolean;
  stubMcp: boolean;
  accessToken: string | undefined;
  publicUrl: string;
  agentApiUrl: string;
  /** The web app's origin, with no trailing slash. It is a different origin from `publicUrl`. */
  webUrl: string;
  agentMcpBin: string | undefined;
  sharedAssetDir?: string | undefined;
  instanceDir: string | undefined;
  secretsKeyFile: string | undefined;
  secretsKey: string | undefined;
  browserRelayUrl: string | undefined;
  browserRelayToken: string | undefined;
  /** The local Chromium starts with `--no-sandbox`. See HOS_CHROMIUM_NO_SANDBOX. */
  chromiumNoSandbox: boolean;
  /** The version of the package that runs, or `development`. */
  version: string;
  /** What the CLI's daily check found, or undefined when no CLI runs this server. */
  releaseFile: string | undefined;
  /** The package.json that holds the release notes of the running version. */
  releaseNotesFile: string | undefined;
  /** The base URL of the decision model, with no trailing slash. */
  decideUrl: string;
  decideApiKey: string | undefined;
  decideMode: "real" | "fake";
  /** A thresholds file that replaces the default one. */
  decideThresholdsFile: string | undefined;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // .env files produce empty strings for blank lines like `HOS_HINDSIGHT_API_KEY=`; treat them as unset.
  const cleaned = Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v === "" ? undefined : v]));
  const result = EnvSchema.safeParse(cleaned);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new ConfigError(`Invalid configuration. Fix these variables (see .env.example):\n${lines.join("\n")}`);
  }
  const e = result.data;
  return {
    serverPort: e.HOS_SERVER_PORT,
    serverHost: e.HOS_SERVER_HOST,
    databaseUrl: e.HOS_DATABASE_URL,
    hindsightUrl: e.HOS_HINDSIGHT_URL,
    hindsightApiKey: e.HOS_HINDSIGHT_API_KEY,
    accessToken: e.HOS_ACCESS_TOKEN,
    hindsightMode: e.HOS_HINDSIGHT_MODE,
    logLevel: e.HOS_LOG_LEVEL,
    runLogMaxBytes: e.HOS_RUN_LOG_MAX_BYTES,
    processRole: e.HOS_PROCESS_ROLE,
    workerLeaseMs: e.HOS_WORKER_LEASE_MS,
    runtime: e.HOS_RUNTIME,
    runtimeTickMs: e.HOS_RUNTIME_TICK_MS,
    fakeAdapter: e.HOS_FAKE_ADAPTER === "1",
    stubMcp: e.HOS_STUB_MCP === "1",
    publicUrl: (e.HOS_PUBLIC_URL ?? `http://localhost:${e.HOS_SERVER_PORT}`).replace(/\/+$/, ""),
    agentApiUrl: (e.HOS_AGENT_API_URL ?? e.HOS_PUBLIC_URL ?? `http://localhost:${e.HOS_SERVER_PORT}`).replace(/\/+$/, ""),
    webUrl: (e.HOS_WEB_URL ?? `http://localhost:${e.HOS_WEB_PORT ?? 3200}`).replace(/\/+$/, ""),
    agentMcpBin: e.HOS_AGENT_MCP_BIN,
    sharedAssetDir: e.HOS_SHARED_ASSET_DIR,
    instanceDir: e.HOS_INSTANCE_DIR,
    secretsKeyFile: e.HOS_SECRETS_KEY_FILE,
    secretsKey: e.HOS_SECRETS_KEY,
    browserRelayUrl: e.HOS_BROWSER_RELAY_URL?.replace(/\/+$/, ""),
    browserRelayToken: e.HOS_BROWSER_RELAY_TOKEN,
    chromiumNoSandbox: e.HOS_CHROMIUM_NO_SANDBOX === "1",
    version: e.HOS_VERSION,
    releaseFile: e.HOS_RELEASE_FILE,
    releaseNotesFile: e.HOS_RELEASE_NOTES_FILE,
    decideUrl: e.HOS_DECIDE_URL.replace(/\/+$/, ""),
    decideApiKey: e.HOS_DECIDE_API_KEY ?? (decideUsesCloudKey(e.HOS_DECIDE_URL, e.HOS_HINDSIGHT_URL) ? e.HOS_HINDSIGHT_API_KEY : undefined),
    decideMode: e.HOS_DECIDE_MODE ?? (e.HOS_HINDSIGHT_MODE === "fake" ? "fake" : "real"),
    decideThresholdsFile: e.HOS_DECIDE_THRESHOLDS,
  };
}

/**
 * The hosted decision model takes the same key as Hindsight Cloud. HOS sends that key only to the hosted model, and
 * only when memory runs on Hindsight Cloud. The key of a Hindsight on the person's own machine never leaves it.
 */
function decideUsesCloudKey(decideUrl: string, hindsightUrl: string): boolean {
  const host = (url: string) => {
    try {
      return new URL(url).hostname;
    } catch {
      return "";
    }
  };
  return host(decideUrl) === "inference.hindsight.vectorize.io" && host(hindsightUrl).endsWith(".hindsight.vectorize.io");
}
