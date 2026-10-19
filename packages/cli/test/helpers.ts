import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A throwaway HOS_HOME for one test. Call `cleanup()` in `after`. */
export function tempHome(): { home: string; cleanup(): void } {
  const home = mkdtempSync(join(tmpdir(), "hos-home-"));
  return { home, cleanup: () => rmSync(home, { recursive: true, force: true }) };
}

export type ExecResult = { code: number; stdout: string; stderr: string };
export type Exec = (file: string, args: readonly string[], options?: { timeoutMs?: number; env?: NodeJS.ProcessEnv }) => Promise<ExecResult>;

/** A scripted `exec`: the key is `${file} ${args.join(" ")}`; a missing key resolves `{ code: 127 }` like a missing binary. */
export function fakeExec(table: Record<string, Partial<ExecResult> | Error>): Exec & { calls: string[] } {
  const calls: string[] = [];
  const exec: Exec = async (file, args) => {
    const key = [file, ...args].join(" ");
    calls.push(key);
    const entry = table[key];
    if (entry instanceof Error) throw entry;
    if (!entry) return { code: 127, stdout: "", stderr: `${file}: not found` };
    return { code: 0, stdout: "", stderr: "", ...entry };
  };
  return Object.assign(exec, { calls });
}
