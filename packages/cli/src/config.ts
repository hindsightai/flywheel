import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { InstancePaths } from "./home";
import { pg0Asset } from "./pg0";
import { releaseFile } from "./release-check";
import { MEMORY, PACKAGE_JSON_PATH, VERSION } from "./version";

const Port = z.number().int().min(1).max(65535);

export const HindsightLlmProvider = z.enum(["claude-code", "openai-codex", "openai", "anthropic", "gemini", "ollama"]);
export type HindsightLlmProvider = z.infer<typeof HindsightLlmProvider>;

export const InstanceConfig = z.object({
  version: z.literal(1),
  instanceId: z.string(),
  updatedAt: z.iso.datetime().optional(),
  server: z.object({ port: Port }),
  web: z.object({ port: Port }),
  /** The address people use to reach this instance, when a proxy serves it. Both servers stay on loopback. */
  publicUrl: z.url().optional(),
  database: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("embedded"), port: Port, engine: z.literal("pg0").optional() }),
    z.object({ mode: z.literal("external"), url: z.url() }),
  ]),
  /**
   * The memory service. Each mode has its own fields. managed: the CLI starts `hindsight-api` and supervises it.
   * external: a Hindsight at `url`, such as Hindsight Cloud, used as it is. fake: the in-memory client (tests, CI).
   * A file from an older release has every field in every mode. The parse drops the fields a mode does not use.
   */
  hindsight: z.discriminatedUnion("mode", [
    z.object({
      mode: z.literal("managed"),
      port: Port,
      /** The PyPI package that the `uvx` runner starts. A new release moves it, unless the person set it by hand. */
      package: z.string().min(1),
      /** The image that the `docker` runner starts. With no value, the runner uses the image of the running release. */
      image: z.string().min(1).optional(),
      /**
       * The values above that `rollback --keep-data` kept from a newer release, because that memory service wrote the
       * data. `update` moves them as release values. A value set by hand is never in here.
       */
      keptFromRelease: z.object({ package: z.string().min(1).optional(), image: z.string().min(1).optional() }).optional(),
      llmProvider: HindsightLlmProvider,
      /** The model that a person chose at `onboard` or `configure`. With no value, Hindsight uses its own default. */
      llmModel: z.string().min(1).optional(),
      /** The address of Ollama, for the `ollama` provider. */
      llmBaseUrl: z.url().optional(),
      pg0Instance: z.string().min(1),
      /** The port of Hindsight's own pg0 cluster; `onboard` picks the first free port above the control plane's (Task 8). */
      pg0Port: Port,
      /** Set by ensureHindsight when uvx was unusable: "docker" or "source". */
      runner: z.enum(["uvx", "docker", "source"]).optional(),
    }),
    z.object({ mode: z.literal("external"), url: z.url() }),
    z.object({ mode: z.literal("fake") }),
  ]),
  /** The dist-tag that `update` follows. With no value, `update` follows `latest`. */
  release: z.object({ channel: z.enum(["latest", "next"]) }).optional(),
  /** The browser container that `browser start` runs. With no value, `update` does nothing to a browser. */
  browser: z.object({ image: z.string().min(1) }).optional(),
});
export type InstanceConfig = z.infer<typeof InstanceConfig>;
/** The memory service that the CLI starts and supervises on this computer. */
export type ManagedHindsight = Extract<InstanceConfig["hindsight"], { mode: "managed" }>;
/** A config whose memory service the CLI starts and supervises on this computer. */
export type ManagedConfig = InstanceConfig & { hindsight: ManagedHindsight };

/** True when the CLI starts and supervises the memory service of this config. */
export function isManaged(config: InstanceConfig): config is ManagedConfig {
  return config.hindsight.mode === "managed";
}

export function defaultDatabase(port = 54330): Extract<InstanceConfig["database"], { mode: "embedded" }> {
  return { mode: "embedded", port, ...(pg0Asset() ? { engine: "pg0" } : {}) };
}

export function defaultConfig(instanceId: string): ManagedConfig {
  return {
    version: 1,
    instanceId,
    server: { port: 4800 },
    web: { port: 3200 },
    database: defaultDatabase(),
    hindsight: { mode: "managed", port: 8888, package: MEMORY.memoryPackage, image: MEMORY.memoryImage, llmProvider: "openai", pg0Instance: `flywheel-${instanceId}`, pg0Port: 54331 },
  };
}

/**
 * A configuration file that exists but cannot be used, with one line per field so a reader can repeat them. There is
 * no command that rewrites a broken file in place, so nothing here offers one: the fix is to correct the fields or to
 * remove the file and onboard again.
 */
export class ConfigFileError extends Error {
  constructor(
    readonly file: string,
    readonly issues: readonly string[],
  ) {
    super(`${file} cannot be used:\n${issues.map((i) => `  ${i}`).join("\n")}\nFix those fields, or delete the file and run \`flywheel onboard\` again.`);
    this.name = "ConfigFileError";
  }
}

/** Null when there is no config yet; throws with the file name when the file exists but is not valid. */
export function readConfig(paths: InstancePaths): InstanceConfig | null {
  if (!existsSync(paths.config)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(paths.config, "utf8"));
  } catch (err) {
    throw new ConfigFileError(paths.config, [`the file is not valid JSON: ${err instanceof Error ? err.message : String(err)}`]);
  }
  const parsed = InstanceConfig.safeParse(raw);
  if (!parsed.success) throw new ConfigFileError(paths.config, parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  return parsed.data;
}

/** Atomic write (temp file + rename) so a crash never leaves a half-written config. */
export function writeConfig(paths: InstancePaths, config: InstanceConfig): void {
  mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  const body = `${JSON.stringify({ ...config, updatedAt: new Date().toISOString() }, null, 2)}\n`;
  const tmp = `${paths.config}.tmp-${process.pid}`;
  writeFileSync(tmp, body, { mode: 0o600 });
  renameSync(tmp, paths.config);
}

/** KEY=value lines only (the same dialect scripts/env.mjs reads); later lines do not override earlier ones. */
export function readEnvFile(file: string): Record<string, string> {
  if (!existsSync(file)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && out[m[1]!] === undefined) out[m[1]!] = m[2]!;
  }
  return out;
}

/**
 * The host the web app is given. Next writes the host it was started with into every URL it builds for itself, and
 * its own URL parser rewrites a loopback address to the name `localhost`: with HOSTNAME=127.0.0.1 the next-intl
 * rewrite comes back as `http://localhost:<port>/en` while the router compares it against `http://127.0.0.1:<port>/`.
 * The two origins differ, so the rewrite is taken for a rewrite to a different server and the page answers 307 to
 * itself — an endless redirect for anything that follows one, a browser included. `localhost` is the one spelling
 * that comes back out of that parser unchanged, so it is the one the web child is started with.
 */
export const WEB_HOSTNAME = "localhost";

/**
 * The address to hand a person, and the only one every part of this agrees on. `next dev` refuses to serve its own
 * development resources to a page whose origin it does not recognise, and `127.0.0.1` is not `localhost` by that
 * check however the name resolves — the IPv4 pin in commands/start.ts decides which socket is bound, not which origin Next trusts.
 *
 * Printing the other spelling cost an operator a morning. The page answered 200, every script on it answered 403, so
 * nothing hydrated: the onboarding form showed the name they had typed, a Continue button that never enabled, and no
 * reason for either. `allowedDevOrigins` in apps/web/next.config.ts now accepts both spellings so a typed address
 * works too, but this is the one that has always worked and the one this command says out loud.
 */
export function webUrl(port: number): string {
  return `http://${WEB_HOSTNAME}:${port}`;
}

/** The address to show a person. Probes keep using `webUrl`, because a proxy may not be up yet. */
export function shownUrl(config: InstanceConfig): string {
  return config.publicUrl ?? webUrl(config.web.port);
}

/** A public address has no trailing slash, and uses TLS unless it is this machine. */
export function normalizePublicUrl(raw: string): string {
  const url = new URL(raw);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !loopback) throw new Error(`The public address must start with https://, not ${raw}. Sign-in providers refuse anything else.`);
  return url.origin;
}

export function databaseUrl(config: InstanceConfig): string {
  return config.database.mode === "external" ? config.database.url : `postgresql://flywheel:flywheel@127.0.0.1:${config.database.port}/flywheel`;
}

/** The address of Hindsight Cloud's API. */
export const HINDSIGHT_CLOUD_URL = "https://api.hindsight.vectorize.io";

/** The address a fake memory service is given. The server reads no address in fake mode. */
const FAKE_HINDSIGHT_URL = "http://127.0.0.1:8888";

export function hindsightUrl(config: InstanceConfig): string {
  const memory = config.hindsight;
  if (memory.mode === "external") return memory.url;
  return memory.mode === "managed" ? `http://127.0.0.1:${memory.port}` : FAKE_HINDSIGHT_URL;
}

/**
 * The environment every child (server, web, Hindsight) receives. Precedence: the process environment, then the
 * instance .env, then config.json, then defaults. `bin/` goes first on PATH so a downloaded uv is found.
 * FLYWHEEL_VERSION is the exception. When the children run from the built package, it names that package's version, and
 * nothing can change it. When they run from the workspace (`pnpm dev`, `start --dev`), it is not set, and the server
 * reports `development`.
 */
export function childEnv(
  paths: InstancePaths,
  config: InstanceConfig,
  processEnv: NodeJS.ProcessEnv = process.env,
  options: { workspace?: boolean | undefined; platform?: NodeJS.Platform | undefined } = {},
): NodeJS.ProcessEnv {
  const fromConfig: Record<string, string> = {
    FLYWHEEL_INSTANCE_DIR: paths.root,
    FLYWHEEL_SERVER_PORT: String(config.server.port),
    FLYWHEEL_WEB_PORT: String(config.web.port),
    // The server sends a browser back to the web app after an OAuth sign-in. The API is on another port.
    FLYWHEEL_WEB_URL: config.publicUrl ?? webUrl(config.web.port),
    ...(config.publicUrl ? { FLYWHEEL_PUBLIC_URL: config.publicUrl } : {}),
    // Agents run on this machine. A firewall can refuse its call to its own public address.
    FLYWHEEL_AGENT_API_URL: `http://127.0.0.1:${config.server.port}`,
    // PORT and HOSTNAME are the web server's own: they are set on that child alone, in commands/start.ts. The
    // process environment wins here, and a PORT or HOSTNAME already in the operator's shell would otherwise move
    // the web app off the address the rest of this command probes and prints.
    FLYWHEEL_API_URL: `http://127.0.0.1:${config.server.port}`,
    FLYWHEEL_DATABASE_URL: databaseUrl(config),
    FLYWHEEL_HINDSIGHT_URL: hindsightUrl(config),
    FLYWHEEL_HINDSIGHT_MODE: config.hindsight.mode === "fake" ? "fake" : "real",
    FLYWHEEL_SECRETS_KEY_FILE: paths.secretsKey,
    // What the daily check found. The server reads it and tells the web app when a new version exists.
    FLYWHEEL_RELEASE_FILE: releaseFile(paths),
  };
  const merged: Record<string, string> = { ...fromConfig, ...readEnvFile(paths.envFile) };
  for (const [k, v] of Object.entries(processEnv)) if (v !== undefined) merged[k] = v;
  // The release notes of the running version are in the package.json of the built package. The workspace has none,
  // and it runs no release check.
  if (options.workspace) {
    delete merged.FLYWHEEL_VERSION;
    delete merged.FLYWHEEL_RELEASE_FILE;
    delete merged.FLYWHEEL_RELEASE_NOTES_FILE;
  } else {
    merged.FLYWHEEL_VERSION = VERSION;
    merged.FLYWHEEL_RELEASE_NOTES_FILE = PACKAGE_JSON_PATH;
  }
  // Windows spells the search path `Path` and separates its entries with `;`. A plain object is case-sensitive, so
  // reading `PATH` there finds nothing, and the children would get only bin/ to search.
  const windows = (options.platform ?? process.platform) === "win32";
  const pathKeys = Object.keys(merged).filter((key) => (windows ? key.toUpperCase() === "PATH" : key === "PATH"));
  const searchPath = pathKeys.map((key) => merged[key]).find(Boolean) ?? "";
  for (const key of pathKeys) delete merged[key];
  merged[pathKeys[0] ?? "PATH"] = [paths.bin, searchPath].filter(Boolean).join(windows ? ";" : ":");
  return merged;
}
