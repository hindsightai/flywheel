import type { EventTask, OrganizationEvent } from "@hindsightai/shared";
import { ids } from "./fixtures";

/** Test events: one maker per type, each with plain defaults a test overrides. */
const AT = "2026-11-07T12:00:00.000Z";
let n = 0;
const head = (over: { id?: string; at?: string; forYou?: boolean } = {}) => ({ v: 1 as const, id: over.id ?? `event-${++n}`, companyId: ids.company, at: over.at ?? new Date().toISOString(), forYou: over.forYou ?? true });

export const aTask = (over: Partial<EventTask> = {}): EventTask => ({ id: ids.task1, identifier: "ACME-1", title: "Write the launch post", status: "in_progress", businessFunctionId: null, fromRoutine: false, ...over });
const agent = { id: ids.writer, name: "Wren Ito" };
const by = { kind: "agent" as const, id: ids.writer, name: "Wren Ito" };

type Over = { id?: string; at?: string; forYou?: boolean };

export const events = {
  AT,
  runStarted: (over: Over & { task?: EventTask | null; routine?: boolean } = {}): OrganizationEvent => ({
    ...head(over),
    type: "run.started",
    run: { id: ids.run1, invocationSource: "assigned", routine: over.routine ?? false, startedByAnswer: false },
    agent,
    task: over.task === undefined ? aTask() : over.task,
  }),
  runEnded: (over: Over & { task?: EventTask | null; status?: "completed" | "failed" | "cancelled" | "scheduled_retry"; routine?: boolean; produced?: Partial<{ waiting: number; documents: number; workProducts: number }> } = {}): OrganizationEvent => ({
    ...head(over),
    type: "run.ended",
    run: { id: ids.run1, invocationSource: "assigned", routine: over.routine ?? false, status: over.status ?? "completed", outcome: over.status === "failed" ? "failed" : "advanced", failureCode: over.status === "failed" ? "adapter_failed" : null },
    agent,
    task: over.task === undefined ? aTask() : over.task,
    produced: { waiting: 0, documents: 0, workProducts: 0, ...over.produced },
  }),
  taskCreated: (over: Over & { task?: EventTask } = {}): OrganizationEvent => ({ ...head(over), type: "task.created", task: over.task ?? aTask(), by }),
  statusChanged: (over: Over & { task?: EventTask } = {}): OrganizationEvent => ({ ...head(over), type: "task.status_changed", task: over.task ?? aTask({ status: "done" }), before: "in_progress", after: "done", by }),
  commentPosted: (over: Over & { task?: EventTask } = {}): OrganizationEvent => ({ ...head(over), type: "task.comment_posted", task: over.task ?? aTask(), commentId: ids.comment, author: by, summary: "Draft is ready" }),
  taskUpdated: (over: Over = {}): OrganizationEvent => ({ ...head(over), type: "task.updated", task: aTask(), change: "assigned", by }),
  requestWaiting: (over: Over & { task?: EventTask; title?: string; category?: "approval" | "question" | "held_tool" | "held_hire"; kind?: "questions" | "approve"; reads?: "plan" | "deliverable" | null } = {}): OrganizationEvent => ({
    ...head(over),
    type: "request.waiting",
    task: over.task ?? aTask(),
    request: { id: ids.event1, kind: over.kind ?? "questions", category: over.category ?? "question", title: over.title ?? "Which tone should the post use?", reads: over.reads ?? null, documentId: null, held: null },
    agent,
  }),
  requestSettled: (over: Over = {}): OrganizationEvent => ({ ...head(over), type: "request.settled", task: aTask(), requestId: ids.event1, by: { kind: "user", id: ids.operator, name: "Chris" } }),
  stageChanged: (over: Over & { businessFunctionId?: string | null; taskId?: string | null } = {}): OrganizationEvent => ({
    ...head(over),
    type: "work_product.stage_changed",
    workProduct: { id: ids.document, title: "Launch post", businessFunctionId: over.businessFunctionId === undefined ? ids.functionId : over.businessFunctionId },
    stage: { id: ids.document2, name: "Review" },
    change: "moved",
    taskId: over.taskId === undefined ? ids.task1 : over.taskId,
    by,
  }),
};

/** jsdom has no EventSource. This one hands the test every source the page opened. */
export function fakeEventSource() {
  const sources: FakeEventSource[] = [];
  class FakeEventSource {
    onopen: (() => void) | null = null;
    onerror: (() => void) | null = null;
    closed = false;
    readonly listeners = new Map<string, (e: { data: string }) => void>();
    constructor(public url: string) {
      sources.push(this);
    }
    addEventListener(name: string, cb: (e: { data: string }) => void) {
      this.listeners.set(name, cb);
    }
    removeEventListener(name: string) {
      this.listeners.delete(name);
    }
    close() {
      this.closed = true;
    }
    /** Sends one frame, as the server writes it: the SSE event name is the type. */
    send(event: OrganizationEvent | { type: string; [key: string]: unknown }) {
      this.listeners.get(event.type)?.({ data: JSON.stringify(event) });
    }
  }
  (globalThis as { EventSource?: unknown }).EventSource = FakeEventSource;
  return { sources, latest: () => sources[sources.length - 1]! };
}
