import { and, eq, inArray } from "drizzle-orm";
import { taskInteractions, tasks } from "@hindsight-os/db";
import type { TestContext } from "./harness";

/**
 * The setup requests an install made, read back for a test.
 *
 * One row per setup task: the task, and the request on it. Pending only unless `all` is set.
 */
export async function setupRequestsOf(ctx: TestContext, companyId: string, businessFunctionId: string, all = false) {
  const owned = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, businessFunctionId)));
  if (owned.length === 0) return [];
  const rows = await ctx.db
    .select()
    .from(taskInteractions)
    .where(inArray(taskInteractions.taskId, owned.map((task) => task.id)));
  return rows
    .filter((row) => row.payload.setup === true && (all || row.status === "pending"))
    .map((row) => ({ request: row, task: owned.find((task) => task.id === row.taskId)! }));
}

/** A connect task's request: a confirmation whose button says the person connected the tool. */
export const isConnectRequest = (row: { kind: string; payload: Record<string, unknown> }) => row.kind === "confirmation" && row.payload.acceptLabel === "I connected it";

/** One answer to one setup request, through the service, as the person. A question takes the words as its answer. */
export async function answerSetupRequest(ctx: TestContext, companyId: string, row: { id: string; kind: string; payload?: Record<string, unknown> }, words = "Settled.") {
  const by = { kind: "user" as const, id: ctx.operator.id };
  // The north star question takes the words as the statement and its first measure.
  if (row.kind === "questions" && row.payload?.northStar === true) {
    const measureKey = (row.payload as { questions: { options: { id: string }[] }[] }).questions[0]!.options[0]!.id;
    return ctx.services.interactions.respond(companyId, row.id, { answers: [], northStar: { statement: words, measureKey, doneValue: null } }, by);
  }
  if (row.kind === "questions") return ctx.services.interactions.respond(companyId, row.id, { answers: [{ questionId: "answer", optionIds: [], otherText: words }] }, by);
  return ctx.services.interactions.accept(companyId, row.id, { note: words }, by);
}

/** Every pending setup request of the function answered, in the order the install made them. */
export async function settleSetup(ctx: TestContext, companyId: string, businessFunctionId: string, words = "Settled.") {
  for (const { request } of await setupRequestsOf(ctx, companyId, businessFunctionId)) await answerSetupRequest(ctx, companyId, request, words);
}
