import { and, eq } from "drizzle-orm";
import { tasks, type Executor } from "@hindsight-os/db";
import type { ChangeReason, ChangeReasonKind, WakeReason } from "@hindsight-os/shared";
import { REASON_WAKES, REMOVED_RULE_FACT, RULE_FACT } from "./lead-tasks";
import type { PersonNotes } from "./person-notes";
import { factOf } from "./triggered-tasks";

type ReasonWake = (typeof REASON_WAKES)[number];

const isReasonWake = (wake: WakeReason | null): wake is ReasonWake => wake !== null && (REASON_WAKES as readonly WakeReason[]).includes(wake);

/** The kind of reason that each wake of a lead's task gives. */
export const KIND_OF_WAKE: Record<ReasonWake, ChangeReasonKind> = { setup_change: "note", rule_made: "rule_made", rule_changed: "rule_changed", rule_removed: "rule_removed" };

/**
 * The reason task of a task: the task itself when the server opened it for the lead, else the first such task among
 * its parents. A change made on a subtask has the reason of the lead's task above it. Null when the task has none.
 * The walk stops at a task that it read before, so a loop of parents ends.
 */
export async function reasonTaskOf(db: Executor, companyId: string, taskId: string): Promise<string | null> {
  const read = new Set<string>();
  let id: string | null = taskId;
  while (id && !read.has(id)) {
    read.add(id);
    const [row]: Array<{ openedWith: WakeReason | null; parentTaskId: string | null }> = await db.select({ openedWith: tasks.openedWith, parentTaskId: tasks.parentTaskId }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, id))).limit(1);
    if (!row) return null;
    if (isReasonWake(row.openedWith)) return id;
    id = row.parentTaskId;
  }
  return null;
}

/**
 * The reason of a reason task in words. A note gives its text, its writer, its date and the task that it is on. A
 * rule gives its text from the facts of the lead's task. Null when the task is no reason task of the organization.
 */
export async function reasonInWords(deps: { db: Executor; notes: Pick<PersonNotes, "readNote"> }, companyId: string, reasonTaskId: string): Promise<ChangeReason | null> {
  const { db } = deps;
  const [task] = await db
    .select({ id: tasks.id, identifier: tasks.identifier, description: tasks.description, openedWith: tasks.openedWith, noteSourceId: tasks.noteSourceId, createdAt: tasks.createdAt })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, reasonTaskId)))
    .limit(1);
  if (!task || !isReasonWake(task.openedWith)) return null;
  const kind = KIND_OF_WAKE[task.openedWith];
  const base = { taskId: task.id, identifier: task.identifier, kind, noteSourceId: task.noteSourceId };
  if (kind !== "note") {
    return { ...base, text: factOf(task.description, kind === "rule_removed" ? REMOVED_RULE_FACT : RULE_FACT), personName: null, at: task.createdAt.toISOString(), writtenOn: null };
  }
  const note = task.noteSourceId ? await deps.notes.readNote({ companyId, sourceId: task.noteSourceId }).catch(() => null) : null;
  const [on] = note ? await db.select({ identifier: tasks.identifier, title: tasks.title }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, note.taskId))).limit(1) : [];
  return { ...base, text: note?.text ?? null, personName: note?.speaker ?? null, at: (note?.at ?? task.createdAt).toISOString(), writtenOn: on ?? null };
}
