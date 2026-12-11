import { workOutcomeSql } from "../repos/work-outcomes";
import { currentAccount } from "./terminal-work-account";
import {
  agents,
  businessFunctions,
  deliverableTypes,
  pipelineStages,
  tasks,
  teams,
  workProductActivity,
  workProductLookbacks,
  workProducts,
  type Database,
  type Executor,
} from "@hindsight-os/db";
import { SYSTEM_ACTOR } from "@hindsight-os/shared";
import { and, eq, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { lookbacksEnabledFor } from "../repos/business-functions";
import type { WorkProductRow } from "../repos/work-products";
import { ensureLookbackSkills, lookbackSkillSlug, type LookbackSkills } from "./lookback-skills";
import type { TaskService } from "./tasks";
import { lookbackEvidence } from "./lookback-evidence";

export { lookbackEvidence } from "./lookback-evidence";

type Receipt = typeof workProductLookbacks.$inferSelect;

/** Called only from a terminal transition, inside the transaction that writes the terminal activity. */
export async function captureLookbackWithin(tx: Executor, work: WorkProductRow) {
  const [row] = await tx.select({ outcome: workOutcomeSql() }).from(workProducts).where(eq(workProducts.id, work.id));
  const result = row?.outcome;
  const closedAt = work.stopReason ? work.closedAt : result?.completedAt ? new Date(result.completedAt) : null;
  if (!result || !closedAt) return;
  const terminalOutcome = work.stopReason ? "stopped" : result.status;
  if (terminalOutcome === "scheduled" || terminalOutcome === "unverified") return;
  const [fn] = await tx
    .select({ teamId: businessFunctions.teamId, lookbacksEnabled: businessFunctions.lookbacksEnabled })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, work.companyId), eq(businessFunctions.id, work.businessFunctionId)));
  if (!fn || !lookbacksEnabledFor(fn)) return;
  const stages = await tx
    .select({ id: pipelineStages.id, name: pipelineStages.name })
    .from(pipelineStages)
    .innerJoin(deliverableTypes, eq(deliverableTypes.pipelineId, pipelineStages.pipelineId))
    .where(and(eq(deliverableTypes.id, work.typeId), eq(pipelineStages.companyId, work.companyId)))
    .orderBy(pipelineStages.position);
  const history = await tx
    .selectDistinct({ from: workProductActivity.fromStageId, to: workProductActivity.toStageId })
    .from(workProductActivity)
    .where(and(eq(workProductActivity.companyId, work.companyId), eq(workProductActivity.workProductId, work.id)));
  const known = new Set(stages.map((s) => s.id));
  for (const id of history.flatMap((event) => [event.from, event.to])) {
    if (!id || known.has(id)) continue;
    known.add(id);
    stages.push({ id, name: "Former pipeline stage" });
  }
  await tx
    .insert(workProductLookbacks)
    .values({
      companyId: work.companyId,
      workProductId: work.id,
      businessFunctionId: work.businessFunctionId,
      teamId: fn.teamId,
      stages,
      closedAt,
      terminalOutcome,
    })
    .onConflictDoUpdate({
      target: [workProductLookbacks.companyId, workProductLookbacks.workProductId],
      set: { closedAt, terminalOutcome, retiredReason: null },
      setWhere: and(eq(workProductLookbacks.teamId, fn.teamId),
        or(isNull(workProductLookbacks.retiredReason), eq(workProductLookbacks.retiredReason, "outcome_unverified")),
        sql`(${workProductLookbacks.terminalOutcome}, ${workProductLookbacks.closedAt}, ${workProductLookbacks.retiredReason})
          is distinct from (${terminalOutcome}::text, ${closedAt.toISOString()}::timestamptz, null::text)`)!,
    });
}

type DispatchTasks = Pick<TaskService, "openTriggered" | "reassignWithin" | "cancelWithin">;

const receiptKey = (r: Receipt) => and(eq(workProductLookbacks.companyId, r.companyId), eq(workProductLookbacks.workProductId, r.workProductId));

/** Historical evidence stays with its closure team even if the function moves and later returns. */
export async function retireTransferredLookbacks(
  tx: Executor,
  service: Pick<TaskService, "cancelWithin">,
  companyId: string,
  functionId: string,
  previousTeamId: string,
) {
  const retired = await tx
    .update(workProductLookbacks)
    .set({ retiredReason: "team_transferred", lastDispatchError: null })
    .where(
      and(
        eq(workProductLookbacks.companyId, companyId),
        eq(workProductLookbacks.businessFunctionId, functionId),
        eq(workProductLookbacks.teamId, previousTeamId),
        isNull(workProductLookbacks.disposition),
        isNull(workProductLookbacks.retiredReason),
      ),
    )
    .returning({ taskId: workProductLookbacks.leadTaskId });
  for (const r of retired) {
    if (r.taskId)
      await service.cancelWithin(tx, companyId, r.taskId, SYSTEM_ACTOR, "The function moved to a different team after this product closed.");
  }
}

const leadId = sql<string>`coalesce(${businessFunctions.leadAgentId}, ${teams.leadAgentId})`;

/** Prefilter paused and unstaffed teams so they never crowd eligible receipts out of the batch. */
function dispatchCandidates(tx: Executor) {
  const outcome = workOutcomeSql(workProductLookbacks.workProductId);
  return tx
    .select({ id: workProductLookbacks.workProductId })
    .from(workProductLookbacks)
    .innerJoin(businessFunctions, eq(businessFunctions.id, workProductLookbacks.businessFunctionId))
    .innerJoin(teams, eq(teams.id, businessFunctions.teamId))
    .leftJoin(
      agents,
      and(eq(agents.id, leadId), eq(agents.companyId, workProductLookbacks.companyId), eq(agents.teamId, workProductLookbacks.teamId)),
    )
    .leftJoin(tasks, eq(tasks.id, workProductLookbacks.leadTaskId))
    .where(
      or(
        ne(businessFunctions.teamId, workProductLookbacks.teamId),
        inArray(tasks.status, ["done", "cancelled"]),
        and(
          // A pre-upgrade receipt can still describe an unverified handoff until reconciliation runs.
          or(eq(workProductLookbacks.terminalOutcome, "stopped"), sql`${outcome}->>'completedAt' is not null`),
          ne(businessFunctions.status, "paused"),
          eq(agents.status, "active"),
          isNull(agents.pausedAt),
          or(
            isNull(workProductLookbacks.leadTaskId),
            sql`${tasks.assigneeId} is distinct from ${agents.id}`,
            sql`${tasks.assigneeKind} is distinct from 'agent'`,
          ),
        ),
      ),
    );
}

/** The receipt is the only row held for this claim. A failed task, skill or wake rolls back to the savepoint. */
export async function dispatchPendingLookbacks(db: Database, service: DispatchTasks, skills: LookbackSkills): Promise<number> {
  let dispatched = 0;
  for (let attempt = 0; attempt < 20; attempt++) {
    const result = await db.transaction(async (tx) => {
      const [receipt] = await tx
        .select()
        .from(workProductLookbacks)
        .where(
          and(
            isNull(workProductLookbacks.retiredReason),
            isNull(workProductLookbacks.disposition),
            lte(workProductLookbacks.nextDispatchAt, sql`now()`),
            inArray(workProductLookbacks.workProductId, dispatchCandidates(tx)),
          ),
        )
        .orderBy(workProductLookbacks.nextDispatchAt, workProductLookbacks.closedAt, workProductLookbacks.workProductId)
        .limit(1)
        .for("update", { skipLocked: true });
      if (!receipt) return "empty";
      try {
        return await tx.transaction(async (savepoint) => {
          const [context] = await savepoint
            .select({
              title: workProducts.title,
              teamId: businessFunctions.teamId,
              functionStatus: businessFunctions.status,
              lead: agents.id,
              agentStatus: agents.status,
              pausedAt: agents.pausedAt,
              taskStatus: tasks.status,
              currentAgent: tasks.assigneeId,
              currentKind: tasks.assigneeKind,
            })
            .from(workProducts)
            .innerJoin(businessFunctions, eq(workProducts.businessFunctionId, businessFunctions.id))
            .innerJoin(teams, eq(businessFunctions.teamId, teams.id))
            .leftJoin(agents, and(eq(agents.id, leadId), eq(agents.companyId, receipt.companyId), eq(agents.teamId, receipt.teamId)))
            .leftJoin(tasks, receipt.leadTaskId ? eq(tasks.id, receipt.leadTaskId) : sql`false`)
            .where(and(eq(workProducts.id, receipt.workProductId), eq(workProducts.companyId, receipt.companyId)));
          if (!context) throw new Error("Missing work product for lookback dispatch");
          if (context.teamId !== receipt.teamId) {
            await retireTransferredLookbacks(savepoint, service, receipt.companyId, receipt.businessFunctionId, receipt.teamId);
            return "retired";
          }
          if (context.taskStatus === "cancelled" || context.taskStatus === "done") {
            await savepoint
              .update(workProductLookbacks)
              .set({ retiredReason: context.taskStatus === "cancelled" ? "task_cancelled" : "task_closed", lastDispatchError: null })
              .where(receiptKey(receipt));
            return "retired";
          }
          if (!context.lead || context.agentStatus !== "active" || context.pausedAt || context.functionStatus === "paused") return "waiting";
          if (receipt.leadTaskId && context.currentAgent === context.lead && context.currentKind === "agent") return "waiting";
          await ensureLookbackSkills(savepoint, skills, receipt.companyId, receipt.teamId, context.lead);
          let taskId = receipt.leadTaskId;
          if (taskId) {
            await service.reassignWithin(savepoint, receipt.companyId, taskId, { kind: "agent", id: context.lead }, "lookback_lead_changed");
          } else {
            const { facts } = await lookbackEvidence(savepoint, receipt);
            const account = await currentAccount(savepoint, receipt.companyId, receipt.workProductId, receipt.teamId);
            facts.push(["Current finished-work account", JSON.stringify(account)]);
            const task = await service.openTriggered(savepoint, {
              companyId: receipt.companyId,
              businessFunctionId: receipt.businessFunctionId,
              agentId: context.lead,
              title: ("Look back on " + context.title).slice(0, 200),
              start: { wake: "assigned" },
              facts,
              skill: lookbackSkillSlug,
            });
            taskId = task.id;
          }
          await savepoint.update(workProductLookbacks).set({ leadTaskId: taskId, lastDispatchError: null }).where(receiptKey(receipt));
          return "opened";
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await tx
          .update(workProductLookbacks)
          .set({ nextDispatchAt: sql`now() + interval '1 minute'`, lastDispatchError: message.slice(0, 500) })
          .where(receiptKey(receipt));
        return "deferred";
      }
    });
    if (result === "empty") break;
    if (result === "opened") dispatched++;
  }
  return dispatched;
}
