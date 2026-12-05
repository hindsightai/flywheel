import { readFileSync, statSync } from "node:fs";
import { desc, eq } from "drizzle-orm";
import postgres from "postgres";
import { companySecrets, createDatabase, createSecretBox } from "@hindsight-os/db";
import type { HindsightLlmProvider, ManagedConfig } from "./config";
import type { InstancePaths } from "./home";
import { MEMORY_MODEL_KEY } from "./memory-model";

/**
 * Which stored sign-in each model provider the memory service can run on uses. `openai-codex` and `ollama` store
 * nothing: one signs in from the user's home, the other needs no credential at all.
 */
export const PROVIDER_SECRET_KEY: Readonly<Record<HindsightLlmProvider, string | null>> = {
  "claude-code": "CLAUDE_CODE_OAUTH_TOKEN",
  "openai-codex": null,
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  gemini: "GEMINI_API_KEY",
  ollama: null,
};

/**
 * The reverse, in the order a provider is picked from the API keys stored on this instance. A coding agent sign-in
 * (CLAUDE_CODE_OAUTH_TOKEN) is not in this list. It is for the harness that agents run on, and it never becomes the
 * model of the memory service.
 */
const PROVIDER_BY_KEY: readonly (readonly [string, HindsightLlmProvider])[] = [
  ["OPENAI_API_KEY", "openai"],
  ["ANTHROPIC_API_KEY", "anthropic"],
  ["GEMINI_API_KEY", "gemini"],
];

/**
 * The provider the memory service should run on, given the API keys stored on this instance. A provider that needs no
 * stored key, and one whose key is there, are left alone. Otherwise a stored API key of another provider wins, since
 * it is the only model there is.
 */
export function chooseMemoryProvider(current: HindsightLlmProvider, stored: readonly string[]): HindsightLlmProvider {
  const needed = PROVIDER_SECRET_KEY[current];
  if (needed === null || stored.includes(needed)) return current;
  return PROVIDER_BY_KEY.find(([key]) => stored.includes(key))?.[1] ?? current;
}

export interface MemoryCredential {
  provider: HindsightLlmProvider;
  /** The provider's sign-in, ready to go into the memory service's environment; empty when there is none to add. */
  env: Record<string, string>;
}

/**
 * Whether the memory service has a model. It refuses to start with none unless it is told to run without one. A provider that signs in from the user's home
 * or needs no credential cannot be checked from here, so it counts as ready.
 */
export function memoryHasModel(credential: MemoryCredential, env: NodeJS.ProcessEnv): boolean {
  if (credential.provider === "claude-code") return true;
  const key = PROVIDER_SECRET_KEY[credential.provider];
  if (key === null) return true;
  return Boolean(credential.env[key] || env[key] || env.HINDSIGHT_API_LLM_API_KEY);
}

export interface SecretReader {
  keys(): Promise<string[]>;
  value(key: string): Promise<string | null>;
}

/**
 * Company secrets as the supervisor reads them: one connection, opened with the instance key, closed again.
 *
 * The memory service is one process per instance while secrets belong to a company, so the newest value of a key
 * wins. With the one company P1 creates that is exactly the sign-in from the wizard; P5's bindings are what make a
 * second company's credential distinguishable.
 */
export function createSecretReader(databaseUrl: string, hexKey: string): SecretReader & { close(): Promise<void> } {
  const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  const db = createDatabase(sql);
  const box = createSecretBox(hexKey);
  const newest = async (key: string) =>
    (await db.select().from(companySecrets).where(eq(companySecrets.key, key)).orderBy(desc(companySecrets.updatedAt)).limit(1))[0] ?? null;
  return {
    async keys() {
      return [...new Set((await db.select({ key: companySecrets.key }).from(companySecrets)).map((r) => r.key))];
    },
    async value(key) {
      const row = await newest(key);
      // The same associated data the server sealed it with (apps/server/src/services/secrets.ts).
      return row ? box.open(row.ciphertext, `company:${row.companyId}:${key}`) : null;
    },
    close: () => sql.end({ timeout: 2 }).then(() => undefined),
  };
}

const NO_SECRETS: SecretReader & { close(): Promise<void> } = { keys: async () => [], value: async () => null, close: async () => {} };

/** The instance's secrets, or a reader that finds nothing when there is no key file (a config written by hand, never onboarded). */
export function openInstanceSecrets(paths: InstancePaths, databaseUrl: string): SecretReader & { close(): Promise<void> } {
  let key: string;
  try {
    key = readFileSync(paths.secretsKey, "utf8").trim();
  } catch {
    return NO_SECRETS;
  }
  return /^[0-9a-f]{64}$/.test(key) ? createSecretReader(databaseUrl, key) : NO_SECRETS;
}

/** The provider and sign-in the memory service should start with. Never throws: a database that cannot be read leaves the configured provider alone. */
export async function resolveMemoryCredential(config: ManagedConfig, reader: SecretReader, log: (line: string) => void, env: NodeJS.ProcessEnv = {}): Promise<MemoryCredential> {
  const configured = config.hindsight.llmProvider;
  try {
    const stored = await reader.keys();
    const chosenKey = Boolean(env[MEMORY_MODEL_KEY]?.trim());
    // The key a person typed for the memory service is already in its environment. A stored key does not replace it.
    if (chosenKey) return { provider: configured, env: {} };
    const provider = chooseMemoryProvider(configured, stored);
    if (provider !== configured) log(`memory model: ${configured} has no sign-in on this instance; using ${provider}, which does`);
    const key = PROVIDER_SECRET_KEY[provider];
    if (key === null) return { provider, env: {} };
    const value = await reader.value(key);
    // The value itself never reaches a log line, a command line, or the screen.
    return { provider, env: value ? { [key]: value } : {} };
  } catch (err) {
    log(`memory model: could not read the stored sign-ins (${err instanceof Error ? err.message : String(err)}); using ${configured} as configured`);
    return { provider: configured, env: {} };
  }
}

/** mtime of the file the server touches whenever a company secret changes; 0 when it has never been written. */
export function credentialSignal(paths: InstancePaths): number {
  try {
    return statSync(paths.credentialSignal).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * Watches that file. A sign-in captured in the wizard lands in the database after the memory service is already
 * running, and a process reads its environment once, so without this the first memory write of a brand-new company
 * fails while every health check stays green.
 */
export function watchCredentialSignal(paths: InstancePaths, onChange: () => void, intervalMs = 2000): { stop(): void } {
  let last = credentialSignal(paths);
  const timer = setInterval(() => {
    const now = credentialSignal(paths);
    if (now === last) return;
    last = now;
    onChange();
  }, intervalMs);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
