import { agents, artifacts, workProducts, type Executor } from "@hindsight-os/db";
import { and, eq, inArray } from "drizzle-orm";
import { ValidationError } from "../errors";
import { functionOfTask } from "../repos/function-of-task";

/** The ids of every file a request shows: its attachments, and the file of each choice of each question. */
export function fileIdsOfRequest(payload: unknown): string[] {
  const p = (payload ?? {}) as { attachments?: { artifactId: string }[]; questions?: { options?: { artifactId?: string }[] }[] };
  const ids = (p.attachments ?? []).map((attachment) => attachment.artifactId);
  for (const question of p.questions ?? []) for (const option of question.options ?? []) if (option.artifactId) ids.push(option.artifactId);
  return [...new Set(ids)];
}

/**
 * Task 2.1: a request shows only files of the task's own organization and business function.
 *
 * The function of a file is the function of the task it was handed over on, else of its work product, else of the
 * agent that made it. A file of another organization reads as no file, so the answer says nothing about it.
 */
export async function assertRequestFilesWithin(db: Executor, companyId: string, taskId: string, payload: unknown): Promise<void> {
  const ids = fileIdsOfRequest(payload);
  if (ids.length === 0) return;
  const functionOfTheTask = (await functionOfTask(db, companyId, taskId))?.functionId ?? null;
  const rows = await db
    .select({ id: artifacts.id, taskId: artifacts.taskId, workProductFunction: workProducts.businessFunctionId, agentFunction: agents.businessFunctionId })
    .from(artifacts)
    .leftJoin(workProducts, eq(workProducts.id, artifacts.workProductId))
    .leftJoin(agents, eq(agents.id, artifacts.producedByAgentId))
    .where(and(eq(artifacts.companyId, companyId), inArray(artifacts.id, ids)));
  const found = new Map<string, string | null>();
  for (const row of rows) {
    const ofItsTask = row.taskId ? ((await functionOfTask(db, companyId, row.taskId))?.functionId ?? null) : null;
    found.set(row.id, ofItsTask ?? row.workProductFunction ?? row.agentFunction ?? null);
  }
  for (const id of ids) {
    if (!found.has(id)) throw new ValidationError(`No file ${id} in this organization. Hand the file over with hand_over first, then give the id it returns.`, { artifactId: id, code: "file_not_found" });
    if (found.get(id) !== functionOfTheTask) throw new ValidationError(`The file ${id} belongs to another business function than this task. Give a file that was handed over in this task's function.`, { artifactId: id, code: "file_of_another_function" });
  }
}
