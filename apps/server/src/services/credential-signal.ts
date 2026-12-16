import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A company's sign-ins are stored while the instance is running, and the memory service — one process for the whole
 * instance — read its environment when it started. This file is how the CLI's supervisor hears that there is
 * something new to pick up: it carries the key that changed and the time, never a value, and the supervisor restarts
 * the memory service with the sign-in it then reads out of the database itself.
 *
 * Nothing happens when FLYWHEEL_INSTANCE_DIR is unset (a server someone started by hand, or a test): there is no
 * supervisor to tell.
 */
export function createCredentialSignal(instanceDir: string | undefined, onError: (message: string) => void): (key: string) => void {
  if (!instanceDir) return () => {};
  const file = join(instanceDir, "run", "credentials.changed");
  return (key: string) => {
    try {
      mkdirSync(join(instanceDir, "run"), { recursive: true, mode: 0o700 });
      const tmp = `${file}.tmp-${process.pid}`;
      writeFileSync(tmp, `${new Date().toISOString()} ${key}\n`, { mode: 0o600 });
      renameSync(tmp, file);
    } catch (err) {
      // Never fails the write the operator asked for; the credential is simply picked up on the next start.
      onError(err instanceof Error ? err.message : String(err));
    }
  };
}
