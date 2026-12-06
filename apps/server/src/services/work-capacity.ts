import { agentWakeupRequests, taskBlockers, tasks, type Database } from "@hindsight-os/db";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { retryOnLockConflict } from "../db/errors";
import { lockAgent } from "../repos/agents";
import { findFunctionForUpdate, wipCapOfFunction } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import { functionsOfItsTeam, scopeOfCall } from "../repos/function-of-task";
import { listActiveForTask } from "../repos/runs";
import { findOpenBlocker } from "../repos/task-blockers";
import { taskHasOtherWorkHold } from "../repos/task-work-holds";
import { countOpenChildren, lockTask } from "../repos/tasks";
import { waitingToGoOut } from "../repos/work-product-reads";
import { clearTaskBlockersWithin, createBlockerService } from "./blockers";
import type { WakeService } from "./wakes";

const openWait = and(
  eq(taskBlockers.cause, "wip_cap"),
  isNull(taskBlockers.resolvedAt),
  eq(tasks.blockedReasonCode, "wip_cap"),
  inArray(tasks.status, ["todo", "in_progress"]),
);
const functionOfWait = sql<string>`${taskBlockers.params}->>'capacityFunctionId'`;

/** Scheduled starts have their own release path. Here the agent already has an assignment and tried to commission work. */
export async function resumeWorkCapacityWaiters(db: Database, wakes: Pick<WakeService, "enqueue" | "refusalFor">) {
  const blockers = createBlockerService({ db });
  const groups = await db
    .selectDistinct({ companyId: taskBlockers.companyId, functionId: functionOfWait })
    .from(taskBlockers)
    .innerJoin(tasks, eq(tasks.id, taskBlockers.taskId))
    .where(and(openWait, sql`${functionOfWait} is not null`));
  for (const { companyId, functionId } of groups) {
    await retryOnLockConflict(() =>
      db.transaction(async (tx) => {
        // Workers take turns choosing the next waiter for this function. The actual create still checks the cap.
        const fn = await findFunctionForUpdate(tx, companyId, functionId, "no key update");
        if (!fn || fn.status === "paused" || (await findCompanyById(tx, companyId))?.pauseReason) return;
        const cap = await wipCapOfFunction(tx, functionId);
        const waiting = cap === null ? 0 : await waitingToGoOut(tx, companyId, functionId);
        const rows = await tx
          .select({ id: taskBlockers.id, taskId: taskBlockers.taskId, params: taskBlockers.params })
          .from(taskBlockers)
          .innerJoin(tasks, eq(tasks.id, taskBlockers.taskId))
          .where(and(openWait, eq(taskBlockers.companyId, companyId), eq(functionOfWait, functionId)))
          .orderBy(asc(taskBlockers.since), asc(taskBlockers.id));
        if (cap !== null && waiting >= cap) {
          // The queue can shrink without reopening yet. Keep the dashboard counts accurate without resetting FIFO.
          for (const row of rows) {
            if (row.params.waiting === waiting && row.params.cap === cap) continue;
            const task = await lockTask(tx, companyId, row.taskId);
            if (
              task?.blockedReasonParams?.capacityFunctionId === functionId &&
              (await findOpenBlocker(tx, companyId, task.id))?.id === row.id
            ) {
              await blockers.block(tx, { companyId, taskId: task.id, cause: "wip_cap", params: { ...row.params, waiting, cap } });
            }
          }
          return;
        }
        // Hand off one assignment at a time in queue order. Admission of its wake is enough to consider the next;
        // starting research does not itself consume a finished-work slot.
        const [pending] = await tx
          .select({ id: agentWakeupRequests.id })
          .from(agentWakeupRequests)
          .innerJoin(tasks, eq(tasks.id, agentWakeupRequests.taskId))
          .where(
            and(
              eq(agentWakeupRequests.companyId, companyId),
              inArray(agentWakeupRequests.status, ["pending", "deferred"]),
              isNull(agentWakeupRequests.refusedCode),
              inArray(tasks.status, ["todo", "in_progress"]),
              sql`${agentWakeupRequests.payload}->>'capacityFunctionId' = ${functionId}`,
            ),
          )
          .limit(1);
        if (pending) return;
        for (const row of rows) {
          const task = await lockTask(tx, companyId, row.taskId);
          if (
            !task ||
            task.blockedReasonCode !== "wip_cap" ||
            task.blockedReasonParams?.capacityFunctionId !== functionId ||
            !["todo", "in_progress"].includes(task.status) ||
            task.waitsForStage ||
            task.assigneeKind !== "agent" ||
            !task.assigneeId
          )
            continue;
          if ((await findOpenBlocker(tx, companyId, task.id))?.id !== row.id) continue;
          const agent = await lockAgent(tx, companyId, task.assigneeId);
          if (!agent || agent.status !== "active" || wakes.refusalFor(agent, "continuation")) continue;
          if (!(await functionsOfItsTeam(tx, companyId, agent.id)).includes(functionId)) continue;
          if (!(await scopeOfCall(tx, companyId, { agentId: agent.id, taskId: task.id })).functionIds.includes(functionId)) continue;
          if (
            (await listActiveForTask(tx, companyId, task.id)).length ||
            (await countOpenChildren(tx, companyId, task.id)) > 0 ||
            (await taskHasOtherWorkHold(tx, companyId, task.id))
          )
            continue;
          // A run can already be terminal while its finalizer is still promoting a deferred reply.
          // Let promotion finish so enqueue can fold the retry into the wake carrying that reply.
          const [deferred] = await tx
            .select({ id: agentWakeupRequests.id })
            .from(agentWakeupRequests)
            .where(
              and(
                eq(agentWakeupRequests.taskId, task.id),
                eq(agentWakeupRequests.agentId, agent.id),
                eq(agentWakeupRequests.status, "deferred"),
              ),
            )
            .limit(1);
          if (deferred) continue;
          await clearTaskBlockersWithin(tx, { companyId, taskId: task.id, resolvedBy: "superseded" });
          const result = await wakes.enqueue(tx, {
            companyId,
            taskId: task.id,
            agentId: agent.id,
            reason: "continuation",
            detail: `work-capacity:${row.id}`,
            requestedBy: null,
            payload: {
              capacityFunctionId: functionId,
              ...(row.params.commitmentApprovalId ? { commitmentApprovalId: row.params.commitmentApprovalId } : {}),
            },
          });
          if (result.kind === "refused" || result.kind === "ignored")
            throw new Error("Capacity wake was refused after checking the assignee");
          break;
        }
      }),
    );
  }
}
