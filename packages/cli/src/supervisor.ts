import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";

export interface ChildSpec {
  name: string;
  command: string;
  args: readonly string[];
  env?: NodeJS.ProcessEnv | undefined;
  cwd?: string | undefined;
  /** Polled every 500 ms until true; false past `readyTimeoutMs` fails start(). */
  ready: () => Promise<boolean>;
  readyTimeoutMs?: number | undefined;
  /** Where stdout/stderr go; default: dropped. */
  onOutput?: ((line: string) => void) | undefined;
  /** Grace before SIGKILL on stop; default 10 s. */
  stopGraceMs?: number | undefined;
}

export type ChildState = "starting" | "running" | "restarting" | "stopped" | "failed";

export interface ChildStatus {
  name: string;
  state: ChildState;
  pid: number | null;
  restarts: number;
  lastExitCode: number | null;
}

export interface SupervisorOptions {
  /** User-facing progress: what started, what stopped, what keeps crashing. */
  log: (line: string) => void;
  /** Diagnostics nobody reads on screen (command lines); defaults to `log`. */
  detail?: ((line: string) => void) | undefined;
  restartBudget?: { count: number; windowMs: number } | undefined;
  restartDelayMs?: number | undefined;
}

interface Managed {
  spec: ChildSpec;
  child: ChildProcess | null;
  state: ChildState;
  restarts: number;
  restartTimes: number[];
  lastExitCode: number | null;
}

/**
 * Starts children in order (each must pass its readiness check before the next starts), restarts one that exits
 * within the budget, emits "gave-up" with the name past it, and stops in reverse order. One instance per process.
 */
export class Supervisor extends EventEmitter {
  private readonly children: Managed[] = [];
  private stopping = false;
  private readonly budget: { count: number; windowMs: number };
  private readonly restartDelayMs: number;
  private readonly detail: (line: string) => void;

  constructor(private readonly options: SupervisorOptions) {
    super();
    this.budget = options.restartBudget ?? { count: 5, windowMs: 60_000 };
    this.restartDelayMs = options.restartDelayMs ?? 1_000;
    this.detail = options.detail ?? options.log;
  }

  status(): ChildStatus[] {
    return this.children.map((m) => ({ name: m.spec.name, state: m.state, pid: m.child?.pid ?? null, restarts: m.restarts, lastExitCode: m.lastExitCode }));
  }

  async start(specs: readonly ChildSpec[]): Promise<void> {
    this.stopping = false;
    // `stop()` leaves the stopped children in place so `status()` still explains what it stopped;
    // clearing happens here so a start after a stop does not report each child twice.
    this.children.length = 0;
    for (const spec of specs) {
      const managed: Managed = { spec, child: null, state: "starting", restarts: 0, restartTimes: [], lastExitCode: null };
      this.children.push(managed);
      this.spawn(managed);
      await this.awaitReady(managed);
    }
  }

  private spawn(managed: Managed): void {
    const { spec } = managed;
    this.options.log(`starting ${spec.name}`);
    this.detail(`${spec.name}: ${spec.command} ${spec.args.join(" ")}`);
    const child = spawn(spec.command, [...spec.args], { env: spec.env ?? process.env, cwd: spec.cwd, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
    managed.child = child;
    const forward = (chunk: Buffer) => {
      for (const line of chunk.toString("utf8").split(/\r?\n/)) if (line) spec.onOutput?.(line);
    };
    child.stdout?.on("data", forward);
    child.stderr?.on("data", forward);
    // A command that does not exist never emits "exit"; "error" is the only signal, and the restart
    // policy has to treat it exactly like a non-zero exit or start() would hang until its timeout.
    child.once("error", (err: Error) => {
      this.options.log(`${spec.name} could not start: ${err.message}`);
      if (managed.child === child) managed.child = null;
    });
    child.once("exit", (code, signal) => {
      managed.lastExitCode = code;
      managed.child = null;
      if (this.stopping || managed.state === "stopped") {
        managed.state = "stopped";
        return;
      }
      this.options.log(`${spec.name} exited (code ${code ?? "null"}, signal ${signal ?? "none"})`);
      const now = Date.now();
      managed.restartTimes = managed.restartTimes.filter((t) => now - t < this.budget.windowMs);
      if (managed.restartTimes.length >= this.budget.count) {
        managed.state = "failed";
        this.options.log(`${spec.name} restarted ${managed.restartTimes.length} times in ${this.budget.windowMs / 1000}s; giving up`);
        this.emit("gave-up", spec.name);
        return;
      }
      managed.restartTimes.push(now);
      managed.restarts += 1;
      managed.state = "restarting";
      // Not unref'd on purpose: while a child waits to be restarted this timer is the only thing keeping
      // the supervisor alive, and an unref'd one would let the process exit in the middle of a restart.
      setTimeout(() => {
        if (this.stopping) return;
        this.spawn(managed);
        void this.awaitReady(managed).catch((err: unknown) => this.options.log(`${spec.name}: ${err instanceof Error ? err.message : String(err)}`));
      }, this.restartDelayMs);
    });
  }

  private async awaitReady(managed: Managed): Promise<void> {
    const timeout = managed.spec.readyTimeoutMs ?? 60_000;
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (managed.state === "failed") throw new Error(`${managed.spec.name} failed while starting`);
      if (await managed.spec.ready()) {
        managed.state = "running";
        this.options.log(`${managed.spec.name} ready`);
        return;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`${managed.spec.name} was not ready within ${timeout / 1000}s`);
  }

  /** Starts one more child after the others are up, and waits until it is ready. */
  async add(spec: ChildSpec): Promise<void> {
    const managed: Managed = { spec, child: null, state: "starting", restarts: 0, restartTimes: [], lastExitCode: null };
    this.children.push(managed);
    this.spawn(managed);
    await this.awaitReady(managed);
  }

  /**
   * Replaces one running child, optionally with a new environment: what a sign-in captured after the stack is up
   * needs, since a process reads its environment once. It is not a crash, so it costs nothing from the restart
   * budget and the other children are untouched. False when no child goes by that name.
   */
  async restart(name: string, changes: { env?: NodeJS.ProcessEnv | undefined } = {}): Promise<boolean> {
    const managed = this.children.find((m) => m.spec.name === name);
    if (!managed) return false;
    this.options.log(`restarting ${name}`);
    // "stopped" first, so this child's own exit handler leaves the respawn to us.
    managed.state = "stopped";
    await this.terminate(managed);
    if (changes.env) managed.spec = { ...managed.spec, env: changes.env };
    managed.state = "starting";
    managed.restarts += 1;
    this.spawn(managed);
    await this.awaitReady(managed);
    return true;
  }

  /** SIGTERM the child's process group, SIGKILL past its grace, resolve either way. */
  private async terminate(managed: Managed): Promise<void> {
    const child = managed.child;
    if (!child || child.exitCode !== null) return;
    await new Promise<void>((resolve) => {
      const pid = child.pid;
      if (pid === undefined) {
        resolve();
        return;
      }
      const target = process.platform === "win32" ? pid : -pid;
      const grace = setTimeout(() => {
        try {
          process.kill(target, "SIGKILL");
        } catch {
          /* already gone */
        }
        resolve();
      }, managed.spec.stopGraceMs ?? 10_000);
      child.once("exit", () => {
        clearTimeout(grace);
        resolve();
      });
      try {
        process.kill(target, "SIGTERM");
      } catch {
        clearTimeout(grace);
        resolve();
      }
    });
  }

  async stop(): Promise<void> {
    this.stopping = true;
    for (const managed of [...this.children].reverse()) {
      managed.state = "stopped";
      if (!managed.child || managed.child.exitCode !== null) continue;
      this.options.log(`stopping ${managed.spec.name}`);
      await this.terminate(managed);
    }
  }
}
