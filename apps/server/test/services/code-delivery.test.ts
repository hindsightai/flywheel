import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { rowLocked } from "../support/locks";
import { agents, businessFunctions, chatEndpoints, functionDeliveries, pipelineStages, pipelineTransitions, pullRequests, repositories, taskInteractions, tasks, workProducts } from "@hindsight-os/db";
import { aCodeRepository, git, type CodeRepository } from "../support/code-repository";
import { asAgent, aWorkProduct, boundAgent, createBusinessFunctionWithNoGuardrails, createCompany, createTeam, hireAgent, stagesForType, startRun } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import { createCodeDeliveryService } from "../../src/services/code-delivery";

const CODE_PERMISSIONS = { metadata: "read", pull_requests: "write", contents: "write", checks: "read", statuses: "read", deployments: "read" };

let ctx: TestContext;
let instanceDir: string;
let companyId: string;
let functionId: string;
let typeId: string;
let stages: Map<string, string>;
let lead: { id: string; apiKey: { token: string } };
let writer: { id: string; apiKey: { token: string } };
let reviewer: { id: string; apiKey: { token: string } };
let repository: CodeRepository;

beforeAll(async () => {
  instanceDir = mkdtempSync(join(tmpdir(), "hos-delivery-"));
  ctx = await createTestContext({ instanceDir }, { runtime: "manual" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  const hire = async (name: string, harness: { kind: string; config: Record<string, unknown> } = { kind: "fake", config: {} }) => (await hireAgent(ctx, companyId, { name, title: name, harness })) as { id: string; apiKey: { token: string } };
  lead = await hire("Lead", { kind: "claude_local", config: { model: "claude-opus-5" } });
  writer = await hire("Writer");
  reviewer = await hire("Reviewer");
  const team = await createTeam(ctx, companyId, { name: "Site", slug: "site-team", leadAgentId: lead.id, agentIds: [lead.id, writer.id, reviewer.id] });
  const made = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: team.id, name: "Site", slug: "site", deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [] }] });
  functionId = made.id;
  typeId = made.deliverableTypes[0]!.id;
  stages = await stagesForType(ctx, companyId, typeId, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "review", name: "Review", ownerAgentId: reviewer.id }, { key: "published", name: "Published" }], [["draft", "published"]]);
  repository = await aCodeRepository(ctx, companyId, lead.id);
  ctx.fakeGithub.installedOn([{ ...ctx.fakeGithub.personalInstall(), permissions: CODE_PERMISSIONS }]);
});
afterEach(() => repository.remove());
afterAll(async () => {
  await ctx.close();
  rmSync(instanceDir, { recursive: true, force: true });
});

const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const pick = (over: Record<string, string> = {}, key = "site") => ctx.services.codeDelivery.deliverToRepository(companyId, functionId, key, { endpointId: repository.endpointId, owner: repository.owner, name: repository.name, ...over }, person());
const deliveryWith = (codingKinds: readonly string[]) => createCodeDeliveryService({ db: ctx.db, log: silentLog, github: ctx.fakeGithub.client, secrets: ctx.services.secrets, agents: ctx.services.agents, pipelines: ctx.services.pipelines, skills: ctx.services.skills, codingKinds });
const stageRows = async () => {
  const [type] = await ctx.db.select({ pipelineId: pipelineStages.pipelineId }).from(pipelineStages).where(eq(pipelineStages.id, stages.get("review")!));
  const rows = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, type!.pipelineId));
  const edges = await ctx.db.select().from(pipelineTransitions).where(eq(pipelineTransitions.pipelineId, type!.pipelineId));
  const sorted = [...rows].sort((a, b) => a.position - b.position);
  const keyOf = (id: string) => rows.find((row) => row.id === id)!.key;
  return { sorted, keys: sorted.map((row) => row.key), edges: edges.map((edge) => `${keyOf(edge.fromStageId)}>${keyOf(edge.toStageId)}`).sort() };
};
const done = (taskId: string, token?: string) => ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${taskId}`, { status: "done" }, token ? asAgent(token) : undefined);
const workProductRow = async (id: string) => (await ctx.db.select().from(workProducts).where(eq(workProducts.id, id)))[0]!;
const openTaskOf = async (workProductId: string, key: string) => {
  const { sorted } = await stageRows();
  const stageId = sorted.find((row) => row.key === key)!.id;
  return (await ctx.db.select().from(tasks).where(eq(tasks.workProductId, workProductId))).find((row) => row.workProductStageId === stageId && row.status !== "done" && row.status !== "cancelled")!;
};

describe("deliverToRepository on a live team", () => {
  it("adds the two stages before the last one, sends every edge through them, and hires one engineer", async () => {
    const answer = await pick();
    expect(answer).toMatchObject({ changed: true, protected: false, delivery: { deliveryKey: "site", kind: "code", repository: { owner: repository.owner, name: repository.name, defaultBranch: "main" } } });
    const { sorted, keys, edges } = await stageRows();
    expect(keys).toEqual(["draft", "review", "preview", "in-pull-request", "published"]);
    expect(edges).toEqual(["draft>preview", "draft>review", "in-pull-request>published", "preview>in-pull-request", "review>preview"]);
    expect(sorted.find((row) => row.key === "in-pull-request")).toMatchObject({ advancedByServer: true, ownerAgentId: answer.engineerAgentId, name: "In pull request" });
    expect(sorted.find((row) => row.key === "preview")).toMatchObject({ advancedByServer: false, ownerAgentId: answer.engineerAgentId, name: "Preview" });
    expect(sorted.find((row) => row.key === "published")).toMatchObject({ advancedByServer: false, ownerAgentId: null });

    const [engineer] = await ctx.db.select().from(agents).where(eq(agents.id, answer.engineerAgentId!));
    expect(engineer).toMatchObject({ role: "engineer", status: "active", reportsToAgentId: lead.id, businessFunctionId: functionId });
    expect(engineer!.harness).toEqual({ kind: "claude_local", config: { model: "claude-opus-5", codeAccess: true, webAccess: false } });
    expect(await ctx.db.select().from(functionDeliveries).where(eq(functionDeliveries.businessFunctionId, functionId))).toMatchObject([{ deliveryKey: "site", kind: "code", repositoryId: repository.id }]);
    const [endpoint] = await ctx.db.select().from(chatEndpoints).where(eq(chatEndpoints.id, repository.endpointId));
    expect(endpoint!.agentId).toBe(answer.engineerAgentId);
  });

  it("a second call with the same repository changes nothing", async () => {
    const first = await pick();
    const before = { stages: await stageRows(), agents: (await ctx.db.select().from(agents).where(eq(agents.companyId, companyId))).length };
    const second = await pick();
    expect(second).toMatchObject({ changed: false, engineerAgentId: first.engineerAgentId });
    expect(await stageRows()).toEqual(before.stages);
    expect((await ctx.db.select().from(agents).where(eq(agents.companyId, companyId))).length).toBe(before.agents);
    expect(await ctx.db.select().from(functionDeliveries).where(eq(functionDeliveries.businessFunctionId, functionId))).toHaveLength(1);
  });

  it("a second call with another repository is refused, because the pull requests stay with the first", async () => {
    await pick();
    await expect(pick({ name: "other-site" })).rejects.toThrow(/already delivers/);
  });

  it("makes a repository row for a repository the server has not seen", async () => {
    const answer = await pick({ owner: "acme", name: "new-site" });
    const [row] = await ctx.db.select().from(repositories).where(eq(repositories.id, answer.delivery.repository!.id));
    expect(row).toMatchObject({ provider: "github", owner: "acme", name: "new-site", defaultBranch: "main", installationId: "99001", endpointId: repository.endpointId });
  });

  it("a work product in Review before the call moves on through Preview after it", async () => {
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "A page" });
    await ctx.db.update(workProducts).set({ stageId: stages.get("review")! }).where(eq(workProducts.id, workProduct.id));
    await ctx.db.update(tasks).set({ workProductStageId: stages.get("review")!, assigneeId: reviewer.id }).where(eq(tasks.id, task!.id));
    await pick();
    expect((await done(task!.id, reviewer.apiKey.token)).status).toBe(200);
    const after = await workProductRow(workProduct.id);
    expect(after.sentOutAt).toBeNull();
    expect(after.stageId).toBe((await stageRows()).sorted.find((row) => row.key === "preview")!.id);
  });

  it("a work product already in Published stays", async () => {
    const { workProduct } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "A page" });
    const out = new Date();
    await ctx.db.update(workProducts).set({ stageId: stages.get("published")!, sentOutAt: out }).where(eq(workProducts.id, workProduct.id));
    await pick();
    expect(await workProductRow(workProduct.id)).toMatchObject({ stageId: stages.get("published"), sentOutAt: out });
    expect(await ctx.db.select().from(tasks).where(eq(tasks.workProductId, workProduct.id))).toHaveLength(1);
  });

  it("refuses a lead on a harness that cannot change code, names the kinds, and writes nothing", async () => {
    await ctx.db.update(agents).set({ harness: { kind: "fake", config: {} } }).where(eq(agents.id, lead.id));
    await expect(pick()).rejects.toThrow(/claude_local/);
    expect((await stageRows()).keys).toEqual(["draft", "review", "published"]);
    expect(await ctx.db.select().from(functionDeliveries).where(eq(functionDeliveries.businessFunctionId, functionId))).toHaveLength(0);
    expect((await ctx.db.select().from(agents).where(eq(agents.companyId, companyId))).map((row) => row.role)).not.toContain("engineer");
  });

  it("takes the allowed kinds as a dependency", async () => {
    await ctx.db.update(agents).set({ harness: { kind: "fake", config: {} } }).where(eq(agents.id, lead.id));
    const answer = await deliveryWith(["fake"]).deliverToRepository(companyId, functionId, "site", { endpointId: repository.endpointId, owner: repository.owner, name: repository.name }, person());
    const [engineer] = await ctx.db.select().from(agents).where(eq(agents.id, answer.engineerAgentId!));
    expect(engineer!.harness).toMatchObject({ kind: "fake", config: { codeAccess: true } });
  });

  it("refuses an App with no write access to contents, and says how to change it on GitHub", async () => {
    ctx.fakeGithub.installedOn([{ ...ctx.fakeGithub.personalInstall(), permissions: { ...CODE_PERMISSIONS, contents: "read" } }]);
    await expect(pick()).rejects.toThrow(/On GitHub, open the App's settings/);
    expect((await stageRows()).keys).toEqual(["draft", "review", "published"]);
  });

  it("returns protected false for a default branch with no rule, and the call succeeds", async () => {
    expect(await pick()).toMatchObject({ protected: false, changed: true });
  });

  it("returns protected true for a protected default branch", async () => {
    ctx.fakeGithub.protectBranchOf(`${repository.owner}/${repository.name}`);
    expect(await pick()).toMatchObject({ protected: true });
  });

  it("refuses a delivery the entry does not name, and one that does not accept a repository", async () => {
    await ctx.db.update(businessFunctions).set({ solutionKey: "automate-seo-strategy" }).where(eq(businessFunctions.id, functionId));
    await expect(pick({}, "no-such-home")).rejects.toThrow(/no delivery named/);
    await ctx.db.update(businessFunctions).set({ solutionKey: "publish-long-form-content" }).where(eq(businessFunctions.id, functionId));
    await expect(pick()).rejects.toThrow(/no delivery named/);
    await ctx.db.update(businessFunctions).set({ solutionKey: "automate-seo-strategy" }).where(eq(businessFunctions.id, functionId));
    expect(await pick()).toMatchObject({ changed: true });
  });
});

describe("openStageTask", () => {
  it("copies the repository onto the engineer's task, and not onto a writer's task", async () => {
    await pick();
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "A page" });
    expect((await ctx.db.select().from(tasks).where(eq(tasks.id, task!.id)))[0]!.repositoryId).toBeNull();
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/work-products/${workProduct.id}/move`, { stageKey: "preview" })).status).toBe(200);
    expect((await openTaskOf(workProduct.id, "preview")).repositoryId).toBe(repository.id);
  });
});

describe("the picker's refusals", () => {
  it("M5: a repository the App cannot reach says so, and does not say that the App has old permissions", async () => {
    ctx.fakeGithub.failReads(404);
    await expect(pick()).rejects.toThrow(/cannot reach/);
  });

  it("M5: a refused key says that the App cannot change code", async () => {
    ctx.fakeGithub.failReads(403);
    await expect(pick()).rejects.toThrow(/cannot change code/);
  });
});

describe("the engineer's method", () => {
  it("gives the engineer the skill, so its prompt holds the method", async () => {
    const answer = await pick();
    const skills = await ctx.services.skills.forAgent(companyId, answer.engineerAgentId!);
    expect(skills.map((skill) => skill.slug)).toContain("changing-code-through-a-pull-request");
  });
});

describe("the routes", () => {
  const url = () => `/api/v1/companies/${companyId}/business-functions/${functionId}/deliveries`;
  const body = () => ({ endpointId: repository.endpointId, owner: repository.owner, name: repository.name });

  it("a person picks a repository and reads it back", async () => {
    const res = await ctx.request("PUT", `${url()}/site/repository`, body());
    expect(res.status).toBe(200);
    expect((await res.json()) as object).toMatchObject({ changed: true, protected: false });
    const list = (await (await ctx.request("GET", url())).json()) as { items: unknown[] };
    expect(list.items).toMatchObject([{ deliveryKey: "site", kind: "code", repository: { id: repository.id } }]);
  });

  it("a read says whether GitHub protects the default branch, and asks GitHub each time", async () => {
    expect((await ctx.request("PUT", `${url()}/site/repository`, body())).status).toBe(200);
    const read = async () => ((await (await ctx.request("GET", url())).json()) as { items: { protected: boolean | null }[] }).items[0]!.protected;
    expect(await read()).toBe(false);
    ctx.fakeGithub.protectBranchOf(`${repository.owner}/${repository.name}`);
    expect(await read()).toBe(true);
    ctx.fakeGithub.failReads(502);
    expect(await read()).toBeNull();
  });

  it("refuses an agent's key on both, so an agent cannot give itself a shell", async () => {
    const key = asAgent(lead.apiKey.token);
    expect((await ctx.request("PUT", `${url()}/site/repository`, body(), key)).status).toBe(403);
    expect((await ctx.request("GET", url(), undefined, key)).status).toBe(403);
  });
});

describe("the flow on the fake harness", () => {
  it("runs from Review to Published: the clone, the push, the preview, the approval, the merge", async () => {
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "A person approves each page.", act: "send_out_deliverable", setting: null }, person());
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me to approve the preview of a pull request before it can be merged.", act: "approve_preview", setting: null }, person());
    await ctx.db.update(agents).set({ harness: { kind: "fake", config: {} } }).where(eq(agents.id, lead.id));
    const answer = await deliveryWith(["fake"]).deliverToRepository(companyId, functionId, "site", { endpointId: repository.endpointId, owner: repository.owner, name: repository.name }, person());
    const engineerId = answer.engineerAgentId!;
    const engineerKey = (await ctx.services.keys.issueForAgent(companyId, engineerId, "test")).token;
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "A page" });
    const id = workProduct.id;
    // The Draft task has two forward edges in this pipeline, so a person moves the work product to Review.
    await ctx.request("POST", `/api/v1/companies/${companyId}/work-products/${id}/move`, { stageKey: "review" });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task!.id}`, { status: "cancelled" });
    expect((await done((await openTaskOf(id, "review")).id, reviewer.apiKey.token)).status).toBe(200);

    const preview = await openTaskOf(id, "preview");
    expect(preview).toMatchObject({ assigneeId: engineerId, repositoryId: repository.id });
    expect((await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId)))).toHaveLength(0);

    ctx.fakeAdapter.behave({ commit: { file: "page.md" }, script: [{ method: "POST", path: "/api/v1/agents/me/pull-requests", body: { taskId: preview.id, title: "Add a page", body: "This adds a page.", previewPath: "/pages/new" } }] });
    const drive = async () => {
      await ctx.runtime.tick();
      await ctx.runtime.drain();
    };
    await drive();
    expect(ctx.fakeGithub.pulls).toHaveLength(1);
    expect(git(repository.remote, "for-each-ref", "--format=%(refname)", "refs/heads/hos").trim()).toMatch(/refs\/heads\/hos\/wp-/);
    expect((await ctx.db.select().from(tasks).where(eq(tasks.id, preview.id)))[0]).toMatchObject({ waitingOn: "The pull request on GitHub", blockedReasonCode: null });

    // The preview still builds, so the engineer's done is refused and nothing reaches the person.
    expect((await done(preview.id, engineerKey)).status).toBe(409);
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).toHaveLength(0);

    // Part F writes this when it reads the host's deployment.
    await ctx.db.update(pullRequests).set({ previewState: "ready", previewUrl: "https://preview.example.test" }).where(eq(pullRequests.workProductId, id));
    expect((await done(preview.id, engineerKey)).status).toBe(409);
    const [request] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId));
    const commit = (request!.payload as { previewCommit: string }).previewCommit;
    ctx.fakeGithub.pulls[0]!.headSha = commit;
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request!.id}/accept`, { previewCommit: commit })).status).toBe(200);

    const waiting = await openTaskOf(id, "in-pull-request");
    expect(waiting).toMatchObject({ assigneeId: engineerId, repositoryId: repository.id, waitingOn: "The pull request on GitHub" });
    expect((await done(waiting.id, engineerKey)).status).toBe(409);
    expect((await workProductRow(id)).sentOutAt).toBeNull();

    // A review comment wakes the engineer on the later task. The new commit goes to the same pull request.
    expect(await ctx.services.pullRequests.wakeWaitingTask(companyId, id, { detail: "comment:1" })).toBe(true);
    ctx.fakeAdapter.behave({ commit: { file: "fix.md" }, script: [{ method: "POST", path: "/api/v1/agents/me/pull-requests", body: { taskId: waiting.id, title: "Add a page", body: "This adds a page and the fix." } }] });
    await drive();
    expect(ctx.fakeGithub.pulls).toHaveLength(1);
    expect(ctx.fakeGithub.pulls[0]!.body).toBe("This adds a page and the fix.");
    expect(await ctx.db.select().from(pullRequests).where(eq(pullRequests.workProductId, id))).toHaveLength(1);
    expect((await ctx.db.select().from(tasks).where(eq(tasks.id, waiting.id)))[0]).toMatchObject({ waitingOn: "The pull request on GitHub", blockedReasonCode: null });

    await ctx.services.workProducts.moveByServer(companyId, id, { resolution: "The pull request merged." });
    const out = await workProductRow(id);
    expect(out.sentOutAt).toBeInstanceOf(Date);
    expect(out.stageId).toBe(stages.get("published"));
    expect((await ctx.db.select().from(tasks).where(eq(tasks.id, waiting.id)))[0]!.status).toBe("done");
  }, 60_000);
});

/** Part C5: the lead picks the repository, through the person's path. A guardrail the person can remove holds the pick. */
describe("choose_repository", () => {
  const CHOOSE_RULE = "Ask me before the lead picks the repository.";
  const choose = async (agent: { id: string; apiKey: { token: string } }, over: Record<string, unknown> = {}) => {
    const run = await startRun(ctx, companyId, agent.id, null);
    return ctx.request("POST", "/api/v1/agents/me/repository", { businessFunctionId: functionId, owner: repository.owner, name: repository.name, reason: "The pages live in this repository.", ...over }, boundAgent(agent.apiKey.token, run.id));
  };
  const deliveries = () => ctx.db.select().from(functionDeliveries).where(eq(functionDeliveries.businessFunctionId, functionId));
  const requestsOf = async () => (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((row) => (row.payload as { effect?: { kind: string } }).effect?.kind === "choose_repository");

  it("the lead picks the repository at once when no rule holds the pick, and the server finds the delivery and the App", async () => {
    const res = await choose(lead);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ held: false, request: null });
    expect(await deliveries()).toMatchObject([{ deliveryKey: "repository", kind: "code" }]);
    expect((await stageRows()).keys).toEqual(["draft", "review", "preview", "in-pull-request", "published"]);
  });

  it("under the guardrail the pick waits for a person, quotes the rule, and a yes delivers to the repository", async () => {
    const rule = await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: CHOOSE_RULE, act: "choose_repository" }, person());
    const res = await choose(lead, { deliveryKey: "site", endpointId: repository.endpointId });
    expect(res.status, await res.clone().text()).toBe(202);
    expect(((await res.json()) as { message: string }).message).toContain(`The rule says: ${CHOOSE_RULE}`);
    expect(await deliveries()).toHaveLength(0);
    const [request] = await requestsOf();
    expect(request).toMatchObject({ status: "pending", payload: { ruleId: rule.id, effect: { kind: "choose_repository", businessFunctionId: functionId, deliveryKey: "site", owner: repository.owner, name: repository.name, agentId: lead.id } } });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request!.id}/accept`, {})).status).toBe(200);
    expect(await deliveries()).toMatchObject([{ deliveryKey: "site" }]);
    const engineers = (await ctx.db.select().from(agents).where(eq(agents.companyId, companyId))).filter((row) => row.role === "engineer");
    expect(engineers).toMatchObject([{ status: "active", businessFunctionId: functionId }]);
  });

  it("a yes reads GitHub again, and says so when the App no longer reaches the repository", async () => {
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: CHOOSE_RULE, act: "choose_repository" }, person());
    expect((await choose(lead)).status).toBe(202);
    const [request] = await requestsOf();
    expect((request!.payload as { effect: Record<string, unknown> }).effect).not.toHaveProperty("installationId");
    ctx.fakeGithub.failReads(404);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request!.id}/accept`, {})).status).toBe(200);
    const [after] = await requestsOf();
    expect(after).toMatchObject({ status: "accepted", result: { effectState: "failed", effectError: `The GitHub App cannot reach ${repository.owner}/${repository.name}. On GitHub, add that repository to the App's installation, and try again.` } });
    expect(await deliveries()).toHaveLength(0);
  });

  it("a yes reads GitHub before the deciding transaction, so no lock waits on GitHub", async () => {
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: CHOOSE_RULE, act: "choose_repository" }, person());
    expect((await choose(lead)).status).toBe(202);
    const [request] = await requestsOf();
    const original = ctx.services.codeDelivery.reachRepository;
    const locked: boolean[] = [];
    const spy = vi.spyOn(ctx.services.codeDelivery, "reachRepository").mockImplementation(async (...args) => {
      locked.push(await rowLocked(ctx.db, request!.id));
      return original(...args);
    });
    try {
      expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request!.id}/accept`, {})).status).toBe(200);
    } finally {
      spy.mockRestore();
    }
    expect(locked).toEqual([false]);
    expect(await deliveries()).toMatchObject([{ kind: "code" }]);
  });

  it("a removed guardrail releases the pick it held", async () => {
    const rule = await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: CHOOSE_RULE, act: "choose_repository" }, person());
    expect((await choose(lead)).status).toBe(202);
    await ctx.services.rules.drop(companyId, rule.id, person());
    expect(await deliveries()).toHaveLength(1);
  });

  it("refuses an agent that is not the lead", async () => {
    const res = await choose(writer);
    expect(res.status).toBe(403);
    expect(await deliveries()).toHaveLength(0);
  });

  it("says when the App cannot reach the repository, before any rule asks", async () => {
    ctx.fakeGithub.failReads(404);
    const res = await choose(lead);
    expect(res.status).toBe(400);
    expect(await requestsOf()).toHaveLength(0);
  });
});
