import type { EnvironmentConfigField, SandboxProviderCapabilities } from "@hindsight-os/shared";
import type { LeasePolicy, ProviderContext, ProviderExecRequest, ProviderExecResult, ProviderLease, ProviderLeaseRef, ProviderProbe, SandboxProviderModule } from "../contract";
import { buildRemoteScript } from "../shell";
import { createModalTransport, isModalTimeout, type ModalSession, type ModalTransport } from "./modal-transport";
import { sanitize } from "./redact";

/** The vault keys a pasted token half is stored under. Derived from the provider and the field, never typed. */
export const MODAL_TOKEN_ID_KEY = "MODAL_TOKEN_ID";
export const MODAL_TOKEN_SECRET_KEY = "MODAL_TOKEN_SECRET";

const DEFAULT_APP_NAME = "hindsight-os";
const DEFAULT_IMAGE = "node:24";
/** Where every command lands unless the caller names somewhere else. Becomes the lease's `remoteCwd`. */
const DEFAULT_WORKDIR = "/workspace";
/** How long Modal keeps a sandbox before reclaiming it itself. One of the two numbers the lease's expiry is made of. */
const DEFAULT_SANDBOX_TIMEOUT_MS = 3_600_000;
/** A full day. Past this Modal refuses the create, so refusing it here is the same answer without the round trip. */
const MAX_SANDBOX_TIMEOUT_MS = 86_400_000;
/** What one command gets when the caller names no ceiling of its own. */
const DEFAULT_EXEC_TIMEOUT_MS = 300_000;
/** The probe's own ceiling. It prints one word; anything slower than this is a sandbox that is not working. */
const PROBE_TIMEOUT_MS = 120_000;

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const secretKeyOf = (value: unknown): string | null =>
  typeof value === "object" && value !== null && typeof (value as { secretKey?: unknown }).secretKey === "string" ? (value as { secretKey: string }).secretKey : null;
const positiveMs = (value: unknown, fallback: number): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback);
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/** Modal counts a timeout in whole seconds, so a 1500 ms ceiling is 2000 ms rather than 1000 ms and a cut-off command. */
const ceilToSecond = (ms: number): number => Math.max(1000, Math.ceil(ms / 1000) * 1000);

/**
 * What a Modal environment is configured with. These labels and hints are this provider's **own field
 * vocabulary**, which is the one declared exemption from "every operator-facing sentence lives in en.json":
 * they are about the configuration and nothing else, and `providers.test.ts` is what keeps them that way.
 *
 * **Three fields Paperclip has and this list does not**, each left out for a reason rather than by accident.
 * `blockNetwork` and `outboundCidrAllowlist` both exist in `modal@0.11.1` and neither ships: they are containment
 * over a boundary P4a has not built, the probe makes no outbound call and so cannot fail when one is set wrong,
 * and the cost of a wrong one is every later command. They arrive in P4b beside the in-sandbox bridge, when there
 * is traffic to allow and a probe that can fail. `reuseLease` goes with `resume`: a toggle for a capability this
 * module declares `false` is a control that does nothing and reads as though it does.
 */
export const MODAL_CONFIG_FIELDS: EnvironmentConfigField[] = [
  {
    key: "appName",
    label: "App name",
    kind: "text",
    required: true,
    default: DEFAULT_APP_NAME,
    placeholder: DEFAULT_APP_NAME,
    hint: "The Modal App every sandbox is made inside. It is created on first use if it is not there yet.",
  },
  { key: "image", label: "Image", kind: "text", required: true, default: DEFAULT_IMAGE, placeholder: DEFAULT_IMAGE, hint: "A registry tag. Needs sh on its PATH, plus whatever the command itself needs." },
  {
    key: "tokenId",
    label: "Token ID",
    kind: "secret",
    required: true,
    derivedSecretKey: MODAL_TOKEN_ID_KEY,
    hint: "From modal token new, or Settings → API tokens in the Modal dashboard.",
  },
  {
    key: "tokenSecret",
    label: "Token secret",
    kind: "secret",
    required: true,
    derivedSecretKey: MODAL_TOKEN_SECRET_KEY,
    hint: "The other half of the same pair. Both are kept in the vault and neither is ever shown again.",
  },
  { key: "environment", label: "Modal environment", kind: "text", required: false, placeholder: "main", hint: "Leave empty to use the default environment of the workspace the token belongs to." },
  { key: "workdir", label: "Working directory", kind: "text", required: false, default: DEFAULT_WORKDIR, hint: "Where each command starts. Modal sets it on the sandbox itself." },
  {
    key: "sandboxTimeoutMs",
    label: "Sandbox lifetime (ms)",
    kind: "number",
    required: false,
    default: DEFAULT_SANDBOX_TIMEOUT_MS,
    hint: "Milliseconds, as a multiple of 1000. At most 86400000, which is a full day. Modal reclaims the sandbox itself at this point.",
  },
  { key: "idleTimeoutMs", label: "Idle timeout (ms)", kind: "number", required: false, hint: "Milliseconds, as a multiple of 1000. Leave empty for no idle limit." },
  { key: "execTimeoutMs", label: "Default command ceiling (ms)", kind: "number", required: false, default: DEFAULT_EXEC_TIMEOUT_MS, hint: "Used when the caller names no ceiling of its own." },
];

const MODAL_CAPABILITIES: SandboxProviderCapabilities = {
  savedProbe: true,
  unsavedProbe: true,
  runExecution: true,
  /**
   * `false`, and this is the load-bearing declaration of the whole module. A Modal sandbox really does outlive a
   * single command, so `true` is the tempting answer — but `resume`'s contract is "returns null when the thing is
   * gone", and the only handle `modal@0.11.1` offers is `client.sandboxes.fromId(id)`, which is a local
   * constructor with no request and no error path. Built on that, `resume` could never answer null, and a sandbox
   * that hit its lifetime or was terminated in the dashboard would be resumed into a dead handle that fails every
   * command afterwards with nothing that recovers. A capability declared and not delivered is worse than one not
   * declared: the second disappoints at the point of choosing, the first fails at the point of working.
   */
  reusableLeases: false,
  interactiveSetup: false,
  templateCapture: false,
  templateDelete: false,
  loginTerminal: false,
  // A Modal sandbox could run the browser image, but nothing here starts one or routes the relay's port out of
  // it yet; declaring it would offer the operator a browser that fails at the point of opening.
  browser: false,
};

interface Settings {
  appName: string;
  image: string;
  environment: string | null;
  workdir: string;
  sandboxTimeoutMs: number;
  idleTimeoutMs: number | null;
  execTimeoutMs: number;
}

function readSettings(config: Record<string, unknown>): Settings {
  const idle = config.idleTimeoutMs;
  return {
    appName: text(config.appName) ?? DEFAULT_APP_NAME,
    image: text(config.image) ?? DEFAULT_IMAGE,
    environment: text(config.environment),
    workdir: text(config.workdir) ?? DEFAULT_WORKDIR,
    sandboxTimeoutMs: positiveMs(config.sandboxTimeoutMs, DEFAULT_SANDBOX_TIMEOUT_MS),
    idleTimeoutMs: typeof idle === "number" && Number.isFinite(idle) && idle > 0 ? Math.floor(idle) : null,
    execTimeoutMs: positiveMs(config.execTimeoutMs, DEFAULT_EXEC_TIMEOUT_MS),
  };
}

/**
 * Modal, over its own SDK, one sandbox per lease.
 *
 * The SDK is reached through `ModalTransport` and nowhere else, which is what makes this whole module testable
 * with no account, no network and no gRPC: `modal.test.ts` hands in a fake of that interface, and the only file
 * that imports `modal` is `modal-transport.ts`, whose single test is the live one and is skipped by default.
 *
 * **No login profile is sourced.** Paperclip wraps each command in a script that sources `/etc/profile`,
 * `~/.profile`, `~/.bash_profile`, `~/.bashrc` and `~/.zprofile` first; `SandboxExecParams` takes `workdir` and
 * `env` directly, so that wrapper exists only to repair PATH mutations a login profile would make — and the
 * runtime contract's firm rule is that the owner of the place supplies a ready PATH. We keep the contract.
 */
export function createModalProvider(deps: { transport?: ModalTransport | undefined } = {}): SandboxProviderModule {
  const transport: ModalTransport = deps.transport ?? createModalTransport();

  const credentialsOf = (ctx: ProviderContext): { tokenId: string; tokenSecret: string } | null => {
    const idKey = secretKeyOf(ctx.config.tokenId);
    const secretKey = secretKeyOf(ctx.config.tokenSecret);
    if (idKey === null || secretKey === null) return null;
    const tokenId = ctx.credentials[idKey];
    const tokenSecret = ctx.credentials[secretKey];
    return tokenId === undefined || tokenSecret === undefined ? null : { tokenId, tokenSecret };
  };

  /**
   * One session, opened and closed around one unit of work. Closing is in a `finally` because the SDK's client
   * holds a gRPC connection: a probe that threw halfway and left one open would leak a socket per button press.
   */
  async function withSession<T>(ctx: ProviderContext, fn: (session: ModalSession) => Promise<T>): Promise<T> {
    const pair = credentialsOf(ctx);
    if (pair === null) throw new Error("No Modal token pair is available for this place.");
    const settings = readSettings(ctx.config);
    const session = await transport.open({ ...pair, environment: settings.environment });
    try {
      return await fn(session);
    } finally {
      session.close();
    }
  }

  /**
   * Tags, on the create call. Paperclip applies them with a second `setTags` round trip because the SDK version
   * it pinned had no `tags` on create; `modal@0.11.1` does, so there is one fewer call and no window in which an
   * untagged sandbox exists for an operator to find in the dashboard and wonder about.
   */
  function tagsFor(ctx: ProviderContext, runId: string | null): Record<string, string> {
    const tags: Record<string, string> = { "hindsight-os-company": ctx.companyId };
    if (ctx.environmentId !== null) tags["hindsight-os-environment"] = ctx.environmentId;
    if (runId !== null) tags["hindsight-os-run"] = runId;
    return tags;
  }

  /** Exactly what P4a decided to send and nothing else — `modal.test.ts` asserts the key set, not just the values. */
  function createParams(ctx: ProviderContext, settings: Settings, runId: string | null): Record<string, unknown> {
    const params: Record<string, unknown> = { workdir: settings.workdir, timeoutMs: settings.sandboxTimeoutMs, tags: tagsFor(ctx, runId) };
    if (settings.idleTimeoutMs !== null) params.idleTimeoutMs = settings.idleTimeoutMs;
    return params;
  }

  /**
   * One self-contained script, built by the same helper the ssh driver and the kubernetes provider use, so the
   * quoting of an arbitrary prompt is decided in one place. **No `ensureCwd`**: Modal honours `workdir` on the
   * sandbox and on the exec, which a Kubernetes Job has no equivalent of.
   */
  const scriptFor = (request: Pick<ProviderExecRequest, "command" | "args" | "env" | "stdin">, cwd: string): string =>
    buildRemoteScript({ command: request.command, args: request.args, cwd, env: request.env, ...(request.stdin === null ? {} : { stdin: request.stdin }) });

  function validateConfig(config: Record<string, unknown>): { ok: true } | { ok: false; errors: string[] } {
    const errors: string[] = [];
    if (text(config.appName) === null) errors.push("App name is required.");
    if (text(config.image) === null) errors.push("Image is required.");

    // Both halves or neither is nonsense for a pair that is required, so what this says instead is *which* half
    // is missing. A token id with no secret beside it is the mistake an operator actually makes.
    const idKey = secretKeyOf(config.tokenId);
    const secretKey = secretKeyOf(config.tokenSecret);
    if (idKey === null && secretKey === null) {
      errors.push("Token ID is required.");
      errors.push("Token secret is required.");
    } else if (secretKey === null) errors.push("A token ID needs its token secret beside it.");
    else if (idKey === null) errors.push("A token secret needs its token ID beside it.");

    for (const [key, label, max] of [
      ["sandboxTimeoutMs", "Sandbox lifetime", MAX_SANDBOX_TIMEOUT_MS],
      ["idleTimeoutMs", "Idle timeout", null],
      ["execTimeoutMs", "Default command ceiling", null],
    ] as const) {
      const value = config[key];
      if (value === undefined || value === null) continue;
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value % 1000 !== 0) {
        errors.push(`${label} must be a positive whole number of milliseconds, as a multiple of 1000.`);
      } else if (max !== null && value > max) {
        errors.push(`${label} must be at most ${max} milliseconds.`);
      }
    }
    return errors.length > 0 ? { ok: false, errors } : { ok: true };
  }

  async function acquire(ctx: ProviderContext, input: { runId: string | null; leasePolicy: LeasePolicy }): Promise<ProviderLease> {
    const settings = readSettings(ctx.config);
    const { sandboxId } = await withSession(ctx, (session) => session.createSandbox(settings.appName, settings.image, createParams(ctx, settings, input.runId)));
    // No credential in `metadata`: the lease row is returned by a listing endpoint.
    return {
      providerLeaseId: sandboxId,
      metadata: { appName: settings.appName, image: settings.image },
      expiresAt: new Date(Date.now() + settings.sandboxTimeoutMs),
      remoteCwd: settings.workdir,
    };
  }

  async function exec(ctx: ProviderContext, lease: ProviderLeaseRef, request: ProviderExecRequest): Promise<ProviderExecResult> {
    const settings = readSettings(ctx.config);
    const cwd = request.cwd === "" ? settings.workdir : request.cwd;
    const timeoutMs = ceilToSecond(request.timeoutMs ?? settings.execTimeoutMs);
    try {
      // `request.signal` is not passed on: the transport has no cancellation channel, and pretending otherwise
      // would be a second capability declared and not delivered. The ceiling above is what bounds the call, and
      // the sandbox's own lifetime is what bounds everything.
      const answer = await withSession(ctx, (session) => session.exec(lease.providerLeaseId, ["sh", "-c", scriptFor(request, cwd)], { workdir: cwd, env: request.env, timeoutMs }));
      return { exitCode: answer.exitCode, stdout: answer.stdout, stderr: answer.stderr, timedOut: false, startFailure: null };
    } catch (err) {
      if (await isModalTimeout(err)) return { exitCode: null, stdout: "", stderr: "", timedOut: true, startFailure: null };
      return { exitCode: null, stdout: "", stderr: "", timedOut: false, startFailure: sanitize(messageOf(err), ctx.credentials) };
    }
  }

  /**
   * Unconditional teardown, and it throws on something already gone rather than guessing — which is what
   * `destroyOnMissing: "throws"` declares. Modal offers no way to tell "already terminated" from "the call
   * failed", and a provider that swallowed the difference would report a sandbox as torn down while it was still
   * billing. The reaper retries, and a row that keeps failing ends carrying Modal's own words.
   *
   * It reads the lease and nothing else beyond the credentials, so it works for a lease whose environment has
   * been deleted — which is exactly the lease the reaper exists for.
   */
  async function destroy(ctx: ProviderContext, lease: ProviderLeaseRef): Promise<void> {
    await withSession(ctx, (session) => session.terminate(lease.providerLeaseId));
  }

  async function probe(ctx: ProviderContext): Promise<ProviderProbe> {
    const verdict = validateConfig(ctx.config);
    if (!verdict.ok) return { ok: false, message: verdict.errors.join(" ") };
    const settings = readSettings(ctx.config);
    try {
      // One session for the whole probe — create, exec, terminate — rather than three. A probe is one question,
      // and three gRPC connections to ask it would be three to leak.
      return await withSession(ctx, async (session) => {
        const { sandboxId } = await session.createSandbox(settings.appName, settings.image, createParams(ctx, settings, null));
        try {
          const answer = await session.exec(sandboxId, ["sh", "-c", scriptFor({ command: "printf", args: ["hos-probe"], env: {}, stdin: null }, settings.workdir)], {
            workdir: settings.workdir,
            env: {},
            timeoutMs: ceilToSecond(PROBE_TIMEOUT_MS),
          });
          if (answer.exitCode !== 0) return { ok: false, message: sanitize(`The sandbox exited ${answer.exitCode}. ${answer.stderr === "" ? answer.stdout : answer.stderr}`.trim(), ctx.credentials) };
          return { ok: true, message: answer.stdout.trim() === "" ? "The sandbox answered." : answer.stdout.trim() };
        } finally {
          // Always, and whatever happened inside: a probe that left a sandbox running would bill the operator for
          // pressing a button. A teardown that itself fails is logged rather than thrown, because the question the
          // operator asked was whether the sandbox works, and the lifetime above is the backstop.
          await session.terminate(sandboxId).catch((err: unknown) => {
            ctx.log.warn("a modal probe sandbox could not be terminated", { sandboxId, message: sanitize(messageOf(err), ctx.credentials) });
          });
        }
      });
    } catch (err) {
      return { ok: false, message: sanitize(messageOf(err), ctx.credentials) };
    }
  }

  return {
    key: "modal",
    displayName: "Modal",
    description: "Modal's hosted sandboxes, on an account you already own. Each command lands in a sandbox made from an image you name, and nothing is installed on your own machines.",
    capabilities: MODAL_CAPABILITIES,
    configFields: MODAL_CONFIG_FIELDS,
    destroyOnMissing: "throws",
    validateConfig,
    probe,
    acquire,
    // Ephemeral or reusable, the sandbox is terminated: there is no `resume` to keep one for, so keeping one
    // would be a sandbox billed between commands that nothing can ever pick up again.
    release: (ctx, held) => destroy(ctx, { providerLeaseId: held.providerLeaseId, metadata: held.metadata }),
    destroy,
    exec,
  };
}
