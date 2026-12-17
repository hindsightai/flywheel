import { execFile } from "node:child_process";

export type ExecResult = { code: number; stdout: string; stderr: string };
export type Exec = (
  file: string,
  args: readonly string[],
  options?: { timeoutMs?: number | undefined; env?: NodeJS.ProcessEnv | undefined; cwd?: string | undefined },
) => Promise<ExecResult>;

/** execFile that never rejects: a missing binary is `{ code: 127 }`, a timeout `{ code: 124 }`, so callers branch on the code. */
export const realExec: Exec = (file, args, options = {}) =>
  new Promise((resolve) => {
    execFile(
      file,
      [...args],
      { timeout: options.timeoutMs ?? 10_000, env: options.env ?? process.env, cwd: options.cwd, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (!error) return resolve({ code: 0, stdout: String(stdout), stderr: String(stderr) });
        const e = error as NodeJS.ErrnoException & { code?: number | string; killed?: boolean };
        const code = e.code === "ENOENT" ? 127 : e.killed ? 124 : typeof e.code === "number" ? e.code : 1;
        resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? e.message) });
      },
    );
  });
