import { DEFAULT_AGENT_PERMISSIONS } from "@hindsight-os/shared";
import { createTrustService } from "./trust";
import { createTestContext, silentLog, type TestContext } from "../test/harness";
import { createCompany, createProject, createTask, hireAgent } from "../test/fixtures";

let ctx: TestContext;
let trust: ReturnType<typeof createTrustService>;
beforeAll(async () => {
  ctx = await createTestContext();
  trust = createTrustService({ db: ctx.db, log: silentLog });
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const agentPrincipal = (companyId: string, agentId: string, claims: string[]) => ({ kind: "agent" as const, agentId, companyId, keyId: "k", claims, runId: null, taskId: null });

describe("trust", () => {
  it("stores the standard preset at hire and computes effective claims", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const view = await trust.get(company.id, agent.id);
    expect(view.preset).toBe("standard");
    expect(view.effectiveClaims).toContain("delegation:tasks:create");
    expect(view.effectiveClaims).not.toContain("governance:approvals:decide");
    expect(view.boundary).toBeNull();
    expect(view.assignment).toEqual(DEFAULT_AGENT_PERMISSIONS.assignment);
  });

  it("caps the agent's claims by the key's and answers a missing claim with 403 missing_claim", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    // The hire's key carries ["*"], so the preset decides.
    await expect(trust.requireClaims(agentPrincipal(company.id, agent.id, ["*"]), ["delegation:tasks:create"])).resolves.toBeUndefined();
    // A narrowed key caps it even though the preset grants the claim.
    await expect(trust.requireClaims(agentPrincipal(company.id, agent.id, ["discovery:tasks:read"]), ["delegation:tasks:create"])).rejects.toMatchObject({
      status: 403,
      code: "missing_claim",
      message: "Writer is not allowed to create tasks.",
    });
    // Low trust grants nothing, so the key's ["*"] caps nothing and the claim is still missing.
    await trust.patch(company.id, agent.id, { preset: "low_trust_review", boundary: { allowedToolClasses: ["git.read"], projectIds: [], taskIds: [], allowedSecretBindings: [] } });
    await expect(trust.requireClaims(agentPrincipal(company.id, agent.id, ["*"]), ["delegation:tasks:create"])).rejects.toMatchObject({ status: 403, code: "missing_claim" });
  });

  it("keeps a low-trust agent inside its boundary", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string };
    const project = (await createProject(ctx, company.id, { key: "SITE", name: "Site" })) as { id: string };
    const inside = (await createTask(ctx, company.id, { title: "Inside", projectId: project.id })) as { id: string };
    const outside = (await createTask(ctx, company.id, { title: "Outside" })) as { id: string };
    await trust.patch(company.id, agent.id, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [project.id], taskIds: [], allowedSecretBindings: [] } });
    const p = agentPrincipal(company.id, agent.id, ["*"]);
    await expect(trust.assertInsideBoundary(p, { taskId: inside.id })).resolves.toBeUndefined();
    await expect(trust.assertInsideBoundary(p, { taskId: outside.id })).rejects.toMatchObject({ status: 403, code: "outside_boundary", message: "Intern is only allowed to work on the tasks you listed for it." });
    // A standard agent has no boundary, so nothing is refused.
    await trust.patch(company.id, agent.id, { preset: "standard", boundary: null });
    await expect(trust.assertInsideBoundary(p, { taskId: outside.id })).resolves.toBeUndefined();
  });

  it("quarantines a low-trust agent's output, hides it from agents, and promotes it once", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string };
    await trust.patch(company.id, agent.id, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] } });
    const stamp = await trust.sourceTrustFor(ctx.db, company.id, agent.id, null);
    expect(stamp).toMatchObject({ state: "quarantined", sourceAgentId: agent.id, sourceRunId: null });
    // An agent reading it sees one fixed sentence instead of the body; the operator sees the body.
    expect(trust.redactForAgent({ body: "secret", sourceTrust: stamp }, { kind: "agent", agentId: "other", companyId: company.id, keyId: "k", claims: ["*"], runId: null, taskId: null }).body).toBe(
      "This was written by an agent under review and is hidden until the operator publishes it.",
    );
    expect(trust.redactForAgent({ body: "secret", sourceTrust: stamp }, { kind: "user", user: ctx.operator }).body).toBe("secret");
    // A standard agent's output is never stamped.
    await trust.patch(company.id, agent.id, { preset: "standard", boundary: null });
    expect(await trust.sourceTrustFor(ctx.db, company.id, agent.id, null)).toBeNull();
  });

  it("refuses assignment to a protected agent that blocks it", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const guard = (await hireAgent(ctx, company.id, { role: "security", name: "Guard" })) as { id: string };
    await trust.patch(company.id, guard.id, { assignment: { mode: "protected", blockAssignment: true } });
    await expect(trust.assertCanAssign(ctx.db, company.id, { kind: "agent", id: guard.id })).rejects.toMatchObject({
      status: 403,
      code: "assignment_blocked",
      message: "Guard does not take work assigned from outside.",
    });
    await trust.patch(company.id, guard.id, { assignment: { mode: "company_default", blockAssignment: false } });
    await expect(trust.assertCanAssign(ctx.db, company.id, { kind: "agent", id: guard.id })).resolves.toBeUndefined();
  });
});
