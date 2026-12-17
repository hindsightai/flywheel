import { anEnvironment, aSandboxEnvironment, createCompany, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const agents = (companyId: string) => `/api/v1/companies/${companyId}/agents`;

/** PATCH the agent and answer with the whole body, so a refusal can be read as well as an accepted change. */
async function patchAgent(companyId: string, agentId: string, patch: Record<string, unknown>) {
  const res = await ctx.request("PATCH", `${agents(companyId)}/${agentId}`, patch);
  return { status: res.status, body: (await res.json()) as { environmentId?: string | null; error?: { code: string; message: string } } };
}

describe("where an agent runs", () => {
  it("an agent can be hired into an environment and moved to another", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const box = await anEnvironment(ctx, company.id, { config: { host: "h", user: "u" } });
    const cloud = await aSandboxEnvironment(ctx, company.id);
    // `process` runs anywhere there is a shell, which is why it is the only P4a harness offered a remote place.
    const agent = (await hireAgent(ctx, company.id, {
      role: "engineer",
      harness: { kind: "process", config: { command: "true" } },
      environmentId: box.id,
    })) as { id: string; environmentId: string | null };
    expect(agent.environmentId).toBe(box.id);
    expect((await patchAgent(company.id, agent.id, { environmentId: cloud.id })).body.environmentId).toBe(cloud.id);
    // Null is not "nowhere": it is the company's default environment, which is the `Local` row nobody had to make.
    expect((await patchAgent(company.id, agent.id, { environmentId: null })).body.environmentId).toBeNull();
  });

  it.each(["codex_local", "claude_local", "http"])("resolves %s to Local when the organization default is SSH", async kind => {
    const company = (await createCompany(ctx)) as { id: string };
    const box = await anEnvironment(ctx, company.id, { config: { host: "h", user: "u" } });
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/environments/${box.id}`, { isDefault: true })).status).toBe(200);
    const agent = await hireAgent(ctx, company.id, { role: "engineer", harness: { kind, config: {} } }) as { id: string };
    expect(await ctx.services.environments.resolveEnvironment(company.id, agent.id)).toMatchObject({ driver: "local", isDefault: false });
  });

  it("refuses an environment the agent's coding tool cannot run in, and says which", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const box = await anEnvironment(ctx, company.id, { config: { host: "h", user: "u" } });
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", harness: { kind: "claude_local", config: {} } })) as { id: string };
    const refused = await patchAgent(company.id, agent.id, { environmentId: box.id });
    expect(refused.status).toBe(422);
    expect(refused.body.error).toMatchObject({ code: "environment_unsupported_driver", message: "Claude Code cannot run in a ssh environment yet." });

    // The same refusal at the other door: a hire that names the environment up front never lands either.
    const hired = await ctx.request("POST", agents(company.id), { role: "engineer", name: "CTO", harness: { kind: "claude_local", config: {} }, environmentId: box.id });
    expect(hired.status).toBe(422);
    expect((await hired.json()).error.code).toBe("environment_unsupported_driver");

    // And the pair is what has to make sense, so changing the harness under a remote environment is refused too —
    // at the point of choosing, rather than discovered by a run that cannot start.
    expect((await patchAgent(company.id, agent.id, { harness: { kind: "process", config: { command: "true" } } })).status).toBe(200);
    expect((await patchAgent(company.id, agent.id, { environmentId: box.id })).status).toBe(200);
    expect((await patchAgent(company.id, agent.id, { harness: { kind: "claude_local", config: {} } })).status).toBe(422);
  });

  it("refuses an environment belonging to another company", async () => {
    const a = (await createCompany(ctx, { name: "Acme", slug: "acme" })) as { id: string };
    const b = (await createCompany(ctx, { name: "Northwind", slug: "northwind" })) as { id: string };
    const box = await anEnvironment(ctx, b.id, { config: { host: "h", user: "u" } });
    const agent = (await hireAgent(ctx, a.id, { role: "engineer" })) as { id: string };
    expect((await patchAgent(a.id, agent.id, { environmentId: box.id })).status).toBe(404);
  });
});
