import { and, eq } from "drizzle-orm";
import { agentApiKeys, businessFunctions, newId, tasks } from "@hindsight-os/db";
import { findSolution, MeasureDefine, suggestedTeamOf, type SolutionInstantiated } from "@hindsight-os/shared";
import { generateAgentKey } from "../../src/auth/agent-keys";
import { PLAN_TASK_TITLE } from "../../src/services/setup";
import { boundAgent, finishRun, startRun } from "./fixtures";
import type { TestContext } from "./harness";
import { settleSetup } from "./setup-requests";

/**
 * The boss confirmed a north star for the function, which the server needs before it takes a plan. An entry that
 * installs a north star has one already. Any other function gets one on its first measure, set by the boss.
 */
export async function confirmNorthStar(ctx: TestContext, companyId: string, businessFunctionId: string): Promise<void> {
  if (await ctx.services.northStars.get(companyId, businessFunctionId)) return;
  const declared = await ctx.services.facts.listMeasures(companyId, businessFunctionId);
  const measureKey = declared[0]?.key ?? (await ctx.services.facts.define(companyId, businessFunctionId, MeasureDefine.parse({ key: "work-delivered", name: "Work delivered", source: "agent", from: "An agent of the team" }))).key;
  await ctx.services.northStars.set(companyId, businessFunctionId, { statement: "The team delivers what the boss asked for.", body: null, measureKeys: [measureKey], doneValue: null }, { kind: "user", id: ctx.operator.id });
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
  const writePlan = (body: string, reason = "Fitted to the person's answers.") => ctx.request("POST", "/api/v1/agents/me/plan", { businessFunctionId: made.businessFunctionId, body, reason }, auth);
  const requestApproval = () => ctx.request("POST", "/api/v1/agents/me/plan/approval", { businessFunctionId: made.businessFunctionId }, auth);
  const hire = (body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/hires", body, auth);
  const draft = async () => {
    const plan = (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${made.businessFunctionId}/plan`)).json();
    return (await plan).document.currentRevision.body as string;
  };
  // The draft leaves where the work is delivered empty. The lead fills it before it asks the person.
  const fitted = async () => `${(await draft()).trimEnd()}\n\nEach work product goes to the home the person named.\n`;
  return { lead, planTask: planTask!, runId: run.id, auth, writePlan, requestApproval, hire, draft, fitted };
}

/**
 * The whole opening of a catalog team: setup answered, the draft written back as the lead's plan, the person's yes,
 * and one hire per suggested role instance, by role key. Returns the lead's helpers.
 */
export async function openThePlan(ctx: TestContext, companyId: string, made: SolutionInstantiated, solutionKey: string, words = "Settled.") {
  const lead = await leadOfInstall(ctx, companyId, made, words);
  const solution = findSolution(solutionKey)!;
  // An entry that names a strategy wants it written before the plan card.
  const strategy = solution.documents.find((doc) => doc.key === solution.plan?.strategy);
  if (strategy) {
    const [fn] = await ctx.db.select({ pipelineId: businessFunctions.pipelineId }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    const res = await ctx.request("POST", "/api/v1/agents/me/documents", { ownerKind: "pipeline", ownerId: fn!.pipelineId, key: strategy.key, title: strategy.title, body: `${strategy.template.trimEnd()}\n\nWritten from the research.\n`, summary: "Written." }, lead.auth);
    if (res.status !== 200) throw new Error(`the strategy answered ${res.status}: ${await res.text()}`);
  }
  const written = await lead.writePlan(await lead.fitted());
  if (written.status !== 200) throw new Error(`write_plan answered ${written.status}: ${await written.text()}`);
  const asked = await lead.requestApproval();
  if (asked.status !== 201) throw new Error(`request_plan_approval answered ${asked.status}: ${await asked.text()}`);
  await ctx.services.interactions.accept(companyId, (await asked.json()).id, {}, { kind: "user", id: ctx.operator.id });
  for (const member of suggestedTeamOf(solution)) {
    if (member.role.lead) continue;
    for (let index = 0; index < member.role.count; index += 1) {
      const res = await lead.hire({ roleKey: member.role.key, rationale: member.reason });
      if (res.status !== 201) throw new Error(`hire_agent ${member.role.key} answered ${res.status}: ${await res.text()}`);
    }
  }
  // The lead's run ends, so a scheduler in the test may start the lead again.
  await finishRun(ctx, lead.runId, { status: "completed" });
  return lead;
}
