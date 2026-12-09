import { declaredKickoffPath } from "./getting-started";
import { and, eq, inArray } from "drizzle-orm";
import { functionPathSteps, tasks, type Executor } from "@hindsight-os/db";
import { type SolutionGettingStartedStep, type FunctionGettingStartedStep } from "@hindsight-os/shared";

/**
 * Part 3: the getting-started steps of each function, as its page shows them. One entry per step the function's
 * catalog entry declares, in the entry's order, with its row and task when it has one.
 *
 * An entry that declares no steps gets an empty list. Its implicit plan step is the plan task, which the page shows
 * in its plan block already.
 */
export async function gettingStartedOf(executor: Executor, companyId: string, functions: readonly { id: string; solutionKey: string; kickoffPath: SolutionGettingStartedStep[] | null }[]): Promise<Map<string, FunctionGettingStartedStep[]>> {
  const byFunction = new Map<string, FunctionGettingStartedStep[]>();
  const declared = functions.map((fn) => ({ id: fn.id, path: declaredKickoffPath(fn) })).filter((fn) => fn.path.length > 0);
  if (declared.length === 0) return byFunction;
  const rows = await executor
    .select({
      businessFunctionId: functionPathSteps.businessFunctionId,
      stepKey: functionPathSteps.stepKey,
      status: functionPathSteps.status,
      taskId: tasks.id,
      doneAt: functionPathSteps.doneAt,
      taskIdentifier: tasks.identifier,
      taskTitle: tasks.title,
    })
    .from(functionPathSteps)
    .leftJoin(tasks, and(eq(tasks.id, functionPathSteps.taskId), eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, functionPathSteps.businessFunctionId)))
    // Only this organization's rows: a function id alone does not say whose row it is.
    .where(
      and(
        eq(functionPathSteps.companyId, companyId),
        inArray(
          functionPathSteps.businessFunctionId,
          declared.map((fn) => fn.id),
        ),
      ),
    );
  for (const fn of declared) {
    byFunction.set(
      fn.id,
      fn.path.map((step) => {
        const row = rows.find((candidate) => candidate.businessFunctionId === fn.id && candidate.stepKey === step.key);
        return {
          key: step.key,
          goal: step.goal,
          status: row?.status ?? "not_started",
          taskId: row?.taskId ?? null,
          taskIdentifier: row?.taskIdentifier ?? null,
          taskTitle: row?.taskTitle ?? null,
          doneAt: row?.doneAt?.toISOString() ?? null,
        };
      }),
    );
  }
  return byFunction;
}
