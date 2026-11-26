import type { Logger } from "../../../src/log";
import { createModalProvider } from "../../../src/environments/providers/modal";
import type { ModalTransport } from "../../../src/environments/providers/modal-transport";

/** Finding 13: a local logger rather than `silentLog`, which would pull the database harness into this file. */
const silentLog: Logger = { debug() {}, info() {}, warn() {}, error() {} };

/**
 * Every Modal call the provider can make, recorded. No gRPC, no account, no network. The shape is the transport's,
 * not the SDK's, which is the point: the SDK appears in exactly one file (`modal-transport.ts`) and that file has
 * one test, the live one in Task 9.
 */
function fakeModal() {
  const state = {
    created: [] as Array<{ appName: string; image: string; params: Record<string, unknown> }>,
    terminated: [] as string[],
    execs: [] as Array<{ sandboxId: string; argv: string[]; params: Record<string, unknown> }>,
    answer: { exitCode: 0, stdout: "", stderr: "" } as { exitCode: number; stdout: string; stderr: string },
    throwOnCreate: null as Error | null,
    throwOnExec: null as Error | null,
    /** What `terminate` throws, for the destroy path. Real Modal gives no "already gone" signal we can read. */
    throwOnTerminate: null as Error | null,
    closed: 0,
  };
  const transport: ModalTransport = {
    async open() {
      return {
        async createSandbox(appName, image, params) {
          if (state.throwOnCreate) throw state.throwOnCreate;
          state.created.push({ appName, image, params });
          return { sandboxId: `sb-${state.created.length}` };
        },
        async exec(sandboxId, argv, params) {
          if (state.throwOnExec) throw state.throwOnExec;
          state.execs.push({ sandboxId, argv, params });
          return state.answer;
        },
        async terminate(id) {
          if (state.throwOnTerminate) throw state.throwOnTerminate;
          state.terminated.push(id);
        },
        close() {
          state.closed += 1;
        },
      };
    },
  };
  // `Object.assign`, never a spread: the transport's closures read `state`, and a spread hands the test a copy, so
  // `m.answer = …`, `m.throwOnCreate = …`, `m.throwOnTerminate = …` and `expect(m.closed)` would all be about an
  // object nothing writes to. The arrays work either way, which is what hides it. Task 1 Step 7, finding 4.
  return Object.assign(state, { transport });
}

/**
 * **There is no `missing` set here, and that absence is the point.** An earlier draft had one, and a `findSandbox`
 * that consulted it, and tests that passed because of it — a fake answering a question the real transport has no
 * way to ask. `client.sandboxes.fromId(id)` at `modal@0.11.1` makes no network call, so nothing in the real path
 * can tell a live sandbox from a terminated one, and a double that can is a double that proves the opposite of the
 * truth. `findSandbox` and `detach` are gone from the transport with `resume`; `terminate` either works or throws,
 * which is exactly what the SDK gives us.
 */

const ctx = (over: Record<string, unknown> = {}) => ({
  companyId: "11111111-1111-7111-8111-111111111111",
  environmentId: "22222222-2222-7222-8222-222222222222",
  name: "Modal",
  config: { appName: "hindsight-os", image: "node:24", tokenId: { secretKey: "MODAL_TOKEN_ID" }, tokenSecret: { secretKey: "MODAL_TOKEN_SECRET" }, ...over },
  credentials: { MODAL_TOKEN_ID: "ak-id", MODAL_TOKEN_SECRET: "as-secret" },
  log: silentLog,
});

describe("the modal provider", () => {
  it("declares no reusable leases, because this SDK cannot tell a live sandbox from a dead one", () => {
    // A Modal sandbox really does outlive one command, so `true` is the tempting declaration. The only handle
    // the SDK offers is `fromId`, which at 0.11.1 is a local constructor with no request and no error path, so
    // `resume` could never return null and a timed-out sandbox would be resumed into a dead handle that fails
    // every later run. A capability declared and not delivered is worse than one not declared. See Decisions.
    expect(createModalProvider().capabilities).toMatchObject({ runExecution: true, reusableLeases: false, savedProbe: true, unsavedProbe: true });
    expect(createModalProvider().resume).toBeUndefined();
  });

  it("requires both halves of the token pair or neither, and says which is missing", () => {
    const only = createModalProvider().validateConfig({ appName: "a", image: "node:24", tokenId: { secretKey: "MODAL_TOKEN_ID" } });
    expect(only.ok).toBe(false);
    expect((only as { errors: string[] }).errors.join(" ")).toContain("token secret");
  });

  it("refuses a sandbox timeout that is not a positive multiple of 1000 ms under 24 hours", () => {
    const p = createModalProvider();
    expect(p.validateConfig({ appName: "a", image: "node:24", tokenId: { secretKey: "A" }, tokenSecret: { secretKey: "B" }, sandboxTimeoutMs: 1500 }).ok).toBe(false);
    expect(p.validateConfig({ appName: "a", image: "node:24", tokenId: { secretKey: "A" }, tokenSecret: { secretKey: "B" }, sandboxTimeoutMs: 90_000_000 }).ok).toBe(false);
    expect(p.validateConfig({ appName: "a", image: "node:24", tokenId: { secretKey: "A" }, tokenSecret: { secretKey: "B" }, sandboxTimeoutMs: 3_600_000 }).ok).toBe(true);
  });

  it("offers no network-containment field at all, so no operator can green-probe their way into a dead run", () => {
    // `blockNetwork` and `outboundCidrAllowlist` both exist in the SDK and neither ships in P4a: they are
    // controls over a boundary P4a has not built, the probe makes no outbound call and so cannot fail when they
    // are wrong, and the cost of a wrong one is every run. P4b, with the bridge. See Decisions.
    expect(createModalProvider().configFields.map((f) => f.key)).not.toEqual(expect.arrayContaining(["blockNetwork", "outboundCidrAllowlist", "cidrAllowlist"]));
  });

  it("creates a sandbox with tags on the create call, not a second round trip", async () => {
    const m = fakeModal();
    const lease = await createModalProvider({ transport: m.transport }).acquire(ctx(), { runId: "33333333-3333-7333-8333-333333333333", leasePolicy: "ephemeral" });
    expect(lease.providerLeaseId).toBe("sb-1");
    expect(m.created[0]!.params.tags).toMatchObject({
      "hindsight-os-company": "11111111-1111-7111-8111-111111111111",
      "hindsight-os-environment": "22222222-2222-7222-8222-222222222222",
      "hindsight-os-run": "33333333-3333-7333-8333-333333333333",
    });
  });

  it("sends only the create parameters P4a decided on, and nothing it did not decide", async () => {
    const m = fakeModal();
    await createModalProvider({ transport: m.transport }).acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    expect(Object.keys(m.created[0]!.params).sort()).toEqual(["tags", "timeoutMs", "workdir"]);
  });

  it("execs through sh -c with workdir and env on the exec params, and sources no login profile", async () => {
    const m = fakeModal();
    m.answer = { exitCode: 0, stdout: "v24.0.0\n", stderr: "" };
    const provider = createModalProvider({ transport: m.transport });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    const r = await provider.exec(ctx(), lease, { command: "node", args: ["-v"], stdin: null, cwd: "/workspace", env: { A: "1" }, timeoutMs: 60_000, signal: new AbortController().signal });
    expect(r).toMatchObject({ exitCode: 0, stdout: "v24.0.0\n", startFailure: null });
    const call = m.execs[0]!;
    expect(call.argv[0]).toBe("sh");
    expect(call.argv[1]).toBe("-c");
    expect(call.argv[2]).not.toMatch(/profile|bashrc|nvm/);
    expect(call.params).toMatchObject({ workdir: "/workspace", env: { A: "1" }, timeoutMs: 60_000 });
  });

  it("rounds a caller timeout up to the second, because Modal takes whole seconds", async () => {
    const m = fakeModal();
    const provider = createModalProvider({ transport: m.transport });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/w", env: {}, timeoutMs: 1500, signal: new AbortController().signal });
    expect(m.execs[0]!.params.timeoutMs).toBe(2000);
  });

  it("carries stdin in the script as a here-document rather than racing a stream writer", async () => {
    const m = fakeModal();
    const provider = createModalProvider({ transport: m.transport });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    await provider.exec(ctx(), lease, { command: "cat", args: [], stdin: "the prompt", cwd: "/w", env: {}, timeoutMs: 1000, signal: new AbortController().signal });
    expect(m.execs[0]!.argv[2]).toContain("the prompt");
    expect(m.execs[0]!.argv[2]).toMatch(/<< *'HOS_STDIN_/); // quoted delimiter: a prompt with $ or ` is not expanded
  });

  it("every release terminates, because there is no reusable lease to detach for", async () => {
    const m = fakeModal();
    const provider = createModalProvider({ transport: m.transport });
    await provider.release(ctx(), { providerLeaseId: "sb-1", metadata: {}, leasePolicy: "ephemeral" });
    // The service never asks for `reusable` from a provider declaring `reusableLeases: false`, and the provider
    // does not branch on it either: one behaviour, and the bill ends when the run does.
    await provider.release(ctx(), { providerLeaseId: "sb-2", metadata: {}, leasePolicy: "reusable" });
    expect(m.terminated).toEqual(["sb-1", "sb-2"]);
  });

  it("destroy declares that it throws on something already gone, and does, so the reaper retries", async () => {
    // Modal gives no documented way to tell "already terminated" from "the call failed". A provider that
    // swallowed the difference would mark a lease `released` while the sandbox was still billing, so this one
    // does not guess: it throws, `cleanupAttempts` retries five times, and the row ends `failed` with Modal's
    // own words on it where the operator reads them. Kubernetes answers `"resolves"` because it gets a 404.
    expect(createModalProvider().destroyOnMissing).toBe("throws");
    const m = fakeModal();
    m.throwOnTerminate = new Error("sandbox sb-gone is not running");
    await expect(createModalProvider({ transport: m.transport }).destroy(ctx(), { providerLeaseId: "sb-gone", metadata: {} })).rejects.toThrow(/not running/);
  });

  it("destroy works for a lease whose environment has been deleted, because it reads only the lease", async () => {
    const m = fakeModal();
    await expect(createModalProvider({ transport: m.transport }).destroy({ ...ctx(), environmentId: null }, { providerLeaseId: "sb-orphan", metadata: {} })).resolves.toBeUndefined();
    expect(m.terminated).toEqual(["sb-orphan"]);
  });

  it("a create that throws is a start failure with Modal's words and neither half of the token in it", async () => {
    const m = fakeModal();
    m.throwOnCreate = new Error("invalid credentials for token ak-id");
    const r = await createModalProvider({ transport: m.transport }).probe(ctx());
    expect(r.ok).toBe(false);
    expect(r.message).toContain("invalid credentials");
    expect(r.message).not.toContain("as-secret");
  });

  it("closes the transport after every call, so a probe leaves no grpc connection behind", async () => {
    const m = fakeModal();
    await createModalProvider({ transport: m.transport }).probe(ctx());
    expect(m.closed).toBe(1);
  });

  it("a probe terminates the sandbox it made, even when the exec inside it failed", async () => {
    const m = fakeModal();
    m.throwOnExec = new Error("boom");
    await createModalProvider({ transport: m.transport }).probe(ctx());
    expect(m.terminated).toEqual(["sb-1"]);
  });
});
