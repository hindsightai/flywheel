import { producerOf } from "../repos/task-results";

import { productDecisionRefs } from "./feedback-decisions";
import { completedOutcome, workOutcomeSql } from "../repos/work-outcomes";
import { currentAccount } from "./terminal-work-account";
import {
  agents,
  businessFunctions,
  deliverableTypes,
  documents,
  documentRevisions,
  workEvidenceTargets,
  pipelineStages,
  tasks,
  teams,
  workProductActivity,
  workProductLookbacks,
  workProductLookbackHistory,
  workProducts,
  type Database,
  type Executor,
} from "@hindsightai/db";
import { SYSTEM_ACTOR } from "@hindsightai/shared";
import { and, eq, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { lookbacksEnabledFor } from "../repos/business-functions";
import type { WorkProductRow } from "../repos/work-products";
import { ensureLookbackSkills, lookbackSkillSlug, type LookbackSkills } from "./lookback-skills";
import { factOf } from "./triggered-tasks";
import type { TaskService } from "./tasks";
import { lookbackEvidence } from "./lookback-evidence";

export { lookbackEvidence } from "./lookback-evidence";

type Receipt = typeof workProductLookbacks.$inferSelect;

/** Before receipts were versioned the outcome could be overwritten even after dispatch.
 * Recover only a closure recorded by this product's own report or assigned review brief. */
async function reviewedClosure(tx: Executor, receipt: Receipt) {
  if (!receipt.leadTaskId || receipt.evidenceKey !== null) return null;
  let closure: string | undefined;
  let reviewedAt: Date | undefined;
  if (receipt.reportRevisionId) {
    const [report] = await tx.select({ body: documentRevisions.body, at: documentRevisions.createdAt }).from(documentRevisions)
      .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
      .where(and(eq(documentRevisions.id, receipt.reportRevisionId), eq(documents.companyId, receipt.companyId),
        eq(documents.ownerKind, "task"), eq(documents.ownerId, receipt.leadTaskId), eq(documents.key, "lookback")));
    reviewedAt = report?.at;
    const prefix = `[Work product](/api/v1/companies/${receipt.companyId}/work-products/${receipt.workProductId}) · `;
    if (report?.body.startsWith(prefix)) closure = report.body.slice(prefix.length).split("\n", 1)[0]?.replace(" · ", " at ");
  } else {
    const [task] = await tx.select({ brief: tasks.description, completed: tasks.completedAt, created: tasks.createdAt }).from(tasks)
      .where(and(eq(tasks.companyId, receipt.companyId), eq(tasks.id, receipt.leadTaskId)));
    reviewedAt = task?.completed ?? task?.created;
    closure = factOf(task?.brief ?? "", "Outcome") ?? undefined;
  }
  const match = /^(sent_out|closed|stopped|handed_over|published|completed) at (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)(?: |$)/.exec(closure ?? "");
  if (!match || !Number.isFinite(Date.parse(match[2]!))) return null;
  return { reviewedAt, closure: { terminalOutcome: match[1] as Receipt["terminalOutcome"], closedAt: new Date(match[2]!) } };
}

/** Serialize capture with report completion and derive the outcome from the locked product. */
export async function captureLookbackWithin(tx: Executor, product: Pick<WorkProductRow, "companyId" | "id">, apply = true) {
  const query = tx.select().from(workProducts).where(and(eq(workProducts.id, product.id), eq(workProducts.companyId, product.companyId)));
  const [work] = apply ? await query.for("update") : await query;
  if (!work) return false;
  const [row] = await tx.select({ outcome: workOutcomeSql(), observationId: workEvidenceTargets.observationId }).from(workProducts)
    .leftJoin(workEvidenceTargets, and(eq(workEvidenceTargets.workProductId, workProducts.id), eq(workEvidenceTargets.policyId, workProducts.finalPolicyId)))
    .where(eq(workProducts.id, work.id));
  const result = row?.outcome;
  const closedAt = work.stopReason ? work.closedAt : result?.completedAt ? new Date(result.completedAt) : null;
  if (!result || !closedAt) return false;
  const terminalOutcome = work.stopReason ? "stopped" : completedOutcome(result);
  if (!terminalOutcome) return false;
  const [fn] = await tx.select({ teamId: businessFunctions.teamId, lookbacksEnabled: businessFunctions.lookbacksEnabled })
    .from(businessFunctions).where(and(eq(businessFunctions.companyId, work.companyId), eq(businessFunctions.id, work.businessFunctionId)));
  if (!fn || !lookbacksEnabledFor(fn)) return false;
  const priorQuery = tx.select().from(workProductLookbacks).where(and(eq(workProductLookbacks.workProductId, work.id), eq(workProductLookbacks.companyId, work.companyId)));
  const [prior] = apply ? await priorQuery.for("update") : await priorQuery;
  const evidenceKey = JSON.stringify([terminalOutcome, closedAt.toISOString(), result.revisionId, row.observationId, result.confirmedAt]);
  if (prior) {
    if (prior.teamId !== fn.teamId || prior.businessFunctionId !== work.businessFunctionId || prior.retiredReason === "team_transferred") return false;
    const reviewed = await reviewedClosure(tx, prior);
    const previous = reviewed?.closure ?? prior;
    const previousOutcome = previous.terminalOutcome === "sent_out" ? "handed_over"
      : previous.terminalOutcome === "closed" ? "completed" : previous.terminalOutcome;
    const laterConfirmation = !!reviewed?.reviewedAt && !!result.confirmedAt && Date.parse(result.confirmedAt) > reviewed.reviewedAt.getTime();
    // A reopened producer can correct an internal result without delivering
    // it again. Keep the receipt pinned to the original closure. Publication,
    // a new observation or a new closure still creates its own generation.
    const internalCorrection = (await producerOf(tx, work.companyId, work.id))?.mode === "assignment" && terminalOutcome === "completed" &&
      !work.finalPolicyId && !work.sentOutAt && !work.deliveryAuthorization && !result.confirmedAt && !row.observationId;
    if (previousOutcome === terminalOutcome && previous.closedAt.getTime() === closedAt.getTime() && !laterConfirmation
      && (internalCorrection || prior.evidenceKey === null || prior.evidenceKey === evidenceKey)) {
      const changed = prior.retiredReason === "outcome_unverified" || prior.closedAt.getTime() !== closedAt.getTime() || prior.terminalOutcome !== terminalOutcome;
      if (apply && (prior.evidenceKey === null || changed)) {
        await tx.update(workProductLookbacks).set({ terminalOutcome, closedAt, evidenceKey,
          retiredReason: prior.retiredReason === "outcome_unverified" ? null : prior.retiredReason }).where(receiptKey(prior));
      }
      return changed;
    }
    if (!apply) return true;
    await tx.insert(workProductLookbackHistory).values({ ...prior, ...reviewed?.closure });
    await tx.delete(workProductLookbacks).where(receiptKey(prior));
  }
  if (!apply) return true;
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
      evidenceKey,
      generation: (prior?.generation ?? 0) + 1,
      closedAt,
      terminalOutcome,
    });
  return true;
}

type DispatchTasks = Pick<TaskService, "openTriggered" | "reassignWithin" | "cancelWithin">;

const receiptKey = (r: Receipt) => and(eq(workProductLookbacks.companyId, r.companyId),
  eq(workProductLookbacks.workProductId, r.workProductId), eq(workProductLookbacks.generation, r.generation));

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
  // The capture transaction archives the old assignment before a stale lead can complete it.
  // Close outstanding tasks through the task service on the next dispatch, even for paused teams.
  await db.transaction(async tx => {
    const history = workProductLookbackHistory;
    const stale = await tx.select().from(history).where(and(isNull(history.disposition), lte(history.nextDispatchAt, sql`now()`),
      or(isNull(history.retiredReason), eq(history.retiredReason, "outcome_unverified"))))
      .orderBy(history.nextDispatchAt, history.closedAt).limit(20).for("update", { skipLocked: true });
    for (const row of stale) {
      const key = and(eq(history.companyId, row.companyId), eq(history.workProductId, row.workProductId), eq(history.generation, row.generation));
      try {
        await tx.transaction(async savepoint => {
          if (row.leadTaskId) await service.cancelWithin(savepoint, row.companyId, row.leadTaskId, SYSTEM_ACTOR, "A newer terminal outcome is ready for review.");
          await savepoint.update(history).set({ retiredReason: "superseded", lastDispatchError: null }).where(key);
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await tx.update(history).set({ nextDispatchAt: sql`now() + interval '1 minute'`, lastDispatchError: message.slice(0, 500) }).where(key);
      }
    }
  });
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
            const decisions = await productDecisionRefs(savepoint, receipt);
            if (decisions.length) facts.push(["Feedback on this work", [
              "Use read_feedback_decision to compare the change with observed results. Identify missing evidence. Count each change once.",
              ...decisions,
            ]]);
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
