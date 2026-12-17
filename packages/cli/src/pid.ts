import { readFileSync } from "node:fs";
import type { InstancePaths } from "./home";

/**
 * The supervisor of this instance, when one is alive: the recorded pid, confirmed with signal 0 so a stale file from a
 * crash reads as "not running".
 *
 * This lives in its own file rather than next to `start`, because `start` pulls in `embedded-postgres`, which installs
 * an `async-exit-hook` that calls `process.exit(0)` on `beforeExit` — so any command that reaches it loses its exit
 * code. `doctor` has to be able to exit non-zero, so it only reads this.
 */
export function readPid(paths: InstancePaths): number | null {
  try {
    const pid = Number.parseInt(readFileSync(paths.pidFile, "utf8"), 10);
    if (!Number.isInteger(pid)) return null;
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}
