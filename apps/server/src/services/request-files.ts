import { artifacts, workProducts, type Executor } from "@hindsight-os/db";
import { and, eq, inArray } from "drizzle-orm";
import { ValidationError } from "../errors";
import { functionIdOfAgent, functionIdOfTask } from "../repos/function-of-task";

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
 * agent that made it, through the agent's team. A task under no function shows only a file of the same task, or a
 * file the asking agent made. A file of another organization reads as no file, so the answer says nothing about it.
 */
export async function assertRequestFilesWithin(db: Executor, companyId: string, taskId: string, agentId: string, payload: unknown): Promise<void> {
  const ids = fileIdsOfRequest(payload);
  if (ids.length === 0) return;
  const rows = await db
    .select({ id: artifacts.id, taskId: artifacts.taskId, agentId: artifacts.producedByAgentId, workProductFunction: workProducts.businessFunctionId })
    .from(artifacts)
    .leftJoin(workProducts, eq(workProducts.id, artifacts.workProductId))
    .where(and(eq(artifacts.companyId, companyId), inArray(artifacts.id, ids)));
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const id of ids) {
    if (!byId.has(id)) throw new ValidationError(`No file ${id} in this organization. Hand the file over with hand_over first, then give the id it returns.`, { artifactId: id, code: "file_not_found" });
  }

  const functionOfTheTask = await functionIdOfTask(db, companyId, taskId);
  if (functionOfTheTask === null) {
    const outside = rows.find((row) => row.taskId !== taskId && row.agentId !== agentId);
    if (outside) throw new ValidationError(`The file ${outside.id} was not handed over on this task, and this task is in no business function. Give a file of this task, or a file you handed over.`, { artifactId: outside.id, code: "file_of_another_task" });
    return;
  }

  // One lookup for each task and each agent, however many files share it.
  const ofTask = new Map<string, Promise<string | null>>();
  const ofAgent = new Map<string, Promise<string | null>>();
  const once = (cache: Map<string, Promise<string | null>>, key: string, look: () => Promise<string | null>) => {
    if (!cache.has(key)) cache.set(key, look());
    return cache.get(key)!;
  };
  for (const id of ids) {
    const row = byId.get(id)!;
    let fn = row.taskId ? await once(ofTask, row.taskId, () => functionIdOfTask(db, companyId, row.taskId!)) : null;
    fn ??= row.workProductFunction;
    if (fn === null && row.agentId) fn = await once(ofAgent, row.agentId, () => functionIdOfAgent(db, companyId, row.agentId!));
    if (fn !== functionOfTheTask) throw new ValidationError(`The file ${id} belongs to another business function than this task. Give a file that was handed over in this task's function.`, { artifactId: id, code: "file_of_another_function" });
  }
}
