import { and, eq, inArray } from "drizzle-orm";
import { rules, tasks, type Executor } from "@hindsight-os/db";
import type { ChangeReason, ChangeReasonKind, TaskStatus, WakeReason } from "@hindsight-os/shared";
import { REASON_WAKES, RULE_BEFORE_FACT } from "./lead-tasks";
import type { PersonNotes } from "./person-notes";
import { factOf } from "./triggered-tasks";

type ReasonWake = (typeof REASON_WAKES)[number];

const isReasonWake = (wake: WakeReason | null): wake is ReasonWake => wake !== null && (REASON_WAKES as readonly WakeReason[]).includes(wake);

/** The kind of reason that each wake of a lead's task gives. */
const KIND_OF_WAKE: Record<ReasonWake, ChangeReasonKind> = { setup_change: "note", rule_made: "rule_made", rule_changed: "rule_changed", rule_removed: "rule_removed" };

/** The kind of reason of a task that the server opened with this wake. Null for a task that is no reason task. */
export const reasonKindOf = (openedWith: WakeReason | null): ChangeReasonKind | null => (isReasonWake(openedWith) ? KIND_OF_WAKE[openedWith] : null);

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

/** A task under a reason task, as the list of its changes shows it. */
export interface TaskOfReason {
  id: string;
  identifier: string;
  title: string;
  status: TaskStatus;
  assigneeKind: "user" | "agent" | "system" | null;
  assigneeId: string | null;
  createdAt: Date;
}

/**
 * Each task under a reason task, at any depth. These are the tasks whose reason task `reasonTaskOf` gives as this
 * one, so a task that the server opened for another reason is left out with the tasks under it.
 */
export async function tasksUnderReason(db: Executor, companyId: string, reasonTaskId: string): Promise<TaskOfReason[]> {
  const found: TaskOfReason[] = [];
  const read = new Set([reasonTaskId]);
  let level = [reasonTaskId];
  while (level.length > 0) {
    const rows = await db
      .select({ id: tasks.id, identifier: tasks.identifier, title: tasks.title, status: tasks.status, assigneeKind: tasks.assigneeKind, assigneeId: tasks.assigneeId, createdAt: tasks.createdAt, openedWith: tasks.openedWith })
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), inArray(tasks.parentTaskId, level)));
    const next = rows.filter((row) => !read.has(row.id) && !isReasonWake(row.openedWith));
    for (const { openedWith: _openedWith, ...row } of next) {
      read.add(row.id);
      found.push(row);
    }
    level = next.map((row) => row.id);
  }
  return found;
}

type ReasonDeps = { db: Executor; notes: Pick<PersonNotes, "readNote"> };

/** The words of a note: its text, its writer, its date and the task that it is on. Null when the server cannot read the note. */
async function noteInWords(deps: ReasonDeps, companyId: string, sourceId: string): Promise<Pick<ChangeReason, "text" | "personName" | "at" | "writtenOn" | "rule"> | null> {
  const note = await deps.notes.readNote({ companyId, sourceId }).catch(() => null);
  if (!note) return null;
  const [on] = note.taskId ? await deps.db.select({ identifier: tasks.identifier, title: tasks.title }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, note.taskId))).limit(1) : [];
  return { text: note.text, personName: note.speaker, at: note.at.toISOString(), writtenOn: on ?? null, rule: null };
}

/**
 * The reason of a reason task in words. A note gives its text, its writer, its date and the task that it is on. A
 * rule gives its text and its stage from the row of the rule. Only the text before a change comes from the facts of
 * the lead's task, because no row of the task keeps it. Null when the task is no reason task of the organization.
 */
export async function reasonInWords(deps: ReasonDeps, companyId: string, reasonTaskId: string): Promise<ChangeReason | null> {
  const [task] = await deps.db
    .select({ id: tasks.id, identifier: tasks.identifier, description: tasks.description, openedWith: tasks.openedWith, noteSourceId: tasks.noteSourceId, ruleId: tasks.ruleId, createdAt: tasks.createdAt })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, reasonTaskId)))
    .limit(1);
  if (!task || !isReasonWake(task.openedWith)) return null;
  const kind = KIND_OF_WAKE[task.openedWith];
  const base = { taskId: task.id, identifier: task.identifier, kind, noteSourceId: task.noteSourceId };
  if (kind !== "note") {
    const [rule] = task.ruleId ? await deps.db.select({ id: rules.id, text: rules.text, stageKey: rules.stageKey }).from(rules).where(and(eq(rules.companyId, companyId), eq(rules.id, task.ruleId))).limit(1) : [];
    const textBefore = kind === "rule_changed" ? factOf(task.description, RULE_BEFORE_FACT) : null;
    return { ...base, text: rule?.text ?? null, personName: null, at: task.createdAt.toISOString(), writtenOn: null, rule: rule ? { id: rule.id, stageKey: rule.stageKey, textBefore } : null };
  }
  const words = task.noteSourceId ? await noteInWords(deps, companyId, task.noteSourceId) : null;
  return { ...base, ...(words ?? { text: null, personName: null, at: task.createdAt.toISOString(), writtenOn: null, rule: null }) };
}

/** The reason in words of a note that opened no task for the lead. Null when the server cannot read the note. */
export async function noteReasonInWords(deps: ReasonDeps, companyId: string, sourceId: string): Promise<ChangeReason | null> {
  const words = await noteInWords(deps, companyId, sourceId);
  return words ? { taskId: null, identifier: null, kind: "note", noteSourceId: sourceId, ...words } : null;
}
