import { seedApproval } from "../support/decisions";
import { and, eq } from "drizzle-orm";
import { agentApiKeys, agentWakeupRequests, agents, businessFunctions, documentRevisions, documents, hypotheses, newId, northStars, rules, taskActivity, taskInteractions, tasks, teams } from "@hindsightai/db";
import { AGENT_ROLE_CHARTERS, MeasureDefine, START_FROM_NOTHING, WATCH_COMPETITORS } from "@hindsightai/shared";
import { generateAgentKey } from "../../src/auth/agent-keys";
import { leadOfPipeline } from "../../src/repos/function-of-task";
import { boundAgent, createTask, createCompany, hireAgent, startRun } from "../support/fixtures";
import { createLegacyWorkflowContext, type TestContext } from "../support/harness";
import { expectFactLines } from "../support/fact-lines";
import { sectionNamed } from "../runtime/prompt/base";
import { confirmNorthStar, leadOfInstall, openThePlan, seedPlan } from "../support/open-the-plan";
import { settleSetup } from "../support/setup-requests";
import { NORTH_STAR_FIRST, NORTH_STAR_SENT_BACK, NORTH_STAR_WAITS, ONLY_THE_LEAD_WRITES_THE_PLAN, PLAN_ACCEPTED_NOW } from "../../src/services/plans";
import { PLAN_TASK_TITLE } from "../../src/services/setup";
import { ONLY_THE_LEAD, requireLeadWhenAgent } from "../../src/services/team-lead";

/** Seven headings for a plan in these tests. The server checks no heading. */
const HEADINGS = ["What we are trying to achieve", "The measures that multiply into it", "The process for each measure", "The team", "What we do not know yet", "What good looks like", "Where the work is delivered"];

/**
 * Part 9, Tasks 9.1, 9.2, 9.3 and 9.6: the plan drives each business function.
 *
 * The lead writes the plan first. The person accepts it. Nobody is hired before that. Accepting it wakes the lead,
 * which hires with a charter written for the job.
 */

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  // Legacy fixture for plan documents, roles and acceptance.
  ctx = await createLegacyWorkflowContext({}, { databaseSuffix: "plans" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const BRIEF = "Write three battlecards against Mem0, Zep and Letta. Public sources only.";

/** A plan with a line of text under each heading. The server checks no heading, so these are any seven. */
function aPlan(extra = ""): string {
  return ["# Plan", "", ...HEADINGS.flatMap((heading, index) => [`## ${heading}`, "", `Section ${index + 1}. ${extra}`.trim(), ""])].join("\n");
}

/** Part F: a plan with none of the seven old headings. */
const OTHER_PLAN = ["# Plan", "", "## Who the work is for", "", "Teams that compare memory tools.", "", "## Agents to hire", "", "- researcher: reads the public sources.", ""].join("\n");

/**
 * A team from nothing, set up with the brief. The lead has a key and a run on its first task. The boss confirmed a
 * north star, unless `northStar` is false.
 */
async function aTeamFromNothing(solutionKey: string = START_FROM_NOTHING.key, want: string = BRIEF, northStar = true) {
  const made = await ctx.services.solutions.instantiate(companyId, solutionKey, { name: "Built From A Brief", variables: {}, want, harness: { kind: "fake", model: null } }, { kind: "user", id: ctx.operator.id });
  await settleSetup(ctx, companyId, made.businessFunctionId);
  if (northStar) await confirmNorthStar(ctx, companyId, made.businessFunctionId);
  const [team] = await ctx.db.select({ leadAgentId: teams.leadAgentId }).from(teams).where(eq(teams.id, made.teamId));
  const lead = team!.leadAgentId!;
  const [planTask] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, PLAN_TASK_TITLE), eq(tasks.businessFunctionId, made.businessFunctionId)));
  const generated = generateAgentKey();
  await ctx.db.insert(agentApiKeys).values({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f71", companyId, agentId: lead, name: "run", purpose: "run", keyPrefix: generated.prefix, keyHash: generated.hash, claims: ["*"] });
  const run = await startRun(ctx, companyId, lead, planTask!.id);
  const auth = boundAgent(generated.token, run.id);
  const writePlan = async (body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/plan", { businessFunctionId: made.businessFunctionId, baseRevisionId: (await plan()).document?.currentRevision?.id ?? null, ...body }, auth);
  const requestApproval = () => ctx.request("POST", "/api/v1/agents/me/plan/approval", { businessFunctionId: made.businessFunctionId }, auth);
  const hire = (body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/hires", body, auth);
  const plan = async () => (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${made.businessFunctionId}/plan`)).json();
  const pipelineId = (await ctx.db.select({ pipelineId: businessFunctions.pipelineId }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId)))[0]!.pipelineId!;
  const writeDocument = async (key: string, title: string, body: string) => ctx.request("POST", "/api/v1/agents/me/documents", { baseRevisionId: (await plan()).document?.currentRevision?.id ?? null, ownerKind: "pipeline", ownerId: pipelineId, key, title, body, summary: "Written." }, auth);
  return { made, lead, planTask: planTask!, auth, writePlan, requestApproval, hire, plan, writeDocument };
}

const by = () => ({ kind: "user" as const, id: ctx.operator.id });

describe("one plan decision across tasks", () => {
  async function setup(key = START_FROM_NOTHING.key) {
    const team = await aTeamFromNothing(key);
    const businessFunctionId = team.made.businessFunctionId;
    const other = await createTask(ctx, companyId, { title: "Track competitor activity", assignee: { kind: "agent", id: team.lead } });
    const run = await startRun(ctx, companyId, team.lead, other.id);
    const auth = boundAgent(team.auth.authorization!.replace("Bearer ", ""), run.id);
    const ask = () => ctx.request("POST", "/api/v1/agents/me/plan/approval", { businessFunctionId }, auth);
    const inbox = `/api/v1/companies/${companyId}/mailbox/conversations`;
    const get = async (path: string) => (await ctx.request("GET", path)).json();
    const thread = async (id: string) => inbox + "/" + (await get(inbox)).aliases["question:" + id];
    const accept = (id: string, shownAttemptId: string) => ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${id}/accept`, { shownAttemptId });
    await team.writePlan({ body: aPlan("First"), reason: "First version." });
    return { ...team, other, ask, get, thread, accept };
  }

  it.each([START_FROM_NOTHING.key, WATCH_COMPETITORS.key])("presents %s plan terms without a second authoring run", async key => {
    const team = await setup(key);
    const first = await (await team.requestApproval()).json();
    const path = await team.thread(first.id);
    const detail = await team.get(path);
    expect(detail.messages[0].document.body).toBe(aPlan("First"));
    expect(detail.sender.kind).toBe("system");
    expect(detail.viaOwner).toBe(true);
    expect(detail.messages[0].body).toContain("Can I get started on this plan?");
    expect(detail.messages[0].body).not.toContain("No new hires");
    expect(detail.messages[0].body).not.toContain("The rule says");
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.companyId, companyId));
    expect(wakes.filter(wake => wake.payload?.legacyRequests)).toHaveLength(0);
    expect((await team.accept(first.id, detail.currentAttemptId)).status).toBe(200);
    const closed = await team.get(path);
    expect(closed.viaOwner).toBeUndefined();
    expect(closed.messages[0].viaOwner).toBe(true);
    expect(closed.messages[0].acceptedSubject).toMatchObject({ kind: "plan", body: aPlan("First"), revisionNumber: 1 });
    expect(closed.currentAttemptId).toBeNull();
    expect(closed.messages.at(-1).viaOwner).toBeUndefined();
    expect(closed.messages.at(-1).body).toBe("Plan approved (revision 1).");
  });

  it("serializes two initial asks from different tasks for one function", async () => {
    const team = await setup("watch-competitors");
    const [a, b] = await Promise.all([team.requestApproval(), team.ask()]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect((await a.json()).id).toBe((await b.json()).id);
  });

  it("replaces the visible attempt once, rejects the old click and delivers one decision", async () => {
    const team = await setup();
    const first = await (await team.requestApproval()).json();
    const path = await team.thread(first.id);
    const before = await team.get(path);
    expect(before.currentAttemptId).toBeTruthy();
    await team.writePlan({ body: aPlan("Track daily posts"), reason: "Added daily monitoring.", hires: [{ role: "researcher", name: "Competitor watcher" }] });
    const second = await (await team.ask()).json();
    expect(second.id).toBe(first.id);
    const after = await team.get(path);
    expect(after.currentAttemptId).not.toBe(before.currentAttemptId);
    expect(after.messages.at(-1).body).toContain("Competitor watcher");
    expect(after.messages.at(-1).document.body).toBe(aPlan("Track daily posts"));
    expect(after.messages[0].document).toBeUndefined();
    expect((await team.accept(first.id, before.currentAttemptId)).status).toBe(409);
    expect((await team.plan()).acceptedAt).toBeNull();
    expect((await team.accept(first.id, after.currentAttemptId)).status).toBe(200);
    expect((await team.plan()).acceptedRevisionNumber).toBe(2);
    expect((await team.get(path)).needsAction).toBe(false);
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.companyId, companyId));
    expect(wakes.filter(w => w.payload.interactionId === first.id)).toHaveLength(1);
  });

  it("rejects a plan changed outside the approval flow until the lead refreshes it", async () => {
    const team = await setup();
    const first = await (await team.requestApproval()).json();
    const path = await team.thread(first.id);
    const before = await team.get(path);
    const { document } = await team.plan();
    await ctx.services.documents.revise(companyId, document.id, { body: aPlan("Revised"), summary: "Added scope." }, by());
    expect((await team.accept(first.id, before.currentAttemptId)).status).toBe(409);
    expect((await team.plan()).acceptedAt).toBeNull();
    expect((await (await team.ask()).json()).id).toBe(first.id);
    const current = await team.get(path);
    expect(current.currentAttemptId).not.toBe(before.currentAttemptId);
    const approve = () => ctx.request("POST", path + "/act", { attemptId: current.currentAttemptId, deliveryKey: newId(),
      action: "approve", input: { shownDocument: current.messages.at(-1).document.decisionVersion } });
    const results = await Promise.all([approve(), approve()]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await team.plan()).acceptedRevisionNumber).toBe(2);
  });

  it("retires a legacy sibling on acceptance without withdrawing unrelated approvals", async () => {
    const team = await setup();
    const first = await (await team.requestApproval()).json();
    const open = (payload: typeof first.payload) => ctx.db.transaction(tx => seedApproval(ctx, tx, companyId, team.other.id, payload, { kind: "agent", id: team.lead }));
    const duplicate = await open(first.payload);
    const unrelated = await open({ title: "Review sources" });
    const path = await team.thread(duplicate.id);
    const attempt = (await team.get(path)).currentAttemptId;
    const current = await team.get(await team.thread(first.id));
    expect((await team.accept(first.id, current.currentAttemptId)).status).toBe(200);
    expect((await team.get(path)).needsAction).toBe(false);
    expect((await team.accept(duplicate.id, attempt)).status).toBe(409);
    const rows = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId));
    expect(rows.find(r => r.id === duplicate.id)?.status).toBe("withdrawn");
    expect(rows.find(r => r.id === unrelated.id)?.status).toBe("pending");
    expect((await team.plan()).request).toMatchObject({ id: first.id, status: "accepted" });
  });
});

describe("plan documents are independent of North Star review", () => {
  const propose = (team: Awaited<ReturnType<typeof aTeamFromNothing>>, statement = "Sellers win more deals against the three rivals.") =>
    ctx.request("POST", "/api/v1/agents/me/north-star/changes", { businessFunctionId: team.made.businessFunctionId, statement, body: "For sellers on a call.", measureKeys: ["cards-read"], reason: "The boss asked for battlecards that sellers use." }, team.auth);
  const refusal = async (res: Response) => {
    expect(res.status, await res.clone().text()).toBe(409);
    const { error } = (await res.json()) as { error: { message: string; details: { code: string } } };
    expect(error.details.code).toBe("north_star_not_confirmed");
    return error.message;
  };
  /** A team with no north star, a measure the lead can name, and the rule that asks the boss before the north star changes. */
  const aTeamWithNoNorthStar = async () => {
    const team = await aTeamFromNothing(START_FROM_NOTHING.key, BRIEF, false);
    await ctx.services.facts.define(companyId, team.made.businessFunctionId, MeasureDefine.parse({ key: "cards-read", name: "Cards read", source: "agent", from: "An agent of the team" }));
    expect(await ctx.db.select().from(rules).where(and(eq(rules.businessFunctionId, team.made.businessFunctionId), eq(rules.act, "change_north_star"), eq(rules.status, "active")))).toHaveLength(1);
    return team;
  };
  const proposals = async () => (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((row) => (row.payload as { effect?: { kind: string } }).effect?.kind === "change_north_star");

  it("saves through both doors and keeps the configured approval gate", async () => {
    const team = await aTeamWithNoNorthStar();
    expect((await team.writePlan({ body: aPlan(), reason: "Fitted to the brief." })).status).toBe(200);
    expect(await refusal(await team.requestApproval())).toBe(NORTH_STAR_FIRST);
    // Both paths update the same versioned document.
    const viaDocument = await team.writeDocument("plan", "Plan", aPlan());
    expect(viaDocument.status).toBe(200);
    expect((await team.plan()).document).toBeTruthy();
  });

  it("says the proposal waits on the boss while it is pending, and takes the plan after the boss approves", async () => {
    const team = await aTeamWithNoNorthStar();
    expect((await propose(team)).status).toBe(202);
    expect((await team.writePlan({ body: aPlan(), reason: "Fitted to the brief." })).status).toBe(200);
    expect(await refusal(await team.requestApproval())).toBe(NORTH_STAR_WAITS);
    const [proposal] = await proposals();
    await ctx.services.interactions.accept(companyId, proposal!.id, {}, by());
    expect((await team.writePlan({ body: aPlan(), reason: "Fitted to the brief." })).status).toBe(200);
    expect((await team.requestApproval()).status).toBe(201);
  });

  it("says the boss sent the proposal back, until the lead proposes again", async () => {
    const team = await aTeamWithNoNorthStar();
    expect((await propose(team)).status).toBe(202);
    const [proposal] = await proposals();
    await ctx.services.interactions.requestChange(companyId, proposal!.id, { note: "Name the three rivals." }, by());
    expect((await team.writePlan({ body: aPlan(), reason: "Fitted to the brief." })).status).toBe(200);
    expect(await refusal(await team.requestApproval())).toBe(NORTH_STAR_SENT_BACK);
    expect((await propose(team, "Sellers win more deals against Mem0, Zep and Letta.")).status).toBe(202);
    expect((await team.writePlan({ body: aPlan(), reason: "Fitted to the brief." })).status).toBe(200);
  });

  it("takes the plan when the boss set the north star on the settings form", async () => {
    const team = await aTeamWithNoNorthStar();
    const set = await ctx.request("PUT", `/api/v1/companies/${companyId}/business-functions/${team.made.businessFunctionId}/north-star`, { statement: "Sellers win more deals.", measureKeys: ["cards-read"] });
    expect(set.status, await set.clone().text()).toBe(200);
    expect((await team.writePlan({ body: aPlan(), reason: "Fitted to the brief." })).status).toBe(200);
  });

  it("allows revising an accepted plan after its north star ends", async () => {
    const team = await aTeamFromNothing();
    expect((await team.writePlan({ body: aPlan(), reason: "Fitted to the brief." })).status).toBe(200);
    await ctx.services.interactions.accept(companyId, (await (await team.requestApproval()).json()).id, {}, by());
    await ctx.db.update(northStars).set({ status: "ended" }).where(eq(northStars.businessFunctionId, team.made.businessFunctionId));
    expect((await team.writePlan({ body: aPlan("Changed."), reason: "The boss asked." })).status).toBe(200);
  });
});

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
    expect(rows.map((row) => row.key).sort()).toEqual(["answers"]);
  });

  it("gives a catalog team no plan document until the lead writes the plan", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {}, harness: { kind: "fake", model: null } }, by());
    expect((await ctx.services.documents.list(companyId, "pipeline", made.pipelineId)).map((doc) => doc.key)).not.toContain("plan");
    expect((await ctx.services.plans.get(companyId, made.businessFunctionId)).document).toBeNull();
  });

  it("takes the lead's plan with a reason, as revision 1", async () => {
    const { writePlan, plan } = await aTeamFromNothing();
    const res = await writePlan({ body: aPlan(), reason: "The boss asked for three cards." });
    expect(res.status).toBe(200);
    const body = await plan();
    expect(body.document.key).toBe("plan");
    expect(body.document.currentRevision).toMatchObject({ revisionNumber: 1, summary: "The boss asked for three cards.", body: aPlan() });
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

  it("lets the boss restore an earlier revision, and the restore records its reason", async () => {
    const { writePlan, plan } = await aTeamFromNothing();
    await writePlan({ body: aPlan("one"), reason: "First version." });
    await writePlan({ body: aPlan("two"), reason: "The numbers changed." });
    const { document } = await plan();
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/documents/${document.id}/revisions/1/restore`);
    expect(res.status).toBe(200);
    const after = (await plan()).document.currentRevision;
    expect(after).toMatchObject({ revisionNumber: 3, body: aPlan("one"), summary: "Restored revision 1." });
  });
});

describe("the lead writes the plan first", () => {
  it("the prompt of the first run of the lead gives the id of the function in the sections of the function and of the plan", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, START_FROM_NOTHING.key, { name: "Built From A Brief", variables: {}, want: BRIEF, harness: { kind: "fake", model: null } }, { kind: "user", id: ctx.operator.id });
    await settleSetup(ctx, companyId, made.businessFunctionId);
    const [planTask] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, PLAN_TASK_TITLE), eq(tasks.businessFunctionId, made.businessFunctionId)));
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const prompt = ctx.fakeAdapter.calls.find((call) => call.env.FLYWHEEL_TASK_ID === planTask!.id)!.prompt;
    expect(sectionNamed(prompt, "## Your business function")).toContain(`businessFunctionId ${made.businessFunctionId}.`);
    expect(sectionNamed(prompt, "## Plan")).toContain(`businessFunctionId ${made.businessFunctionId}.`);
  });

  it.each([START_FROM_NOTHING.key, WATCH_COMPETITORS.key])("gives the %s lead the current scope guidance before proposing a goal", async key => {
    const { lead } = await aTeamFromNothing(key, BRIEF, false);
    const { file } = await ctx.services.skills.readForAgent(companyId, lead, "writing-the-north-star");
    expect(file.body).toContain("Leave guesses in your research.");
    expect(file.body).not.toContain("as your guess");
  });

  it("gives the lead one task to write the plan: the facts of the function, then the skill of the research and the skill of the plan", async () => {
    const { lead, planTask } = await aTeamFromNothing();
    expect(planTask).toMatchObject({ assigneeKind: "agent", assigneeId: lead, status: "todo" });
    expectFactLines(planTask.description, "writing-the-first-plan");
    expect(planTask.description.split("\n").slice(-3)).toEqual(["- Skill: researching-before-the-plan", "- Skill: writing-the-north-star", "- Skill: writing-the-first-plan"]);
    expect((await ctx.services.skills.forAgent(companyId, lead)).map((skill) => skill.slug)).toEqual(expect.arrayContaining(["researching-before-the-plan", "writing-the-north-star", "writing-the-first-plan"]));
    // The task starts with what the boss told the team. The prompt of the lead gives the id of the function, so the task does not.
    expect(planTask.description.split("\n")[0]).toBe('- Answers document: "What the boss told the team"');
    expect(planTask.description).not.toContain("businessFunctionId");
    expect(planTask.description).toContain('- Answers document: "What the boss told the team"');
    expect(planTask.description).toContain(BRIEF);
    expect((await ctx.services.tasks.get(companyId, planTask.id)).fromSolution).toMatchObject({ brief: BRIEF });
    expect(planTask.description).not.toMatch(/First look|Strategy document|Deliveries/);
    expect(planTask.description).not.toMatch(/write_plan|request_plan_approval|propose_rule|hire_agent|record_reading|request_access|suggest_connection/);
  });

  it("lists the skill that says what is normal in the work before the skill of the research, and gives no first look and no strategy document", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "automate-seo-strategy", { name: "", variables: {}, answers: { "your-site": "https://example.com" }, harness: { kind: "fake", model: null } }, by());
    await settleSetup(ctx, companyId, made.businessFunctionId);
    const [planTask] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, PLAN_TASK_TITLE), eq(tasks.businessFunctionId, made.businessFunctionId)));
    const lines = planTask!.description.split("\n");
    expectFactLines(planTask!.description, "writing-the-first-plan");
    expect(lines.slice(-4)).toEqual(["- Skill: what-is-normal-in-search-traffic", "- Skill: researching-before-the-plan", "- Skill: writing-the-north-star", "- Skill: writing-the-first-plan"]);
    expect(planTask!.description).not.toMatch(/First look|Strategy document/);
    expect(planTask!.description).toContain("https://example.com");
  });

  it("lists each delivery of the entry with its kinds", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {}, harness: { kind: "fake", model: null } }, by());
    await settleSetup(ctx, companyId, made.businessFunctionId);
    const [planTask] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, PLAN_TASK_TITLE), eq(tasks.businessFunctionId, made.businessFunctionId)));
    const lines = planTask!.description.split("\n");
    expect(lines).toContain("- Deliveries:");
    expect(lines).toContain("  - Where sellers read (kind team-chat): Publish the card where the people who sell will see it.");
    expect(planTask!.description).not.toMatch(/handed over|list_connections/);
    // Watch competitors suggests no number for the north star.
    expect(planTask!.description).not.toContain("Numbers the entry suggests");
  });

  it("lists the numbers the entry suggests for the north star, each with what counts", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "", variables: {}, harness: { kind: "fake", model: null } }, by());
    await settleSetup(ctx, companyId, made.businessFunctionId);
    // The install sets no north star. The plan task opens when the boss confirms one at the end of the discovery.
    expect(await ctx.services.northStars.get(companyId, made.businessFunctionId)).toBeNull();
    await confirmNorthStar(ctx, companyId, made.businessFunctionId);
    const [planTask] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, PLAN_TASK_TITLE), eq(tasks.businessFunctionId, made.businessFunctionId)));
    const lines = planTask!.description.split("\n");
    expect(lines).toContain("- Numbers the entry suggests for the north star:");
    expect(lines).toContain("  - video-views: The lifetime views of one published video as shown in Studio.");
  });

  it("lists the routines the entry suggests and did not create, each with its role and what it is for", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "", variables: {}, harness: { kind: "fake", model: null } }, by());
    await settleSetup(ctx, companyId, made.businessFunctionId);
    await confirmNorthStar(ctx, companyId, made.businessFunctionId);
    const [planTask] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, PLAN_TASK_TITLE), eq(tasks.businessFunctionId, made.businessFunctionId)));
    const lines = planTask!.description.split("\n");
    expect(lines).toContain("- Routines the entry suggests and did not create:");
    expect(lines.filter((line) => /^ {2}- (Report to the boss|Topic backlog|Channel scouting|Comment replies) \((Producer|Researcher|Publisher)\): /.test(line))).toHaveLength(4);
    const existing = (await ctx.services.routines.list(companyId)).map((routine) => routine.name);
    for (const name of ["Report to the boss", "Topic backlog", "Channel scouting", "Comment replies"]) expect(existing).not.toContain(name);
  });

  it("lists no suggested routines for an entry that suggests none", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {}, harness: { kind: "fake", model: null } }, by());
    await settleSetup(ctx, companyId, made.businessFunctionId);
    const [planTask] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, PLAN_TASK_TITLE), eq(tasks.businessFunctionId, made.businessFunctionId)));
    expect(planTask!.description).not.toContain("Routines the entry suggests");
  });
});

describe("accepting the plan opens the work", () => {
  it("refuses a hire before the boss accepts the plan", async () => {
    const { hire } = await aTeamFromNothing();
    const res = await hire({ role: "researcher", rationale: "Research in parallel." });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatchObject({ code: "plan_not_accepted", message: "A rule holds every hire until the plan is accepted. The rule says: Ask me before the team's plan is accepted. Write the plan with write_plan, then ask for approval with request_plan_approval." });
  });

  it("asks the boss to approve the plan on the plan task, with the plan revision as the subject", async () => {
    const { writePlan, requestApproval, planTask, plan } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version." });
    const res = await requestApproval();
    expect(res.status).toBe(201);
    const request = await res.json();
    expect(request).toMatchObject({ taskId: planTask.id, kind: "approve", status: "pending" });
    expect(request.payload.subject).toMatchObject({ kind: "plan", revisionNumber: 1, body: aPlan(), previousBody: null });
    expect(request.payload.effect).toMatchObject({ kind: "accept_plan" });
    expect((await plan()).request).toMatchObject({ id: request.id, status: "pending" });
  });

  it("puts the confirmed north star and the hires the lead gave on the card, with the name of each role of the entry", async () => {
    const { made, writePlan, requestApproval, plan } = await aTeamFromNothing("watch-competitors");
    const written = await writePlan({ body: aPlan(), reason: "First version.", hires: [{ role: "writer" }, { role: "researcher", name: "Claim checker" }] });
    expect(written.status, await written.clone().text()).toBe(200);
    const star = await ctx.services.northStars.get(companyId, made.businessFunctionId);
    const { subject } = (await (await requestApproval()).json()).payload;
    expect(subject.hires).toEqual([{ role: "writer", name: "Writer" }, { role: "researcher", name: "Claim checker" }]);
    expect(subject.northStar.statement).toBe(star!.statement);
    expect(subject.northStar.measures.map((measure: { key: string }) => measure.key)).toEqual(star!.measureKeys);
    // A write with no list keeps the list. The open card shows the new revision with the same hires.
    await writePlan({ body: aPlan("again"), reason: "The boss asked for a shorter plan." });
    expect((await plan()).request.payload.subject).toMatchObject({ revisionNumber: 2, hires: [{ role: "writer", name: "Writer" }, { role: "researcher", name: "Claim checker" }] });
    // An empty list says that the lead hires nobody.
    await writePlan({ body: aPlan("alone"), reason: "The lead does the work alone.", hires: [] });
    expect((await plan()).request.payload.subject.hires).toEqual([]);
  });

  it("puts no hire on the card when the lead gave no list, whatever the text of the plan says", async () => {
    const { writePlan, requestApproval } = await aTeamFromNothing();
    await writePlan({ body: OTHER_PLAN, reason: "First version." });
    expect((await (await requestApproval()).json()).payload.subject.hires).toEqual([]);
  });

  it("refuses a hire whose role neither the entry nor hire_agent has, the lead's own role, and a kind of agent with no name", async () => {
    const { writePlan, plan } = await aTeamFromNothing("watch-competitors");
    const message = async (hires: unknown[]) => {
      const res = await writePlan({ body: aPlan(), reason: "First version.", hires });
      expect(res.status).toBe(400);
      return (await res.json()).error.message;
    };
    expect(await message([{ role: "verifier" }])).toBe("No role called verifier. Give a role of your team's catalog entry (watcher, writer) or a kind of agent that hire_agent takes (ceo, cto, cmo, cfo, security, engineer, designer, pm, qa, devops, researcher, general).");
    expect(await message([{ role: "analyst" }])).toBe("You are the lead, and you are hired already. Leave your own role out of hires.");
    expect(await message([{ role: "researcher" }])).toBe("Give a name for the researcher you hire. Only a role of your team's catalog entry has a name already.");
    // A refused list writes no revision.
    expect((await plan()).document).toBeNull();
  });

  it("names only the kinds of agent to a team from nothing, whose entry has no role to hire", async () => {
    const { writePlan } = await aTeamFromNothing();
    const res = await writePlan({ body: aPlan(), reason: "First version.", hires: [{ role: "fact-checker", name: "Fact checker" }] });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("No role called fact-checker. Give a kind of agent that hire_agent takes (ceo, cto, cmo, cfo, security, engineer, designer, pm, qa, devops, researcher, general).");
  });

  it("asks for the plan of the SEO entry with its content strategy unwritten, and puts no strategy on the card", async () => {
    const { writePlan, requestApproval } = await aTeamFromNothing("automate-seo-strategy", "https://example.com");
    await writePlan({ body: aPlan(), reason: "First version." });
    const res = await requestApproval();
    expect(res.status).toBe(201);
    expect((await res.json()).payload.subject).not.toHaveProperty("strategy");
  });


  it("refuses to ask for approval of an empty plan", async () => {
    const { requestApproval } = await aTeamFromNothing();
    // The install writes no plan.
    const empty = await requestApproval();
    expect(empty.status).toBe(400);
    expect((await empty.json()).error.message).toBe("Write the plan before you ask.");
  });

  it("asks for approval of a plan with any headings", async () => {
    const { requestApproval, writePlan } = await aTeamFromNothing();
    await writePlan({ body: OTHER_PLAN, reason: "First version." });
    const res = await requestApproval();
    expect(res.status, await res.clone().text()).toBe(201);
    expect((await res.json()).payload.subject).toMatchObject({ kind: "plan", revisionNumber: 1, body: OTHER_PLAN });
  });

  it("returns the plan to the lead with the boss's note when they ask for a change, and the next ask reopens the same request", async () => {
    const { writePlan, requestApproval, lead, planTask, made, auth } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version." });
    const request = await (await requestApproval()).json();
    await ctx.services.interactions.requestChange(companyId, request.id, { note: "Add an independent check of each claim." }, by());
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, lead), eq(agentWakeupRequests.taskId, planTask.id)));
    const sentBack = wakes.map((wake) => (wake.payload as { sentBack?: { note?: string; again?: string } }).sentBack).find(Boolean);
    expect(sentBack).toMatchObject({ note: "Add an independent check of each claim.", again: "request_plan_approval" });

    await writePlan({ body: aPlan("with a checker"), reason: "The boss asked for a check." });
    // The run that wrote the first version started before the note, so its ask leaves the request with the lead (MYORGA-646).
    expect(await (await requestApproval()).json()).toMatchObject({ id: request.id, status: "change_requested" });
    // The wake starts a new run, which read the note. Its ask is the change made.
    const later = await startRun(ctx, companyId, lead, planTask.id, "commented");
    const again = await (await ctx.request("POST", "/api/v1/agents/me/plan/approval", { businessFunctionId: made.businessFunctionId }, boundAgent(auth.authorization!.replace("Bearer ", ""), later.id))).json();
    expect(again.id).toBe(request.id);
    expect(again).toMatchObject({ status: "pending" });
    expect(again.payload.subject).toMatchObject({ revisionNumber: 2, body: aPlan("with a checker") });
  });

  /**
   * Run of 2026-11-30: the lead wrote the plan 2 times before it asked, and the first card that the boss saw said
   * "revision 2", "Changes since revision 1" and "Why it changed".
   */
  it("compares the plan on the card with the revision that the boss last decided on, and with nothing before the first decision", async () => {
    const { writePlan, requestApproval, lead, planTask, made, auth, plan } = await aTeamFromNothing();
    const subject = async () => (await plan()).request.payload.subject;
    await writePlan({ body: aPlan("one"), reason: "First version." });
    await writePlan({ body: aPlan("two"), reason: "A line is worded again." });
    const request = await (await requestApproval()).json();
    // The boss saw no revision before this one.
    expect(request.payload.subject).toMatchObject({ revisionNumber: 2, body: aPlan("two"), previousBody: null, previousRevisionNumber: null });
    expect(request.payload.detail).toMatch(/^Nobody is hired before you accept it/);
    // The lead writes again while the card waits. The boss decided on nothing yet.
    await writePlan({ body: aPlan("three"), reason: "Another line is worded again." });
    expect(await subject()).toMatchObject({ revisionNumber: 3, previousBody: null, previousRevisionNumber: null });

    await ctx.services.interactions.requestChange(companyId, request.id, { note: "Add an independent check of each claim." }, by());
    await writePlan({ body: aPlan("four"), reason: "The boss asked for a check." });
    await writePlan({ body: aPlan("five"), reason: "A line is worded again." });
    const later = await startRun(ctx, companyId, lead, planTask.id, "commented");
    const ask = () => ctx.request("POST", "/api/v1/agents/me/plan/approval", { businessFunctionId: made.businessFunctionId }, boundAgent(auth.authorization!.replace("Bearer ", ""), later.id));
    // The boss asked for a change to revision 3, so the card compares revision 5 with revision 3.
    const sentAgain = (await (await ask()).json()).payload;
    expect(sentAgain.subject).toMatchObject({ revisionNumber: 5, body: aPlan("five"), previousBody: aPlan("three"), previousRevisionNumber: 3 });
    expect(sentAgain.detail).toMatch(/^Revision 5\. Nobody is hired before you accept it/);
    // A write and a second ask while the card waits keep the revision that the boss decided on.
    await writePlan({ body: aPlan("six"), reason: "A third line is worded again." });
    expect(await subject()).toMatchObject({ revisionNumber: 6, previousBody: aPlan("three"), previousRevisionNumber: 3 });
    expect((await (await ask()).json()).payload.subject).toMatchObject({ revisionNumber: 6, previousBody: aPlan("three"), previousRevisionNumber: 3 });
  });

  it("keeps what the card compares with when the lead asks again and wrote no new revision after the boss asked for a change", async () => {
    const { writePlan, requestApproval, lead, planTask, made, auth } = await aTeamFromNothing();
    await writePlan({ body: aPlan("one"), reason: "First version." });
    const request = await (await requestApproval()).json();
    await ctx.services.interactions.requestChange(companyId, request.id, { note: "Say why." }, by());
    const later = await startRun(ctx, companyId, lead, planTask.id, "commented");
    const again = await (await ctx.request("POST", "/api/v1/agents/me/plan/approval", { businessFunctionId: made.businessFunctionId }, boundAgent(auth.authorization!.replace("Bearer ", ""), later.id))).json();
    expect(again.payload.subject).toMatchObject({ revisionNumber: 1, previousBody: null, previousRevisionNumber: null });
  });

  /** The lead's key bound to a supervision run, which has no task. */
  async function fromARunWithNoTask(team: Awaited<ReturnType<typeof aTeamFromNothing>>) {
    const run = await startRun(ctx, companyId, team.lead, null, "supervision");
    const auth = boundAgent(team.auth.authorization!.replace("Bearer ", ""), run.id);
    return async (body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/plan", { businessFunctionId: team.made.businessFunctionId, baseRevisionId: (await team.plan()).document?.currentRevision?.id ?? null, ...body }, auth);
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

  it("accepts the revision the boss saw, which is the current one after a refresh", async () => {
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
    const res = await ctx.request("POST", "/api/v1/agents/me/documents", { baseRevisionId: (await team.plan()).document.currentRevision.id, ownerKind: "pipeline", ownerId: team.made.pipelineId, key: "plan", title: "Plan", body: aPlan("two"), summary: "The numbers changed." }, team.auth);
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
    expect((await team.plan()).request.title).toBe("Review the plan for Search Growth");
  });

  it("accepts the plan on a yes, and wakes the lead to open the work", async () => {
    const { writePlan, requestApproval, lead, planTask, plan } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version." });
    const request = await (await requestApproval()).json();
    const before = (await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, lead))).length;
    await ctx.services.interactions.accept(companyId, request.id, {}, by());
    const after = await plan();
    expect(after.acceptedAt).not.toBeNull();
    expect(after.acceptedRevisionNumber).toBe(1);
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
    expect(after.document.currentRevision).toMatchObject({ revisionNumber: 2, summary: "Views per video fell for two weeks." });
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
describe("the rules decide whether the boss accepts the plan", () => {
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
    expect(PLAN_ACCEPTED_NOW).toBe("No rule holds the plan, so the plan is accepted.");
    const activity = await ctx.db.select().from(taskActivity).where(and(eq(taskActivity.taskId, planTask.id), eq(taskActivity.kind, "approval_decided")));
    expect(activity).toHaveLength(1);
    expect(activity[0]!.data).toMatchObject({ status: "accepted", note: "The plan was accepted. No rule holds it." });
    const after = await plan();
    expect(after.acceptedAt).not.toBeNull();
    expect(after.acceptedRevisionNumber).toBe(1);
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
    expect(await res.json()).toEqual({ accepted: true, revisionNumber: 2, message: PLAN_ACCEPTED_NOW });
  });

  it("keeps the place of a function in the sample when a later function is accepted first", async () => {
    // Both functions start from nothing. An organization rule holds one plan in 2. Function A was made first.
    const install = (name: string) => ctx.services.solutions.instantiate(companyId, START_FROM_NOTHING.key, { name, variables: {}, want: "Sort the mail each morning.", harness: { kind: "fake", model: null } }, by());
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

  it("accepts the plan of the SEO entry at once, with its content strategy unwritten", async () => {
    const { made, writePlan, plan } = await aTeamFromNothing("automate-seo-strategy", "https://example.com");
    await removeTheGuardrail(made.businessFunctionId);
    await writePlan({ body: aPlan(), reason: "First version." });
    expect((await plan()).acceptedRevisionNumber).toBe(1);
  });

  it("lets the lead hire before any plan when no rule holds the plan", async () => {
    const { made, hire } = await aTeamFromNothing();
    await removeTheGuardrail(made.businessFunctionId);
    const res = await hire({ role: "researcher", rationale: "Research in parallel." });
    expect(res.status).toBe(201);
    expect((await res.json()).agent).toMatchObject({ status: "active" });
  });

  it("holds the plan for a rule the boss wrote for every team", async () => {
    const { made, writePlan, requestApproval, plan } = await aTeamFromNothing();
    await removeTheGuardrail(made.businessFunctionId);
    const rule = await ctx.services.rules.create(companyId, { businessFunctionId: null, text: "Ask me before a plan is accepted.", act: "accept_plan" }, by());
    await writePlan({ body: aPlan(), reason: "First version." });
    expect((await plan()).acceptedAt).toBeNull();
    const res = await requestApproval();
    expect(res.status).toBe(201);
    expect((await res.json()).payload.ruleId).toBe(rule.id);
  });

  it("accepts the plan the request names when the boss drops the rule that held it, and no person approved it", async () => {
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
    expect((await plan()).acceptedRevisionNumber).toBe(1);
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
    const made = await ctx.services.solutions.instantiate(companyId, START_FROM_NOTHING.key, { name: "", variables: {}, want: "Sort the mail each morning.", harness: { kind: "fake", model: null } }, by());
    expect(await names(made)).toEqual({ fn: "New team", team: "New team" });
  });

  it("names the function and the team from the plan when the boss accepts it", async () => {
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
    expect(request.title).toBe("Review the plan for Sales Battlecards");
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
    const first = await ctx.services.solutions.instantiate(companyId, START_FROM_NOTHING.key, { name: "", variables: {}, want: "Sort the mail each morning.", harness: { kind: "fake", model: null } }, by());
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    expect((await names(made)).team).toBe("New team 2");
    await writePlan({ body: aPlan(), reason: "First version.", name: "Research desk" });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    expect((await names(made)).team).toBe("Research desk");
    expect((await names(first)).team).toBe("New team");
  });

  it("keeps the name of a team that holds two functions", async () => {
    const other = await ctx.services.solutions.instantiate(companyId, START_FROM_NOTHING.key, { name: "", variables: {}, want: "Sort the mail each morning.", harness: { kind: "fake", model: null } }, by());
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
    const doc = await seedPlan(ctx, companyId, made.pipelineId);
    await ctx.db.transaction((tx) => ctx.services.plans.acceptWithin(tx, companyId, { kind: "accept_plan", businessFunctionId: made.businessFunctionId, documentId: doc.id, revisionId: doc.currentRevision.id }));
    expect(await names(made)).toEqual({ fn: "Research desk", team: "Sales team" });
  });

  it("keeps the address of a team the boss renamed", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    const [before] = await ctx.db.select({ slug: teams.slug }).from(teams).where(eq(teams.id, made.teamId));
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/teams/${made.teamId}`, { name: "Sales enablement" })).status).toBe(200);
    await writePlan({ body: aPlan(), reason: "First version.", name: "Seller battlecards" });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    const [after] = await ctx.db.select({ slug: teams.slug }).from(teams).where(eq(teams.id, made.teamId));
    expect(after!.slug).toBe(before!.slug);
  });

  /** Issue 1: the boss set the slug by hand. The plan names the team, and the team keeps the slug the boss chose. */
  it("keeps a slug the boss set, and still names the team from the plan", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/teams/${made.teamId}`, { slug: "battlecards" })).status).toBe(200);
    await writePlan({ body: aPlan(), reason: "First version.", name: "Sales Battlecards" });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    const [team] = await ctx.db.select({ name: teams.name, slug: teams.slug }).from(teams).where(eq(teams.id, made.teamId));
    expect(team).toEqual({ name: "Sales Battlecards", slug: "battlecards" });
  });

  /** Issue 1: the old address of a team the plan moved still opens it, and no other team can take it. */
  it("keeps the old slug when the plan moves the team, and skips an old slug of another team", async () => {
    const other = await ctx.services.teams.create(companyId, { name: "Sales Battlecards", slug: "sales-battlecards-team", leadAgentId: null, agentIds: [] });
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/teams/${other.id}`, { slug: "sales-desk" })).status).toBe(200);
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    const before = (await ctx.services.teams.get(companyId, made.teamId)).slug;
    await writePlan({ body: aPlan(), reason: "First version.", name: "Sales Battlecards" });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    const after = await ctx.services.teams.get(companyId, made.teamId);
    expect(after.slug).toBe("sales-battlecards-team-2");
    expect(after.previousSlugs).toEqual([before]);
    expect(after.slugSetByHand).toBe(false);
  });

  it("takes the name of the newest revision that gives one", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version.", name: "Battlecards" });
    await writePlan({ body: aPlan("again"), reason: "The boss asked for a change." });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    expect(await names(made)).toEqual({ fn: "Battlecards", team: "Battlecards" });
  });

  it("keeps the name of a team the boss renamed", async () => {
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
  it("holds each deliverable of a team from nothing for the boss", async () => {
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
    expect((await lead.writePlan(await lead.fitted())).status).toBe(200);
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

  it("turns testing on when the boss accepts a plan that asks for it", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    expect((await writePlan({ body: aPlan(), reason: "First version.", tests: true })).status).toBe(200);
    const request = await (await requestApproval()).json();
    expect(request.payload.effect).toMatchObject({ kind: "accept_plan", tests: true });
    await ctx.services.interactions.accept(companyId, request.id, {}, by());
    expect(await hasArms(made.businessFunctionId)).toBe(true);
  });

  it("leaves testing off until the boss accepts", async () => {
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
    expect((await res.json()).error.message).toBe("Testing is set. Turn it on or off with change_testing. The rules decide whether the boss approves.");
    expect(await hasArms(made.businessFunctionId)).toBe(false);
  });

  it("refuses tests:false after acceptance when testing is on", async () => {
    const { made, writePlan, requestApproval } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version.", tests: true });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    const res = await writePlan({ body: aPlan("again"), reason: "Second version.", tests: false });
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe("Testing is set. Turn it on or off with change_testing. The rules decide whether the boss approves.");
    expect(await hasArms(made.businessFunctionId)).toBe(true);
  });

  it("allows a value equal to the current setting after acceptance", async () => {
    const { writePlan, requestApproval } = await aTeamFromNothing();
    await writePlan({ body: aPlan(), reason: "First version.", tests: true });
    await ctx.services.interactions.accept(companyId, (await (await requestApproval()).json()).id, {}, by());
    expect((await writePlan({ body: aPlan("again"), reason: "Second version.", tests: true })).status).toBe(200);
  });

  it("takes the lead's choice for a function that started from a catalog entry", async () => {
    const { made, writePlan } = await aTeamFromNothing();
    await ctx.db.update(businessFunctions).set({ solutionKey: WATCH_COMPETITORS.key }).where(eq(businessFunctions.id, made.businessFunctionId));
    expect((await writePlan({ body: aPlan(), reason: "First version.", tests: true })).status).toBe(200);
    const [row] = await ctx.db.select({ testsAsked: businessFunctions.testsAsked }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    expect(row!.testsAsked).toBe(true);
  });

  it("keeps the boss's switch over the lead's choice at acceptance", async () => {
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

it("pins the declared owner handoff with the accepted plan revision", async () => {
  const team = await aTeamFromNothing("publish-long-form-content", "Write a guide for our buyers.");
  await team.writePlan({ body: aPlan(), reason: "The owner takes the completed copy." });
  const request = await team.requestApproval();
  await ctx.services.interactions.accept(companyId, (await request.json()).id, {}, by());
  const [fn] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, team.made.businessFunctionId));
  const stages = await ctx.request("GET", "/api/v1/agents/me/stages", undefined, team.auth);
  expect(stages.status).toBe(200);
  const rows = (await stages.json()).stages;
  expect(rows.filter((row: { ownerHandoffFor?: string[] }) => row.ownerHandoffFor)).toEqual([
    expect.objectContaining({ isLast: true, ownerHandoffFor: [expect.any(String)] }),
  ]);
  expect(fn?.planDeliveryScopes).toEqual([expect.objectContaining({
    operation: "manual_handoff", method: "manual", actor: "owner", planRevisionId: fn!.planAcceptedRevisionId,
  })]);
});

it.each([11, 16])("gives the author one chance to tighten a long first proposal without clipping it or blocking revisions (%i lines)", async (lines) => {
  const { writePlan, plan } = await aTeamFromNothing("publish-long-form-content", "Write a guide for our buyers.");
  const body = "We will check the source and send you the draft. ".repeat(lines).trim();
  const draft = await writePlan({ body, reason:"First proposal." });
  expect(draft.status).toBe(200);
  const advice = (await draft.json()).message;
  expect(advice).toContain(`${lines * 10} words`);
  expect(advice).toContain("unverified");
  expect(advice).toContain("schedule");
  expect(advice).toContain("what the reader receives");
  expect(advice).toContain("Keep mandatory risks");
  expect(advice).not.toContain("several changes");
  expect(advice).toContain("Can I get started on this plan?");
  expect(advice).toContain("You’ll share the work yourself");
  expect((await plan()).document.currentRevision.body).toEqual(body);
  const revision = await writePlan({ body: body + " Additional safety checks.", reason:"Required review." });
  expect((await revision.json()).message).toBeUndefined();
});
