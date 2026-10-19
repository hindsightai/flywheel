import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { InstancePaths } from "./home";

const Port = z.number().int().min(1).max(65535);

export const HindsightLlmProvider = z.enum(["claude-code", "openai-codex", "openai", "anthropic", "gemini", "ollama"]);
export type HindsightLlmProvider = z.infer<typeof HindsightLlmProvider>;

export const InstanceConfig = z.object({
  version: z.literal(1),
  instanceId: z.string(),
  updatedAt: z.iso.datetime().optional(),
  server: z.object({ port: Port }),
  web: z.object({ port: Port }),
  database: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("embedded"), port: Port }),
    z.object({ mode: z.literal("external"), url: z.url() }),
  ]),
  hindsight: z.object({
    /** managed: the CLI starts `hindsight-api` and supervises it; external: HOS_HINDSIGHT_URL / url is used as is; fake: the in-memory client (tests, CI). */
    mode: z.enum(["managed", "external", "fake"]),
    url: z.url().optional(),
    port: Port,
    package: z.string().min(1),
    llmProvider: HindsightLlmProvider,
    pg0Instance: z.string().min(1),
    /** The port of Hindsight's own pg0 cluster; `onboard` picks the first free port above the control plane's (Task 8). */
    pg0Port: Port,
    /** Set by ensureHindsight when uvx was unusable: "docker" or "source". */
    runner: z.enum(["uvx", "docker", "source"]).optional(),
  }),
});
export type InstanceConfig = z.infer<typeof InstanceConfig>;

export function defaultConfig(instanceId: string): InstanceConfig {
  return {
    version: 1,
    instanceId,
    server: { port: 4800 },
    web: { port: 3200 },
    database: { mode: "embedded", port: 54330 },
    hindsight: { mode: "managed", port: 8888, package: "hindsight-api==1.0.0", llmProvider: "openai", pg0Instance: `hindsight-os-${instanceId}`, pg0Port: 54331 },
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
    super(`${file} cannot be used:\n${issues.map((i) => `  ${i}`).join("\n")}\nFix those fields, or delete the file and run \`hindsight-os onboard\` again.`);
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

export function databaseUrl(config: InstanceConfig): string {
  return config.database.mode === "external" ? config.database.url : `postgresql://hos:hos@127.0.0.1:${config.database.port}/hindsight_os`;
}

export function hindsightUrl(config: InstanceConfig): string {
  return config.hindsight.url ?? `http://127.0.0.1:${config.hindsight.port}`;
}

/**
 * The environment every child (server, web, Hindsight) receives. Precedence: the process environment, then the
 * instance .env, then config.json, then defaults. `bin/` goes first on PATH so a downloaded uv is found.
 */
export function childEnv(paths: InstancePaths, config: InstanceConfig, processEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const fromConfig: Record<string, string> = {
    HOS_INSTANCE_DIR: paths.root,
    HOS_SERVER_PORT: String(config.server.port),
    HOS_WEB_PORT: String(config.web.port),
    // PORT and HOSTNAME are the web server's own: they are set on that child alone, in commands/start.ts. The
    // process environment wins here, and a PORT or HOSTNAME already in the operator's shell would otherwise move
    // the web app off the address the rest of this command probes and prints.
    HOS_API_URL: `http://127.0.0.1:${config.server.port}`,
    HOS_DATABASE_URL: databaseUrl(config),
    HOS_HINDSIGHT_URL: hindsightUrl(config),
    HOS_HINDSIGHT_MODE: config.hindsight.mode === "fake" ? "fake" : "real",
    HOS_SECRETS_KEY_FILE: paths.secretsKey,
  };
  const merged: Record<string, string> = { ...fromConfig, ...readEnvFile(paths.envFile) };
  for (const [k, v] of Object.entries(processEnv)) if (v !== undefined) merged[k] = v;
  merged.PATH = [paths.bin, merged.PATH ?? ""].filter(Boolean).join(":");
  return merged;
}
