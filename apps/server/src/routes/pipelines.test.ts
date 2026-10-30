import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { caseBlockers, cases as casesTable, pipelineStages } from "@hindsight-os/db";
import type { AutomationExecution, Case, CaseEvent, Pipeline, PipelineHealth } from "@hindsight-os/shared";
import { createCompany, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});

const base = () => `/api/v1/companies/${companyId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;

const STAGES = [
  { key: "triage", name: "Triage", position: 0 },
  { key: "working", name: "Working", position: 1 },
  { key: "done", name: "Done", position: 2, isTerminal: true },
];

/**
 * A pipeline whose stages are joined in the order they were given, and only in that order.
 *
 * Built from whatever stage list the test passed, so a three-stage pipeline has Triage → Working → Done and
 * nothing else: Triage cannot reach Done, which is the edge the invariant tests push against.
 */
async function pipeline(overrides: Record<string, unknown> = {}) {
  const made = await json<Pipeline>("POST", "/pipelines", { key: "support", name: "Support", stages: STAGES, ...overrides });
  const ordered = [...made.stages].sort((a, b) => a.position - b.position);
  const transitions = ordered.slice(0, -1).map((from, index) => ({ fromStageId: from.id, toStageId: ordered[index + 1]!.id }));
  const linked = transitions.length > 0 ? await json<Pipeline>("PUT", `/pipelines/${made.id}/transitions`, { transitions }) : made;
  return { pipeline: linked, stage: (key: string) => linked.stages.find((entry) => entry.key === key)! };
}

const fileCase = (pipelineId: string, body: Record<string, unknown> = {}) => json<Case>("POST", `/pipelines/${pipelineId}/cases`, { title: "The printer is on fire", ...body });

describe("a pipeline", () => {
  it("is created with its stages, in order, each counting what is in it", async () => {
    const { pipeline: made } = await pipeline();
    expect(made.stages.map((stage) => stage.key)).toEqual(["triage", "working", "done"]);
    expect(made.stages.map((stage) => stage.openCount)).toEqual([0, 0, 0]);
    expect(made.stages.find((stage) => stage.key === "done")?.isTerminal).toBe(true);
  });

  it("refuses a second pipeline with the same key", async () => {
    await pipeline();
    expect((await ctx.request("POST", `${base()}/pipelines`, { key: "support", name: "Again" })).status).toBe(409);
  });

  it("replaces the whole transition graph at once", async () => {
    const { pipeline: made, stage } = await pipeline();
    expect(made.transitions).toHaveLength(2);
    const rewired = await json<Pipeline>("PUT", `/pipelines/${made.id}/transitions`, { transitions: [{ fromStageId: stage("triage").id, toStageId: stage("done").id }] });
    expect(rewired.transitions).toEqual([{ fromStageId: stage("triage").id, toStageId: stage("done").id }]);
  });

  /** A graph half-written is a pipeline that routes work into a dead end, so nothing is written at all. */
  it("writes no edge when one of them does not belong to this pipeline", async () => {
    const { pipeline: made, stage } = await pipeline();
    const other = await json<Pipeline>("POST", "/pipelines", { key: "other", name: "Other", stages: [{ key: "alpha", name: "Alpha" }] });
    const res = await ctx.request("PUT", `${base()}/pipelines/${made.id}/transitions`, {
      transitions: [
        { fromStageId: stage("triage").id, toStageId: stage("working").id },
        { fromStageId: stage("working").id, toStageId: other.stages[0]?.id },
      ],
    });
    expect(res.status).toBe(400);
    // Still the original two: the refusal left the graph exactly as it was.
    expect((await json<Pipeline>("GET", `/pipelines/${made.id}`)).transitions).toHaveLength(2);
  });

  it("refuses a stage that follows itself", async () => {
    const { pipeline: made, stage } = await pipeline();
    const res = await ctx.request("PUT", `${base()}/pipelines/${made.id}/transitions`, { transitions: [{ fromStageId: stage("triage").id, toStageId: stage("triage").id }] });
    expect(res.status).toBe(400);
  });

  /**
   * Removing a stage with cases in it is refused.
   *
   * Moving them somewhere, or leaving them in a stage that no longer exists, is a decision about somebody's
   * work — and the person deleting a stage has not been asked to make it.
   */
  it("refuses to remove a stage while a case is in it, and allows it once empty", async () => {
    const { pipeline: made, stage } = await pipeline();
    const filed = await fileCase(made.id);
    expect((await ctx.request("DELETE", `${base()}/pipelines/${made.id}/stages/${stage("triage").id}`)).status).toBe(409);
    await ctx.request("POST", `${base()}/cases/${filed.id}/transition`, { toStageId: stage("working").id });
    expect((await ctx.request("DELETE", `${base()}/pipelines/${made.id}/stages/${stage("triage").id}`)).status).toBe(200);
  });

  it("is not found in another company", async () => {
    const { pipeline: made } = await pipeline();
    const other = (await createCompany(ctx, { name: "Elsewhere", slug: "elsewhere" })).id;
    expect((await ctx.request("GET", `/api/v1/companies/${other}/pipelines/${made.id}`)).status).toBe(404);
  });
});

describe("filing a case", () => {
  it("enters the pipeline's first stage, with an identifier from the pipeline's key", async () => {
    const { pipeline: made } = await pipeline();
    const filed = await fileCase(made.id);
    expect(filed).toMatchObject({ identifier: "SUPPORT-1", stageName: "Triage", status: "open", claimedByAgentId: null });
    expect(filed.enteredStageAt).not.toBeNull();
    // And the next one gets the next number, from the counter rather than from a count.
    expect((await fileCase(made.id, { title: "Second" })).identifier).toBe("SUPPORT-2");
  });

  it("stands on its own when it has no pipeline", async () => {
    const filed = await json<Case>("POST", "/cases", { title: "Just a case" });
    expect(filed).toMatchObject({ identifier: "CASE-1", pipelineId: null, stageId: null, stageName: null });
    expect(filed.nextStages).toEqual([]);
  });

  /** The intake form is checked at the door: a case missing a required answer is one nobody can work. */
  it("refuses a case that does not answer a required field, and keeps the answers it does give", async () => {
    const { pipeline: made } = await pipeline({
      intakeForm: [
        { key: "severity", label: "Severity", kind: "choice", required: true, options: ["low", "high"] },
        { key: "count", label: "How many", kind: "number", required: false, options: [] },
      ],
    });
    expect((await ctx.request("POST", `${base()}/pipelines/${made.id}/cases`, { title: "x", fields: {} })).status).toBe(400);
    expect((await ctx.request("POST", `${base()}/pipelines/${made.id}/cases`, { title: "x", fields: { severity: "medium" } })).status).toBe(400);
    expect((await ctx.request("POST", `${base()}/pipelines/${made.id}/cases`, { title: "x", fields: { severity: "high", count: "two" } })).status).toBe(400);
    const filed = await fileCase(made.id, { fields: { severity: "high", count: 2, unasked: "dropped" } });
    expect(filed.fields).toEqual({ severity: "high", count: 2 });
  });

  it("refuses a pipeline that is turned off, or one with no stages", async () => {
    const { pipeline: made } = await pipeline();
    await ctx.request("PATCH", `${base()}/pipelines/${made.id}`, { enabled: false });
    expect((await ctx.request("POST", `${base()}/pipelines/${made.id}/cases`, { title: "x" })).status).toBe(409);
    const empty = await json<Pipeline>("POST", "/pipelines", { key: "empty", name: "Empty" });
    expect((await ctx.request("POST", `${base()}/pipelines/${empty.id}/cases`, { title: "x" })).status).toBe(409);
  });

  it("files several at once", async () => {
    const { pipeline: made } = await pipeline();
    const batch = await json<{ items: Case[] }>("POST", `/pipelines/${made.id}/cases/batch`, { cases: [{ title: "One" }, { title: "Two" }] });
    expect(batch.items.map((item) => item.identifier)).toEqual(["SUPPORT-1", "SUPPORT-2"]);
  });

  it("writes a created event, and counts the case in its stage", async () => {
    const { pipeline: made } = await pipeline();
    const filed = await fileCase(made.id);
    const events = await json<{ items: CaseEvent[] }>("GET", `/cases/${filed.id}/events`);
    // Just `created`: this stage runs nothing, and an automation that did nothing writes an attempt row
    // rather than a timeline sentence — the timeline is what happened to the case, not what was considered.
    expect(events.items.map((event) => event.kind)).toEqual(["created"]);
    expect((await json<Pipeline>("GET", `/pipelines/${made.id}`)).stages[0]?.openCount).toBe(1);
  });
});

/**
 * The invariant the pipeline exists for.
 *
 * A case moves along an edge somebody drew, or it does not move. And the refusal names the stages, because
 * "Triage does not lead to Done" is something a person can act on and "no transition 4f3c… → 91ab…" is not.
 */
describe("moving a case", () => {
  it("moves along an edge that exists", async () => {
    const { pipeline: made, stage } = await pipeline();
    const filed = await fileCase(made.id);
    const moved = await json<Case>("POST", `/cases/${filed.id}/transition`, { toStageId: stage("working").id, note: "Picking it up" });
    expect(moved).toMatchObject({ stageName: "Working" });
    const events = await json<{ items: CaseEvent[] }>("GET", `/cases/${filed.id}/events`);
    const transition = events.items.find((event) => event.kind === "transitioned");
    expect(transition?.data).toMatchObject({ fromStage: "Triage", toStage: "Working", note: "Picking it up" });
  });

  it("refuses a move nobody drew, and says which stages it was asked about", async () => {
    const { pipeline: made, stage } = await pipeline();
    const filed = await fileCase(made.id);
    const res = await ctx.request("POST", `${base()}/cases/${filed.id}/transition`, { toStageId: stage("done").id });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { message: string; details?: Record<string, unknown> } };
    expect(body.error.message).toBe("Triage does not lead to Done");
    // The stage is still Triage: a refused move moves nothing.
    expect((await json<Case>("GET", `/cases/${filed.id}`)).stageName).toBe("Triage");
  });

  it("refuses a stage from another pipeline", async () => {
    const { pipeline: made } = await pipeline();
    const other = await json<Pipeline>("POST", "/pipelines", { key: "other", name: "Other", stages: [{ key: "alpha", name: "Alpha" }] });
    const filed = await fileCase(made.id);
    expect((await ctx.request("POST", `${base()}/cases/${filed.id}/transition`, { toStageId: other.stages[0]?.id })).status).toBe(404);
  });

  it("offers only the stages the graph allows", async () => {
    const { pipeline: made, stage } = await pipeline();
    const filed = await fileCase(made.id);
    expect((await json<{ items: { stageName: string }[] }>("GET", `/cases/${filed.id}/suggest-transition`)).items.map((entry) => entry.stageName)).toEqual(["Working"]);
    await ctx.request("POST", `${base()}/cases/${filed.id}/transition`, { toStageId: stage("working").id });
    expect((await json<{ items: { stageName: string }[] }>("GET", `/cases/${filed.id}/suggest-transition`)).items.map((entry) => entry.stageName)).toEqual(["Done"]);
  });

  it("refuses to move a case that is not in a pipeline, or is already finished", async () => {
    const standalone = await json<Case>("POST", "/cases", { title: "Alone" });
    const { pipeline: made, stage } = await pipeline();
    expect((await ctx.request("POST", `${base()}/cases/${standalone.id}/transition`, { toStageId: stage("working").id })).status).toBe(409);
    const filed = await fileCase(made.id);
    await ctx.request("POST", `${base()}/cases/${filed.id}/resolve`, { resolution: "Fixed" });
    expect((await ctx.request("POST", `${base()}/cases/${filed.id}/transition`, { toStageId: stage("working").id })).status).toBe(409);
  });
});

/**
 * P4.3: who holds the work, and since when.
 *
 * A blocker is this company's word for something this company did. A customer sitting on an invoice is not
 * that, so the party and the date are the work item's own two fields. Every test here reads a work item that
 * waits on a customer and holds no blocker row at all.
 */
describe("who the work waits on", () => {
  const blockerRows = (caseId: string) => ctx.db.select().from(caseBlockers).where(eq(caseBlockers.caseId, caseId));

  it("is filed with the party and the date, and carries no blocker", async () => {
    const filed = await json<Case>("POST", "/cases", {
      title: "Invoice 2041 to Trellis Foods",
      waitingOn: "Trellis Foods accounts payable",
      waitingSince: "2026-10-20T09:00:00.000Z",
    });
    expect(filed).toMatchObject({ waitingOn: "Trellis Foods accounts payable", waitingSince: "2026-10-20T09:00:00.000Z" });
    expect(filed.blockers).toEqual([]);
    expect(await blockerRows(filed.id)).toEqual([]);
    expect(await json<Case>("GET", `/cases/${filed.id}`)).toMatchObject({ waitingOn: "Trellis Foods accounts payable", waitingSince: "2026-10-20T09:00:00.000Z" });
  });

  it("starts the wait now when the party arrives with no date", async () => {
    const filed = await json<Case>("POST", "/cases", { title: "Invoice 2042", waitingOn: "Harbourline Safety accounts payable" });
    expect(filed.waitingOn).toBe("Harbourline Safety accounts payable");
    expect(Date.parse(filed.waitingSince!)).toBeGreaterThan(Date.now() - 60_000);
  });

  it("refuses a date with no party", async () => {
    const res = await ctx.request("POST", `${base()}/cases`, { title: "Invoice 2043", waitingSince: "2026-10-20T09:00:00.000Z" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe("Name the party the work waits on, or send no time");
  });

  it("is set by the move that hands the work over, and cleared by the move that takes it back", async () => {
    const { pipeline: made, stage } = await pipeline();
    const filed = await fileCase(made.id);
    const moved = await json<Case>("POST", `/cases/${filed.id}/transition`, { toStageId: stage("working").id, note: "Submitted it.", waitingOn: "Trellis Foods accounts payable" });
    expect(moved.waitingOn).toBe("Trellis Foods accounts payable");
    expect(moved.waitingSince).not.toBeNull();
    const back = await json<Case>("POST", `/cases/${filed.id}/transition`, { toStageId: stage("done").id, note: "They paid.", waitingOn: null });
    expect(back).toMatchObject({ waitingOn: null, waitingSince: null });
    expect(await blockerRows(filed.id)).toEqual([]);
  });

  it("is left alone by a move that names nobody", async () => {
    const { pipeline: made, stage } = await pipeline();
    const filed = await fileCase(made.id, { waitingOn: "Trellis Foods accounts payable", waitingSince: "2026-10-20T09:00:00.000Z" });
    const moved = await json<Case>("POST", `/cases/${filed.id}/transition`, { toStageId: stage("working").id, note: "Chasing." });
    expect(moved).toMatchObject({ waitingOn: "Trellis Foods accounts payable", waitingSince: "2026-10-20T09:00:00.000Z" });
  });

  it("is changed by a patch, and taken away by a patch that names nobody", async () => {
    const filed = await json<Case>("POST", "/cases", { title: "Invoice 2044", waitingOn: "Trellis Foods accounts payable", waitingSince: "2026-10-20T09:00:00.000Z" });
    const moved = await json<Case>("PATCH", `/cases/${filed.id}`, { waitingOn: "Trellis Foods treasury", waitingSince: "2026-10-24T09:00:00.000Z" });
    expect(moved).toMatchObject({ waitingOn: "Trellis Foods treasury", waitingSince: "2026-10-24T09:00:00.000Z" });
    expect(await json<Case>("PATCH", `/cases/${filed.id}`, { waitingOn: null })).toMatchObject({ waitingOn: null, waitingSince: null });
  });

  it("is cleared by a resolution and by an answer", async () => {
    const wait = { waitingOn: "Trellis Foods accounts payable", waitingSince: "2026-10-20T09:00:00.000Z" };
    const closed = await json<Case>("POST", "/cases", { title: "Invoice 2045", ...wait });
    expect(await json<Case>("POST", `/cases/${closed.id}/resolve`, { resolution: "They paid on 26 October 2026." })).toMatchObject({ waitingOn: null, waitingSince: null });
    const asked = await json<Case>("POST", "/cases", { title: "Sign in to the portal", ...wait, asks: { verb: "do", instruction: "Enter our bank details.", confirmLabel: "I entered them" } });
    expect(await json<Case>("POST", `/cases/${asked.id}/answer`, { confirmed: true })).toMatchObject({ waitingOn: null, waitingSince: null });
  });
});

describe("claiming a case", () => {
  /** One conditional UPDATE: two claims arriving together end with one winner, not with the second on top. */
  it("is taken once, and the second asker is told somebody has it", async () => {
    const { pipeline: made } = await pipeline();
    const filed = await fileCase(made.id);
    const first = (await hireAgent(ctx, companyId, { role: "engineer", name: "First" })) as { id: string };
    const second = (await hireAgent(ctx, companyId, { role: "engineer", name: "Second", slug: "second" })) as { id: string };

    const claimed = await json<Case>("POST", `/cases/${filed.id}/claim`, { agentId: first.id });
    expect(claimed).toMatchObject({ claimedByAgentId: first.id, claimedByAgentName: "First" });
    expect((await ctx.request("POST", `${base()}/cases/${filed.id}/claim`, { agentId: second.id })).status).toBe(409);

    // Released, and the second agent can take it.
    await ctx.request("POST", `${base()}/cases/${filed.id}/release`);
    expect((await json<Case>("POST", `/cases/${filed.id}/claim`, { agentId: second.id })).claimedByAgentId).toBe(second.id);
  });

  it("records both acts on the timeline", async () => {
    const { pipeline: made } = await pipeline();
    const filed = await fileCase(made.id);
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "First" })) as { id: string };
    await ctx.request("POST", `${base()}/cases/${filed.id}/claim`, { agentId: agent.id });
    await ctx.request("POST", `${base()}/cases/${filed.id}/release`);
    const kinds = (await json<{ items: CaseEvent[] }>("GET", `/cases/${filed.id}/events`)).items.map((event) => event.kind);
    expect(kinds).toContain("claimed");
    expect(kinds).toContain("released");
  });
});

describe("a stage's automation", () => {
  const withAutomation = async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Worker" })) as { id: string };
    const { pipeline: made, stage } = await pipeline({
      stages: [
        { key: "triage", name: "Triage", position: 0, ownerAgentId: agent.id, automation: { kind: "create_task", taskTitle: "Look at {case}", instructions: "Read it and decide.", assignTo: "stage_owner" } },
        { key: "working", name: "Working", position: 1 },
      ],
    });
    return { made, stage, agent };
  };

  it("makes a task assigned to the stage's owner when a case arrives", async () => {
    const { made, agent } = await withAutomation();
    const filed = await fileCase(made.id);
    expect(filed.tasks).toHaveLength(1);
    const link = filed.tasks[0]!;
    expect(link.taskTitle).toBe(`Look at ${filed.identifier}`);
    const task = await json<{ assignee: { kind: string; id: string } | null; description: string }>("GET", `/tasks/${link.taskId}`);
    expect(task.assignee).toEqual({ kind: "agent", id: agent.id });
    expect(task.description).toBe("Read it and decide.");
  });

  /** Every attempt is written down, including the ones with nothing to do. */
  it("records a skip for a stage that runs nothing", async () => {
    const { pipeline: made } = await pipeline();
    const filed = await fileCase(made.id);
    const attempts = await json<{ items: AutomationExecution[] }>("GET", `/cases/${filed.id}/automation`);
    expect(attempts.items).toHaveLength(1);
    expect(attempts.items[0]).toMatchObject({ outcome: "skipped", detail: "This stage runs nothing." });
  });

  it("runs the arriving stage's automation on every move, not only on intake", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Worker" })) as { id: string };
    const { pipeline: made, stage } = await pipeline({
      stages: [
        { key: "triage", name: "Triage", position: 0 },
        { key: "working", name: "Working", position: 1, ownerAgentId: agent.id, automation: { kind: "create_task", taskTitle: "Work {case}", instructions: "", assignTo: "stage_owner" } },
      ],
    });
    const filed = await fileCase(made.id);
    expect(filed.tasks).toHaveLength(0);
    const moved = await json<Case>("POST", `/cases/${filed.id}/transition`, { toStageId: stage("working").id });
    expect(moved.tasks.map((link) => link.taskTitle)).toEqual([`Work ${filed.identifier}`]);
  });

  /** A failure does not undo the move: the case has moved, and the stage and the timeline must agree. */
  it("records a failure and leaves the case where it is", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Worker" })) as { id: string };
    const { pipeline: made, stage } = await pipeline({
      stages: [
        { key: "triage", name: "Triage", position: 0 },
        { key: "working", name: "Working", position: 1, automation: { kind: "create_task", taskTitle: "Work it", instructions: "", assignTo: agent.id } },
      ],
    });
    const filed = await fileCase(made.id);
    // An assignee that does not exist: the task service refuses, which is what a failed automation looks like.
    await ctx.db.update(pipelineStages).set({ automation: { kind: "create_task", taskTitle: "Work it", instructions: "", assignTo: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f99" } }).where(eq(pipelineStages.id, stage("working").id));
    const moved = await json<Case>("POST", `/cases/${filed.id}/transition`, { toStageId: stage("working").id });
    expect(moved.stageName).toBe("Working");
    const attempts = await json<{ items: AutomationExecution[] }>("GET", `/cases/${filed.id}/automation`);
    expect(attempts.items[0]).toMatchObject({ outcome: "failed" });
    expect(attempts.items[0]?.detail.length).toBeGreaterThan(0);
  });

  it("retries a failure and refuses to retry anything else", async () => {
    const { pipeline: made, stage } = await pipeline({
      stages: [
        { key: "triage", name: "Triage", position: 0 },
        { key: "working", name: "Working", position: 1, automation: { kind: "create_task", taskTitle: "Work it", instructions: "", assignTo: "nobody" } },
      ],
    });
    const filed = await fileCase(made.id);
    const skipped = (await json<{ items: AutomationExecution[] }>("GET", `/cases/${filed.id}/automation`)).items[0]!;
    expect((await ctx.request("POST", `${base()}/cases/${filed.id}/automation/${skipped.id}/retry`)).status).toBe(409);

    await ctx.db.update(pipelineStages).set({ automation: { kind: "create_task", taskTitle: "Work it", instructions: "", assignTo: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f99" } }).where(eq(pipelineStages.id, stage("working").id));
    await ctx.request("POST", `${base()}/cases/${filed.id}/transition`, { toStageId: stage("working").id });
    const failed = (await json<{ items: AutomationExecution[] }>("GET", `/cases/${filed.id}/automation`)).items.find((item) => item.outcome === "failed")!;

    // Put the stage right, then retry: the attempt number goes up and this one works.
    await ctx.db.update(pipelineStages).set({ automation: { kind: "create_task", taskTitle: "Work it", instructions: "", assignTo: "nobody" } }).where(eq(pipelineStages.id, stage("working").id));
    const after = await json<{ items: AutomationExecution[] }>("POST", `/cases/${filed.id}/automation/${failed.id}/retry`);
    const retried = after.items.find((item) => item.attempt === failed.attempt + 1);
    expect(retried).toMatchObject({ outcome: "ran" });
  });

  it("reruns the current stage on request", async () => {
    const { pipeline: made } = await pipeline();
    const filed = await fileCase(made.id);
    const after = await json<{ items: AutomationExecution[] }>("POST", `/cases/${filed.id}/automation/rerun`);
    expect(after.items).toHaveLength(2);
    expect(after.items[0]?.attempt).toBe(2);
  });
});

/** Run three: the Writer named a work item by `CASE-7`. A person and an agent both read that name. */
describe("finding a work item by its identifier", () => {
  it("answers by its identifier with the same work item as by its id", async () => {
    const filed = await json<Case>("POST", "/cases", { title: "Just a case" });
    expect(filed.identifier).toBe("CASE-1");
    const byId = await json<Case>("GET", `/cases/${filed.id}`);
    const byIdentifier = await ctx.request("GET", `${base()}/cases/CASE-1`);
    expect(byIdentifier.status).toBe(200);
    expect(((await byIdentifier.json()) as Case).id).toBe(byId.id);
    const resolved = await ctx.request("POST", `${base()}/cases/CASE-1/resolve`, { resolution: "Done on 30 October 2026." });
    expect(resolved.status).toBe(200);
    expect((await resolved.json()) as Case).toMatchObject({ id: filed.id, status: "resolved" });
  });

  it("answers a pipeline work item by its pipeline identifier", async () => {
    const { pipeline: made } = await pipeline({ key: "sup" });
    const filed = await fileCase(made.id);
    expect(filed.identifier).toBe("SUP-1");
    const res = await ctx.request("GET", `${base()}/cases/SUP-1`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Case).id).toBe(filed.id);
  });

  it("answers 404 for an identifier that names nothing", async () => {
    expect((await ctx.request("GET", `${base()}/cases/NOPE-9`)).status).toBe(404);
  });
});

describe("what a case carries", () => {
  it("takes labels as a whole set, and refuses one from another company", async () => {
    const { pipeline: made } = await pipeline();
    const filed = await fileCase(made.id);
    const label = (await (await ctx.request("POST", `${base()}/labels`, { name: "Urgent", color: "danger" })).json()) as { id: string };
    const labelled = await json<Case>("PUT", `/cases/${filed.id}/labels`, { labelIds: [label.id] });
    expect(labelled.labels.map((entry) => entry.name)).toEqual(["Urgent"]);
    expect((await json<Case>("PUT", `/cases/${filed.id}/labels`, { labelIds: [] })).labels).toEqual([]);
    expect((await ctx.request("PUT", `${base()}/cases/${filed.id}/labels`, { labelIds: ["019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f98"] })).status).toBe(404);
  });

  it("links the tasks doing its work, and unlinks them", async () => {
    const { pipeline: made } = await pipeline();
    const filed = await fileCase(made.id);
    const task = (await (await ctx.request("POST", `${base()}/tasks`, { title: "Do the thing" })).json()) as { id: string };
    const linked = await json<Case>("PUT", `/cases/${filed.id}/tasks`, { taskId: task.id, role: "output" });
    expect(linked.tasks.map((entry) => entry.role)).toEqual(["output"]);
    expect((await json<Case>("DELETE", `/cases/${filed.id}/tasks/${task.id}`)).tasks).toEqual([]);
    expect((await ctx.request("DELETE", `${base()}/cases/${filed.id}/tasks/${task.id}`)).status).toBe(404);
  });

  it("says why it is not moving, and stops saying it once cleared", async () => {
    const { pipeline: made } = await pipeline();
    const filed = await fileCase(made.id);
    const blocked = await json<Case>("POST", `/cases/${filed.id}/blockers`, { cause: "waiting_on_customer", detail: "Asked for the log file." });
    expect(blocked.blockers.map((entry) => entry.cause)).toEqual(["waiting_on_customer"]);
    const cleared = await json<Case>("DELETE", `/cases/${filed.id}/blockers/${blocked.blockers[0]?.id}`);
    expect(cleared.blockers).toEqual([]);
    // Kept on the record, though: the list of all of them still has it.
    expect((await json<{ items: { resolvedAt: string | null }[] }>("GET", `/cases/${filed.id}/blockers`)).items).toHaveLength(1);
  });

  it("takes a note on the timeline", async () => {
    const { pipeline: made } = await pipeline();
    const filed = await fileCase(made.id);
    const events = await json<{ items: CaseEvent[] }>("POST", `/cases/${filed.id}/notes`, { body: "Customer called again." });
    expect(events.items.at(-1)).toMatchObject({ kind: "note", data: { body: "Customer called again." } });
  });
});

describe("a case with children", () => {
  it("lists them, and says whether the whole thing is done", async () => {
    const { pipeline: made } = await pipeline();
    const parent = await fileCase(made.id, { title: "Three complaints" });
    const first = await json<Case>("POST", "/cases", { title: "One", parentCaseId: parent.id });
    await json<Case>("POST", "/cases", { title: "Two", parentCaseId: parent.id });

    const tree = await json<{ root: Case; children: { case: Case }[] }>("GET", `/cases/${parent.id}/tree`);
    expect(tree.children.map((child) => child.case.title)).toEqual(["One", "Two"]);

    const before = await json<{ total: number; open: number; allDone: boolean }>("GET", `/cases/${parent.id}/rollup`);
    expect(before).toMatchObject({ total: 3, open: 3, allDone: false });

    for (const id of [parent.id, first.id]) await ctx.request("POST", `${base()}/cases/${id}/resolve`, { resolution: "done" });
    const mid = await json<{ open: number; allDone: boolean }>("GET", `/cases/${parent.id}/rollup`);
    // The parent is resolved but a child is not, so the whole thing is not done.
    expect(mid).toMatchObject({ open: 1, allDone: false });
  });

  it("refuses to make a case its own parent", async () => {
    const filed = await json<Case>("POST", "/cases", { title: "Alone" });
    expect((await ctx.request("PATCH", `${base()}/cases/${filed.id}`, { parentCaseId: filed.id })).status).toBe(400);
  });
});

describe("what needs somebody", () => {
  it("reports blocked, overdue and unclaimed, in that order of priority", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Owner" })) as { id: string };
    const { pipeline: made } = await pipeline({
      stages: [
        { key: "triage", name: "Triage", position: 0, ownerAgentId: agent.id, slaMinutes: 60 },
        { key: "done", name: "Done", position: 1, isTerminal: true },
      ],
    });
    const unclaimed = await fileCase(made.id, { title: "Unclaimed" });
    const overdue = await fileCase(made.id, { title: "Overdue" });
    const blocked = await fileCase(made.id, { title: "Blocked" });
    await ctx.db.update(casesTable).set({ enteredStageAt: sql`now() - interval '2 hours'` }).where(eq(casesTable.id, overdue.id));
    await ctx.request("POST", `${base()}/cases/${blocked.id}/blockers`, { cause: "waiting", detail: "" });

    const attention = await json<{ items: { case: Case; reason: string }[] }>("GET", `/pipelines/${made.id}/attention`);
    const byTitle = new Map(attention.items.map((item) => [item.case.title, item.reason]));
    expect(byTitle.get("Blocked")).toBe("blocked");
    expect(byTitle.get("Overdue")).toBe("overdue");
    expect(byTitle.get("Unclaimed")).toBe("unclaimed");
  });

  it("counts per stage, with how long the oldest has waited and how many are late", async () => {
    const { pipeline: made } = await pipeline({
      stages: [
        { key: "triage", name: "Triage", position: 0, slaMinutes: 60 },
        { key: "done", name: "Done", position: 1, isTerminal: true },
      ],
    });
    const old = await fileCase(made.id, { title: "Old" });
    await fileCase(made.id, { title: "New" });
    await ctx.db.update(casesTable).set({ enteredStageAt: sql`now() - interval '2 hours'` }).where(eq(casesTable.id, old.id));
    const health = await json<PipelineHealth>("GET", `/pipelines/${made.id}/health`);
    const triage = health.stages.find((stage) => stage.stageName === "Triage");
    expect(triage).toMatchObject({ openCount: 2, overdueCount: 1, blockedCount: 0 });
    expect(triage?.oldestEnteredAt).not.toBeNull();
  });

  /** The question somebody opens the product to answer, and it is not answerable from one pipeline's page. */
  it("puts every unclaimed open case in the review queue, oldest first", async () => {
    const { pipeline: made } = await pipeline();
    const first = await fileCase(made.id, { title: "First" });
    await fileCase(made.id, { title: "Second" });
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Worker" })) as { id: string };
    await ctx.request("POST", `${base()}/cases/${first.id}/claim`, { agentId: agent.id });
    const queue = await json<{ items: Case[] }>("GET", "/review-queue");
    expect(queue.items.map((item) => item.title)).toEqual(["Second"]);
  });
});

describe("the context pack", () => {
  /** One read, because the alternative is six requests from a harness paying by the token for each. */
  it("carries the case, its pipeline, its timeline, its documents and its children", async () => {
    const { pipeline: made } = await pipeline();
    const parent = await fileCase(made.id);
    await json<Case>("POST", "/cases", { title: "Child", parentCaseId: parent.id });
    await ctx.request("POST", `${base()}/documents`, { ownerKind: "case", ownerId: parent.id, key: "notes", title: "What we know", body: "Not much." });
    const pack = await json<{ case: Case; pipeline: { key: string; stageName: string; nextStages: string[] } | null; events: CaseEvent[]; documents: { key: string }[]; children: { title: string }[] }>(
      "GET",
      `/cases/${parent.id}/context-pack`,
    );
    expect(pack.case.id).toBe(parent.id);
    expect(pack.pipeline).toMatchObject({ key: "support", stageName: "Triage", nextStages: ["Working"] });
    expect(pack.events.map((event) => event.kind)).toContain("created");
    expect(pack.documents.map((doc) => doc.key)).toEqual(["notes"]);
    expect(pack.children.map((child) => child.title)).toEqual(["Child"]);
  });

  it("says there is no pipeline when there is none", async () => {
    const filed = await json<Case>("POST", "/cases", { title: "Alone" });
    expect((await json<{ pipeline: unknown }>("GET", `/cases/${filed.id}/context-pack`)).pipeline).toBeNull();
  });
});

describe("resolving a case", () => {
  it("records when and how, and refuses a second resolution", async () => {
    const { pipeline: made } = await pipeline();
    const filed = await fileCase(made.id);
    const resolved = await json<Case>("POST", `/cases/${filed.id}/resolve`, { resolution: "Replaced the printer" });
    expect(resolved).toMatchObject({ status: "resolved", resolution: "Replaced the printer" });
    expect(resolved.resolvedAt).not.toBeNull();
    expect((await ctx.request("POST", `${base()}/cases/${filed.id}/resolve`, { resolution: "again" })).status).toBe(409);
    const reopened = await json<Case>("POST", `/cases/${filed.id}/reopen`);
    expect(reopened).toMatchObject({ status: "open", resolvedAt: null });
  });

  it("leaves it out of the open list and the stage count", async () => {
    const { pipeline: made } = await pipeline();
    const filed = await fileCase(made.id);
    await ctx.request("POST", `${base()}/cases/${filed.id}/resolve`, { resolution: "done" });
    expect((await json<{ items: Case[] }>("GET", "/cases")).items).toEqual([]);
    expect((await json<{ items: Case[] }>("GET", "/cases?status=all")).items).toHaveLength(1);
    expect((await json<Pipeline>("GET", `/pipelines/${made.id}`)).stages[0]?.openCount).toBe(0);
  });
});
