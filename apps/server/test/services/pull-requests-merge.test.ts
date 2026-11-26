import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { functionDeliveries, newId, pipelineStages, pullRequests, taskInteractions, tasks, workProducts } from "@hindsight-os/db";
import { aCodeRepository, giveCodeAccess, type CodeRepository } from "../support/code-repository";
import { asAgent, aWorkProduct, boundAgent, createBusinessFunctionWithNoGuardrails, createCompany, createTeam, hireAgent, stagesForType, startRun } from "../support/fixtures";
import type { FakePull } from "../support/fake-github";
import { createTestContext, type TestContext } from "../support/harness";
import { branchOf } from "../../src/services/code-workspaces";
import { RULE_GONE_WHILE_ACTING } from "../../src/services/rules";

/** Part C3: an agent merges or closes its work product's pull request. The stages are Draft, Preview, In pull request and Published. */

const MINUTE = 60_000;
const PREVIEW = "https://site-abc.example.test";
const HEAD = "a".repeat(40);
const NEWER = "b".repeat(40);
const PREVIEW_RULE = "Ask me to approve the preview of a pull request before it can be merged.";
const MERGE_RULE = "Ask me before a pull request is merged.";
const CLOSE_RULE = "Ask me before an agent closes a pull request with no merge.";

let ctx: TestContext;
let instanceDir: string;
let companyId: string;
let functionId: string;
let typeId: string;
let writer: { id: string; apiKey: { token: string } };
let engineer: { id: string; apiKey: { token: string } };
let stages: Map<string, string>;
let repository: CodeRepository;
let clock: number;

beforeAll(async () => {
  instanceDir = mkdtempSync(join(tmpdir(), "hos-merge-instance-"));
  ctx = await createTestContext({ instanceDir }, { runtime: "manual" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  clock = Date.UTC(2026, 10, 16, 12);
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
  [writer, engineer] = [await hire("Writer"), await hire("Engineer")];
  await giveCodeAccess(ctx, engineer.id);
  const team = await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [writer.id, engineer.id] });
  const made = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: team.id, name: "Site", slug: "site", deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [] }] });
  functionId = made.id;
  typeId = made.deliverableTypes[0]!.id;
  stages = await stagesForType(ctx, companyId, typeId, [
    { key: "draft", name: "Draft", ownerAgentId: writer.id },
    { key: "preview", name: "Preview", ownerAgentId: engineer.id },
    { key: "in-pull-request", name: "In pull request", ownerAgentId: engineer.id },
    { key: "published", name: "Published" },
  ]);
  await ctx.db.update(pipelineStages).set({ advancedByServer: true }).where(eq(pipelineStages.id, stages.get("in-pull-request")!));
  repository = await aCodeRepository(ctx, companyId, engineer.id);
  await ctx.db.insert(functionDeliveries).values({ id: newId(), companyId, businessFunctionId: functionId, deliveryKey: "site", kind: "code", repositoryId: repository.id });
});
afterEach(() => repository.remove());
afterAll(async () => {
  await ctx.close();
  rmSync(instanceDir, { recursive: true, force: true });
});

const base = () => `/api/v1/companies/${companyId}`;
const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const rule = (text: string, act: "approve_preview" | "merge_pull_request" | "close_pull_request", setting: { sampleOneIn: number } | null = null) => ctx.services.rules.create(companyId, { businessFunctionId: functionId, text, act, setting }, person());
const taskRow = async (id: string) => (await ctx.db.select().from(tasks).where(eq(tasks.id, id)))[0]!;
const openTaskOf = async (workProductId: string, stageKey: string) => {
  const rows = await ctx.db.select().from(tasks).where(eq(tasks.workProductId, workProductId));
  return rows.find((row) => row.workProductStageId === stages.get(stageKey) && row.status !== "done" && row.status !== "cancelled")!;
};
const workProductRow = async (id: string) => (await ctx.db.select().from(workProducts).where(eq(workProducts.id, id)))[0]!;
const rowOf = async (id: string) => (await ctx.db.select().from(pullRequests).where(eq(pullRequests.workProductId, id)))[0]!;
const requestsOf = (taskId: string) => ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, taskId));
const poll = async () => {
  clock += 6 * MINUTE;
  return ctx.services.pullRequests.poll(new Date(clock));
};

/** A work product in Preview, with a draft pull request on GitHub and a ready preview. */
const inPreview = async () => {
  const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "A page" });
  expect((await ctx.request("PATCH", `${base()}/tasks/${task!.id}`, { status: "done" }, asAgent(writer.apiKey.token))).status).toBe(200);
  const previewTask = await openTaskOf(workProduct.id, "preview");
  const pull = (await ctx.fakeGithub.client.createPullRequest({ app: { appId: "1", privateKey: "k" }, installationId: "99001", owner: repository.owner, repo: repository.name, head: branchOf(workProduct.id), base: "main", title: "A page", body: "b" })) as FakePull;
  pull.headSha = HEAD;
  await ctx.db.insert(pullRequests).values({ id: newId(), companyId, repositoryId: repository.id, workProductId: workProduct.id, number: pull.number, url: pull.url, state: "draft", lastPushedSha: HEAD, headSha: HEAD, previewState: "ready", previewUrl: PREVIEW, previewPath: "/pages/new", previewBuildingSince: new Date(clock) });
  return { workProductId: workProduct.id, previewTask, pull };
};

/** A work product whose preview needs no person, so the engineer's done moves it to In pull request. */
const inPullRequest = async () => {
  const made = await inPreview();
  expect((await ctx.request("PATCH", `${base()}/tasks/${made.previewTask.id}`, { status: "done" }, asAgent(engineer.apiKey.token))).status).toBe(200);
  const serverTask = await openTaskOf(made.workProductId, "in-pull-request");
  made.pull.draft = false;
  return { ...made, serverTask };
};

/** A work product a person approved on its preview, under an active preview rule. The approval names HEAD. */
const approvedInPullRequest = async () => {
  await rule(PREVIEW_RULE, "approve_preview");
  const made = await inPreview();
  expect((await ctx.request("PATCH", `${base()}/tasks/${made.previewTask.id}`, { status: "done" }, asAgent(engineer.apiKey.token))).status).toBe(409);
  const [request] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, made.previewTask.id));
  expect((await ctx.request("POST", `${base()}/interactions/${request!.id}/accept`, { previewCommit: HEAD })).status).toBe(200);
  const serverTask = await openTaskOf(made.workProductId, "in-pull-request");
  made.pull.draft = false;
  return { ...made, serverTask };
};

/** A commit that came after: on GitHub and on the stored row. */
const commitAfter = async (workProductId: string, pull: FakePull) => {
  pull.headSha = NEWER;
  await ctx.db.update(pullRequests).set({ headSha: NEWER, lastPushedSha: NEWER }).where(eq(pullRequests.workProductId, workProductId));
};

/** The engineer, on a run on this task. */
const engineerOn = async (taskId: string, agent = engineer) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, taskId)).id);
const merge = async (taskId: string, body: Record<string, unknown> = {}, agent = engineer) => ctx.request("POST", `/api/v1/agents/me/pull-requests/${taskId}/merge`, body, await engineerOn(taskId, agent));
const close = async (taskId: string, agent = engineer) => ctx.request("POST", `/api/v1/agents/me/pull-requests/${taskId}/close`, {}, await engineerOn(taskId, agent));
const errorOf = async (res: Response) => ((await res.json()) as { error: { message: string } }).error.message;
/** A person accepts the request, and sends the head the card showed. */
const accept = async (requestId: string, shownHead?: string) => {
  const [row] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, requestId));
  const head = shownHead ?? (row!.payload as { effect?: { headSha?: string } }).effect?.headSha;
  return ctx.request("POST", `${base()}/interactions/${requestId}/accept`, head ? { shownHead: head } : {});
};
const refuse = (requestId: string) => ctx.request("POST", `${base()}/interactions/${requestId}/reject`, { reason: "" });

describe("merge_pull_request", () => {
  it("with no rule merges at once, and the poll moves the work product to Published", async () => {
    const { workProductId, serverTask, pull } = await inPullRequest();
    const res = await merge(serverTask.id, { method: "squash" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ held: false, request: null });
    expect(ctx.fakeGithub.merges).toEqual([{ pullNumber: pull.number, method: "squash", sha: HEAD }]);
    // The server moves the work product at once. The poll has nothing left to do.
    expect(await workProductRow(workProductId)).toMatchObject({ stageId: stages.get("published") });
    expect((await workProductRow(workProductId)).sentOutAt).not.toBeNull();
    expect((await rowOf(workProductId)).state).toBe("merged");
    expect((await taskRow(serverTask.id)).resolution).toBe("The engineer merged the pull request.");
  });

  it("held and accepted, moves the work product at once and says that a person approved", async () => {
    await rule(MERGE_RULE, "merge_pull_request");
    const { workProductId, serverTask } = await inPullRequest();
    await merge(serverTask.id);
    const [request] = await requestsOf(serverTask.id);
    expect((await accept(request!.id)).status).toBe(200);
    expect((await requestsOf(serverTask.id))[0]!.result).toMatchObject({ effectState: "done" });
    expect(await workProductRow(workProductId)).toMatchObject({ stageId: stages.get("published") });
    expect((await rowOf(workProductId)).state).toBe("merged");
    expect((await taskRow(serverTask.id)).resolution).toBe("A person approved the merge. The engineer merged the pull request.");
  });

  it("held, the request names the pull request, the commit and the method, and a new commit updates the same request", async () => {
    await rule(MERGE_RULE, "merge_pull_request");
    const { workProductId, serverTask, pull } = await inPullRequest();
    await merge(serverTask.id, { method: "rebase" });
    let [request] = await requestsOf(serverTask.id);
    expect(request!.payload).toMatchObject({ effect: { pullNumber: pull.number, headSha: HEAD, method: "rebase" } });
    expect((request!.payload as { detail: string }).detail).toContain("rebase");
    expect((request!.payload as { detail: string }).detail).toContain(HEAD.slice(0, 7));
    await commitAfter(workProductId, pull);
    await merge(serverTask.id, { method: "rebase" });
    const all = await requestsOf(serverTask.id);
    expect(all).toHaveLength(1);
    [request] = all;
    expect(request!.payload).toMatchObject({ effect: { headSha: NEWER } });
    expect((request!.payload as { detail: string }).detail).toContain(NEWER.slice(0, 7));
  });

  it("held, a commit after the hold makes GitHub refuse the merge, because the merge names the held commit", async () => {
    await rule(MERGE_RULE, "merge_pull_request");
    const { workProductId, serverTask, pull } = await inPullRequest();
    await merge(serverTask.id);
    await commitAfter(workProductId, pull);
    const [request] = await requestsOf(serverTask.id);
    expect((await accept(request!.id)).status).toBe(200);
    expect(ctx.fakeGithub.merges.at(-1)).toMatchObject({ sha: HEAD });
    expect(pull.merged).toBe(false);
    expect((await requestsOf(serverTask.id))[0]!.result).toMatchObject({ effectState: "failed" });
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("in-pull-request"));
  });

  it("held, an accept refuses when the work product has another pull request now", async () => {
    await rule(MERGE_RULE, "merge_pull_request");
    const { workProductId, serverTask, pull } = await inPullRequest();
    await merge(serverTask.id);
    await ctx.db.update(pullRequests).set({ number: pull.number + 40 }).where(eq(pullRequests.workProductId, workProductId));
    const [request] = await requestsOf(serverTask.id);
    expect((await accept(request!.id)).status).toBe(200);
    expect(ctx.fakeGithub.merges).toEqual([]);
    expect((await requestsOf(serverTask.id))[0]!.result).toMatchObject({ effectState: "failed", effectError: "This work has another pull request now, so the merge did not happen. The engineer asks again." });
  });

  it("refuses with 409 when a commit came after the preview approval, and moves the work product back to Preview", async () => {
    const { workProductId, serverTask, pull } = await approvedInPullRequest();
    await commitAfter(workProductId, pull);
    const res = await merge(serverTask.id);
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("A commit came after the person approved the preview. Open a new preview.");
    expect(ctx.fakeGithub.merges).toEqual([]);
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
  });

  it("after the preview approval, merges the approved commit", async () => {
    const { workProductId, serverTask } = await approvedInPullRequest();
    expect((await merge(serverTask.id)).status).toBe(200);
    expect(ctx.fakeGithub.merges.at(-1)).toMatchObject({ sha: HEAD });
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("published"));
  });

  it("with a sample of one in 2, merges the first work product at once and holds the second", async () => {
    await rule(MERGE_RULE, "merge_pull_request", { sampleOneIn: 2 });
    const first = await inPullRequest();
    expect((await merge(first.serverTask.id)).status).toBe(200);
    expect(first.pull.merged).toBe(true);
    const second = await inPullRequest();
    expect((await merge(second.serverTask.id)).status).toBe(202);
    expect(second.pull.merged).toBe(false);
  });

  it("held, a merge by hand on GitHub withdraws the request at the next poll", async () => {
    await rule(MERGE_RULE, "merge_pull_request");
    const { serverTask, pull } = await inPullRequest();
    await merge(serverTask.id);
    pull.merged = true;
    pull.state = "closed";
    await poll();
    expect((await requestsOf(serverTask.id))[0]!.status).not.toBe("pending");
  });

  it("held, an accept after a merge by hand counts as done", async () => {
    await rule(MERGE_RULE, "merge_pull_request");
    const { workProductId, serverTask, pull } = await inPullRequest();
    await merge(serverTask.id);
    pull.merged = true;
    pull.state = "closed";
    const [request] = await requestsOf(serverTask.id);
    expect((await accept(request!.id)).status).toBe(200);
    expect((await requestsOf(serverTask.id))[0]!.result).toMatchObject({ effectState: "done" });
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("published"));
  });

  it("held, a refusal while GitHub merges gets 409, and the accept finishes", async () => {
    await rule(MERGE_RULE, "merge_pull_request");
    const { workProductId, serverTask } = await inPullRequest();
    await merge(serverTask.id);
    const [request] = await requestsOf(serverTask.id);
    const release = ctx.fakeGithub.holdMerges();
    const accepting = accept(request!.id);
    await vi.waitFor(() => expect(ctx.fakeGithub.merges).toHaveLength(1));
    expect((await refuse(request!.id)).status).toBe(409);
    release();
    expect((await accepting).status).toBe(200);
    expect((await requestsOf(serverTask.id))[0]).toMatchObject({ status: "accepted", result: { effectState: "done" } });
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("published"));
  });

  it("held, two accepts at the same time make one GitHub call and one move", async () => {
    await rule(MERGE_RULE, "merge_pull_request");
    const { workProductId, serverTask } = await inPullRequest();
    await merge(serverTask.id);
    const [request] = await requestsOf(serverTask.id);
    const move = vi.spyOn(ctx.services.workProducts, "moveByServer");
    const release = ctx.fakeGithub.holdMerges();
    try {
      const first = accept(request!.id);
      await vi.waitFor(() => expect(ctx.fakeGithub.merges).toHaveLength(1));
      const second = await accept(request!.id);
      release();
      expect([(await first).status, second.status].sort()).toEqual([200, 409]);
      expect(ctx.fakeGithub.merges).toHaveLength(1);
      expect(move).toHaveBeenCalledTimes(1);
    } finally {
      move.mockRestore();
    }
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("published"));
  });

  it("a poll during the move after a merge moves the work product once", async () => {
    const { workProductId, serverTask } = await inPullRequest();
    const original = ctx.services.workProducts.moveByServer.bind(ctx.services.workProducts);
    const move = vi.spyOn(ctx.services.workProducts, "moveByServer").mockImplementationOnce(async (...args) => {
      await poll();
      return original(...args);
    });
    try {
      expect((await merge(serverTask.id)).status).toBe(200);
      expect(move).toHaveBeenCalledTimes(1);
    } finally {
      move.mockRestore();
    }
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("published"));
    expect((await rowOf(workProductId)).state).toBe("merged");
  });

  it("a merge into another branch publishes nothing, as for a merge by hand", async () => {
    const { workProductId, serverTask, pull } = await inPullRequest();
    pull.baseRef = "release";
    expect((await merge(serverTask.id)).status).toBe(200);
    expect((await workProductRow(workProductId)).sentOutAt).toBeNull();
    expect(await rowOf(workProductId)).toMatchObject({ state: "merged" });
    expect((await rowOf(workProductId)).lastFailure).toContain("another branch");
  });

  it("held, an accept refuses a head the person did not see", async () => {
    await rule(MERGE_RULE, "merge_pull_request");
    const { workProductId, serverTask, pull } = await inPullRequest();
    await merge(serverTask.id);
    await commitAfter(workProductId, pull);
    await merge(serverTask.id);
    const [request] = await requestsOf(serverTask.id);
    const res = await accept(request!.id, HEAD);
    expect(res.status).toBe(409);
    expect(ctx.fakeGithub.merges).toEqual([]);
    expect((await requestsOf(serverTask.id))[0]!.status).toBe("pending");
    expect((await accept(request!.id, NEWER)).status).toBe(200);
    expect(pull.merged).toBe(true);
  });

  it("held, a second yes after a recorded merge does not claim the row again", async () => {
    await rule(MERGE_RULE, "merge_pull_request");
    const { workProductId, serverTask } = await inPullRequest();
    await merge(serverTask.id);
    const [request] = await requestsOf(serverTask.id);
    expect((await accept(request!.id)).status).toBe(200);
    const recorded = await rowOf(workProductId);
    expect(recorded.state).toBe("merged");
    const effect = (request!.payload as { effect: Parameters<typeof ctx.services.pullRequests.actHeld>[1] }).effect;
    const again = await ctx.services.pullRequests.actHeld(companyId, effect);
    await again.after();
    expect((await rowOf(workProductId)).updatedAt).toEqual(recorded.updatedAt);
  });

  it("held, a second yes after a recorded close does not claim the row again", async () => {
    await rule(CLOSE_RULE, "close_pull_request");
    const { workProductId, serverTask } = await inPullRequest();
    await close(serverTask.id);
    const [request] = await requestsOf(serverTask.id);
    expect((await accept(request!.id)).status).toBe(200);
    const recorded = await rowOf(workProductId);
    expect(recorded.state).toBe("closed");
    const effect = (request!.payload as { effect: Parameters<typeof ctx.services.pullRequests.actHeld>[1] }).effect;
    const again = await ctx.services.pullRequests.actHeld(companyId, effect);
    await again.after();
    expect((await rowOf(workProductId)).updatedAt).toEqual(recorded.updatedAt);
  });

  it("held, when the decision fails to write after the merge, the request is not left pending on a closed task", async () => {
    await rule(MERGE_RULE, "merge_pull_request");
    const { workProductId, serverTask } = await inPullRequest();
    await merge(serverTask.id);
    const [request] = await requestsOf(serverTask.id);
    const release = vi.spyOn(ctx.services.governance, "release").mockRejectedValueOnce(new Error("no database"));
    try {
      expect((await accept(request!.id)).status).toBe(500);
    } finally {
      release.mockRestore();
    }
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("published"));
    expect((await taskRow(serverTask.id)).status).toBe("done");
    const [after] = await requestsOf(serverTask.id);
    expect(after!.status).not.toBe("pending");
    expect(after!.payload).not.toHaveProperty("actingSince");
  });

  it("held, a yes whose act throws clears the acting mark", async () => {
    await rule(MERGE_RULE, "merge_pull_request");
    const { serverTask } = await inPullRequest();
    await merge(serverTask.id);
    const [request] = await requestsOf(serverTask.id);
    const act = vi.spyOn(ctx.services.pullRequests, "actHeld").mockRejectedValueOnce(new Error("no database"));
    try {
      expect((await accept(request!.id)).status).toBe(500);
    } finally {
      act.mockRestore();
    }
    const [after] = await requestsOf(serverTask.id);
    expect(after!.status).toBe("pending");
    expect(after!.payload).not.toHaveProperty("actingSince");
    expect((await accept(request!.id)).status).toBe(200);
  });

  it("gives the App sentence for a 404 from GitHub", async () => {
    const { serverTask } = await inPullRequest();
    ctx.fakeGithub.failMerges({ status: 404, message: "Not Found" });
    const res = await merge(serverTask.id);
    expect(res.status).toBe(422);
    const message = await errorOf(res);
    expect(message).not.toContain("Not Found");
    expect(message).toContain("GitHub App");
  });

  it("with the guardrail opens an approval with the rule id, merges nothing, and merges when a person accepts", async () => {
    const guardrail = await rule(MERGE_RULE, "merge_pull_request");
    const { workProductId, serverTask, pull } = await inPullRequest();
    const res = await merge(serverTask.id);
    expect(res.status).toBe(202);
    const body = (await res.json()) as { held: boolean; message: string; request: { id: string } };
    expect(body.held).toBe(true);
    expect(body.message).toContain(MERGE_RULE);
    expect(ctx.fakeGithub.merges).toEqual([]);
    const [request] = await requestsOf(serverTask.id);
    expect(request!.payload).toMatchObject({ ruleId: guardrail.id, effect: { kind: "merge_pull_request", taskId: serverTask.id, workProductId } });
    expect(request!.id).toBe(body.request.id);
    // A second call waits for the same request.
    expect((await merge(serverTask.id)).status).toBe(202);
    expect(await requestsOf(serverTask.id)).toHaveLength(1);
    expect((await accept(request!.id)).status).toBe(200);
    expect(pull.merged).toBe(true);
    await poll();
    expect(await workProductRow(workProductId)).toMatchObject({ stageId: stages.get("published") });
  });

  it("returns GitHub's message when GitHub refuses, and leaves the work product where it is", async () => {
    const { workProductId, serverTask } = await inPullRequest();
    ctx.fakeGithub.failMerges({ status: 405, message: 'Required status check "ci" is expected.' });
    const res = await merge(serverTask.id);
    expect(res.status).toBe(422);
    expect(await errorOf(res)).toContain('Required status check "ci" is expected.');
    await poll();
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("in-pull-request"));
    expect((await rowOf(workProductId)).state).not.toBe("merged");
  });

  it("held and accepted, a refusal by GitHub goes on the request as its error", async () => {
    await rule(MERGE_RULE, "merge_pull_request");
    const { serverTask } = await inPullRequest();
    await merge(serverTask.id);
    const [request] = await requestsOf(serverTask.id);
    ctx.fakeGithub.failMerges({ status: 405, message: "At least 1 approving review is required." });
    expect((await accept(request!.id)).status).toBe(200);
    const [after] = await requestsOf(serverTask.id);
    expect(after!.result).toMatchObject({ effectState: "failed" });
    expect(JSON.stringify(after!.result)).toContain("At least 1 approving review is required.");
  });

  it("waits for the preview approval while an approve_preview rule is active", async () => {
    await rule(PREVIEW_RULE, "approve_preview");
    const { workProductId, previewTask } = await inPreview();
    const res = await merge(previewTask.id);
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toContain(PREVIEW_RULE);
    expect(ctx.fakeGithub.merges).toEqual([]);
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
  });

  it("with no approve_preview rule merges from the preview, and takes the draft out of draft first", async () => {
    const { workProductId, previewTask, pull } = await inPreview();
    expect((await merge(previewTask.id)).status).toBe(200);
    expect(ctx.fakeGithub.markedReady).toEqual([pull.number]);
    expect(pull.merged).toBe(true);
    await poll();
    expect(await workProductRow(workProductId)).toMatchObject({ stageId: stages.get("published") });
  });

  it("is refused to an agent that does not hold the task", async () => {
    const { serverTask } = await inPullRequest();
    await giveCodeAccess(ctx, writer.id);
    expect((await merge(serverTask.id, {}, writer)).status).toBe(403);
    expect(ctx.fakeGithub.merges).toEqual([]);
  });
});

describe("close_pull_request", () => {
  it("with no rule closes at once, and the poll sends the work product back", async () => {
    const { workProductId, serverTask, pull } = await inPullRequest();
    const res = await close(serverTask.id);
    expect(res.status).toBe(200);
    expect(pull).toMatchObject({ state: "closed", merged: false });
    // The server sends the work product back at once, with words that name the engineer.
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("draft"));
    expect((await rowOf(workProductId)).state).toBe("closed");
    expect((await openTaskOf(workProductId, "draft")).description).toContain("The engineer closed the pull request with no merge.");
  });

  it("held and accepted, says that a person approved the close", async () => {
    await rule(CLOSE_RULE, "close_pull_request");
    const { workProductId, serverTask, pull } = await inPullRequest();
    await close(serverTask.id);
    const [request] = await requestsOf(serverTask.id);
    expect(request!.payload).toMatchObject({ effect: { pullNumber: pull.number, headSha: HEAD } });
    expect((await accept(request!.id)).status).toBe(200);
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("draft"));
    expect((await openTaskOf(workProductId, "draft")).description).toContain("A person approved the close. The engineer closed the pull request with no merge.");
  });

  it("with a sample of one in 2, closes the first at once and holds the second", async () => {
    await rule(CLOSE_RULE, "close_pull_request", { sampleOneIn: 2 });
    const first = await inPullRequest();
    expect((await close(first.serverTask.id)).status).toBe(200);
    const second = await inPullRequest();
    expect((await close(second.serverTask.id)).status).toBe(202);
    expect(second.pull.state).toBe("open");
  });

  it("with the guardrail waits for a person, and closes when the person accepts", async () => {
    const guardrail = await rule(CLOSE_RULE, "close_pull_request");
    const { workProductId, serverTask, pull } = await inPullRequest();
    const res = await close(serverTask.id);
    expect(res.status).toBe(202);
    expect(((await res.json()) as { message: string }).message).toContain(CLOSE_RULE);
    expect(pull.state).toBe("open");
    const [request] = await requestsOf(serverTask.id);
    expect(request!.payload).toMatchObject({ ruleId: guardrail.id, effect: { kind: "close_pull_request", taskId: serverTask.id, workProductId } });
    expect((await accept(request!.id)).status).toBe(200);
    expect(pull.state).toBe("closed");
    await poll();
    expect((await rowOf(workProductId)).state).toBe("closed");
  });
});

/** A rule change releases a merge, a close or a preview that the rule held. The system approves it, and GitHub acts once. */
describe("a rule change releases a held act", () => {
  const drop = (ruleId: string) => ctx.services.rules.drop(companyId, ruleId, person());

  it("a drop of the merge rule merges the held commit once, and says that a rule change released it", async () => {
    const held = await rule(MERGE_RULE, "merge_pull_request");
    const { workProductId, serverTask, pull } = await inPullRequest();
    expect((await merge(serverTask.id, { method: "squash" })).status).toBe(202);
    const [request] = await requestsOf(serverTask.id);
    await drop(held.id);
    expect(ctx.fakeGithub.merges).toEqual([{ pullNumber: pull.number, method: "squash", sha: HEAD }]);
    expect((await requestsOf(serverTask.id)).find((row) => row.id === request!.id)).toMatchObject({ status: "accepted", resolvedByKind: "system", result: { effectState: "done" } });
    expect(await workProductRow(workProductId)).toMatchObject({ stageId: stages.get("published") });
    expect((await taskRow(serverTask.id)).resolution).toBe("A rule change released the merge. The engineer merged the pull request.");
  });

  it("a release whose approval cannot run leaves the request with no rule, and says why it still waits", async () => {
    const held = await rule(PREVIEW_RULE, "approve_preview");
    const made = await inPreview();
    expect((await ctx.request("PATCH", `${base()}/tasks/${made.previewTask.id}`, { status: "done" }, asAgent(engineer.apiKey.token))).status).toBe(409);
    // The branch moved on GitHub after the hold, so the page the request names is not the page on the branch.
    made.pull.headSha = NEWER;
    await drop(held.id);
    const [request] = await requestsOf(made.previewTask.id);
    expect(request!.status).toBe("pending");
    expect(request!.payload).not.toHaveProperty("ruleId");
    expect((request!.payload as { detail: string }).detail).toMatch(/^The rule was removed, but the approval did not happen: The branch on GitHub holds another commit now.+ Approve or decline it\.$/);
  });

  it("a merge whose yes is being carried out keeps its act and its rule after the drop", async () => {
    const held = await rule(MERGE_RULE, "merge_pull_request");
    const { serverTask } = await inPullRequest();
    await merge(serverTask.id);
    await ctx.db.update(taskInteractions).set({ payload: sql`payload || jsonb_build_object('actingSince', ${new Date().toISOString()}::text)` }).where(eq(taskInteractions.taskId, serverTask.id));
    await drop(held.id);
    expect(ctx.fakeGithub.merges).toEqual([]);
    const [request] = await requestsOf(serverTask.id);
    expect(request!.status).toBe("pending");
    expect(request!.payload).toMatchObject({ ruleId: held.id, detail: RULE_GONE_WHILE_ACTING });
  });

  it("a yes on a merge counts on the rule that a person changed while GitHub merged", async () => {
    const held = await rule(MERGE_RULE, "merge_pull_request");
    const { serverTask } = await inPullRequest();
    await merge(serverTask.id);
    const [request] = await requestsOf(serverTask.id);
    const release = ctx.fakeGithub.holdMerges();
    const accepting = accept(request!.id);
    await vi.waitFor(() => expect(ctx.fakeGithub.merges).toHaveLength(1));
    // The new sample does not pick this merge, so no rule holds it now. The yes is being carried out, so it keeps its rule.
    const changed = await ctx.services.rules.change(companyId, held.id, { setting: { sampleOneIn: 2 } }, person());
    release();
    expect((await accepting).status).toBe(200);
    expect((await requestsOf(serverTask.id))[0]).toMatchObject({ status: "accepted", result: { effectState: "done" } });
    expect((await ctx.services.rules.list(companyId, functionId)).find((row) => row.id === changed.id)).toMatchObject({ cleanInARow: 1 });
  });

  it("a merge that another rule still holds keeps waiting, and quotes that rule", async () => {
    const held = await rule(MERGE_RULE, "merge_pull_request");
    const other = await ctx.services.rules.create(companyId, { businessFunctionId: null, text: "Ask me before any team merges a pull request.", act: "merge_pull_request", setting: null }, person());
    const { serverTask } = await inPullRequest();
    await merge(serverTask.id);
    await drop(held.id);
    expect(ctx.fakeGithub.merges).toEqual([]);
    const [request] = await requestsOf(serverTask.id);
    expect(request).toMatchObject({ status: "pending", payload: { ruleId: other.id } });
    expect((request!.payload as { detail: string }).detail).toContain(`The rule says: ${other.text}`);
  });

  it("a change of the close rule to another act closes the held pull request", async () => {
    const held = await rule(CLOSE_RULE, "close_pull_request");
    const { workProductId, serverTask, pull } = await inPullRequest();
    await close(serverTask.id);
    await ctx.services.rules.change(companyId, held.id, { act: "merge_pull_request" }, person());
    expect(pull.state).toBe("closed");
    expect((await requestsOf(serverTask.id))[0]).toMatchObject({ status: "accepted", resolvedByKind: "system" });
    expect((await openTaskOf(workProductId, "draft")).description).toContain("A rule change released the close.");
  });

  it("a drop of the preview rule approves the preview the request names", async () => {
    const held = await rule(PREVIEW_RULE, "approve_preview");
    const made = await inPreview();
    expect((await ctx.request("PATCH", `${base()}/tasks/${made.previewTask.id}`, { status: "done" }, asAgent(engineer.apiKey.token))).status).toBe(409);
    await drop(held.id);
    const [request] = await requestsOf(made.previewTask.id);
    expect(request).toMatchObject({ status: "accepted", resolvedByKind: "system", result: { effectState: "done" } });
    expect((await workProductRow(made.workProductId)).stageId).toBe(stages.get("in-pull-request"));
  });
});
