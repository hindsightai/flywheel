import type { EventAgent, EventTask, OrganizationEvent, OrganizationEventOf, RunProduced } from "@hindsight-os/shared";

/**
 * What a toast says about one event, before the words. Null when the event gets no toast.
 *
 * A feed of every event is the same as no feed: a person stops reading it and misses the one that counts. So a
 * toast speaks only about a start the person cares about, a finish that left something for them, a request that
 * waits on them, and a run that stopped badly.
 */
export type ToastPlan =
  | { kind: "approval"; threadId: string; teamSlug: string | null; subject: string }
  | { kind: "started"; agent: EventAgent; task: EventTask }
  | { kind: "finished"; agent: EventAgent; task: EventTask; produced: RunProduced }
  | { kind: "stopped"; status: "failed" | "cancelled"; agent: EventAgent | null; task: EventTask | null }
  | { kind: "waiting"; event: OrganizationEventOf<"request.waiting"> };

export interface ToastContext {
  /** The path on screen. A task on screen gets no toast: the page itself updates. */
  pathname: string;
  /** When the page opened, in milliseconds. An event from before it is history. */
  openedAt: number;
  /** No toast before this time. A reconnect sets it two seconds ahead. */
  quietUntil: number;
  now: number;
}

/** The server clock and the browser clock can differ. An event this much older than the page still counts. */
export const CLOCK_SKEW_MS = 30_000;
/** After a reconnect, toasts wait this long. Events that arrive in a burst then refresh the page only. */
export const RECONNECT_QUIET_MS = 2_000;

const onScreen = (pathname: string, task: Pick<EventTask, "identifier"> | null): boolean =>
  task !== null && (pathname.includes(`/tasks/${task.identifier}`) || pathname.includes(`/review/${task.identifier}`));

const leftSomething = (produced: RunProduced): boolean => produced.waiting > 0 || produced.documents > 0 || produced.workProducts > 0;

export function planToast(event: OrganizationEvent, ctx: ToastContext): ToastPlan | null {
  if (Date.parse(event.at) < ctx.openedAt - CLOCK_SKEW_MS) return null;
  if (ctx.now < ctx.quietUntil) return null;
  switch (event.type) {
    case "run.started":
      // A routine's start is the clock doing its job. A start on a task the person is not part of is not news to them.
      if (!event.forYou || !event.task || event.run.routine || onScreen(ctx.pathname, event.task)) return null;
      return { kind: "started", agent: event.agent, task: event.task };
    case "run.ended": {
      if (!event.forYou || onScreen(ctx.pathname, event.task)) return null;
      const status = event.run.status;
      if (status === "failed" || status === "cancelled") return { kind: "stopped", status, agent: event.agent.name ? event.agent : null, task: event.task };
      // A retry is coming, and a wait is never shown as a failure. A routine success is routine.
      if (status !== "completed" || event.run.routine || !event.task || !leftSomething(event.produced)) return null;
      return { kind: "finished", agent: event.agent, task: event.task, produced: event.produced };
    }
    case "request.waiting":
      // Every request waits on a person, whoever made the task: Waiting on you lists them all.
      if (event.request.kind === "approve" || onScreen(ctx.pathname, event.task)) return null;
      return { kind: "waiting", event };
    default:
      return null;
  }
}

/**
 * The noise limit: each event id once, and at most three toasts in ten seconds. The rest fold into one toast.
 */
export class ToastGate {
  private readonly seen = new Set<string>();
  private shown: number[] = [];
  private foldedCount = 0;
  private foldedRequest = false;
  constructor(
    private readonly limit = 3,
    private readonly windowMs = 10_000,
  ) {}

  /** Whether an event id was already seen. It marks the id seen. */
  firstTime(id: string): boolean {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    return true;
  }

  /** `show`, or `fold` with the count of folded toasts in this window. */
  admit(plan: ToastPlan, now: number): { verdict: "show" } | { verdict: "fold"; count: number; request: boolean } {
    this.shown = this.shown.filter((at) => now - at < this.windowMs);
    if (this.shown.length === 0) {
      this.foldedCount = 0;
      this.foldedRequest = false;
    }
    if (this.shown.length < this.limit) {
      this.shown.push(now);
      return { verdict: "show" };
    }
    this.foldedCount += 1;
    this.foldedRequest ||= plan.kind === "waiting" || plan.kind === "approval";
    return { verdict: "fold", count: this.foldedCount, request: this.foldedRequest };
  }
}
