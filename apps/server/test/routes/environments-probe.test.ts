import type { EnvironmentProbeResult } from "@hindsightai/shared";
import * as spawn from "../../src/adapters/spawn";
import { anEnvironment, aSandboxEnvironment, createCompany, theLocalEnvironment } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const probe = async (companyId: string, id: string): Promise<EnvironmentProbeResult> =>
  (await (await ctx.request("POST", `/api/v1/companies/${companyId}/environments/${id}/probe`, {})).json()) as EnvironmentProbeResult;

describe("asking a place whether it works, before anything depends on the answer", () => {
  it("probes a saved environment and stores the result on the row", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await aSandboxEnvironment(ctx, company.id);
    expect(await probe(company.id, env.id)).toMatchObject({ ok: true, code: "environments.probe.ok" });
    const saved = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments/${env.id}`)).json()) as { lastProbe: EnvironmentProbeResult | null };
    expect(saved.lastProbe?.ok).toBe(true);
  });

  it("a failed probe carries the provider's own words for the disclosure, and a renderable code for the sentence", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await aSandboxEnvironment(ctx, company.id);
    ctx.fakeProvider.probeOk = false;
    ctx.fakeProvider.probeMessage = "ImagePullBackOff: manifest for node:24 not found";
    const result = await probe(company.id, env.id);
    expect(result).toMatchObject({ ok: false, code: "environments.probe.failed" });
    expect(result.providerMessage).toContain("ImagePullBackOff");
  });

  it("a config the provider refuses renders our sentence and puts the provider's words behind the disclosure", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await aSandboxEnvironment(ctx, company.id);
    // `validateErrors` is a steering knob on the fake, like `probeOk`: a stored config can stop validating when a
    // provider tightens a rule, which is exactly when this sentence is read.
    ctx.fakeProvider.validateErrors = ["The token does not look like one of ours."];
    const result = await probe(company.id, env.id);
    expect(result).toMatchObject({ ok: false, code: "environments.probe.invalidConfig" });
    expect(Object.keys(result.params)).toEqual(["provider"]);
    expect(result.providerMessage).toContain("does not look like one of ours");
  });

  it("probes an unsaved draft, so the create form can say yes before anything is stored", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "FAKE_TOKEN", "v");
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/environments/probe-config`, {
      driver: "sandbox",
      provider: "fake",
      config: { token: { secretKey: "FAKE_TOKEN" } },
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as EnvironmentProbeResult).ok).toBe(true);
    // Only `Local`; the draft was not stored.
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments`)).json()) as { items: unknown[] }).items).toHaveLength(1);
  });

  it.each([undefined, "/build dir"])("probes SSH using the remote login directory or its configured path %s", async (remoteCwd) => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await anEnvironment(ctx, company.id, { config: { host: "h", user: "u", remoteCwd } });
    const ssh = vi.spyOn(spawn, "spawnWithStreams").mockResolvedValue({ exitCode: 0, signal: null, aborted: false, timedOut: false, spawnError: null });
    try {
      expect((await probe(company.id, env.id)).ok).toBe(true);
      const script = ssh.mock.calls[0]![0].args.at(-1);
      expect(script).toBe((remoteCwd ? "cd '/build dir' && " : "") + "exec 'printf' 'flywheel-probe'");
    } finally {
      ssh.mockRestore();
    }
  });

  it("an unsaved probe never accepts a pasted value in place of a key", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/environments/probe-config`, { driver: "sandbox", provider: "fake", config: { token: "ak-live-pasted" } });
    expect(res.status).toBe(422);
  });

  it("probing the local environment answers without touching a provider", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const local = await theLocalEnvironment(ctx, company.id);
    expect((await probe(company.id, local.id)).ok).toBe(true);
    expect(ctx.fakeProvider.acquired).toHaveLength(0);
  });

  it("a sandbox backend runs a command through its provider and tears the lease down after a probe", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await aSandboxEnvironment(ctx, company.id);
    await ctx.request("POST", `/api/v1/companies/${company.id}/environments/${env.id}/probe`, {});
    expect(ctx.fakeProvider.execs.map((e) => e.command)).toEqual(["sh"]);
    // A probe's lease is never left behind.
    expect(ctx.fakeProvider.destroyed).toHaveLength(1);
  });
});
