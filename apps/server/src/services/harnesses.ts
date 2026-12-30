import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { DetectedHarness, DetectedHarnessKind, DetectedHarnessList, HarnessModel } from "@hindsightai/shared";
import type { AdapterRegistry } from "../adapters/registry";

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** The machine as detection sees it. The real implementations are at the bottom; tests script them. */
export interface HarnessProbeDeps {
  home: string;
  which: (binary: string) => Promise<string | null>;
  exec: (file: string, args: readonly string[]) => Promise<ExecResult>;
  exists: (path: string) => boolean;
  readJson: (path: string) => unknown;
}

interface Definition {
  kind: DetectedHarnessKind;
  label: string;
  binary: string;
  install: string;
  apiKeyEnv: string;
  login: (deps: HarnessProbeDeps) => Promise<{ loggedIn: boolean; account?: string | null }>;
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/**
 * The coding agents no adapter can run yet (P4 gives them one). They are detected so `doctor` and the harness endpoint
 * can say what is on the machine; `adapter: false` is what keeps them out of the onboarding tiles, because a tile for a
 * harness nothing can run would be a decision the user cannot act on.
 */
export const DETECT_ONLY_HARNESSES: readonly Definition[] = [
  {
    kind: "opencode_local",
    label: "OpenCode",
    binary: "opencode",
    install: "npm install -g opencode-ai",
    apiKeyEnv: "OPENROUTER_API_KEY",
    async login(deps) {
      const auth = deps.readJson(join(deps.home, ".local", "share", "opencode", "auth.json")) as Record<string, unknown> | null;
      return { loggedIn: Boolean(auth && Object.keys(auth).length > 0) };
    },
  },
  {
    kind: "gemini_local",
    label: "Gemini CLI",
    binary: "gemini",
    install: "npm install -g @google/gemini-cli",
    apiKeyEnv: "GEMINI_API_KEY",
    async login(deps) {
      return { loggedIn: deps.exists(join(deps.home, ".gemini", "oauth_creds.json")) };
    },
  },
  {
    kind: "cursor",
    label: "Cursor",
    binary: "cursor-agent",
    install: "curl https://cursor.com/install -fsS | bash",
    apiKeyEnv: "CURSOR_API_KEY",
    async login(deps) {
      const res = await deps.exec("cursor-agent", ["status"]);
      const text = `${res.stdout}${res.stderr}`;
      return { loggedIn: res.code === 0 && /logged in/i.test(text), account: text.match(/logged in as ([^\s]+)/i)?.[1] ?? null };
    },
  },
];

/** The secrets whose presence counts as a sign-in for a harness, beyond its own API-key variable. */
const EXTRA_SECRET_KEYS: Partial<Record<DetectedHarnessKind, readonly string[]>> = { claude_local: ["CLAUDE_CODE_OAUTH_TOKEN"] };

/** Only one of these is ever recommended: the onboarding tiles are the harnesses an agent can actually be run on. */
const RECOMMENDABLE: readonly DetectedHarnessKind[] = ["claude_local", "codex_local"];

export interface HarnessServiceDeps {
  registry: AdapterRegistry;
  probes: HarnessProbeDeps;
}

export function createHarnessService(deps: HarnessServiceDeps) {
  async function probe(def: Definition): Promise<DetectedHarness> {
    const base = {
      kind: def.kind,
      label: def.label,
      binary: def.binary,
      detail: null,
      detailCode: null,
      adapter: false,
      install: def.install,
      apiKeyEnv: def.apiKeyEnv,
      models: [] as HarnessModel[],
      defaultModel: null,
    };
    const path = await deps.probes.which(def.binary);
    if (!path) return { ...base, status: "missing", path: null, version: null, account: null, fields: [] };
    const versionRes = await deps.probes.exec(def.binary, ["--version"]);
    const version = versionRes.code === 0 ? (versionRes.stdout.trim().match(/\d+\.\d+(?:\.\d+)?(?:-[\w.]+)?/)?.[0] ?? versionRes.stdout.trim()) : null;
    const login = await def.login(deps.probes);
    return { ...base, status: login.loggedIn ? "ready" : "needs_login", path, version, account: login.loggedIn ? str(login.account) : null, fields: [] };
  }

  /** A stored key or token signs the harness in; it cannot install one, so `missing` stays missing. */
  function withSecrets(item: DetectedHarness, secrets: readonly string[]): DetectedHarness {
    if (item.status !== "needs_login" && item.status !== "unknown") return item;
    const keys = [...(item.apiKeyEnv ? [item.apiKeyEnv] : []), ...(EXTRA_SECRET_KEYS[item.kind] ?? [])];
    return keys.some((k) => secrets.includes(k)) ? { ...item, status: "ready" } : item;
  }

  return {
    /**
     * Every harness this machine has, the registry's first (those are the ones an agent can be run on), then the
     * detected-only ones. `secrets`: the keys stored for the company being onboarded, so a pasted key counts as a sign-in.
     */
    async list(options: { secrets?: readonly string[]; force?: boolean } = {}): Promise<DetectedHarnessList> {
      const secrets = options.secrets ?? [];
      const registered = await deps.registry.describe(options.force);
      const items = [...registered.items, ...(await Promise.all(DETECT_ONLY_HARNESSES.map((def) => probe(def))))].map((item) => withSecrets(item, secrets));
      const recommended = registered.recommended ?? items.find((h) => h.adapter && h.status === "ready" && RECOMMENDABLE.includes(h.kind))?.kind ?? null;
      return { items, recommended };
    },
  };
}
export type HarnessService = ReturnType<typeof createHarnessService>;

/** The real probes. `which` sees the server's PATH, not shell aliases; the service unit carries the user's PATH (Task 8). */
export function realHarnessProbeDeps(): HarnessProbeDeps {
  const run = (file: string, args: readonly string[]) =>
    new Promise<ExecResult>((resolve) =>
      execFile(file, [...args], { timeout: 8000, maxBuffer: 1024 * 1024, env: process.env }, (error, stdout, stderr) =>
        resolve({ code: error ? ((error as NodeJS.ErrnoException).code === "ENOENT" ? 127 : 1) : 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") }),
      ),
    );
  return {
    home: homedir(),
    which: async (binary) => {
      const res = await run(process.platform === "win32" ? "where" : "which", [binary]);
      return res.code === 0 ? (res.stdout.trim().split(/\r?\n/)[0] || null) : null;
    },
    exec: run,
    exists: existsSync,
    readJson: (p) => {
      try {
        return JSON.parse(readFileSync(p, "utf8")) as unknown;
      } catch {
        return null;
      }
    },
  };
}
