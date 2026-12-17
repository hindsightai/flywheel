import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { win32 } from "node:path";

export type ExecResult = { code: number; stdout: string; stderr: string };
export type Exec = (
  file: string,
  args: readonly string[],
  options?: { timeoutMs?: number | undefined; env?: NodeJS.ProcessEnv | undefined; cwd?: string | undefined },
) => Promise<ExecResult>;

/**
 * How to start `file`. Windows installs npm as `npm.cmd`, and Node starts no `.cmd` file without a shell, so `npm` on
 * its own fails with ENOENT there. The Node installers put npm's own entry script beside node.exe, so npm runs as
 * that script under the running Node, with its arguments passed as given. Without that script, npm goes through the
 * shell. Every other command, and every command on macOS and Linux, starts as given.
 */
export function commandFor(
  file: string,
  args: readonly string[],
  host: { platform?: NodeJS.Platform; execPath?: string; exists?: (path: string) => boolean } = {},
): { file: string; args: string[]; shell: boolean } {
  const platform = host.platform ?? process.platform;
  if (platform !== "win32" || file !== "npm") return { file, args: [...args], shell: false };
  const execPath = host.execPath ?? process.execPath;
  const cli = win32.join(win32.dirname(execPath), "node_modules", "npm", "bin", "npm-cli.js");
  if ((host.exists ?? existsSync)(cli)) return { file: execPath, args: [cli, ...args], shell: false };
  return { file, args: [...args], shell: true };
}

/** execFile that never rejects: a missing binary is `{ code: 127 }`, a timeout `{ code: 124 }`, so callers branch on the code. */
export const realExec: Exec = (file, args, options = {}) =>
  new Promise((resolve) => {
    const command = commandFor(file, args);
    execFile(
      command.file,
      command.args,
      { timeout: options.timeoutMs ?? 10_000, env: options.env ?? process.env, cwd: options.cwd, maxBuffer: 4 * 1024 * 1024, windowsHide: true, shell: command.shell },
      (error, stdout, stderr) => {
        if (!error) return resolve({ code: 0, stdout: String(stdout), stderr: String(stderr) });
        const e = error as NodeJS.ErrnoException & { code?: number | string; killed?: boolean };
        const code = e.code === "ENOENT" ? 127 : e.killed ? 124 : typeof e.code === "number" ? e.code : 1;
        resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? e.message) });
      },
    );
  });
