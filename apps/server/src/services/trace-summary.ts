import { and, asc, eq, inArray, notInArray } from "drizzle-orm";
import { companies, runEvents, runs, taskComments, tasks, toolInvocations, workProductActivity, workProducts, type Database, type Executor } from "@hindsight-os/db";
import { SYSTEM_ACTOR } from "@hindsight-os/shared";
import type { Logger } from "../log";
import { settingsOf } from "../repos/companies";
import type { TaskService } from "./tasks";
import type { WakeService } from "./wakes";

/**
 * Spec §6.3 and plan Task C3: the trace of one agent's runs on one work product, built from the database with no
 * model. A reflection task holds it in its description. The agent reads it and writes at most three items.
 */

export interface TraceSummary {
  toolErrors: Array<{ tool: string; argumentKeys: string[]; errorCode: string; errorText: string | null }>;
  repeatedCalls: Array<{ tool: string; argumentKeys: string[]; times: number }>;
  shellFailures: Array<{ command: string; errorLine: string }>;
  reworkRounds: Array<{ at: string; note: string | null }>;
  personComments: Array<{ at: string; text: string }>;
}

/** The tools of an agent's own shell, as the adapters name them. */
const SHELL_TOOLS: ReadonlySet<string> = new Set(["Bash", "command_execution", "shell"]);
/** The longest command and error line the summary keeps. */
const LINE_MAX = 300;
/** The most rows of each part. A longer trace says how many it left out. */
export const PART_MAX = 20;

const cut = (text: string, max = LINE_MAX) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const str = (value: unknown): string => (typeof value === "string" ? value : "");

/** The text of a tool result: a string, or the text blocks of a list. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((block) => (block && typeof block === "object" ? str((block as { text?: unknown }).text) : str(block))).join("\n");
  if (content && typeof content === "object") return str((content as { output?: unknown }).output) || JSON.stringify(content);
  return "";
}

/** The command of a shell call's input. */
function commandOf(input: unknown): string {
  if (typeof input === "string") return input;
  if (Array.isArray(input)) return input.map(str).join(" ");
  if (input && typeof input === "object") {
    const command = (input as { command?: unknown }).command;
    return Array.isArray(command) ? command.map(str).join(" ") : str(command);
  }
  return "";
}

/** The tasks of a work product: its stage tasks and the tasks filed on it. */
async function tasksOf(db: Executor, companyId: string, workProductId: string): Promise<Array<{ id: string; assigneeKind: string | null; assigneeId: string | null }>> {
  return db.select({ id: tasks.id, assigneeKind: tasks.assigneeKind, assigneeId: tasks.assigneeId }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, workProductId)));
}

export async function traceSummaryOf(db: Executor, companyId: string, workProductId: string, agentId: string): Promise<TraceSummary> {
  const taskIds = (await tasksOf(db, companyId, workProductId)).map((row) => row.id);
  const calls =
    taskIds.length === 0
      ? []
      : await db
          .select({ tool: toolInvocations.toolName, hash: toolInvocations.argumentsHash, summary: toolInvocations.argumentsSummary, errorCode: toolInvocations.errorCode, errorText: toolInvocations.errorText })
          .from(toolInvocations)
          .where(and(eq(toolInvocations.companyId, companyId), eq(toolInvocations.agentId, agentId), inArray(toolInvocations.taskId, taskIds)))
          .orderBy(asc(toolInvocations.createdAt), asc(toolInvocations.id));
  const toolErrors = calls.filter((row) => row.errorCode !== null).map((row) => ({ tool: row.tool, argumentKeys: row.summary?.keys ?? [], errorCode: row.errorCode!, errorText: row.errorText }));
  const byCall = new Map<string, { tool: string; argumentKeys: string[]; times: number }>();
  for (const row of calls) {
    const key = `${row.tool}\n${row.hash}`;
    const seen = byCall.get(key);
    if (seen) seen.times += 1;
    else byCall.set(key, { tool: row.tool, argumentKeys: row.summary?.keys ?? [], times: 1 });
  }
  const repeatedCalls = [...byCall.values()].filter((row) => row.times > 1);

  const runIds = taskIds.length === 0 ? [] : (await db.select({ id: runs.id }).from(runs).where(and(eq(runs.companyId, companyId), eq(runs.agentId, agentId), inArray(runs.taskId, taskIds)))).map((row) => row.id);
  const events = runIds.length === 0 ? [] : await db.select({ runId: runEvents.runId, kind: runEvents.kind, data: runEvents.data }).from(runEvents).where(and(eq(runEvents.companyId, companyId), inArray(runEvents.runId, runIds), inArray(runEvents.kind, ["tool_use", "tool_result"]))).orderBy(asc(runEvents.runId), asc(runEvents.seq));
  const commands = new Map<string, string>();
  const shellFailures: TraceSummary["shellFailures"] = [];
  for (const event of events) {
    const id = str(event.data.id);
    if (!id) continue;
    const key = `${event.runId}\n${id}`;
    if (event.kind === "tool_use" && SHELL_TOOLS.has(str(event.data.tool))) commands.set(key, commandOf(event.data.input));
    else if (event.kind === "tool_result" && event.data.isError === true && commands.has(key)) {
      const line = textOf(event.data.content).split("\n").map((part) => part.trim()).find(Boolean) ?? "";
      shellFailures.push({ command: cut(commands.get(key)!), errorLine: cut(line) });
    }
  }

  const rounds = await db.select({ at: workProductActivity.createdAt, note: workProductActivity.note }).from(workProductActivity).where(and(eq(workProductActivity.companyId, companyId), eq(workProductActivity.workProductId, workProductId), eq(workProductActivity.kind, "sent_back"))).orderBy(asc(workProductActivity.createdAt));
  const comments = taskIds.length === 0 ? [] : await db.select({ at: taskComments.createdAt, body: taskComments.body }).from(taskComments).where(and(eq(taskComments.companyId, companyId), inArray(taskComments.taskId, taskIds), eq(taskComments.authorKind, "user"))).orderBy(asc(taskComments.createdAt));
  return {
    toolErrors,
    repeatedCalls,
    shellFailures,
    reworkRounds: rounds.map((row) => ({ at: row.at.toISOString(), note: row.note })),
    personComments: comments.map((row) => ({ at: row.at.toISOString(), text: row.body })),
  };
}

/** One part of the summary: its heading, then a line for each row, or the sentence for none. */
function part<T>(heading: string, rows: readonly T[], none: string, line: (row: T) => string): string[] {
  if (rows.length === 0) return [`## ${heading}`, "", none, ""];
  const shown = rows.slice(0, PART_MAX).map((row) => `- ${line(row)}`);
  const more = rows.length > PART_MAX ? [`- ${rows.length - PART_MAX} more are not shown.`] : [];
  return [`## ${heading}`, "", ...shown, ...more, ""];
}

/** The description of a reflection task: the trace, then what to write. It gives no example of an item. */
export function traceSummaryText(workProductTitle: string, summary: TraceSummary): string {
  const keys = (list: string[]) => (list.length > 0 ? ` (arguments: ${list.join(", ")})` : "");
  return [
    `Look back on your work on ${workProductTitle}. The server read the trace of your runs on it from its records.`,
    "",
    ...part("Tool calls that failed", summary.toolErrors, "No tool call failed.", (row) => `${row.tool}${keys(row.argumentKeys)}: ${row.errorCode}.${row.errorText ? ` ${cut(row.errorText.replace(/\s+/g, " "))}` : ""}`),
    ...part("Tool calls made again with the same arguments", summary.repeatedCalls, "No tool call was made again with the same arguments.", (row) => `${row.tool}${keys(row.argumentKeys)}: ${row.times} times.`),
    ...part("Shell commands that failed", summary.shellFailures, "No shell command failed.", (row) => `${row.command}: ${row.errorLine}`),
    ...part("Rework rounds", summary.reworkRounds, "The work was not sent back.", (row) => `${row.at.slice(0, 10)}: ${row.note ? cut(row.note.replace(/\s+/g, " ")) : "sent back with no note."}`),
    ...part("Comments of the person", summary.personComments, "The person wrote no comment on this work.", (row) => `${row.at.slice(0, 10)}: ${cut(row.text.replace(/\s+/g, " "))}`),
    "## What to write",
    "",
    "Write at most three items. Each item is one of these two:",
    "- One tool, the mistake you made with it, and what to do in its place.",
    "- One thing to do differently the next time you do this kind of work.",
    "Put correctness first. An item about speed only is allowed. Write an item only when the trace or the person's words support it.",
    "Record the items with record_reflection. Then close this task with update_task.",
  ].join("\n");
}

export interface ReflectionDeps {
  db: Database;
  log: Logger;
  tasks: Pick<TaskService, "createWithin">;
  wakes: Pick<WakeService, "enqueue">;
}

/** The task statuses that close a task. A closed reflection lets a later trigger open a new one. */
const CLOSED = ["done", "cancelled"] as const;

/**
 * Spec §6.3: a reflection opens when the person approves a work product, and when it fails review the second time.
 * Each agent that worked on it gets one reflection task, unless that agent has one open on it already.
 */
export function createReflectionService(deps: ReflectionDeps) {
  const { db, log } = deps;

  async function open(companyId: string, workProductId: string, trigger: "approved" | "failed_twice"): Promise<number> {
    // A look-back starts a paid run, so the organization turns it on. Task F1 records its items with record_reflection.
    const [company] = await db.select({ settings: companies.settings }).from(companies).where(eq(companies.id, companyId)).limit(1);
    if (!company || settingsOf(company).lookBacks !== true) return 0;
    const [work] = await db.select().from(workProducts).where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, workProductId))).limit(1);
    if (!work) return 0;
    const agentIds = [...new Set((await tasksOf(db, companyId, workProductId)).filter((row) => row.assigneeKind === "agent" && row.assigneeId).map((row) => row.assigneeId!))];
    let opened = 0;
    for (const agentId of agentIds) {
      const description = traceSummaryText(work.title, await traceSummaryOf(db, companyId, workProductId, agentId));
      const made = await db.transaction(async (tx) => {
        const [busy] = await tx
          .select({ id: tasks.id })
          .from(tasks)
          .where(and(eq(tasks.companyId, companyId), eq(tasks.reflectsOnWorkProductId, workProductId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, agentId), eq(tasks.openedWith, "reflection"), notInArray(tasks.status, [...CLOSED])))
          .limit(1);
        if (busy) return false;
        const task = await deps.tasks.createWithin(
          tx,
          companyId,
          { title: `Look back on your work on ${work.title}`.slice(0, 200), description, status: "todo", priority: 0, assignee: { kind: "agent", id: agentId }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: work.businessFunctionId },
          null,
          { silentAssign: true, createdBy: SYSTEM_ACTOR, openedWith: "reflection", reflectsOnWorkProductId: workProductId },
        );
        await deps.wakes.enqueue(tx, { companyId, agentId, taskId: task.id, reason: "reflection", detail: task.id, requestedBy: SYSTEM_ACTOR, payload: { mutation: "reflection", trigger } });
        return true;
      });
      if (made) opened += 1;
    }
    log.info("reflection tasks opened", { companyId, workProductId, trigger, opened });
    return opened;
  }

  return {
    open,
    /** After a failed review: the second send-back of the work product opens the reflections. Others open none. */
    async afterFailedReview(companyId: string, workProductId: string): Promise<number> {
      const rows = await db.select({ id: workProductActivity.id }).from(workProductActivity).where(and(eq(workProductActivity.companyId, companyId), eq(workProductActivity.workProductId, workProductId), eq(workProductActivity.kind, "sent_back"), eq(workProductActivity.actorKind, "agent")));
      return rows.length === 2 ? open(companyId, workProductId, "failed_twice") : 0;
    },
  };
}

export type ReflectionService = ReturnType<typeof createReflectionService>;
/** The seam the task and request services call. `app.ts` fills it in after the reflection service is built. */
export type ReflectionSeam = Pick<ReflectionService, "open" | "afterFailedReview">;
