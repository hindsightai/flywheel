import type { EnvironmentCapabilities } from "@hindsight-os/shared";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const capabilities = async (companyId: string): Promise<EnvironmentCapabilities> =>
  (await (await ctx.request("GET", `/api/v1/companies/${companyId}/environments/capabilities`)).json()) as EnvironmentCapabilities;

describe("what this server can actually do, declared rather than assumed", () => {
  it("reports the drivers, the per-harness matrix and each provider's own declaration", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const body = await capabilities(company.id);
    expect(body.drivers).toEqual(["local", "ssh", "sandbox"]);
    expect(body.harnesses.find((h) => h.kind === "process")?.drivers).toEqual({ local: "supported", ssh: "supported", sandbox: "supported" });
    expect(body.harnesses.find((h) => h.kind === "claude_local")?.drivers).toEqual({ local: "supported", ssh: "unsupported", sandbox: "unsupported" });
    // Each real provider adds a line to the registry and extends this list in its own step; P4b's six are next.
    expect(body.providers.map((p) => p.key)).toEqual(["fake", "kubernetes", "modal"]);
  });

  it("a provider's config fields reach the operator with their labels and hints, so the form is the provider's", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const body = await capabilities(company.id);
    const modal = body.providers.find((p) => p.key === "modal")!;
    expect(modal.configFields.map((f) => f.key)).toContain("image");
    expect(modal.configFields.find((f) => f.key === "tokenId")).toMatchObject({ kind: "secret", required: true, derivedSecretKey: "MODAL_TOKEN_ID" });
  });

  it("each provider says whether it runs a browser, so the agent page can warn before a session is tried", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const body = await capabilities(company.id);
    const declared = Object.fromEntries(body.providers.map((p) => [p.key, p.capabilities.browser]));
    // Kubernetes runs one pod from the browser image; Modal does not yet; the fake says yes so the service's arm is testable.
    expect(declared).toEqual({ fake: true, kubernetes: true, modal: false });
    // Nine booleans, every one of them spelled: the web reads the whole declaration and hides a surface per false.
    for (const p of body.providers) expect(Object.keys(p.capabilities).sort()).toEqual(["browser", "interactiveSetup", "loginTerminal", "reusableLeases", "runExecution", "savedProbe", "templateCapture", "templateDelete", "unsavedProbe"]);
  });

  it("no config field anywhere declares a default that is a credential", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const body = await capabilities(company.id);
    for (const p of body.providers) for (const f of p.configFields) if (f.kind === "secret") expect(f.default).toBeUndefined();
  });

  it("the capabilities segment is a route and not an environment id", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const res = await ctx.request("GET", `/api/v1/companies/${company.id}/environments/capabilities`);
    expect(res.status).toBe(200);
    // A literal read as an `{id}` would be a 400 from the uuid param, or a 404 from the lookup; either way the
    // body would carry an `error` and no driver list.
    expect(Object.keys((await res.json()) as Record<string, unknown>).sort()).toEqual(["drivers", "harnesses", "providers"]);
  });
});
