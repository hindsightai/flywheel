import { createCompany, hireAgent, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  // Without FLYWHEEL_FAKE_ADAPTER the hire default is the registry's recommendation, which never probes here.
  ctx = await createTestContext({ fakeAdapter: false }, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

/** Reads the session until it reaches a settled state, so no assertion depends on how fast the vault answers. */
async function poll(id: string, done: (view: { status: string }) => boolean, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const view = (await (await ctx.request("GET", `/api/v1/instance/harnesses/claude_local/login/${id}`)).json()) as { status: string; url: string | null };
    if (done(view) || Date.now() > deadline) return view;
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe("harness registry", () => {
  it("lists the registered harnesses with status, config schemas, and the recommendation (none under the test registry, which never probes)", async () => {
    const body = await (await ctx.request("GET", "/api/v1/instance/harnesses")).json();
    expect(body.items.map((h: { kind: string; status: string }) => [h.kind, h.status])).toEqual([
      ["claude_local", "missing"],
      ["codex_local", "missing"],
      ["process", "ready"],
      ["http", "ready"],
      ["fake", "ready"],
      // Detected, but no adapter can run them yet, so they are reported and never offered as a tile.
      ["opencode_local", "missing"],
      ["gemini_local", "missing"],
      ["cursor", "missing"],
    ]);
    expect(body.items.filter((h: { adapter: boolean }) => h.adapter).map((h: { kind: string }) => h.kind)).toEqual(["claude_local", "codex_local", "process", "http", "fake"]);
    expect(body.items.find((h: { kind: string }) => h.kind === "process").fields.map((f: { key: string }) => f.key)).toEqual(["command", "args", "cwd", "timeoutSec"]);
    expect(body.items.find((h: { kind: string }) => h.kind === "claude_local")).toMatchObject({ binary: "claude", install: expect.stringContaining("claude"), apiKeyEnv: "ANTHROPIC_API_KEY", adapter: true });
    expect(body.recommended).toBeNull();
  });
  it("hire without a harness gets `process` under the test registry; patching an unknown kind is 400; test-environment runs the adapter's checks", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "W" });
    expect(agent.harness).toEqual({ kind: "process", config: {} });
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}`, { harness: { kind: "nope", config: {} } })).status).toBe(400);
    const patched = await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}`, { harness: { kind: "process", config: { command: process.execPath } } });
    expect((await patched.json()).harness).toEqual({ kind: "process", config: { command: process.execPath } });
    const test = await (await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/test-environment`)).json();
    expect(test).toMatchObject({ harness: "process", status: "pass" });
  });
});

describe("detection and the stored keys of the company being onboarded", () => {
  it("reports a CLI that is installed but not signed in, and counts a stored key for it as a sign-in", async () => {
    ctx.harnessesWith({ binary: "cursor-agent", path: "/bin/cursor-agent", version: "2025.09.18", loggedIn: false });
    const before = await (await ctx.request("GET", "/api/v1/instance/harnesses")).json();
    expect(before.items.find((h: { kind: string }) => h.kind === "cursor")).toMatchObject({ status: "needs_login", path: "/bin/cursor-agent", version: "2025.09.18", adapter: false });
    await ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/CURSOR_API_KEY`, { value: "key-1" });
    const after = await (await ctx.request("GET", `/api/v1/instance/harnesses?companyId=${companyId}`)).json();
    expect(after.items.find((h: { kind: string }) => h.kind === "cursor")).toMatchObject({ status: "ready" });
    // A harness with no adapter is never recommended, however well signed in it is.
    expect(after.recommended).toBeNull();
  });
});

describe("the Claude Code sign-in session", () => {
  it("walks start → url → code → token through the routes and stores the token as a company secret", async () => {
    const started = await (await ctx.request("POST", "/api/v1/instance/harnesses/claude_local/login", { companyId })).json();
    expect(started.status).toBe("starting");
    ctx.claudePty.emit("data", "https://claude.ai/oauth/authorize?client_id=x&code=true\nPaste code here if prompted > ");
    const waiting = await (await ctx.request("GET", `/api/v1/instance/harnesses/claude_local/login/${started.id}`)).json();
    expect(waiting).toMatchObject({ status: "waiting_for_code", url: "https://claude.ai/oauth/authorize?client_id=x&code=true" });
    expect((await ctx.request("POST", "/api/v1/instance/harnesses/claude_local/login", { companyId })).status).toBe(409);
    expect((await ctx.request("POST", `/api/v1/instance/harnesses/claude_local/login/${started.id}/code`, { code: "abcdefghij" })).status).toBe(200);
    expect(ctx.claudePty.written).toEqual(["abcdefghij", "\r"]);
    ctx.claudePty.emit("data", "Success! Use this token by setting: export CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-tok\n");
    // Wait for the outcome rather than for a number of milliseconds. The token goes to the vault before the session
    // is settled, and how long that write takes is not this test's business: a fixed pause asserted whichever state
    // the clock happened to be in, which is what made this the suite's one reliable flake.
    const done = await poll(started.id, (view) => view.status !== "completing" && view.status !== "waiting_for_code");
    expect(done).toMatchObject({ status: "completed", url: null });
    expect(JSON.stringify(done)).not.toContain("sk-ant-oat01-tok");
    const keys = await (await ctx.request("GET", `/api/v1/companies/${companyId}/secrets`)).json();
    expect(keys.items.map((s: { key: string }) => s.key)).toEqual(["CLAUDE_CODE_OAUTH_TOKEN"]);
  });

  it("cancels a sign-in, and an unknown session is 404", async () => {
    const started = await (await ctx.request("POST", "/api/v1/instance/harnesses/claude_local/login", { companyId })).json();
    const cancelled = await (await ctx.request("POST", `/api/v1/instance/harnesses/claude_local/login/${started.id}/cancel`)).json();
    expect(cancelled.status).toBe("cancelled");
    expect(ctx.claudePty.killed).toBe(true);
    expect((await ctx.request("GET", `/api/v1/instance/harnesses/claude_local/login/${UNKNOWN_ID}`)).status).toBe(404);
    expect((await ctx.request("POST", `/api/v1/instance/harnesses/claude_local/login/${UNKNOWN_ID}/code`, { code: "abcdefghij" })).status).toBe(404);
    expect((await ctx.request("POST", `/api/v1/instance/harnesses/claude_local/login/${started.id}/code`, { code: "abcdefghij" })).status).toBe(409);
  });
});
