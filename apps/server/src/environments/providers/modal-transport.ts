/**
 * Everything the provider needs from Modal, and nothing else. The SDK appears here and in no other file, which is
 * what lets the provider be fully tested with no account: `modal.test.ts` passes a fake of this interface, and
 * this file's only test is the live one (Task 9), skipped unless FLYWHEEL_LIVE_MODAL=1.
 */
export interface ModalSession {
  createSandbox(appName: string, image: string, params: Record<string, unknown>): Promise<{ sandboxId: string }>;
  exec(sandboxId: string, argv: string[], params: Record<string, unknown>): Promise<{ exitCode: number; stdout: string; stderr: string }>;
  /** Throws if Modal refuses. There is no "is it still there" to ask first — see `fromId` in Library facts. */
  terminate(sandboxId: string): Promise<void>;
  close(): void;
}

/**
 * Deliberately **not** here: `findSandbox` and `detach`. Both existed only to serve `resume`, and `resume` is
 * gone with `reusableLeases: false` — but the deeper reason is that `findSandbox` could not have been written
 * honestly: `client.sandboxes.fromId(id)` constructs a local handle and makes no request (verified in
 * `modal@0.11.1`'s `dist/index.js:77255`: `async fromId(sandboxId) { return new Sandbox2(this.#client, sandboxId); }`),
 * so it cannot answer "does this still exist". An interface method with no truthful implementation is a lie with
 * a type signature.
 */

export interface ModalTransport {
  open(input: { tokenId: string; tokenSecret: string; environment: string | null }): Promise<ModalSession>;
}

/**
 * The real one, verified against `modal@0.11.1`'s `dist/index.d.ts`.
 *
 * The `await import("modal")` is deliberate: the SDK pulls `nice-grpc` and `protobufjs`, and a server with no
 * Modal environment should not pay for loading them at boot.
 */
export function createModalTransport(): ModalTransport {
  return {
    async open({ tokenId, tokenSecret, environment }) {
      const { ModalClient } = await import("modal");
      const client = new ModalClient({ tokenId, tokenSecret, ...(environment ? { environment } : {}) });
      return {
        async createSandbox(appName, image, params) {
          const app = await client.apps.fromName(appName, { createIfMissing: true, ...(environment ? { environment } : {}) });
          const sandbox = await client.sandboxes.create(app, client.images.fromRegistry(image), params as never);
          return { sandboxId: sandbox.sandboxId };
        },
        async exec(sandboxId, argv, params) {
          const sandbox = await client.sandboxes.fromId(sandboxId);
          const proc = await sandbox.exec(argv, { stdout: "pipe", stderr: "pipe", ...params } as never);
          // `readText()` on both pipes and `wait()` in one Promise.all: reading one stream to the end before
          // starting the other deadlocks a process that fills the pipe it is not being read from.
          const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.readText(), proc.stderr.readText(), proc.wait()]);
          return { exitCode, stdout, stderr };
        },
        async terminate(sandboxId) {
          // No `instanceof NotFoundError` guard, and no try/catch at all. `fromId` is a local constructor that
          // never throws (Library facts), so such a guard would be dead code around the one call that matters,
          // and it would read as "we handle a missing sandbox" while handling nothing. Whatever `terminate()`
          // throws goes to the caller, which is `destroy`, which declares `destroyOnMissing: "throws"` and lets
          // the reaper retry. Task 9's live test is where we learn what it actually says.
          await (await client.sandboxes.fromId(sandboxId)).terminate();
        },
        close() {
          client.close();
        },
      };
    },
  };
}

/**
 * The two SDK errors that mean "the command ran out of time" rather than "the call failed".
 *
 * The name check in front of the import is not an optimisation of convenience: without it every ordinary failure
 * — a refused credential, a sandbox that is gone — would load `nice-grpc` and `protobufjs` just to be told it is
 * not a timeout, including in a test suite that owns no Modal account. Both classes set `this.name` in the SDK's
 * own constructors (`dist/index.js:67610` and `:67759`), so the cheap check never hides a real timeout, and the
 * `instanceof` behind it is still what decides.
 */
export async function isModalTimeout(error: unknown): Promise<boolean> {
  if (!(error instanceof Error) || (error.name !== "TimeoutError" && error.name !== "SandboxTimeoutError")) return false;
  const { SandboxTimeoutError, TimeoutError } = await import("modal");
  return error instanceof TimeoutError || error instanceof SandboxTimeoutError;
}
