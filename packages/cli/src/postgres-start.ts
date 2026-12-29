import { appendFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { InstancePaths } from "./home";

// The service runs in a different process from the command waiting for it.
const errorFile = (paths: InstancePaths) => join(paths.run, "postgres-start-error");

export function clearPostgresFailure(paths: InstancePaths) {
  rmSync(errorFile(paths), { force: true });
}

export function checkPostgresFailure(paths: InstancePaths) {
  let message: string;
  try {
    message = readFileSync(errorFile(paths), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
  if (message) throw new Error(message);
}

export function postgresFailure(paths: InstancePaths, cause: unknown, output: string) {
  const reason = cause instanceof Error ? cause.message : String(cause ?? "");
  const detail = reason.trim() || output.trim() || "The database process exited before it was ready.";
  const hint = /administrative permissions/i.test(detail)
    ? "\nRun Flywheel from a normal terminal without administrator rights."
    : "";
  const log = join(paths.logs, "postgres.log");
  const message = `Postgres failed to start: ${detail.slice(-4096)}${hint}\nSee ${log}`;
  // The CLI exits immediately after reporting a failure. Flush diagnostics before exit.
  try {
    appendFileSync(log, `${new Date().toISOString()} ${detail}\n`, { mode: 0o600 });
    writeFileSync(errorFile(paths), message, { mode: 0o600 });
  } catch {
    // A full or unwritable disk must not mask the original database error.
  }
  return new Error(message, { cause });
}
