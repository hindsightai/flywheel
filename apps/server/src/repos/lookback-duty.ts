import { workProductLookbackHistory as history, workProductLookbacks, businessFunctions, tasks, type Executor } from "@hindsightai/db";
import { and, eq } from "drizzle-orm";
import { ForbiddenError } from "../errors";
import { leadOfFunction } from "./function-of-task";

type Reviewer = { companyId: string; agentId: string; taskId: string | null };

export async function lookbackDuty(tx: Executor, companyId: string, taskId: string, agentId?: string) {
  const receipts = workProductLookbacks;
  const [row] = await tx.select({ receipt: receipts, archived: history.leadTaskId, assignee: tasks.assigneeId, kind: tasks.assigneeKind,
    status: tasks.status, teamId: businessFunctions.teamId })
    .from(tasks)
    .leftJoin(receipts, and(eq(receipts.companyId, tasks.companyId), eq(receipts.leadTaskId, tasks.id)))
    .leftJoin(history, and(eq(history.companyId, tasks.companyId), eq(history.leadTaskId, tasks.id)))
    .leftJoin(businessFunctions, eq(businessFunctions.id, receipts.businessFunctionId))
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)));
  if (row?.archived) throw new ForbiddenError("This review was superseded.");
  if (!row?.receipt) return null;
  if (row.receipt.retiredReason || row.kind !== "agent" || !row.assignee || (agentId && row.assignee !== agentId) ||
      row.teamId !== row.receipt.teamId || row.status === "cancelled" ||
      (await leadOfFunction(tx, companyId, row.receipt.businessFunctionId)) !== row.assignee)
    throw new ForbiddenError("Only the function lead assigned to this review can act on it.");
  return row.receipt;
}

export async function assignedLookback(tx: Executor, principal: Reviewer) {
  const receipt = principal.taskId && await lookbackDuty(tx, principal.companyId, principal.taskId, principal.agentId);
  if (!receipt) throw new ForbiddenError("Only the function lead assigned to this review can act on it.");
  return receipt;
}
