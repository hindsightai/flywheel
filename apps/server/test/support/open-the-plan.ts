import { and, eq } from "drizzle-orm";
import { agentApiKeys, businessFunctions, functionPathSteps, newId, tasks } from "@hindsightai/db";
import { findSolution, MeasureDefine, teamRolesOf, type SolutionInstantiated } from "@hindsightai/shared";
import { generateAgentKey } from "../../src/auth/agent-keys";
import { PLAN_TASK_TITLE } from "../../src/services/setup";
import { boundAgent, finishRun, startRun } from "./fixtures";
import type { TestContext } from "./harness";
import { settleSetup } from "./setup-requests";

/**
 * The boss confirmed a north star for the function, which the server needs before it takes a plan. A function that
 * has one keeps it. Any other function gets one on its first measure, set by the boss.
 */
export async function confirmNorthStar(ctx: TestContext, companyId: string, businessFunctionId: string): Promise<void> {
  if (await ctx.services.northStars.get(companyId, businessFunctionId)) return;
  const declared = await ctx.services.facts.listMeasures(companyId, businessFunctionId);
  const measureKey = declared[0]?.key ?? (await ctx.services.facts.define(companyId, businessFunctionId, MeasureDefine.parse({ key: "work-delivered", name: "Work delivered", source: "agent", from: "An agent of the team" }))).key;
  await ctx.services.northStars.set(companyId, businessFunctionId, { statement: "The team delivers what the boss asked for.", body: null, measureKeys: [measureKey] }, { kind: "user", id: ctx.operator.id });
}

/**
 * The plan document of a function, written as its revision 1. An install writes none, so a test that needs a plan
 * before the lead writes one starts here. It is what a team installed before that change has.
 */
export async function seedPlan(ctx: TestContext, companyId: string, pipelineId: string, body = "# Plan\n\n## Strategy\n\nThe team does the work the boss asked for.\n") {
  return ctx.services.documents.create(companyId, { ownerKind: "pipeline", ownerId: pipelineId, key: "plan", title: "Plan", body, summary: "Started by the entry" }, { kind: "user", id: ctx.operator.id });
}

/**
 * Part 9, Task 9.4: the lead of an installed function, with a key and a run on its plan task. The boss confirmed its
 * north star.
 *
 * Functional teams, Task 9: the lead is the function's lead. In a team with two functions, it is not the team's lead.
 *
 * The person answers every setup request first, because the plan task is written when the last answer comes in.
 */
export async function leadOfInstall(ctx: TestContext, companyId: string, made: SolutionInstantiated, words = "Settled.") {
  await settleSetup(ctx, companyId, made.businessFunctionId, words);
  await confirmNorthStar(ctx, companyId, made.businessFunctionId);
  const [fn] = await ctx.db.select({ leadAgentId: businessFunctions.leadAgentId }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
  const lead = fn!.leadAgentId!;
  const [planTask] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, made.businessFunctionId), eq(tasks.title, PLAN_TASK_TITLE)));
  const generated = generateAgentKey();
  await ctx.db.insert(agentApiKeys).values({ id: newId(), companyId, agentId: lead, name: "run", purpose: "run", keyPrefix: generated.prefix, keyHash: generated.hash, claims: ["*"] });
  const run = await startRun(ctx, companyId, lead, planTask!.id);
  const auth = boundAgent(generated.token, run.id);
  const writePlan = async (body: string, reason = "Fitted to the person's answers.") => {
    const plan = (await ctx.services.documents.list(companyId, "pipeline", made.pipelineId!)).find(d => d.key === "plan");
    return ctx.request("POST", "/api/v1/agents/me/plan", { businessFunctionId: made.businessFunctionId, body, reason, baseRevisionId: plan?.currentRevisionId ?? null }, auth);
  };
  const requestApproval = () => ctx.request("POST", "/api/v1/agents/me/plan/approval", { businessFunctionId: made.businessFunctionId }, auth);
  const hire = (body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/hires", body, auth);
  // The install writes no plan. This is the plan the lead writes in these tests.
  const fitted = async () => "# Plan\n\n## Strategy\n\nThe team does the work the boss asked for and reads its numbers each week.\n\n## How the team operates\n\nEach work product goes to the home the person named.\n";
  return { lead, planTask: planTask!, runId: run.id, auth, writePlan, requestApproval, hire, fitted };
}

/**
 * The whole opening of a catalog team: setup answered, the lead's plan written, the person's yes, and one hire per
 * role instance, by role key. Returns the lead's helpers.
 */
export async function openThePlan(ctx: TestContext, companyId: string, made: SolutionInstantiated, solutionKey: string, words = "Settled.") {
  const lead = await leadOfInstall(ctx, companyId, made, words);
  const solution = findSolution(solutionKey)!;
  const written = await lead.writePlan(await lead.fitted());
  if (written.status !== 200) throw new Error(`write_plan answered ${written.status}: ${await written.text()}`);
  const asked = await lead.requestApproval();
  if (asked.status !== 201) throw new Error(`request_plan_approval answered ${asked.status}: ${await asked.text()}`);
  await ctx.services.interactions.accept(companyId, (await asked.json()).id, {}, { kind: "user", id: ctx.operator.id });
  for (const role of teamRolesOf(solution)) {
    if (role.lead) continue;
    for (let index = 0; index < role.count; index += 1) {
      const res = await lead.hire({ roleKey: role.key, rationale: role.why });
      if (res.status !== 201) throw new Error(`hire_agent ${role.key} answered ${res.status}: ${await res.text()}`);
    }
  }
  // The lead's run ends, so a scheduler in the test may start the lead again.
  await finishRun(ctx, lead.runId, { status: "completed" });
  return lead;
}

/**
 * The boss approved the pilot of the function: its pilot step is done. The routines of an entry with a pilot run only
 * after that. The getting-started tests walk the real end of a pilot; a test about a routine starts here.
 */
export async function pilotApproved(ctx: TestContext, companyId: string, businessFunctionId: string): Promise<void> {
  await ctx.db
    .insert(functionPathSteps)
    .values({ id: newId(), companyId, businessFunctionId, stepKey: "pilot", status: "done", doneAt: new Date() })
    .onConflictDoUpdate({ target: [functionPathSteps.businessFunctionId, functionPathSteps.stepKey], set: { status: "done", doneAt: new Date() } });
}
