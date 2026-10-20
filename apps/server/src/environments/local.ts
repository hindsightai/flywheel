import { spawnWithStreams } from "../adapters/spawn";
import type { ExecutionBackend } from "./backend";

/**
 * A process on this machine: what every adapter did directly before the seam existed. The signature match with
 * `spawnWithStreams` is deliberate and load-bearing — `ExecRequest` is `SpawnOptions` plus `timeoutMs` and
 * `ExecOutcome` is `SpawnResult` field for field, so this is a wrapper and not a translation, and the refactor
 * that routed the adapters through it changed no behaviour. **Changing `SpawnOptions` means changing
 * `ExecRequest` in the same commit**, or this line stops compiling and the seam stops being free.
 *
 * `cwd` is null: locally the adapter's configured working directory is authoritative, and the backend chooses
 * nothing. `timeoutMs` is dropped, because a local ceiling is the caller's AbortSignal and a second one here
 * would be a timer nobody owns.
 */
export function createLocalBackend(): ExecutionBackend {
  return { kind: "local", cwd: null, exec: (r) => spawnWithStreams(r) };
}
