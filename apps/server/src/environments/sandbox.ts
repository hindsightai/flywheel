import type { ExecRequest, ExecutionBackend, ExecOutcome } from "./backend";
import type { ProviderContext, ProviderLeaseRef, SandboxProviderModule } from "./contract";
import { buildRemoteScript } from "./shell";

export interface SandboxBackendInput {
  provider: SandboxProviderModule;
  ctx: ProviderContext;
  lease: ProviderLeaseRef & { remoteCwd: string };
  /** The environment's declared variables, applied over the run's own so an operator's PATH fix is not undone. */
  envVars?: Record<string, string> | undefined;
}

/**
 * A provider plus a lease, as an `ExecutionBackend`. Everything above this line deals in commands and knows
 * nothing about sandboxes; everything below it is one provider's API.
 *
 * The command is built once, here, into a single self-contained `sh -c` script: `cd`, the environment
 * assignments and the stdin here-document all live inside it, so a provider needs no opinion about quoting and
 * no stdin channel (a Kubernetes Job has none). `cwd` and `env` are passed alongside it as well, unchanged, for
 * a provider whose API sets them natively — a provider that honours both is correct, and so is one that honours
 * neither.
 *
 * **`exec` never throws.** A provider that could not start anything says so in `startFailure`, and that becomes
 * `spawnError` here — the same field the local backend uses when a binary is not on the PATH, so the caller has
 * one shape to read. A provider that throws anyway is caught and turned into the same field, because an adapter
 * that has to try/catch an exec is an adapter that will forget to.
 *
 * `onSpawn` is called with `-1`: there is no local pid, and a backend that invented one would be lying to the
 * watchdog.
 */
export function createSandboxBackend(input: SandboxBackendInput): ExecutionBackend {
  const { provider, ctx, lease } = input;
  return {
    kind: "sandbox",
    cwd: lease.remoteCwd,
    async exec(request: ExecRequest): Promise<ExecOutcome> {
      const cwd = lease.remoteCwd || request.cwd;
      const env = { ...request.env, ...input.envVars };
      const script = buildRemoteScript({
        command: request.command,
        args: request.args,
        cwd,
        env,
        // A sandbox is a fresh filesystem as often as not, and `mkdir -p` on a directory that exists costs nothing.
        ensureCwd: true,
        ...(request.stdin === null ? {} : { stdin: request.stdin }),
      });
      await request.onSpawn(-1);
      const settled = await provider
        .exec(ctx, { providerLeaseId: lease.providerLeaseId, metadata: lease.metadata }, { command: "sh", args: ["-c", script], stdin: null, cwd, env, timeoutMs: request.timeoutMs, signal: request.signal })
        .catch((err: unknown) => ({ exitCode: null, stdout: "", stderr: "", timedOut: false, startFailure: err instanceof Error ? err.message : String(err) }));
      // Replayed in order once the call settles: a provider buffers, so there is no interleaving to preserve and
      // pretending otherwise would be a stream that is not one. A handler that fails loses that output and keeps
      // the exit code, as it does in `spawnWithStreams`.
      const deliver = (handler: (chunk: string) => Promise<void>, chunk: string): Promise<void> =>
        chunk === "" ? Promise.resolve() : handler(chunk).catch((err: unknown) => ctx.log.warn("a sandbox output handler failed", { message: err instanceof Error ? err.message : String(err) }));
      await deliver(request.onStdout, settled.stdout);
      await deliver(request.onStderr, settled.stderr);
      return {
        exitCode: settled.exitCode,
        signal: null,
        aborted: request.signal.aborted,
        timedOut: settled.timedOut,
        spawnError: settled.startFailure,
      };
    },
  };
}
