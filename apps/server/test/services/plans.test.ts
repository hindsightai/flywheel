import { and, eq } from "drizzle-orm";
import { agentApiKeys, agentWakeupRequests, agents, businessFunctions, documentRevisions, documents, hypotheses, newId, rules, taskActivity, taskInteractions, tasks, teams } from "@hindsight-os/db";
import { AGENT_ROLE_CHARTERS, PLAN_HEADINGS, START_FROM_NOTHING, WATCH_COMPETITORS, draftPlanOf } from "@hindsight-os/shared";
import { generateAgentKey } from "../../src/auth/agent-keys";
import { leadOfPipeline } from "../../src/repos/function-of-task";
import { boundAgent, createCompany, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { leadOfInstall, openThePlan } from "../support/open-the-plan";
import { settleSetup } from "../support/setup-requests";
import { ONLY_THE_LEAD_WRITES_THE_PLAN, PLAN_ACCEPTED_NOW } from "../../src/services/plans";
import { PLAN_TASK_TITLE } from "../../src/services/setup";
import { ONLY_THE_LEAD, requireLeadWhenAgent } from "../../src/services/team-lead";

/**
 * Part 9, Tasks 9.1, 9.2, 9.3 and 9.6: the plan drives each business function.
 *
 * The lead writes the plan first. The person accepts it. Nobody is hired before that. Accepting it wakes the lead,
 * which hires with a charter written for the job.
 */

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "plans" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const BRIEF = "Write three battlecards against Mem0, Zep and Letta. Public sources only.";

/** A plan with a line of text under each heading. The server checks no heading, so these are any seven. */
function aPlan(extra = ""): string {
  return ["# Plan", "", ...PLAN_HEADINGS.flatMap((heading, index) => [`## ${heading}`, "", `Section ${index + 1}. ${extra}`.trim(), ""])].join("\n");
}

/** Part F: a plan with none of the seven old headings. */
const OTHER_PLAN = ["# Plan", "", "## Who the work is for", "", "Teams that compare memory tools.", "", "## Agents to hire", "", "- researcher: reads the public sources.", ""].join("\n");

/** A team from nothing, set up with the brief. The lead has a key and a run on its first task. */
async function aTeamFromNothing(solutionKey: string = START_FROM_NOTHING.key, answer: string = BRIEF) {
  const made = await ctx.services.solutions.instantiate(companyId, solutionKey, { name: "Built From A Brief", variables: {}, harness: { kind: "fake", model: null } }, { kind: "user", id: ctx.operator.id });
  await settleSetup(ctx, companyId, made.businessFunctionId, answer);
  const [team] = await ctx.db.select({ leadAgentId: teams.leadAgentId }).from(teams).where(eq(teams.id, made.teamId));
  const lead = team!.leadAgentId!;
  const [planTask] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, PLAN_TASK_TITLE)));
  const generated = generateAgentKey();
  await ctx.db.insert(agentApiKeys).values({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f71", companyId, agentId: lead, name: "run", purpose: "run", keyPrefix: generated.prefix, keyHash: generated.hash, claims: ["*"] });
  const run = await startRun(ctx, companyId, lead, planTask!.id);
  const auth = boundAgent(generated.token, run.id);
  const writePlan = (body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/plan", { businessFunctionId: made.businessFunctionId, ...body }, auth);
  const requestApproval = () => ctx.request("POST", "/api/v1/agents/me/plan/approval", { businessFunctionId: made.businessFunctionId }, auth);
  const hire = (body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/hires", body, auth);
  const plan = async () => (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${made.businessFunctionId}/plan`)).json();
  const pipelineId = (await ctx.db.select({ pipelineId: businessFunctions.pipelineId }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId)))[0]!.pipelineId!;
  const writeDocument = (key: string, title: string, body: string) => ctx.request("POST", "/api/v1/agents/me/documents", { ownerKind: "pipeline", ownerId: pipelineId, key, title, body, summary: "Written." }, auth);
  return { made, lead, planTask: planTask!, auth, writePlan, requestApproval, hire, plan, writeDocument };
}

const by = () => ({ kind: "user" as const, id: ctx.operator.id });

describe("the reason link of a plan revision (PRD 4.11)", () => {
  it("write_plan stores the hypothesis it names on the new revision, and refuses one of no organization with 400", async () => {
    const { made, writePlan } = await aTeamFromNothing();
    const hypothesisId = newId();
    await ctx.db.insert(hypotheses).values({ id: hypothesisId, companyId, teamId: made.teamId, businessFunctionId: made.businessFunctionId, slug: "public-sources", title: "Public sources", statement: "Public sources are enough.", measureKey: "cards", expected: {}, scope: "piece", status: "testing" });
    const res = await writePlan({ body: aPlan(), reason: "The hypothesis held.", hypothesisId });
    expect(res.status, await res.clone().text()).toBe(200);
    const revisionId = ((await res.json()) as { currentRevision: { id: string } }).currentRevision.id;
    expect((await ctx.db.select().from(documentRevisions).where(eq(documentRevisions.id, revisionId)))[0]).toMatchObject({ reasonHypothesisId: hypothesisId });
    expect((await writePlan({ body: aPlan(), reason: "Why.", hypothesisId: newId() })).status).toBe(400);
  });
});

describe("the plan is a document of the business function", () => {
  it("installs a plan on the function's pipeline, and no function mission", async () => {
    const { made } = await aTeamFromNothing();
    const rows = await ctx.db.select().from(documents).where(and(eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, made.pipelineId)));
    expect(rows.map((row) => row.key).sort()).toEqual(["answers", "plan"]);
    expect(rows.find((row) => row.key === "plan")?.title).toBe("Plan");
  });

  it("starts the plan of a catalog entry from the entry's draft plan", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {}, harness: { kind: "fake", model: null } }, by());
    const plan = (await ctx.services.documents.list(companyId, "pipeline", made.pipelineId)).find((doc) => doc.key === "plan")!;
    // Task 9.4: the entry's draft plan, with the team's name filled in.
    expect((await ctx.services.documents.get(companyId, plan.id)).currentRevision.body).toBe(draftPlanOf(WATCH_COMPETITORS, { team_name: "Battlecards", function_name: "Battlecards" }));
  });

  it("takes the lead's plan with a reason, as a new revision", async () => {
    const { writePlan, plan } = await aTeamFromNothing();
    const res = await writePlan({ body: aPlan(), reason: "The person asked for three cards." });
    expect(res.status).toBe(200);
    const body = await plan();
    expect(body.document.key).toBe("plan");
    expect(body.document.currentRevision).toMatchObject({ revisionNumber: 2, summary: "The person asked for three cards.", body: aPlan() });
    expect(body.acceptedAt).toBeNull();
  });

  it("accepts a plan with any headings, and refuses one with no reason, no text or over 20,000 characters", async () => {
    const { writePlan, plan } = await aTeamFromNothing();
    const other = await writePlan({ body: OTHER_PLAN, reason: "First version." });
    expect(other.status, await other.clone().text()).toBe(200);
    expect((await plan()).document.currentRevision.body).toBe(OTHER_PLAN);
    const noReason = await writePlan({ body: aPlan(), reason: " " });
    expect(noReason.status).toBe(400);
    expect((await noReason.json()).error.message).toBe("Say why the plan changed.");
    for (const body of ["", "# Plan\n\n## Who the work is for\n\n"]) {
      const noText = await writePlan({ body, reason: "First version." });
      expect(noText.status).toBe(400);
      expect((await noText.json()).error.message).toBe("The plan has no text. Send the whole plan in body.");
    }
    const long = await writePlan({ body: aPlan("x".repeat(20_001)), reason: "First version." });
    expect(long.status).toBe(400);
    expect((await long.json()).error.message).toBe("The plan is too long. Keep it under 20,000 characters.");
  });

  it("refuses the plan from an agent that is not the team lead, also through upsert_document", async () => {
    const { made } = await aTeamFromNothing();
    const other = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const [otherTask] = await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId)).limit(1);
    const run = await startRun(ctx, companyId, other.id, otherTask!.id);
    const auth = boundAgent(other.apiKey.token, run.id);
    const res = await ctx.request("POST", "/api/v1/agents/me/plan", { businessFunctionId: made.businessFunctionId, body: aPlan(), reason: "Mine." }, auth);
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe("Only the team lead writes the plan. Tell the lead what should change.");
    const upsert = await ctx.request("POST", "/api/v1/agents/me/documents", { ownerKind: "pipeline", ownerId: made.pipelineId, key: "plan", title: "Plan", body: aPlan(), summary: "Mine." }, auth);
    expect(upsert.status).toBe(403);
  });

  it("lets the person restore an earlier revision, and the restore records its reason", async () => {
    const { writePlan, plan } = await aTeamFromNothing();
    await writePlan({ body: aPlan("one"), reason: "First version." });
    await writePlan({ body: aPlan("two"), reason: "The numbers changed." });
    const { document } = await plan();
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/documents/${document.id}/revisions/2/restore`);
    expect(res.status).toBe(200);
    const after = (await plan()).document.currentRevision;
    expect(after).toMatchObject({ revisionNumber: 4, body: aPlan("one"), summary: "Restored revision 2." });
  });
});

describe("the lead writes the plan first", () => {
  it("gives the lead one task to write the plan, from the person's first request", async () => {
    const { lead, planTask } = await aTeamFromNothing();
    expect(planTask).toMatchObject({ assigneeKind: "agent", assigneeId: lead, status: "todo" });
    expect(planTask.description).toContain(BRIEF);
    expect(planTask.description).toContain("write_plan");
    expect(planTask.description).toContain("request_plan_approval");
    expect(planTask.description).toContain("propose_rule");
    expect(planTask.description).toContain("writing-the-first-plan");
    expect(planTask.description).toContain("Write the plan. Follow the skill writing-the-first-plan.");
    expect(planTask.description).not.toMatch(/seven headings|"Where the work is delivered"/);
  });

  /** Part 1, Task 8: before acceptance the lead does the cheap work. It reads first, then builds from what it can reach. */
  it("tells the lead to do the entry's first look and post it before the plan, and to go on without a tool", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "automate-seo-strategy", { name: "", variables: {}, answers: { "which-site": "https://example.com" }, harness: { kind: "fake", model: null } }, by());
    await settleSetup(ctx, companyId, made.businessFunctionId);
    const [planTask] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, PLAN_TASK_TITLE)));
    const text = planTask!.description;
    const order = [
      "https://example.com",
      "Before you write the plan, do the first look below. Post what you found as a comment on this task.",
      "First look: Read the organization's site. Use the address in the answers. When the answers give none, find the site and say which address you read. Say how many pages it has, who it is for and what it sells. If you can reach Search Console, read the clicks of the last four weeks, split into searches that name the brand and searches that do not. Name the pages that win clicks from searches that do not name the brand.",
      "Before you write the plan, read each number this function reports that you can reach. Record each one with record_reading, with the day it covers.",
      "For a number you cannot reach, call request_access for its tool. Say what goes unmeasured without it.",
      "Build what the plan needs from what you can reach now. Do not wait for a tool.",
      "When a tool would make the work better, say so with suggest_connection. Then go on without it.",
      'Before you write the plan, do the research and write the document "Content strategy" with the skill content-strategy.',
      "Write the plan. Follow the skill writing-the-first-plan.",
      "request_plan_approval",
    ];
    let last = -1;
    for (const line of order) {
      const at = text.indexOf(line);
      expect(at, line).toBeGreaterThan(last);
      last = at;
    }
  });

  it("gives a team from nothing no first look, and still tells the lead to go on without a tool", async () => {
    const { planTask } = await aTeamFromNothing();
    expect(planTask.description).not.toContain("first look");
    expect(planTask.description).toContain("Before you write the plan, read each number this function reports that you can reach. Record each one with record_reading, with the day it covers.");
    expect(planTask.description).toContain("For a number you cannot reach, call request_access for its tool. Say what goes unmeasured without it.");
    expect(planTask.description).toContain("Build what the plan needs from what you can reach now. Do not wait for a tool.");
    expect(planTask.description).toContain("suggest_connection");
  });

  it("tells the lead to file only the processes that need no other result, and to file the rest later", async () => {
    const { planTask } = await aTeamFromNothing();
    expect(planTask.description).toContain("Then file the first task of each process that needs no other result. File the rest when the results come back.");
    expect(planTask.description).toContain("When new research or a new reading comes back, read your open work against it.");
  });

  it("names each home the entry's work is delivered to, with its kind, so the lead can look up the tools", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {}, harness: { kind: "fake", model: null } }, by());
    await settleSetup(ctx, companyId, made.businessFunctionId);
    const [planTask] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, PLAN_TASK_TITLE)));
    expect(planTask!.description).toContain("Call list_connections with each kind");
    expect(planTask!.description).toContain("Where sellers read (kind team-chat): Publish the card where the people who sell will see it.");
  });

  it("tells the lead to pick a repository, only for a home that accepts one", async () => {
    const sentence = "Pick the repository with choose_repository. The rules decide whether a person approves the pick. Do not wait for the approval.";
    const description = async (key: string, name: string, variables: Record<string, string>) => {
      const made = await ctx.services.solutions.instantiate(companyId, key, { name, variables, harness: { kind: "fake", model: null } }, { kind: "user", id: ctx.operator.id });
      await settleSetup(ctx, companyId, made.businessFunctionId);
      const rows = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, made.businessFunctionId), eq(tasks.title, PLAN_TASK_TITLE)));
      return rows[0]!.description;
    };
    expect(await description(WATCH_COMPETITORS.key, "Battlecards", {})).not.toContain(sentence);
    const seo = await description("automate-seo-strategy", "Search", { team_name: "Search team" });
    expect(seo).toContain("(kind website or code)");
    expect(seo).toContain(sentence);
  }, 60_000);

  /**
   * Spec sections 7.1 and 8: make do, and suggest, never ask. A browser walk saw the lead ask the person which
   * system they publish with. With no tool of a kind, the home is "handed over" and the lead suggests the tool.
   */
  it("tells the lead to hand the work over, and to suggest the tool, when no tool of a delivery's kind is connected", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {}, harness: { kind: "fake", model: null } }, by());
    await settleSetup(ctx, companyId, made.businessFunctionId);
    const [planTask] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, PLAN_TASK_TITLE)));
    const text = planTask!.description;
    expect(text).toContain("When the organization connects no tool of a kind, do not ask the person which tool they use.");
    expect(text).toContain('Name that home "handed over".');
    expect(text).toContain("The team hands over each finished piece with hand_over, as a document the person can paste or publish.");
    expect(text).toContain("Raise suggest_connection for that kind.");
    expect(text).not.toMatch(/(?<!do not )ask the person (which|where)/i);
  });

  it("says nothing about handing over when the entry names no delivery", async () => {
    const { planTask } = await aTeamFromNothing();
    expect(planTask.description).not.toContain("handed over");
  });
});

describe("accepting the plan opens the work", () => {
  it("refuses a hire before the person accepts the plan", async () => {
    const { hire } = await aTeamFromNothing();
    const res = await hire({ role: "researcher", rationale: "Research in parallel." });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatchObject({ code: "plan_not_accepted", message: "A rule holds every hire until the plan is accepted. The rule says: Ask me before the team's plan is accepted. Write the plan with write_plan, then ask for approval with request_plan_approval." });
  });

  it("asks the person to approve the plan on the plan task, with the plan revision as the subject", async () => {
    const { writePlan, requestApproval, planTask, plan } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version." });
    const res = await requestApproval();
    expect(res.status).toBe(201);
    const request = await res.json();
    expect(request).toMatchObject({ taskId: planTask.id, kind: "approve", status: "pending" });
    expect(request.payload.subject).toMatchObject({ kind: "plan", revisionNumber: 2, body: aPlan() });
    expect(request.payload.effect).toMatchObject({ kind: "accept_plan" });
    expect((await plan()).request).toMatchObject({ id: request.id, status: "pending" });
  });

  it("asks the person to accept the strategy with the plan, and refuses before the lead writes the strategy", async () => {
    const { writePlan, requestApproval, writeDocument } = await aTeamFromNothing("automate-seo-strategy", "https://example.com");
    await writePlan({ body: aPlan(), reason: "First version." });
    const early = await requestApproval();
    expect(early.status).toBe(400);
    expect((await early.json()).error.message).toBe("Write the Content strategy document before you ask. It is accepted with the plan.");
    const strategy = "# Content strategy\n\n## Current state\n\nTwo pages win non-brand clicks.\n";
    expect((await writeDocument("content-strategy", "Content strategy", strategy)).status).toBe(200);
    const res = await requestApproval();
    expect(res.status).toBe(201);
    expect((await res.json()).payload.subject).toMatchObject({ kind: "plan", strategy: { title: "Content strategy", body: strategy } });
  });

  it("puts no strategy on the plan card of an entry that names none", async () => {
    const { writePlan, requestApproval } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version." });
    expect((await (await requestApproval()).json()).payload.subject.strategy).toBeNull();
  });

  it("refuses to ask for approval of an empty plan", async () => {
    const { requestApproval } = await aTeamFromNothing();
    // The install writes revision 1 with headings and no text.
    const empty = await requestApproval();
    expect(empty.status).toBe(400);
    expect((await empty.json()).error.message).toBe("Write the plan before you ask.");
  });

  it("asks for approval of a plan with any headings", async () => {
    const { requestApproval, writePlan } = await aTeamFromNothing();
    await writePlan({ body: OTHER_PLAN, reason: "First version." });
    const res = await requestApproval();
    expect(res.status, await res.clone().text()).toBe(201);
    expect((await res.json()).payload.subject).toMatchObject({ kind: "plan", revisionNumber: 2, body: OTHER_PLAN });
  });

  it("returns the plan to the lead with the person's note when they ask for a change, and the next ask reopens the same request", async () => {
    const { writePlan, requestApproval, lead, planTask, made, auth } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version." });
    const request = await (await requestApproval()).json();
    await ctx.services.interactions.requestChange(companyId, request.id, { note: "Add an independent check of each claim." }, by());
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, lead), eq(agentWakeupRequests.taskId, planTask.id)));
    const sentBack = wakes.map((wake) => (wake.payload as { sentBack?: { note?: string; again?: string } }).sentBack).find(Boolean);
    expect(sentBack).toMatchObject({ note: "Add an independent check of each claim.", again: "request_plan_approval" });

    await writePlan({ body: aPlan("with a checker"), reason: "The person asked for a check." });
    // The run that wrote the first version started before the note, so its ask leaves the request with the lead (MYORGA-646).
    expect(await (await requestApproval()).json()).toMatchObject({ id: request.id, status: "change_requested" });
    // The wake starts a new run, which read the note. Its ask is the change made.
    const later = await startRun(ctx, companyId, lead, planTask.id, "commented");
    const again = await (await ctx.request("POST", "/api/v1/agents/me/plan/approval", { businessFunctionId: made.businessFunctionId }, boundAgent(auth.authorization!.replace("Bearer ", ""), later.id))).json();
    expect(again.id).toBe(request.id);
    expect(again).toMatchObject({ status: "pending" });
    expect(again.payload.subject).toMatchObject({ revisionNumber: 3, body: aPlan("with a checker") });
  });

  /** The lead's key bound to a supervision run, which has no task. */
  async function fromARunWithNoTask(team: Awaited<ReturnType<typeof aTeamFromNothing>>) {
    const run = await startRun(ctx, companyId, team.lead, null, "supervision");
    const auth = boundAgent(team.auth.authorization!.replace("Bearer ", ""), run.id);
    return (body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/plan", { businessFunctionId: team.made.businessFunctionId, ...body }, auth);
  }

  it("moves the waiting card to the new revision when a run with no task writes the plan", async () => {
    const team = await aTeamFromNothing();
    await team.writePlan({ body: aPlan("one"), reason: "First version." });
    const asked = await (await team.requestApproval()).json();
    const before = asked.payload.subject.revisionNumber;
    const writeFromSupervision = await fromARunWithNoTask(team);
    expect((await writeFromSupervision({ body: aPlan("two"), reason: "The numbers changed." })).status).toBe(200);
    const card = (await team.plan()).request;
    expect(card).toMatchObject({ id: asked.id, status: "pending" });
    expect(card.payload.subject.revisionNumber).toBe(before + 1);
    expect(card.payload.subject.body).toBe(aPlan("two"));
  });

  it("accepts the revision the person saw, which is the current one after a refresh", async () => {
    const team = await aTeamFromNothing();
    await team.writePlan({ body: aPlan("one"), reason: "First version." });
    const asked = await (await team.requestApproval()).json();
    const writeFromSupervision = await fromARunWithNoTask(team);
    await writeFromSupervision({ body: aPlan("two"), reason: "The numbers changed." });
    const current = (await team.plan()).document.currentRevision.revisionNumber;
    await ctx.services.interactions.accept(companyId, asked.id, {}, by());
    expect((await team.plan()).acceptedRevisionNumber).toBe(current);
  });

  it("moves the waiting card to the new revision when upsert_document writes the plan", async () => {
    const team = await aTeamFromNothing();
    await team.writePlan({ body: aPlan("one"), reason: "First version." });
    const asked = await (await team.requestApproval()).json();
    const res = await ctx.request("POST", "/api/v1/agents/me/documents", { ownerKind: "pipeline", ownerId: team.made.pipelineId, key: "plan", title: "Plan", body: aPlan("two"), summary: "The numbers changed." }, team.auth);
    expect(res.status).toBe(200);
    const card = (await team.plan()).request;
    expect(card).toMatchObject({ id: asked.id, status: "pending" });
    expect(card.payload.subject.body).toBe(aPlan("two"));
  });

  it("gives the new revision when the lead asks again on the plan task", async () => {
    const team = await aTeamFromNothing();
    await team.writePlan({ body: aPlan("one"), reason: "First version." });
    const asked = await (await team.requestApproval()).json();
    // A revision made outside write() leaves the card behind, so only the re-ask can move it.
    const { document } = await team.plan();
    await ctx.services.documents.revise(companyId, document.id, { body: aPlan("two"), summary: "The numbers changed." }, by());
    expect((await team.plan()).request.payload.subject.body).toBe(aPlan("one"));
    const again = await (await team.requestApproval()).json();
    expect(again.id).toBe(asked.id);
    expect(again.payload.subject.revisionNumber).toBe(asked.payload.subject.revisionNumber + 1);
    expect(again.payload.subject.body).toBe(aPlan("two"));
  });

  it("moves the card to a revision with an empty section, because the server checks no section", async () => {
    const team = await aTeamFromNothing();
    await team.writePlan({ body: aPlan("one"), reason: "First version." });
    const asked = await (await team.requestApproval()).json();
    const half = aPlan("two").replace("Section 5. two", "");
    const res = await team.writePlan({ body: half, reason: "Half done." });
    expect(res.status).toBe(200);
    const card = (await team.plan()).request;
    expect(card).toMatchObject({ id: asked.id, status: "pending" });
    expect(card.payload.subject.revisionNumber).toBe(asked.payload.subject.revisionNumber + 1);
    expect(card.payload.subject.body).toBe(half);
  });

  it("gives the card the name the write gave", async () => {
    const team = await aTeamFromNothing();
    await team.writePlan({ body: aPlan("one"), reason: "First version." });
    await team.requestApproval();
    await team.writePlan({ body: aPlan("two"), reason: "A name.", name: "Search Growth" });
    expect((await team.plan()).request.title).toBe("Accept the plan of Search Growth");
  });

  it("accepts the plan on a yes, and wakes the lead to open the work", async () => {
    const { writePlan, requestApproval, lead, planTask, plan } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version." });
    const request = await (await requestApproval()).json();
    const before = (await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, lead))).length;
    await ctx.services.interactions.accept(companyId, request.id, {}, by());
    const after = await plan();
    expect(after.acceptedAt).not.toBeNull();
    expect(after.acceptedRevisionNumber).toBe(2);
    expect(after.request).toMatchObject({ status: "accepted" });
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, lead));
    expect(wakes.length).toBe(before + 1);
    // The rows come in no order, so the test finds the wake by its task.
    expect(wakes.find((wake) => wake.taskId === planTask.id && wake.reason === "question_answered")).toBeDefined();
  });

  it("hires with the charter the lead wrote, and falls back to the role's charter", async () => {
    const { writePlan, requestApproval, hire } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version." });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());

    const charter = "# Claim checker\n\nCheck each claim against its source. A claim that fails is a finding to report.";
    const written = await hire({ role: "researcher", name: "Claim checker", rationale: "The one who found a claim should not check it.", charter });
    expect(written.status).toBe(201);
    const checker = (await written.json()).agent;
    const [row] = await ctx.db.select().from(agents).where(eq(agents.id, checker.id));
    expect(row!.charter).toBe(charter);
    const charterDoc = (await ctx.services.documents.list(companyId, "agent", checker.id)).find((doc) => doc.key === "charter")!;
    expect((await ctx.services.documents.get(companyId, charterDoc.id)).currentRevision.body).toBe(charter);

    const plain = await (await hire({ role: "researcher", name: "Researcher", rationale: "Research in parallel." })).json();
    const [fallback] = await ctx.db.select().from(agents).where(eq(agents.id, plain.agent.id));
    expect(fallback!.charter).toBe(AGENT_ROLE_CHARTERS.researcher);

    const long = await hire({ role: "researcher", name: "Long", charter: "x".repeat(2001) });
    expect(long.status).toBe(400);
  });

  it("takes a revision after acceptance with a reason and asks for no approval", async () => {
    const { writePlan, requestApproval, plan } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version." });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    const accepted = (await plan()).acceptedAt;
    const res = await writePlan({ body: aPlan("the numbers moved"), reason: "Views per video fell for two weeks." });
    expect(res.status).toBe(200);
    const after = await plan();
    expect(after.document.currentRevision).toMatchObject({ revisionNumber: 3, summary: "Views per video fell for two weeks." });
    expect(after.acceptedAt).toBe(accepted);
    const pending = await ctx.db.select().from(taskInteractions).where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.status, "pending")));
    expect(pending).toHaveLength(0);
    const again = await requestApproval();
    expect(again.status).toBe(409);
    expect((await again.json()).error.code).toBe("plan_accepted");
  });
});

/**
 * Part C4: a person accepts the plan only while a rule with the act `accept_plan` holds it. Every team starts with
 * that guardrail. With no such rule, the lead's written plan is accepted at once, and the work opens.
 */
describe("the rules decide whether a person accepts the plan", () => {
  const acceptRules = (businessFunctionId: string) => ctx.db.select().from(rules).where(and(eq(rules.companyId, companyId), eq(rules.businessFunctionId, businessFunctionId), eq(rules.act, "accept_plan")));
  /** The person removes the guardrail, as the rules screen does: the current row retires. */
  const removeTheGuardrail = async (businessFunctionId: string) => {
    for (const row of await acceptRules(businessFunctionId)) await ctx.db.update(rules).set({ retiredAt: new Date() }).where(eq(rules.id, row.id));
  };

  it("installs the guardrail on every team, and the plan card names the rule", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    const [rule] = await acceptRules(made.businessFunctionId);
    expect(rule).toMatchObject({ source: "guardrail", effect: "hold", status: "active", text: "Ask me before the team's plan is accepted." });
    await writePlan({ body: aPlan(), reason: "First version." });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${made.businessFunctionId}/plan`)).json()).acceptedAt).toBeNull();
    const res = await requestApproval();
    expect(res.status).toBe(201);
    const request = await res.json();
    expect(request.payload.ruleId).toBe(rule!.id);
    expect(request.payload.detail).toContain("Nobody is hired before you accept it, because a rule holds the plan.");
    expect(request.payload.detail).toContain("The rule says: Ask me before the team's plan is accepted.");
  });

  it("accepts a written plan at once when no rule holds it, and the function takes the plan's name and testing", async () => {
    const { made, writePlan, plan, planTask } = await aTeamFromNothing();
    await removeTheGuardrail(made.businessFunctionId);
    const written = await writePlan({ body: aPlan(), reason: "First version.", name: "Battlecards", tests: true });
    expect(written.status).toBe(200);
    // The lead learns at once that the plan is accepted, and the plan task records it.
    expect(await written.json()).toMatchObject({ accepted: true, message: PLAN_ACCEPTED_NOW });
    expect(PLAN_ACCEPTED_NOW).toBe("No rule holds the plan, so the plan is accepted. Open the work now. Hire each agent the plan lists under Agents to hire, with hire_agent. Then put the first work of each goal on the schedule.");
    const activity = await ctx.db.select().from(taskActivity).where(and(eq(taskActivity.taskId, planTask.id), eq(taskActivity.kind, "approval_decided")));
    expect(activity).toHaveLength(1);
    expect(activity[0]!.data).toMatchObject({ status: "accepted", note: "The plan was accepted. No rule holds it." });
    const after = await plan();
    expect(after.acceptedAt).not.toBeNull();
    expect(after.acceptedRevisionNumber).toBe(2);
    expect(after.request).toBeNull();
    const fn = await ctx.services.businessFunctions.get(companyId, made.businessFunctionId);
    expect(fn.name).toBe("Battlecards");
    expect(fn.traits.hasArms).toBe(true);
    const pending = await ctx.db.select().from(taskInteractions).where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.status, "pending")));
    expect(pending).toHaveLength(0);
  });

  it("answers request_plan_approval with the accepted plan when the write accepted it, and says nothing of acceptance on a held write", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    const held = await (await writePlan({ body: aPlan(), reason: "First version." })).json();
    expect(held.accepted).toBeUndefined();
    await removeTheGuardrail(made.businessFunctionId);
    await writePlan({ body: aPlan("again"), reason: "Second version." });
    const res = await requestApproval();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: true, revisionNumber: 3, message: PLAN_ACCEPTED_NOW });
  });

  it("keeps the place of a function in the sample when a later function is accepted first", async () => {
    // Both functions start from nothing. An organization rule holds one plan in 2. Function A was made first.
    const install = (name: string) => ctx.services.solutions.instantiate(companyId, START_FROM_NOTHING.key, { name, variables: {}, harness: { kind: "fake", model: null } }, by());
    const first = await install("First Desk");
    const second = await install("Second Desk");
    for (const made of [first, second]) await removeTheGuardrail(made.businessFunctionId);
    await ctx.services.rules.create(companyId, { businessFunctionId: null, text: "Ask me before a plan is accepted.", act: "accept_plan", setting: { sampleOneIn: 2 } }, by());
    const leadOne = await leadOfInstall(ctx, companyId, first);
    const leadTwo = await leadOfInstall(ctx, companyId, second);
    // B is first in the sample only while A is not asked or accepted, so B is accepted at once.
    await leadTwo.writePlan(aPlan());
    const planOf = async (id: string) => (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${id}/plan`)).json();
    expect((await planOf(second.businessFunctionId)).acceptedAt).not.toBeNull();
    // A was made first, so B does not move it. A stays first and is accepted at once too.
    await leadOne.writePlan(aPlan());
    expect((await planOf(first.businessFunctionId)).acceptedAt).not.toBeNull();
  });

  it("accepts nothing before the strategy is written, then accepts the plan on request_plan_approval", async () => {
    const { made, writePlan, requestApproval, writeDocument, plan } = await aTeamFromNothing("automate-seo-strategy", "https://example.com");
    await removeTheGuardrail(made.businessFunctionId);
    await writePlan({ body: aPlan(), reason: "First version." });
    expect((await plan()).acceptedAt).toBeNull();
    expect((await writeDocument("content-strategy", "Content strategy", "# Content strategy\n\n## Current state\n\nTwo pages win.\n")).status).toBe(200);
    const res = await requestApproval();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ accepted: true, revisionNumber: 2 });
    expect((await plan()).acceptedRevisionNumber).toBe(2);
  });

  it("lets the lead hire before any plan when no rule holds the plan", async () => {
    const { made, hire } = await aTeamFromNothing();
    await removeTheGuardrail(made.businessFunctionId);
    const res = await hire({ role: "researcher", rationale: "Research in parallel." });
    expect(res.status).toBe(201);
    expect((await res.json()).agent).toMatchObject({ status: "active" });
  });

  it("holds the plan for a rule the person wrote for every team", async () => {
    const { made, writePlan, requestApproval, plan } = await aTeamFromNothing();
    await removeTheGuardrail(made.businessFunctionId);
    const rule = await ctx.services.rules.create(companyId, { businessFunctionId: null, text: "Ask me before a plan is accepted.", act: "accept_plan" }, by());
    await writePlan({ body: aPlan(), reason: "First version." });
    expect((await plan()).acceptedAt).toBeNull();
    const res = await requestApproval();
    expect(res.status).toBe(201);
    expect((await res.json()).payload.ruleId).toBe(rule.id);
  });

  it("accepts the plan the request names when the person drops the rule that held it, and no person approved it", async () => {
    const { made, writePlan, requestApproval, plan } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version." });
    const request = await (await requestApproval()).json();
    const [rule] = await acceptRules(made.businessFunctionId);
    expect(request.payload.ruleId).toBe(rule!.id);
    await ctx.services.rules.drop(companyId, rule!.id, by());
    const [after] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, request.id));
    expect(after).toMatchObject({ status: "accepted", resolvedByKind: "system", result: { note: "The rule was removed, so the request was approved.", effectState: "done" } });
    expect((await plan()).acceptedAt).not.toBeNull();
  });

  it("honours a sample: a rule that holds one plan in 2 lets the first plan of the organization through", async () => {
    const { made, writePlan, plan } = await aTeamFromNothing();
    for (const row of await acceptRules(made.businessFunctionId)) await ctx.db.update(rules).set({ setting: { sampleOneIn: 2 } }).where(eq(rules.id, row.id));
    await writePlan({ body: aPlan(), reason: "First version." });
    expect((await plan()).acceptedRevisionNumber).toBe(2);
  });
});

/**
 * UX fixes, Task 5: the lead names the function in its plan. The name of the outcome is not the name of the team.
 *
 * The name applies when the person accepts the plan. The team takes it too, unless the person renamed the team.
 */
describe("the lead names the function in its plan", () => {
  const names = async (made: { businessFunctionId: string; teamId: string }) => {
    const [team] = await ctx.db.select({ name: teams.name }).from(teams).where(eq(teams.id, made.teamId));
    return { fn: (await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).name, team: team!.name };
  };

  it("starts a team from nothing under the entry's function name", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, START_FROM_NOTHING.key, { name: "", variables: {}, harness: { kind: "fake", model: null } }, by());
    expect(await names(made)).toEqual({ fn: "New team", team: "New team" });
  });

  it("names the function and the team from the plan when the person accepts it", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    expect((await writePlan({ body: aPlan(), reason: "First version.", name: "Seller battlecards" })).status).toBe(200);
    // Functional teams, Task 8: a Build your own team starts as "New team", whatever the function is called.
    expect(await names(made)).toEqual({ fn: "Built From A Brief", team: "New team" });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    expect(await names(made)).toEqual({ fn: "Seller battlecards", team: "Seller battlecards" });
  });

  /**
   * The speed check of 2026-11-02, F3: the request said "New team", and the team kept the address `new-team-team`.
   * The function keeps its slug, because memory tags the function's items `fn:<slug>`.
   */
  it("asks to accept the plan under the plan's name, and moves the team's address to the new name", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version.", name: "Sales Battlecards" });
    const request = await (await requestApproval()).json();
    expect(request.title).toBe("Accept the plan of Sales Battlecards");
    await ctx.services.interactions.accept(companyId, request.id, {}, by());
    const [team] = await ctx.db.select({ slug: teams.slug }).from(teams).where(eq(teams.id, made.teamId));
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).slug).toBe("built-from-a-brief");
    expect(team!.slug).toBe("sales-battlecards-team");
  });

  it("takes the next free address when another team holds the new one", async () => {
    await ctx.services.teams.create(companyId, { name: "Sales Battlecards", slug: "sales-battlecards-team", leadAgentId: null, agentIds: [] });
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version.", name: "Sales Battlecards" });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    const [team] = await ctx.db.select({ slug: teams.slug }).from(teams).where(eq(teams.id, made.teamId));
    expect(team!.slug).toBe("sales-battlecards-team-2");
  });

  it("renames a Build your own team to the plan's name, also the second one", async () => {
    const first = await ctx.services.solutions.instantiate(companyId, START_FROM_NOTHING.key, { name: "", variables: {}, harness: { kind: "fake", model: null } }, by());
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    expect((await names(made)).team).toBe("New team 2");
    await writePlan({ body: aPlan(), reason: "First version.", name: "Research desk" });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    expect((await names(made)).team).toBe("Research desk");
    expect((await names(first)).team).toBe("New team");
  });

  it("keeps the name of a team that holds two functions", async () => {
    const other = await ctx.services.solutions.instantiate(companyId, START_FROM_NOTHING.key, { name: "", variables: {}, harness: { kind: "fake", model: null } }, by());
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    await ctx.db.update(businessFunctions).set({ teamId: made.teamId }).where(eq(businessFunctions.id, other.businessFunctionId));
    await writePlan({ body: aPlan(), reason: "First version.", name: "Research desk" });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    expect((await names(made)).team).toBe("New team 2");
  });

  it("keeps the name of a functional team", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "", variables: {}, harness: { kind: "fake", model: null } }, by());
    expect((await names(made)).team).toBe("Sales team");
    await ctx.db.update(businessFunctions).set({ planName: "Research desk" }).where(eq(businessFunctions.id, made.businessFunctionId));
    const [doc] = await ctx.db.select().from(documents).where(and(eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, made.pipelineId), eq(documents.key, "plan")));
    await ctx.db.transaction((tx) => ctx.services.plans.acceptWithin(tx, companyId, { kind: "accept_plan", businessFunctionId: made.businessFunctionId, documentId: doc!.id, revisionId: doc!.currentRevisionId! }));
    expect(await names(made)).toEqual({ fn: "Research desk", team: "Sales team" });
  });

  it("keeps the address of a team the person renamed", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    const [before] = await ctx.db.select({ slug: teams.slug }).from(teams).where(eq(teams.id, made.teamId));
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/teams/${made.teamId}`, { name: "Sales enablement" })).status).toBe(200);
    await writePlan({ body: aPlan(), reason: "First version.", name: "Seller battlecards" });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    const [after] = await ctx.db.select({ slug: teams.slug }).from(teams).where(eq(teams.id, made.teamId));
    expect(after!.slug).toBe(before!.slug);
  });

  it("takes the name of the newest revision that gives one", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version.", name: "Battlecards" });
    await writePlan({ body: aPlan("again"), reason: "The person asked for a change." });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    expect(await names(made)).toEqual({ fn: "Battlecards", team: "Battlecards" });
  });

  it("keeps the name of a team the person renamed", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/teams/${made.teamId}`, { name: "Sales enablement" })).status).toBe(200);
    await writePlan({ body: aPlan(), reason: "First version.", name: "Seller battlecards" });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    expect(await names(made)).toEqual({ fn: "Seller battlecards", team: "Sales enablement" });
  });

  it("keeps the names when the plan gives none", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version." });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    expect(await names(made)).toEqual({ fn: "Built From A Brief", team: "New team" });
  });

  it("refuses an empty name", async () => {
    const { writePlan } = await aTeamFromNothing();
    expect((await writePlan({ body: aPlan(), reason: "First version.", name: "  " })).status).toBe(400);
  });
});

describe("a deliverable waits for approval by default", () => {
  it("holds each deliverable of a team from nothing for the person", async () => {
    const { made } = await aTeamFromNothing();
    const rules = await ctx.services.rules.list(companyId, made.businessFunctionId);
    expect(rules.filter((rule) => rule.act === "send_out_deliverable").map((rule) => [rule.text, rule.source, rule.status])).toEqual([["Hold every deliverable for my approval before it goes out.", "entry", "active"]]);
    expect(await ctx.services.ruleHolds.check(companyId, made.businessFunctionId, null)).toBe("wait");
  });

  it("keeps the hold of an entry that already holds its deliverable, and adds none", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {}, harness: { kind: "fake", model: null } }, by());
    const holds = (await ctx.services.rules.list(companyId, made.businessFunctionId)).filter((rule) => rule.act === "send_out_deliverable");
    expect(holds.map((rule) => rule.text)).toEqual(["Hold every battlecard for my approval before it goes out."]);
  });
});

/**
 * Functional teams, Task 9: each function in a team has its own lead.
 *
 * "automate-seo-strategy" and then "get-recommended-in-ai-tools" go into one "Marketing team". The first lead
 * leads the team. Each lead writes the plan of its own function and runs its own setup. The plan of one function
 * does not stop the hires of the other.
 */
describe("a team with two functions", () => {
  const install = (key: string) => ctx.services.solutions.instantiate(companyId, key, { name: "", variables: {}, harness: { kind: "fake", model: null } }, by());
  const leadOf = async (businessFunctionId: string) => (await ctx.db.select({ leadAgentId: businessFunctions.leadAgentId }).from(businessFunctions).where(eq(businessFunctions.id, businessFunctionId)))[0]!.leadAgentId!;
  const planTaskOf = async (businessFunctionId: string) => (await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, businessFunctionId), eq(tasks.title, PLAN_TASK_TITLE))))[0];

  /** Both functions installed in Marketing team, with the lead of each. */
  async function twoFunctions() {
    const first = await install("automate-seo-strategy");
    const second = await install("get-recommended-in-ai-tools");
    expect(second.teamId).toBe(first.teamId);
    const leadOne = await leadOf(first.businessFunctionId);
    const leadTwo = await leadOf(second.businessFunctionId);
    expect(leadTwo).not.toBe(leadOne);
    return { first, second, leadOne, leadTwo };
  }

  it("sends each function's plan task to its own lead", async () => {
    const { first, second, leadOne, leadTwo } = await twoFunctions();
    await settleSetup(ctx, companyId, first.businessFunctionId);
    await settleSetup(ctx, companyId, second.businessFunctionId);
    expect(await planTaskOf(first.businessFunctionId)).toMatchObject({ assigneeKind: "agent", assigneeId: leadOne });
    expect(await planTaskOf(second.businessFunctionId)).toMatchObject({ assigneeKind: "agent", assigneeId: leadTwo });
  });

  it("lets the first function hire while the second function's plan waits", async () => {
    const { first, second } = await twoFunctions();
    // openThePlan accepts the first plan and hires every role of the first entry. It throws on a refused hire.
    await openThePlan(ctx, companyId, first, "automate-seo-strategy");
    const lead = await leadOfInstall(ctx, companyId, second);
    const refused = await lead.hire({ role: "researcher", rationale: "Research in parallel." });
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toMatchObject({ code: "plan_not_accepted", details: { businessFunctionId: second.businessFunctionId } });
  });

  it("refuses the plan of the first function from the second function's lead", async () => {
    const { first, second } = await twoFunctions();
    const lead = await leadOfInstall(ctx, companyId, second);
    expect((await lead.writePlan(await lead.draft())).status).toBe(200);
    const refused = await ctx.request("POST", "/api/v1/agents/me/plan", { businessFunctionId: first.businessFunctionId, body: aPlan(), reason: "Mine." }, lead.auth);
    expect(refused.status).toBe(403);
    expect((await refused.json()).error.message).toBe(ONLY_THE_LEAD_WRITES_THE_PLAN);
  });

  it("lets the function's lead act as its lead, and refuses the other function's lead", async () => {
    const { first, second, leadOne, leadTwo } = await twoFunctions();
    await expect(requireLeadWhenAgent(ctx.db, companyId, second.businessFunctionId, { kind: "agent", id: leadTwo }, "The numbers moved.")).resolves.toBeUndefined();
    await expect(requireLeadWhenAgent(ctx.db, companyId, first.businessFunctionId, { kind: "agent", id: leadOne }, "The numbers moved.")).resolves.toBeUndefined();
    await expect(requireLeadWhenAgent(ctx.db, companyId, first.businessFunctionId, { kind: "agent", id: leadTwo }, "The numbers moved.")).rejects.toMatchObject({ message: ONLY_THE_LEAD });
  });

  it("finds the function's lead from its pipeline", async () => {
    const { first, second, leadOne, leadTwo } = await twoFunctions();
    expect(await leadOfPipeline(ctx.db, companyId, second.pipelineId)).toBe(leadTwo);
    expect(await leadOfPipeline(ctx.db, companyId, first.pipelineId)).toBe(leadOne);
  });
});

describe("the lead decides in the plan whether the team tests", () => {
  const hasArms = async (businessFunctionId: string) => (await ctx.services.businessFunctions.get(companyId, businessFunctionId)).traits.hasArms;

  it("turns testing on when the person accepts a plan that asks for it", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    expect((await writePlan({ body: aPlan(), reason: "First version.", tests: true })).status).toBe(200);
    const request = await (await requestApproval()).json();
    expect(request.payload.effect).toMatchObject({ kind: "accept_plan", tests: true });
    await ctx.services.interactions.accept(companyId, request.id, {}, by());
    expect(await hasArms(made.businessFunctionId)).toBe(true);
  });

  it("leaves testing off until the person accepts", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version.", tests: true });
    await requestApproval();
    expect(await hasArms(made.businessFunctionId)).toBe(false);
  });

  it("refuses to change testing after the plan is accepted", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version." });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    const res = await writePlan({ body: aPlan("again"), reason: "Second version.", tests: true });
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe("Testing is set. Turn it on or off with change_testing. The rules decide whether a person approves.");
    expect(await hasArms(made.businessFunctionId)).toBe(false);
  });

  it("refuses tests:false after acceptance when testing is on", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version.", tests: true });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    const res = await writePlan({ body: aPlan("again"), reason: "Second version.", tests: false });
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe("Testing is set. Turn it on or off with change_testing. The rules decide whether a person approves.");
    expect(await hasArms(made.businessFunctionId)).toBe(true);
  });

  it("allows a value equal to the current setting after acceptance", async () => {
    const { writePlan, requestApproval } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version.", tests: true });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    expect((await writePlan({ body: aPlan("again"), reason: "Second version.", tests: true })).status).toBe(200);
  });

  it("takes tests equal to the catalog entry's setting, and saves nothing", async () => {
    const { made, writePlan } = await aTeamFromNothing();
    await ctx.db.update(businessFunctions).set({ solutionKey: WATCH_COMPETITORS.key }).where(eq(businessFunctions.id, made.businessFunctionId));
    expect((await writePlan({ body: aPlan(), reason: "First version.", tests: false })).status).toBe(200);
    const [row] = await ctx.db.select({ testsAsked: businessFunctions.testsAsked }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    expect(row!.testsAsked).toBeNull();
  });

  it("refuses tests different from the catalog entry's setting", async () => {
    const { made, writePlan } = await aTeamFromNothing();
    await ctx.db.update(businessFunctions).set({ solutionKey: WATCH_COMPETITORS.key }).where(eq(businessFunctions.id, made.businessFunctionId));
    const res = await writePlan({ body: aPlan(), reason: "First version.", tests: true });
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe("The catalog entry sets testing. Turn it on or off with change_testing. The rules decide whether a person approves.");
  });

  it("keeps the person's switch over the lead's choice at acceptance", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version.", tests: true });
    const request = await (await requestApproval()).json();
    await ctx.services.businessFunctions.patch(companyId, made.businessFunctionId, { traits: { ...(await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).traits, hasArms: false } });
    const [row] = await ctx.db.select({ testsAsked: businessFunctions.testsAsked }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    expect(row!.testsAsked).toBeNull();
    await ctx.services.interactions.accept(companyId, request.id, {}, by());
    expect(await hasArms(made.businessFunctionId)).toBe(false);
  });

  it("shows the newest answer on a pending card", async () => {
    const { writePlan, requestApproval, plan } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version.", tests: true });
    await requestApproval();
    await writePlan({ body: aPlan("again"), reason: "Second version.", tests: false });
    expect((await plan()).request.payload).toMatchObject({ effect: { kind: "accept_plan", tests: false } });
  });
});
