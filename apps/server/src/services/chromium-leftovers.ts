import { execFile } from "node:child_process";
import { basename, resolve, sep } from "node:path";

/**
 * Part E, Task E5: the Chromium processes a crashed server left running on this instance's own browser folders.
 *
 * On 2026-11-21 at 20:45:02 UTC one bad tool result stopped the server. The new server had no handle for the old
 * server's Chromium, so it marked the session closed and left the process running. That Chromium kept the lock of the
 * profile, and 35 browser starts by 6 agents failed with "Chromium exited with 21" for more than two hours.
 *
 * The server kills only a process that passes every check below. A process that does not is never touched.
 */
export interface ProcessLine {
  pid: number;
  parentPid?: number;
  /** The whole command line, as `ps -o args=` prints it. */
  args: string;
  /** When the process started, in milliseconds since the epoch. `ps` gives it to the second. */
  startedAt: number;
}

/** Every process of this machine, or only the one with `pid`. */
export type ListProcesses = (pid?: number) => Promise<ProcessLine[]>;
export type KillProcess = (pid: number) => void | Promise<void>;

/**
 * Every process of this machine, or only `pid`, read with `ps`. `lstart` is the start time in a fixed form of five
 * words on macOS and on Linux. A `ps` that fails gives an empty list, so nothing is killed.
 */
export const listProcesses: ListProcesses = (pid) =>
  new Promise((done) => {
    const which = pid === undefined ? ["-ax"] : ["-p", String(pid)];
    execFile("ps", [...which, "-o", "pid=,ppid=,lstart=,args="], { maxBuffer: 16 * 1024 * 1024, env: { ...process.env, LC_ALL: "C", TZ: "UTC" } }, (err, stdout) => {
      if (err && pid === undefined) return done([]);
      const lines: ProcessLine[] = [];
      for (const raw of (stdout ?? "").split("\n")) {
        const match = /^\s*(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.*)$/.exec(raw);
        if (!match) continue;
        const startedAt = Date.parse(`${match[3]} UTC`);
        if (Number.isFinite(startedAt)) lines.push({ pid: Number(match[1]), parentPid: Number(match[2]), startedAt, args: match[4]! });
      }
      done(lines);
    });
  });

/** How long a left-over Chromium gets to shut down and write its profile before SIGKILL. */
const EXIT_GRACE_MS = 10_000;
/**
 * SIGTERM first, so a left-over Chromium on a kept profile writes its cookies as it exits. On 2026-11-25 a SIGKILL
 * lost a person's Google sign-in. SIGKILL comes only when the process is still there after the grace.
 */
export const killProcess: KillProcess = async (pid) => {
  const alive = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return; // Gone already.
  }
  const until = Date.now() + EXIT_GRACE_MS;
  while (alive() && Date.now() < until) await new Promise((done) => setTimeout(done, 100));
  if (!alive()) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Gone between the check and the kill.
  }
};

/** The names a Chromium binary has on the machines the server runs on. */
const CHROMIUM_NAMES = /^(google chrome for testing|google chrome|chromium|chromium-browser|chrome|google-chrome|google-chrome-stable|headless_shell)$/i;

/** The user-data-dir a command line names, or null. A path may hold spaces, so it runs to the next flag. */
export function userDataDirOf(args: string): string | null {
  const match = /--user-data-dir=(.+?)(?=\s--|\s+about:blank|$)/.exec(args);
  return match ? match[1]!.trim() : null;
}

/** The binary of a command line: the text before the first flag. A path may hold spaces. */
function binaryOf(args: string): string {
  const flag = args.search(/\s--/);
  return (flag === -1 ? args : args.slice(0, flag)).trim();
}

/**
 * The folder of this instance's own browsers that this process runs in, or null when the process is not one the
 * server may kill. It must be a Chromium main process: the binary is Chromium, it has a debugging port, and it is not
 * a renderer or a helper (`--type=`). Its user-data-dir must be inside `browsersDir`, and not `browsersDir` itself.
 */
export function ownBrowserFolderOf(line: ProcessLine, browsersDir: string): string | null {
  if (!CHROMIUM_NAMES.test(basename(binaryOf(line.args)))) return null;
  if (!/\s--remote-debugging-port=/.test(line.args) || /\s--type=/.test(line.args)) return null;
  const dir = userDataDirOf(line.args);
  if (!dir) return null;
  const root = resolve(browsersDir) + sep;
  const folder = resolve(dir);
  return folder.startsWith(root) && folder.length > root.length ? folder : null;
}

/**
 * Kill each Chromium that runs on a folder under `browsersDir` and is not one this process launched. `only` narrows it
 * to those folders. `startedBefore` spares each process that started at or after that time. Just before each kill
 * the process is read again: a pid that a new process took, or one that this server now owns, is spared. Answers the
 * folders it freed.
 */
export async function killLeftovers(input: { browsersDir: string; ownPids: ReadonlySet<number>; only?: readonly string[]; exempt?: readonly string[]; orphanOnly?: boolean; startedBefore?: number; list?: ListProcesses; kill?: KillProcess }): Promise<string[]> {
  const only = input.only ? new Set(input.only.map((dir) => resolve(dir))) : null;
  const exempt = new Set(input.exempt?.map(dir => resolve(dir)));
  const list = input.list ?? listProcesses;
  const freed: string[] = [];
  for (const line of await list()) {
    if (input.orphanOnly && line.parentPid !== 1) continue;
    if (line.pid === process.pid || input.ownPids.has(line.pid)) continue;
    if (input.startedBefore !== undefined && line.startedAt >= input.startedBefore) continue;
    const folder = ownBrowserFolderOf(line, input.browsersDir);
    if (!folder || exempt.has(folder) || (only && !only.has(folder))) continue;
    const now = (await list(line.pid)).find((again) => again.pid === line.pid);
    if (!now || (input.orphanOnly && now.parentPid !== 1) || now.args !== line.args || now.startedAt !== line.startedAt || input.ownPids.has(line.pid)) continue;
    await (input.kill ?? killProcess)(line.pid);
    freed.push(folder);
  }
  return freed;
}
