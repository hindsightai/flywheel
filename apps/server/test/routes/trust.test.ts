import { asAgent, boundAgent, createCompany, createTask, hireAgent, startRun, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

describe("trust routes", () => {
  it("turns off and on whether an agent may hand out work, and records each change as the person's", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Nora" })) as { id: string; apiKey: { token: string } };
    const path = `/api/v1/companies/${company.id}/agents/${agent.id}/trust`;
    const inRun = boundAgent(agent.apiKey.token, (await startRun(ctx, company.id, agent.id, null)).id);
    expect(await (await ctx.request("GET", path)).json()).toMatchObject({ canAssignTasks: true });

    const off = await (await ctx.request("PATCH", path, { canAssignTasks: false })).json();
    expect(off.canAssignTasks).toBe(false);
    expect(off.effectiveClaims).not.toContain("delegation:tasks:create");
    expect(off.effectiveClaims).not.toContain("delegation:agents:create");
    const refused = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Hand it out" }, inRun);
    expect(refused.status).toBe(403);
    expect((await refused.json()).error.code).toBe("missing_claim");

    expect((await (await ctx.request("PATCH", path, { canAssignTasks: true })).json()).canAssignTasks).toBe(true);
    expect((await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Hand it out" }, inRun)).status).toBe(201);

    const timeline = await (await ctx.request("GET", `/api/v1/companies/${company.id}/timeline`)).json();
    const changes = (timeline.items as { kind: string; summary: string; actorName: string | null }[]).filter((entry) => entry.kind === "permission");
    expect(changes.map((entry) => entry.summary)).toEqual(["Nora can assign tasks", "Nora can no longer assign tasks"]);
    expect(changes.every((entry) => entry.actorName === ctx.operator.displayName)).toBe(true);
  });

  it("records nothing when a patch leaves the permission as it was", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Nora" })) as { id: string };
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { canAssignTasks: true });
    const timeline = await (await ctx.request("GET", `/api/v1/companies/${company.id}/timeline`)).json();
    expect((timeline.items as { kind: string }[]).filter((entry) => entry.kind === "permission")).toEqual([]);
  });

  it("reads and patches an agent's trust and refuses a boundaryless low-trust patch", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string };
    const read = await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ agentId: agent.id, preset: "standard", boundary: null });

    const bad = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review" });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.details.fields[0].path).toBe("boundary");

    const ok = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: ["git.read"], projectIds: [], taskIds: [] } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ preset: "low_trust_review", effectiveClaims: [], boundary: { allowedToolClasses: ["git.read"] } });

    const extras = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { extraClaims: ["discovery:tasks:read"] });
    expect((await extras.json()).effectiveClaims).toEqual(["discovery:tasks:read"]);
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {})).status).toBe(400);
    expect((await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${UNKNOWN_ID}/trust`)).status).toBe(404);
  });

  it("takes no agent key on the trust patch, so a fenced agent cannot unfence itself", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const intern = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string; apiKey: { token: string } };
    const task = (await createTask(ctx, company.id, { title: "Mine", assignee: { kind: "agent", id: intern.id } })) as { id: string };
    const path = `/api/v1/companies/${company.id}/agents/${intern.id}/trust`;
    await ctx.request("PATCH", path, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [task.id] } });
    // Standard would drop the boundary and the quarantine with it, so the agent's own key may not ask for it.
    expect((await ctx.request("PATCH", path, { preset: "standard" }, asAgent(intern.apiKey.token))).status).toBe(403);
    expect((await ctx.request("PATCH", path, { boundary: null }, asAgent(intern.apiKey.token))).status).toBe(403);
    expect((await (await ctx.request("GET", path)).json())).toMatchObject({ preset: "low_trust_review", boundary: { taskIds: [task.id] } });
    // The operator still sets it.
    expect((await ctx.request("PATCH", path, { preset: "standard" })).status).toBe(200);
  });

  it("lists the quarantined artifacts awaiting one decision and publishes one", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string; apiKey: { token: string } };
    const task = (await createTask(ctx, company.id, { title: "Review me", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    // The boundary names the task under review, because the comment route is inside the boundary too.
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [task.id] } });
    const comment = await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${task.id}/comments`, { body: "Findings" }, asAgent(agent.apiKey.token));
    expect(comment.status).toBe(201);
    expect((await comment.json()).sourceTrust).toMatchObject({ state: "quarantined" });

    const list = await ctx.request("GET", `/api/v1/companies/${company.id}/promotions`);
    expect(list.status).toBe(200);
    const items = (await list.json()).items as { kind: string; id: string }[];
    expect(items).toHaveLength(1);
    expect(items[0]!.kind).toBe("comment");

    const decide = await ctx.request("POST", `/api/v1/companies/${company.id}/promotions/${items[0]!.id}/decide`, { kind: "comment", action: "publish" });
    expect(decide.status).toBe(204);
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/promotions`)).json()).items as unknown[]).toHaveLength(0);
    const thread = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}/thread`)).json();
    const promoted = (thread.items as { type: string; comment?: { sourceTrust: { state: string } } }[]).find((i) => i.type === "comment");
    expect(promoted!.comment!.sourceTrust.state).toBe("promoted");
  });

  it("keeps a decision of keep hidden, so the inbox asks once", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string; apiKey: { token: string } };
    const task = (await createTask(ctx, company.id, { title: "Review me", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    // The boundary names the task under review, because the comment route is inside the boundary too.
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [task.id] } });
    const comment = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${task.id}/comments`, { body: "Findings" }, asAgent(agent.apiKey.token))).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/promotions/${comment.id}/decide`, { kind: "comment", action: "keep_hidden" })).status).toBe(204);
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/promotions`)).json()).items as unknown[]).toHaveLength(0);
  });

  it("hides a quarantined body from another agent and never lists promotions to an agent key", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const intern = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string; apiKey: { token: string } };
    const writer = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const task = (await createTask(ctx, company.id, { title: "Review me", assignee: { kind: "agent", id: intern.id } })) as { id: string };
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${intern.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [task.id] } });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${task.id}/comments`, { body: "Findings" }, asAgent(intern.apiKey.token));

    const bodyFor = async (token: string) => {
      const thread = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}/thread`, undefined, asAgent(token))).json();
      return (thread.items as { type: string; comment?: { body: string } }[]).find((i) => i.type === "comment")!.comment!.body;
    };
    expect(await bodyFor(intern.apiKey.token)).toBe("Findings");
    expect(await bodyFor(writer.apiKey.token)).toBe("This was written by an agent under review and is hidden until the operator publishes it.");
    // The promotion list carries the quarantined text itself, so an agent key may not read it.
    expect((await ctx.request("GET", `/api/v1/companies/${company.id}/promotions`, undefined, asAgent(writer.apiKey.token))).status).toBe(403);
  });

  it("the boundary carries the keys a reviewed agent may use, and they survive a round trip", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string };
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "n");
    const res = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
      preset: "low_trust_review",
      boundary: { allowedToolClasses: ["git.read"], projectIds: [], taskIds: [], allowedSecretBindings: ["NOTION_TOKEN"] },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ boundary: { allowedSecretBindings: ["NOTION_TOKEN"], allowedToolClasses: ["git.read"] } });
    const read = await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`)).json();
    expect(read).toMatchObject({ boundary: { allowedSecretBindings: ["NOTION_TOKEN"] } });
  });

  it("moving an agent back to standard clears the boundary, and with it the key allowlist", async () => {
    // P3 already nulls the boundary for `standard`; this asserts the new field goes with it rather than lingering.
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string };
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
      preset: "low_trust_review",
      boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: ["NOTION_TOKEN"] },
    });
    const res = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "standard" });
    expect(await res.json()).toMatchObject({ preset: "standard", boundary: null });
  });
});
