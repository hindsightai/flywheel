import { z } from "zod";

const EnvSchema = z.object({
  FLYWHEEL_SERVER_PORT: z.coerce.number().int().min(1).max(65535).default(4800),
  /**
   * The address the API listens on. Loopback by default: this server holds the company's data, the agents' API keys,
   * and the operator's model sign-ins, and it runs on the operator's own machine, so nothing on the network reaches
   * it unless the operator says so here (a container that publishes the port needs `0.0.0.0`).
   */
  FLYWHEEL_SERVER_HOST: z.string().min(1).default("127.0.0.1"),
  FLYWHEEL_DATABASE_URL: z.url(),
  FLYWHEEL_HINDSIGHT_URL: z.url().default("http://localhost:8888"),
  FLYWHEEL_HINDSIGHT_API_KEY: z.string().min(1).optional(),
  /** With a value, a browser gets in only with this token. See `auth/access-gate.ts`. */
  FLYWHEEL_ACCESS_TOKEN: z.string().min(32).optional(),
  FLYWHEEL_HINDSIGHT_MODE: z.enum(["real", "fake"]).default("real"),
  FLYWHEEL_LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  /** Cap on a run's stored output; past it the log keeps a truncation marker (Decisions: run logs). */
  FLYWHEEL_RUN_LOG_MAX_BYTES: z.coerce.number().int().min(1024).default(8_388_608),
  /** `off` serves the API without the scheduler loop (nothing wakes, nothing runs). */
  FLYWHEEL_PROCESS_ROLE: z.enum(["all", "api", "worker", "scheduler", "migrate"]).default("all"),
  FLYWHEEL_WORKER_LEASE_MS: z.coerce.number().int().min(5000).default(30_000),
  FLYWHEEL_ASSIGNMENT_HANDOFF: z.enum(["0", "1"]).default("0"),
  FLYWHEEL_ASSIGNMENT_DELIVERY: z.enum(["0", "1"]).default("1"),
  FLYWHEEL_SINGLE_OWNER: z.enum(["0", "1"]).default("1"),
  FLYWHEEL_RUNTIME: z.enum(["on", "off"]).default("on"),
  /** Scheduler interval; default 30 s, floor 10 s (an enqueue kicks a tick at once regardless). */
  FLYWHEEL_RUNTIME_TICK_MS: z.coerce.number().int().min(10_000).default(30_000),
  /**
   * `1` registers the fake harness and makes it the recommendation (CI and the Playwright flow). It also
   * registers the fake **sandbox provider**, because the Playwright flow needs both and a second flag would be
   * a second thing to remember.
   */
  FLYWHEEL_FAKE_ADAPTER: z.enum(["0", "1"]).default("0"),
  /** `1` serves every tool connection from the in-process stub connector (the Playwright flow only; never production). */
  FLYWHEEL_STUB_MCP: z.enum(["0", "1"]).default("0"),
  /** What adapters hand agents as FLYWHEEL_API_URL; defaults to this server's own port. */
  FLYWHEEL_PUBLIC_URL: z.url().optional(),
  /** The web app's port. The CLI sets it; `next dev` defaults to 3200. */
  FLYWHEEL_WEB_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  /** Where an agent on this host reaches the API. A firewall can refuse a VM's call to its own public address. Defaults to FLYWHEEL_PUBLIC_URL. */
  FLYWHEEL_AGENT_API_URL: z.url().optional(),
  /** Where a browser finds the web app. The OAuth callback sends a person back here. Defaults to localhost on FLYWHEEL_WEB_PORT. */
  FLYWHEEL_WEB_URL: z.url().optional(),
  /** Absolute path to a built flywheel-agent-mcp executable; unset runs the workspace's bin through tsx. */
  FLYWHEEL_AGENT_MCP_BIN: z.string().min(1).optional(),
  /** `~/.flywheel/<instance>`: where the CLI keeps this instance's config, logs, and data. */
  FLYWHEEL_SHARED_ASSET_DIR: z.string().min(1).optional(),
  FLYWHEEL_INSTANCE_DIR: z.string().min(1).optional(),
  /** The instance secrets key on disk (mode 0600); the CLI's supervisor points the server at it. */
  FLYWHEEL_SECRETS_KEY_FILE: z.string().min(1).optional(),
  /** The same key inline as 32 hex-encoded bytes, for containers with no writable instance directory. */
  FLYWHEEL_SECRETS_KEY: z.string().regex(/^[0-9a-f]{64}$/, "must be 32 bytes as 64 hex characters").optional(),
  /** A browser relay (the flywheel-browser image) to start sessions through; set, this host needs no Chromium. */
  FLYWHEEL_BROWSER_RELAY_URL: z.url().optional(),
  /** The relay's bearer token. Never logged. */
  FLYWHEEL_BROWSER_RELAY_TOKEN: z.string().min(1).optional(),
  /**
   * `1`: the local Chromium starts with `--no-sandbox`. `flywheel browser install` sets it when Chrome cannot use
   * its sandbox on this machine: the server runs as root, or the kernel refuses the sandbox. Relay and ssh browsers
   * never read it.
   */
  FLYWHEEL_CHROMIUM_NO_SANDBOX: z.enum(["0", "1"]).default("0"),
  /**
   * The version of the package that runs. The CLI sets it when it runs the built package. A server that runs from the
   * workspace gets none, and an empty value counts as none. Both report `development`.
   */
  FLYWHEEL_VERSION: z.string().min(1).default("development"),
  /** `<instance>/release.json`: what the CLI's daily check found. The CLI sets it. */
  FLYWHEEL_RELEASE_FILE: z.string().min(1).optional(),
  /** The package.json of the running package. Its `releaseNotes` say what this version changed. The CLI sets it. */
  FLYWHEEL_RELEASE_NOTES_FILE: z.string().min(1).optional(),
  /** Where the decision model `hs-decide-1-flash` runs. A person can run it locally and point this at it. */
  FLYWHEEL_DECIDE_URL: z.url().default("https://inference.hindsight.vectorize.io"),
  /**
   * The key of the hosted decision model. With none, Flywheel uses the Hindsight Cloud key, when memory runs on Hindsight
   * Cloud. With no key at all, a call to the hosted URL is not made.
   */
  FLYWHEEL_DECIDE_API_KEY: z.string().min(1).optional(),
  /** `fake` answers from a map that a test sets. The default is `fake` when FLYWHEEL_HINDSIGHT_MODE is `fake`. */
  FLYWHEEL_DECIDE_MODE: z.enum(["real", "fake"]).optional(),
  /** A JSON file of thresholds for the decisions. The default is `services/decide-thresholds.json`. */
  FLYWHEEL_DECIDE_THRESHOLDS: z.string().min(1).optional(),
}).refine((e) => e.FLYWHEEL_BROWSER_RELAY_URL === undefined || e.FLYWHEEL_BROWSER_RELAY_TOKEN !== undefined, {
  message: "FLYWHEEL_BROWSER_RELAY_URL needs FLYWHEEL_BROWSER_RELAY_TOKEN: the relay refuses every request without it",
  path: ["FLYWHEEL_BROWSER_RELAY_TOKEN"],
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
  assignmentDelivery?: boolean;
  singleOwner?: boolean;
  assignmentHandoff?: boolean;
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
  /** The local Chromium starts with `--no-sandbox`. See FLYWHEEL_CHROMIUM_NO_SANDBOX. */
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
  // .env files produce empty strings for blank lines like `FLYWHEEL_HINDSIGHT_API_KEY=`; treat them as unset.
  const cleaned = Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v === "" ? undefined : v]));
  const result = EnvSchema.safeParse(cleaned);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new ConfigError(`Invalid configuration. Fix these variables (see .env.example):\n${lines.join("\n")}`);
  }
  const e = result.data;
  return {
    serverPort: e.FLYWHEEL_SERVER_PORT,
    serverHost: e.FLYWHEEL_SERVER_HOST,
    databaseUrl: e.FLYWHEEL_DATABASE_URL,
    hindsightUrl: e.FLYWHEEL_HINDSIGHT_URL,
    hindsightApiKey: e.FLYWHEEL_HINDSIGHT_API_KEY,
    accessToken: e.FLYWHEEL_ACCESS_TOKEN,
    hindsightMode: e.FLYWHEEL_HINDSIGHT_MODE,
    logLevel: e.FLYWHEEL_LOG_LEVEL,
    runLogMaxBytes: e.FLYWHEEL_RUN_LOG_MAX_BYTES,
    processRole: e.FLYWHEEL_PROCESS_ROLE,
    workerLeaseMs: e.FLYWHEEL_WORKER_LEASE_MS,
    runtime: e.FLYWHEEL_RUNTIME,
    runtimeTickMs: e.FLYWHEEL_RUNTIME_TICK_MS,
    assignmentHandoff: e.FLYWHEEL_ASSIGNMENT_HANDOFF === "1",
    assignmentDelivery: e.FLYWHEEL_ASSIGNMENT_DELIVERY === "1",
    singleOwner: e.FLYWHEEL_SINGLE_OWNER === "1",
    fakeAdapter: e.FLYWHEEL_FAKE_ADAPTER === "1",
    stubMcp: e.FLYWHEEL_STUB_MCP === "1",
    publicUrl: (e.FLYWHEEL_PUBLIC_URL ?? `http://localhost:${e.FLYWHEEL_SERVER_PORT}`).replace(/\/+$/, ""),
    agentApiUrl: (e.FLYWHEEL_AGENT_API_URL ?? e.FLYWHEEL_PUBLIC_URL ?? `http://localhost:${e.FLYWHEEL_SERVER_PORT}`).replace(/\/+$/, ""),
    webUrl: (e.FLYWHEEL_WEB_URL ?? `http://localhost:${e.FLYWHEEL_WEB_PORT ?? 3200}`).replace(/\/+$/, ""),
    agentMcpBin: e.FLYWHEEL_AGENT_MCP_BIN,
    sharedAssetDir: e.FLYWHEEL_SHARED_ASSET_DIR,
    instanceDir: e.FLYWHEEL_INSTANCE_DIR,
    secretsKeyFile: e.FLYWHEEL_SECRETS_KEY_FILE,
    secretsKey: e.FLYWHEEL_SECRETS_KEY,
    browserRelayUrl: e.FLYWHEEL_BROWSER_RELAY_URL?.replace(/\/+$/, ""),
    browserRelayToken: e.FLYWHEEL_BROWSER_RELAY_TOKEN,
    chromiumNoSandbox: e.FLYWHEEL_CHROMIUM_NO_SANDBOX === "1",
    version: e.FLYWHEEL_VERSION,
    releaseFile: e.FLYWHEEL_RELEASE_FILE,
    releaseNotesFile: e.FLYWHEEL_RELEASE_NOTES_FILE,
    decideUrl: e.FLYWHEEL_DECIDE_URL.replace(/\/+$/, ""),
    decideApiKey: e.FLYWHEEL_DECIDE_API_KEY ?? (decideUsesCloudKey(e.FLYWHEEL_DECIDE_URL, e.FLYWHEEL_HINDSIGHT_URL) ? e.FLYWHEEL_HINDSIGHT_API_KEY : undefined),
    decideMode: e.FLYWHEEL_DECIDE_MODE ?? (e.FLYWHEEL_HINDSIGHT_MODE === "fake" ? "fake" : "real"),
    decideThresholdsFile: e.FLYWHEEL_DECIDE_THRESHOLDS,
  };
}

/**
 * The hosted decision model takes the same key as Hindsight Cloud. Flywheel sends that key only to the hosted model, and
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
