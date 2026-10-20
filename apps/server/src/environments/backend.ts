import type { EnvironmentDriver } from "@hindsight-os/shared";

/**
 * One command, run somewhere. The result is `SpawnResult` **field for field**, and the request is `SpawnOptions`
 * plus exactly one field (`timeoutMs`), which is what makes the local backend a wrapper rather than a translation
 * — and what makes this refactor provably behaviour preserving. An adapter that wants to run something calls this;
 * it never imports node:child_process.
 *
 * Two things had to be true for `exec: (r) => spawnWithStreams(r)` to compile, and both are done in this task:
 * `SpawnOptions.graceMs` is `?: number` on `main` with no `| undefined`, so under `exactOptionalPropertyTypes` the
 * assignment is **TS2379** (verified; the plan first said TS2375) — `spawn.ts` gains the `| undefined`
 * (`abortSignalName` already has it), which was checked to be both necessary and sufficient. `timeoutMs`
 * has no counterpart in `SpawnOptions`, so the local backend drops it, which is honest because the local backend
 * has no way to enforce a ceiling the caller's AbortSignal is not already enforcing.
 */
export interface ExecRequest {
  command: string;
  args: string[];
  stdin: string | null;
  /** The directory the command runs in. A backend with its own `cwd` ignores a local path it cannot reach. */
  cwd: string;
  env: Record<string, string>;
  signal: AbortSignal;
  graceMs?: number | undefined;
  abortSignalName?: NodeJS.Signals | undefined;
  /** A hard ceiling the backend enforces itself; the local backend leaves it to the caller's AbortSignal. */
  timeoutMs?: number | undefined;
  onStdout(chunk: string): Promise<void>;
  onStderr(chunk: string): Promise<void>;
  onSpawn(pid: number): Promise<void>;
}

export interface ExecOutcome {
  exitCode: number | null;
  signal: string | null;
  aborted: boolean;
  timedOut: boolean;
  /** A failure to start at all. Never a throw: a backend that cannot run the command says so in a field. */
  spawnError: string | null;
}

export interface ExecutionBackend {
  readonly kind: EnvironmentDriver;
  /**
   * The directory commands run in when the backend decides, or null when the caller's `cwd` is authoritative.
   * `local` is null (the adapter's configured cwd wins). A remote backend returns a remote path, and an adapter
   * must not try to resolve a local path against it.
   */
  readonly cwd: string | null;
  exec(request: ExecRequest): Promise<ExecOutcome>;
}
