import { accessSync, constants, readdirSync, statSync } from "node:fs";
import { posix, win32 } from "node:path";
import type { AdapterModule } from "./contract";
import { failed, summarizeChecks } from "./contract";
import { childEnvironment } from "./spawn";

/** The extensions Windows tries when PATHEXT does not say. `where` runs a command through them in this order. */
const WINDOWS_DEFAULT_EXTENSIONS = [".com", ".exe", ".bat", ".cmd"];

/** The extensions PATHEXT names, each one starting with a dot. PATHEXT holds them in the order Windows tries them. */
function pathExtensions(env: NodeJS.ProcessEnv): string[] {
  const declared = (env.PATHEXT ?? "").split(";").map((one) => one.trim()).filter(Boolean);
  return (declared.length > 0 ? declared : WINDOWS_DEFAULT_EXTENSIONS).map((one) => (one.startsWith(".") ? one : `.${one}`));
}

/**
 * The names Windows would start for `file`. A name that already ends in a PATHEXT extension is tried as written.
 * Any other name is tried only with each extension added: `npm install -g` writes an extensionless POSIX shell
 * script next to `claude.cmd`, and Windows cannot start that script.
 */
function candidateNames(file: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  if (platform !== "win32") return [file];
  const extensions = pathExtensions(env);
  const extension = win32.extname(file).toLowerCase();
  const asWritten = extension && extensions.some((one) => one.toLowerCase() === extension) ? [file] : [];
  return [...asWritten, ...extensions.map((one) => file + one)];
}

/**
 * The path the disk spells. PATHEXT is written in upper case and a file name usually is not, and the Test setup screen
 * shows the path this returns. A folder that cannot be read leaves the path as it was built.
 */
function asTheDiskSpellsIt(candidate: string): string {
  const dir = win32.dirname(candidate);
  const name = win32.basename(candidate).toLowerCase();
  try {
    const entry = readdirSync(dir).find((one) => one.toLowerCase() === name);
    return entry ? win32.join(dir, entry) : candidate;
  } catch {
    return candidate;
  }
}

const isExecutableFile = (p: string): boolean => {
  try {
    accessSync(p, constants.X_OK);
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

/**
 * The executable at `file`: `file` itself, or `file` with one of the PATHEXT extensions. Windows keeps an executable
 * as `claude.exe`, and a package installed with npm as a `claude.cmd` shim, so a lookup for the name `claude` finds
 * nothing without the extensions. PATHEXT names them and gives their order; the operating system says whether there
 * are any. The lookup takes the operating system as an argument so a test can ask for Windows on any machine.
 */
export function resolveExecutable(file: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  for (const candidate of candidateNames(file, env, platform)) {
    if (!isExecutableFile(candidate)) continue;
    return platform === "win32" ? asTheDiskSpellsIt(candidate) : candidate;
  }
  return null;
}

export function resolveOnPath(command: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  const paths = platform === "win32" ? win32 : posix;
  if (paths.isAbsolute(command) || command.includes("/")) return resolveExecutable(command, env, platform);
  for (const dir of (env.PATH ?? "").split(paths.delimiter)) {
    const found = resolveExecutable(paths.join(dir, command), env, platform);
    if (found) return found;
  }
  return null;
}

const asStrings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** Prompt on stdin, output on stdout; the last 2000 characters of stdout are the summary. The adapter passes the prompt, so a shell script can be an agent. */
export function createProcessAdapter(): AdapterModule {
  return {
    kind: "process",
    label: "Command",
    description: "Runs a command of your choice. The task goes to its standard input; what it prints is its reply.",
    /** A command is a command anywhere there is a shell, and this adapter runs everything through `ctx.exec`. */
    drivers: ["local", "ssh", "sandbox"],
    coding: false,
    skillFiles: false,
    binary: null,
    install: null,
    apiKeyEnv: null,
    async detect() {
      return { status: "ready", path: null, version: null, account: null, detail: null };
    },
    isConfigured(config) {
      return typeof config.command === "string" && config.command.trim().length > 0;
    },
    getConfigSchema() {
      return [
        { key: "command", label: "Command", type: "text", required: true, hint: "A binary on PATH or an absolute path." },
        { key: "args", label: "Arguments", type: "text", hint: "Space-separated." },
        { key: "cwd", label: "Working directory", type: "text" },
        { key: "timeoutSec", label: "Time limit (seconds)", type: "number", default: 0, hint: "0 means no limit." },
      ];
    },
    async detectModel() {
      return null;
    },
    async execute(ctx) {
      const command = typeof ctx.config.command === "string" ? ctx.config.command : "";
      if (!command) return failed("configuration", "No command configured");
      // Only this machine's PATH is ours to read. On a remote backend the command goes through unresolved: the
      // remote PATH is the remote owner's business, and a binary missing there comes back as a non-zero exit
      // with the shell's own message on stderr, which is already the `adapter_failed` path below.
      const local = ctx.exec.kind === "local";
      const resolved = local ? resolveOnPath(command) : command;
      if (!resolved) return failed("configuration", `Command not found: ${command}`);
      const args = typeof ctx.config.args === "string" ? ctx.config.args.split(/\s+/).filter(Boolean) : asStrings(ctx.config.args);
      // A backend that owns its working directory wins: a local path means nothing where it runs.
      const configuredCwd = typeof ctx.config.cwd === "string" && ctx.config.cwd ? ctx.config.cwd : null;
      const cwd = ctx.exec.cwd ?? configuredCwd ?? (local ? ctx.defaultCwd : ".");
      const timeoutSec = typeof ctx.config.timeoutSec === "number" ? ctx.config.timeoutSec : 0;
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      // A signal aborted before `execute` never fires its listener. The child must not start for a cancelled run.
      if (ctx.signal.aborted) onAbort();
      else ctx.signal.addEventListener("abort", onAbort, { once: true });
      const timer = timeoutSec > 0 ? setTimeout(() => controller.abort(), timeoutSec * 1000) : null;
      let stdout = "";
      try {
        const r = await ctx.exec.exec({
          command: resolved,
          args,
          stdin: ctx.prompt,
          cwd,
          // The allowlist decides what a child of *this* process inherits; a remote shell inherits nothing of
          // ours, so it gets the run's own identity and whatever the backend merges on top.
          env: local ? childEnvironment(ctx.env) : ctx.env,
          signal: controller.signal,
          onStdout: async (c) => {
            stdout += c;
            await ctx.onLog("stdout", c);
          },
          onStderr: (c) => ctx.onLog("stderr", c),
          onSpawn: (pid) => ctx.onProcessStarted(pid),
        });
        if (r.spawnError) return failed("adapter_failed", r.spawnError);
        if (ctx.signal.aborted) return failed("cancelled", "Cancelled", { signal: r.signal });
        if (r.aborted) return failed("adapter_failed", `Timed out after ${timeoutSec}s`, { signal: r.signal });
        if (r.exitCode !== 0) return failed("adapter_failed", `Exited with code ${r.exitCode}`, { exitCode: r.exitCode, summary: stdout.slice(-2000) || null });
        return { exitCode: 0, signal: null, usage: null, costCents: null, summary: stdout.trim().slice(-2000) || null, sessionId: null, failureCode: null, failureMessage: null, retryNotBefore: null, result: { command: resolved, args } };
      } finally {
        if (timer) clearTimeout(timer);
        ctx.signal.removeEventListener("abort", onAbort);
      }
    },
    async testEnvironment({ config }) {
      const checks = [];
      const command = typeof config.command === "string" ? config.command : "";
      const resolved = command ? resolveOnPath(command) : null;
      checks.push(resolved ? { code: "command_resolvable", level: "info" as const, message: `Found ${resolved}` } : { code: "command_unresolvable", level: "error" as const, message: command ? `Cannot find ${command} on PATH` : "No command configured", hint: "Enter the command the agent should run." });
      if (typeof config.cwd === "string" && config.cwd) {
        let ok = false;
        try {
          ok = statSync(config.cwd).isDirectory();
        } catch {
          ok = false;
        }
        if (!ok) checks.push({ code: "cwd_invalid", level: "error" as const, message: `Working directory ${config.cwd} does not exist` });
      }
      return summarizeChecks("process", checks);
    },
  };
}
