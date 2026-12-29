import { spawn } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import * as p from "@clack/prompts";
import type { Exec } from "./exec";
import { readEnvFile } from "./config";

export async function claudeSignedIn(exec: Exec): Promise<boolean> {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  const status = await exec("claude", ["auth", "status"], { timeoutMs: 8000, env });
  if (status.code !== 0) return false;
  try {
    return (JSON.parse(status.stdout) as { loggedIn?: boolean }).loggedIn === true;
  } catch {
    return false;
  }
}

export async function codexSignedIn(exec: Exec): Promise<boolean> {
  const status = await exec("codex", ["login", "status"], { timeoutMs: 8000 });
  return status.code === 0 && /logged in/i.test(status.stdout + status.stderr);
}

interface Harness {
  kind: "claude_local" | "codex_local";
  label: string;
  binary: string;
  install: readonly string[];
  /** A key stored exclusively for this harness. Subscription sign-in supersedes it. */
  instanceKey?: string;
}

const CLAUDE: Harness = { kind: "claude_local", label: "Claude Code", binary: "claude", instanceKey: "FLYWHEEL_CLAUDE_API_KEY", install: ["install", "-g", "@anthropic-ai/claude-code"] };
const CODEX: Harness = { kind: "codex_local", label: "Codex", binary: "codex", instanceKey: "CODEX_API_KEY", install: ["install", "-g", "@openai/codex"] };

/** A way to pay for one harness. A subscription runs the vendor's own sign-in. A key is asked for and kept in the instance .env. */
export type HarnessChoice = { id: string; label: string; harness: Harness } & ({ auth: "subscription"; signIn: readonly string[]; signedIn: (exec: Exec) => Promise<boolean> } | { auth: "api_key"; env: string });

export const HARNESS_CHOICES: readonly HarnessChoice[] = [
  { id: "claude-subscription", label: "Claude Code, with a Claude subscription", harness: CLAUDE, auth: "subscription", signIn: ["auth", "login", "--claudeai"], signedIn: claudeSignedIn },
  { id: "claude-key", label: "Claude Code, with an Anthropic API key", harness: CLAUDE, auth: "api_key", env: "ANTHROPIC_API_KEY" },
  // The device flow prints a code and an address, so it works on a server with no browser.
  { id: "codex-subscription", label: "Codex, with a ChatGPT subscription", harness: CODEX, auth: "subscription", signIn: ["login", "--device-auth"], signedIn: codexSignedIn },
  { id: "codex-key", label: "Codex, with an OpenAI API key", harness: CODEX, auth: "api_key", env: "OPENAI_API_KEY" },
];

export interface HarnessSetupDeps {
  exec: Exec;
  configured?: (kind: Harness["kind"]) => void;
  /** Runs a command in this terminal, because a sign-in talks to the person. Answers the exit code. */
  runInTerminal: (file: string, args: readonly string[]) => Promise<number>;
  choose: (choices: readonly HarnessChoice[]) => Promise<readonly string[]>;
  confirm: (message: string) => Promise<boolean>;
  askSecret: (message: string) => Promise<string | null>;
  say: (line: string) => void;
}

/** Sets one KEY=value line in an env file with mode 0600. Other lines stay. The first line of a key is the one read. */
export function writeEnvValue(file: string, key: string, value: string): void {
  if (/[\s#]/.test(value)) throw new Error(`The value for ${key} cannot hold a space or a #.`);
  const lines = existsSync(file) ? readFileSync(file, "utf8").split(/\r?\n/) : [];
  if (lines.at(-1) === "") lines.pop();
  const line = `${key}=${value}`;
  const at = lines.findIndex((l) => new RegExp(`^\\s*${key}\\s*=`).test(l));
  if (at >= 0) lines[at] = line;
  else lines.push(line);
  writeFileSync(file, `${lines.join("\n")}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
}

/** Removes every KEY=value line of a key from an env file. Other lines stay. Answers whether a line was removed. */
export function removeEnvValue(file: string, key: string): boolean {
  if (!existsSync(file)) return false;
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  const kept = lines.filter((l) => !new RegExp(`^\\s*${key}\\s*=`).test(l));
  if (kept.length === lines.length) return false;
  writeFileSync(file, kept.length > 0 ? `${kept.join("\n")}\n` : "", { mode: 0o600 });
  chmodSync(file, 0o600);
  return true;
}

/**
 * Asks which harnesses to set up, and sets up each one. A failure here never stops the install, because the web app can
 * sign in too. Each failure is said once, with what to do. Answers whether this step changed any sign-in.
 */
export async function setUpHarnesses(envFile: string, deps: HarnessSetupDeps): Promise<boolean> {
  const chosen = await deps.choose(HARNESS_CHOICES);
  let changed = false;
  for (const choice of HARNESS_CHOICES.filter((c) => chosen.includes(c.id))) {
    const { harness } = choice;
    if ((await deps.exec(harness.binary, ["--version"], { timeoutMs: 8000 })).code === 127) {
      const command = `npm ${harness.install.join(" ")}`;
      if (!(await deps.confirm(`${harness.label} is not installed. Run ${command}?`))) {
        deps.say(`Skipped ${harness.label}. Install it with ${command}.`);
        continue;
      }
      if ((await deps.runInTerminal("npm", harness.install)) !== 0) {
        deps.say(`Could not install ${harness.label}. Run ${command} yourself, then sign in from the web app.`);
        continue;
      }
    }
    if (choice.auth === "api_key") {
      const storedAs = harness.instanceKey ?? choice.env;
      const saved = readEnvFile(envFile);
      const savedAs = saved[storedAs] ? storedAs : choice.env;
      const existing = saved[savedAs];
      const entered = await deps.askSecret(existing ? `${choice.env} (press Enter to use the saved ${savedAs} for ${harness.label}):` : `${choice.env}:`);
      const key = entered === null ? null : entered.trim() || existing;
      if (!key) {
        deps.say(`Skipped ${choice.env}.`);
        continue;
      }
      writeEnvValue(envFile, storedAs, key);
      deps.say(`Saved ${storedAs} in ${envFile}.`);
      deps.configured?.(harness.kind);
      changed = true;
      continue;
    }
    const alreadySignedIn = await choice.signedIn(deps.exec);
    if (!alreadySignedIn) await deps.runInTerminal(harness.binary, choice.signIn);
    if (alreadySignedIn || await choice.signedIn(deps.exec)) {
      if (harness.instanceKey) removeEnvValue(envFile, harness.instanceKey);
      deps.say(alreadySignedIn ? `${harness.label} is already signed in.` : `${harness.label} is signed in.`);
      deps.configured?.(harness.kind);
      changed = true;
    } else {
      deps.say(`${harness.label} is not signed in. You can sign in from the web app.`);
    }
  }
  return changed;
}

/** The real prompts and the real terminal. */
export function terminalHarnessDeps(exec: Exec, say: (line: string) => void): HarnessSetupDeps {
  return {
    exec,
    say,
    runInTerminal: (file, args) =>
      new Promise((resolve) => {
        const child = spawn(file, [...args], { stdio: "inherit" });
        child.once("error", () => resolve(127));
        child.once("exit", (code) => resolve(code ?? 1));
      }),
    choose: async (choices) => {
      const answer = await p.multiselect({ message: "Which harnesses should agents use? You can add more later.", required: false, options: choices.map((c) => ({ value: c.id, label: c.label })) });
      return p.isCancel(answer) ? [] : answer;
    },
    confirm: async (message) => {
      const answer = await p.confirm({ message, initialValue: true });
      return !p.isCancel(answer) && answer;
    },
    askSecret: async (message) => {
      const answer = await p.password({ message });
      return p.isCancel(answer) ? null : answer;
    },
  };
}

/** Check the running server, which can have a different PATH and credentials from this shell. */
export async function verifyHarnesses(port: number, expected: Iterable<string>, request: typeof fetch): Promise<void> {
  const response = await request(`http://127.0.0.1:${port}/api/v1/instance/harnesses`, { redirect: "error", signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Could not check the running service's harnesses (HTTP ${response.status}).`);
  const { items } = await response.json() as { items: { kind: string; status: string; adapter: boolean }[] };
  const failures = [];
  for (const kind of expected) {
    const item = items.find((entry) => entry.kind === kind);
    if (!item?.adapter || item.status !== "ready") {
      const label = HARNESS_CHOICES.find((choice) => choice.harness.kind === kind)?.harness.label;
      failures.push(`${label ?? kind} (${item?.status ?? "missing"})`);
    }
  }
  if (failures.length) throw new Error(`Flywheel started, but its background service cannot use ${failures.join(", ")}. Check the service PATH and sign-in, then rerun flywheel onboard.`);
}
