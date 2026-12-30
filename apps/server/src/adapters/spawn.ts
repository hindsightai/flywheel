import { execFile, spawn, type ExecFileOptions } from "node:child_process";
import { promisify } from "node:util";

/** `execFile` as a promise. The overloads of `execFile` widen the promisified type, so the two streams are named here. */
const execFileAsync = promisify(execFile) as (file: string, args: readonly string[], options?: ExecFileOptions) => Promise<{ stdout: string; stderr: string }>;

export interface SpawnOptions {
  command: string;
  args: string[];
  stdin: string | null;
  cwd: string;
  env: Record<string, string>;
  signal: AbortSignal;
  /** Milliseconds between the abort signal and SIGKILL on abort (clamped to 100 ms .. 30 s; default 5 s). */
  graceMs?: number | undefined;
  /** The first signal on abort (default SIGTERM; codex treats SIGINT as a clean cancel). SIGKILL still follows after the grace period. */
  abortSignalName?: NodeJS.Signals | undefined;
  onStdout(chunk: string): Promise<void>;
  onStderr(chunk: string): Promise<void>;
  onSpawn(pid: number): Promise<void>;
}

export interface SpawnResult {
  exitCode: number | null;
  signal: string | null;
  aborted: boolean;
  timedOut: boolean;
  spawnError: string | null;
}

/**
 * What a harness child inherits from the server: these, and nothing else (no database URL, no secrets, no FLYWHEEL_* of the
 * server's own). The CLI harnesses need the user's login state (HOME, CLAUDE_CONFIG_DIR, XDG_*), the provider keys they
 * may be told to use, and the network environment (proxies, certificates); the Claude adapter drops ANTHROPIC_API_KEY
 * itself unless its config opts in.
 */
export const CHILD_ENV_ALLOWLIST = [
  "PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "SHELL", "TERM", "USER", "LOGNAME", "TZ",
  "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "CLAUDE_CONFIG_DIR", "OPENAI_API_KEY",
  // The machine's image and voice key, from `flywheel onboard`. An organization's own GEMINI_API_KEY secret comes on top.
  "GEMINI_API_KEY",
  "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy",
  "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS",
] as const;

/** The allowlisted variables from `base` (FLYWHEEL_* is never on the list), then `extra` (the run's own FLYWHEEL_* identity) on top. */
export function childEnvironment(extra: Record<string, string>, base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of CHILD_ENV_ALLOWLIST) {
    const value = base[key];
    if (value !== undefined) env[key] = value;
  }
  return { ...env, ...extra };
}

/**
 * Sends a signal to the process group of a child that `spawnWithStreams` started. Each child leads its own group,
 * so the signal reaches the processes that the child started too. A group that already ended is left alone.
 */
export function signalProcessGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // already gone
  }
}

/** Windows runs a `.cmd` or a `.bat` file through cmd.exe. Node will not start one on its own. */
const isWindowsShellScript = (file: string): boolean => process.platform === "win32" && /\.(cmd|bat)$/i.test(file);

/** A shim in `node_modules\.bin` runs the package's own file with Node and passes the arguments on to it. */
const isNodeModulesShim = (file: string): boolean => /node_modules[\\/]\.bin[\\/][^\\/]+\.cmd$/i.test(file);

/** The characters cmd.exe reads as its own. https://www.robvanderwoude.com/escapechars.php lists them. */
const CMD_META_CHARACTERS = /([()\][%!^"`<>&|;, *?])/g;

/**
 * The command itself. cmd.exe reads some characters as its own, so each one is escaped with `^`. The path is not
 * quoted: a space inside it is escaped instead.
 */
const escapeCmdCommand = (value: string): string => value.replace(CMD_META_CHARACTERS, "^$1");

/**
 * One argument of a cmd.exe command line. The argument is quoted as a whole, so a space inside it does not split it
 * into several arguments, and every character cmd.exe reads as its own is escaped with `^`, so cmd.exe hands it on
 * unchanged. A shim in `node_modules\.bin` passes the arguments to another program, and cmd.exe reads them a second
 * time, so each one is escaped twice there. This is the escaping of the cross-spawn package.
 */
function escapeCmdArgument(value: string, twice: boolean): string {
  let escaped = value
    .replace(/(?=(\\+?)?)\1"/g, "$1$1\\\"")
    .replace(/(?=(\\+?)?)\1$/, "$1$1");
  escaped = `"${escaped}"`.replace(CMD_META_CHARACTERS, "^$1");
  return twice ? escaped.replace(CMD_META_CHARACTERS, "^$1") : escaped;
}

/**
 * What `spawn` has to start `file`. On Windows a `.cmd` or a `.bat` file needs cmd.exe, so the file and its arguments
 * go to cmd.exe already escaped for it. On every other operating system the file starts as it was given.
 */
export function spawnTarget(file: string, args: readonly string[]): { command: string; args: string[]; windowsVerbatimArguments?: boolean } {
  if (!isWindowsShellScript(file)) return { command: file, args: [...args] };
  const twice = isNodeModulesShim(file);
  const command = [escapeCmdCommand(file), ...args.map((arg) => escapeCmdArgument(arg, twice))].join(" ");
  return { command: process.env.comspec ?? "cmd.exe", args: ["/d", "/s", "/c", `"${command}"`], windowsVerbatimArguments: true };
}

/**
 * Starts a harness binary and gives its output, the way `execFile` does. A `.cmd` or a `.bat` file goes through
 * cmd.exe, because `execFile` will not start one on Windows.
 */
export function execHarness(file: string, args: readonly string[], options: ExecFileOptions = {}) {
  const target = spawnTarget(file, args);
  return execFileAsync(target.command, target.args, target.windowsVerbatimArguments ? { ...options, windowsVerbatimArguments: true } : options);
}

/**
 * One child in its own process group (so a harness's grandchildren die with it), stdout and stderr delivered as
 * they arrive, each stream in order, stdin written once and closed. Never throws: a spawn failure is a result, and
 * a child that exits before reading its stdin (EPIPE) is an ordinary exit.
 */
export function spawnWithStreams(options: SpawnOptions): Promise<SpawnResult> {
  return new Promise((resolve) => {
    const grace = Math.min(30_000, Math.max(100, options.graceMs ?? 5_000));
    let aborted = false;
    let settled = false;
    const finish = (r: SpawnResult) => {
      if (settled) return;
      settled = true;
      options.signal.removeEventListener("abort", onAbort);
      resolve(r);
    };
    const target = spawnTarget(options.command, options.args);
    const child = spawn(target.command, target.args, { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32", windowsVerbatimArguments: target.windowsVerbatimArguments });
    const chain = { p: Promise.resolve() };
    const feed = (handler: (c: string) => Promise<void>) => (data: Buffer) => {
      const text = data.toString("utf8");
      chain.p = chain.p.then(() => handler(text)).catch(() => undefined);
    };
    child.stdout.on("data", feed(options.onStdout));
    child.stderr.on("data", feed(options.onStderr));
    child.on("error", (err) => finish({ exitCode: null, signal: null, aborted, timedOut: false, spawnError: err.message }));
    child.stdin.on("error", () => {}); // EPIPE when the child exits early: not an event to crash the server on
    child.on("spawn", () => {
      void options.onSpawn(child.pid ?? -1);
      if (options.stdin !== null) child.stdin.end(options.stdin);
      else child.stdin.end();
    });
    child.on("close", (code, signal) => {
      void chain.p.then(() => finish({ exitCode: code, signal, aborted, timedOut: false, spawnError: null }));
    });
    const kill = (sig: NodeJS.Signals) => {
      if (process.platform !== "win32" && child.pid) signalProcessGroup(child.pid, sig);
      else child.kill(sig);
    };
    const onAbort = () => {
      aborted = true;
      kill(options.abortSignalName ?? "SIGTERM");
      const t = setTimeout(() => kill("SIGKILL"), grace);
      t.unref();
    };
    if (options.signal.aborted) onAbort();
    else options.signal.addEventListener("abort", onAbort, { once: true });
  });
}
