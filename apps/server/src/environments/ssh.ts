import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SSH_DEFAULT_PORT } from "@hindsight-os/shared";
import { spawnWithStreams, type SpawnResult } from "../adapters/spawn";
import type { ExecRequest, ExecutionBackend } from "./backend";
import { buildRemoteScript } from "./shell";

/**
 * ssh's own default port and the field list an `ssh` environment is configured with both live in
 * `@hindsight-os/shared`, because the operator's create form is **generated** from the same array this backend
 * reads — a second copy in `apps/web` is exactly the drift this declaration exists to prevent. They are
 * re-exported here so the backend and the field that configures it are still read in one place.
 *
 * These labels and hints are a driver's own field vocabulary, which is the one declared exemption from "every
 * operator-facing sentence lives in en.json": they are about the configuration, never about the operator's
 * situation, and they name no run, task, agent, company or time.
 */
export { SSH_CONFIG_FIELDS, SSH_DEFAULT_PORT } from "@hindsight-os/shared";

export interface SshBackendInput {
  config: Record<string, unknown>;
  /** Resolved by the service from the config's vault keys, held in memory, and never written anywhere but the key file. */
  credentials: Record<string, string>;
  envVars?: Record<string, string> | undefined;
  /** Injected by the tests, so nothing in CI opens a connection to a host nobody owns. */
  spawn?: typeof spawnWithStreams | undefined;
}

/**
 * What the ssh **client** inherits from the server, and nothing else. It is not `CHILD_ENV_ALLOWLIST`: that list
 * is about a harness child and carries provider API keys the client has no business holding, and it is missing
 * the one variable agent forwarding needs. The remote command's environment is not this — it is written into the
 * script as explicit assignments, so nothing of the server's leaks across the wire by inheritance.
 */
const SSH_CLIENT_ENV = ["PATH", "HOME", "USER", "LOGNAME", "SSH_AUTH_SOCK", "TMPDIR", "LANG", "LC_ALL", "TERM"] as const;

export function sshClientEnvironment(base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of SSH_CLIENT_ENV) {
    const value = base[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const secretKeyOf = (value: unknown): string | null =>
  typeof value === "object" && value !== null && typeof (value as { secretKey?: unknown }).secretKey === "string" ? (value as { secretKey: string }).secretKey : null;

/**
 * How every ssh this server starts begins, whether it runs one command or holds a browser's tunnel open. The
 * reasons are in `createSshBackend`'s note; they are the same reasons for both.
 */
export const SSH_BASE_ARGS: readonly string[] = ["-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=10"];

export interface SshTarget {
  host: string;
  user: string;
  port: number;
  remoteCwd: string | null;
}

/** The machine an `ssh` environment's config names, with the field's own default port where it names none. */
export function readSshTarget(config: Record<string, unknown>): SshTarget {
  return {
    host: text(config.host) ?? "",
    user: text(config.user) ?? "",
    port: typeof config.port === "number" && Number.isFinite(config.port) ? config.port : SSH_DEFAULT_PORT,
    remoteCwd: text(config.remoteCwd),
  };
}

/** The private key behind the config's vault reference, or null when the config names none (ssh then uses an agent). */
export function sshPrivateKeyOf(config: Record<string, unknown>, credentials: Record<string, string>): string | null {
  const keyName = secretKeyOf(config.privateKey);
  return keyName === null ? null : (credentials[keyName] ?? null);
}

/**
 * The private key on disk for as long as the caller needs ssh to read it, and not a moment longer: a file inside
 * a `mkdtemp` directory with owner-only permissions, named by `keyPath` for `-i`, gone when `remove` is called.
 * ssh refuses a key file other users can read, and a key without its trailing newline is "invalid format".
 */
export async function stageSshKey(privateKey: string): Promise<{ keyPath: string; remove(): Promise<void> }> {
  const directory = await mkdtemp(join(tmpdir(), "hos-ssh-"));
  const keyPath = join(directory, "id");
  await writeFile(keyPath, privateKey.endsWith("\n") ? privateKey : `${privateKey}\n`, { mode: 0o600 });
  return { keyPath, remove: () => rm(directory, { recursive: true, force: true }) };
}

/**
 * A machine the operator already has. `ssh` itself is the transport, run through the same `spawnWithStreams` the
 * local backend uses, so cancellation, the process-group kill and stream ordering are the behaviours P2 already
 * tests rather than a second implementation of them.
 *
 * `BatchMode=yes` means ssh never prompts: a host that wants a passphrase fails fast with a readable stderr
 * instead of hanging a run until the watchdog kills it. `StrictHostKeyChecking=accept-new` trusts a host the
 * first time and refuses it afterwards if the key changes, which is the behaviour an operator expects from a
 * machine they just set up and the only one that does not require them to pre-seed a known_hosts file.
 *
 * **The private key is never an argument.** It is written to a file inside a `mkdtemp` directory with
 * owner-only permissions, passed as `-i <path>`, and the directory is removed in a `finally` — so it is on disk
 * for the life of one command and a `ps` on the server shows a path and never key material. A configuration with
 * no key passes no `-i` at all and ssh uses whatever the server process already has: an agent, or a key in the
 * operator's own `~/.ssh`.
 */
export function createSshBackend(input: SshBackendInput): ExecutionBackend {
  const spawn = input.spawn ?? spawnWithStreams;
  const { host, user, port, remoteCwd } = readSshTarget(input.config);
  const privateKey = sshPrivateKeyOf(input.config, input.credentials);

  async function run(request: ExecRequest, args: string[]): Promise<SpawnResult> {
    const options = {
      command: "ssh",
      args,
      stdin: request.stdin,
      // ssh is a local process; its own working directory is nobody's business and the remote path is in the script.
      cwd: process.cwd(),
      env: sshClientEnvironment(),
      graceMs: request.graceMs,
      abortSignalName: request.abortSignalName,
      onStdout: request.onStdout,
      onStderr: request.onStderr,
      onSpawn: request.onSpawn,
    };
    const ceiling = request.timeoutMs ?? 0;
    if (ceiling <= 0) return spawn({ ...options, signal: request.signal });
    // A remote backend owns the ceiling, because the caller's AbortSignal reaches the local ssh client and the
    // local client is not the command. Aborting ssh is still the only lever we have; what the ceiling adds is
    // that the outcome says `timedOut` rather than looking like a cancellation nobody asked for.
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      controller.abort();
    }, ceiling);
    if (request.signal.aborted) controller.abort();
    else request.signal.addEventListener("abort", onAbort, { once: true });
    try {
      const result = await spawn({ ...options, signal: controller.signal });
      return expired ? { ...result, aborted: request.signal.aborted, timedOut: true } : result;
    } finally {
      clearTimeout(timer);
      request.signal.removeEventListener("abort", onAbort);
    }
  }

  return {
    kind: "ssh",
    // Null means the caller's own `cwd` is used verbatim, which on another machine is almost always wrong —
    // which is what the "Working directory" field is for.
    cwd: remoteCwd,
    async exec(request) {
      const staged = privateKey === null ? null : await stageSshKey(privateKey);
      try {
        const args = [...SSH_BASE_ARGS];
        if (staged !== null) args.push("-i", staged.keyPath);
        args.push(
          "-p",
          String(port),
          `${user}@${host}`,
          "--",
          buildRemoteScript({
            command: request.command,
            args: request.args,
            cwd: request.cwd,
            // The run's own identity, with the environment's declared variables over it: the operator set those
            // for this machine, and a PATH they fixed here must not be undone by one this process happened to send.
            env: { ...request.env, ...input.envVars },
          }),
        );
        return await run(request, args);
      } finally {
        if (staged !== null) await staged.remove();
      }
    },
  };
}
