import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { LiveRuns, Run, RunEventList, RunEventsQuery, RunList, RunListQuery, RunLogChunk, RunLogRange, TERMINAL_RUN_STATUSES, WakeupResult, WatchdogDecision, WatchdogDecisionCreate, WatchdogDecisionList, type RunEvent } from "@hindsight-os/shared";
import type { Database } from "@hindsight-os/db";
import { requireUser, type CurrentActorResolver, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { ForbiddenError } from "../errors";
import type { RunEventBus } from "../runtime/event-bus";
import type { RunService } from "../runtime/runs";
import type { CompanyService } from "../services/companies";
import type { Watchdog } from "../runtime/watchdog";
import { isParticipant } from "../services/task-participation";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Runs"];
const runJson = (description: string) => ({ description, content: { "application/json": { schema: Run } } });

const listRoute = createRoute({ method: "get", path: "/api/v1/companies/{companyId}/runs", tags, summary: "Runs, newest first, with agent, task, and status filters", request: { params: CompanyIdParam, query: RunListQuery }, responses: { 200: { description: "Runs", content: { "application/json": { schema: RunList } } }, 404: errorResponse("Company not found") } });
const liveRoute = createRoute({ method: "get", path: "/api/v1/companies/{companyId}/runs/live", tags, summary: "Queued and running runs with their agent and task", request: { params: CompanyIdParam }, responses: { 200: { description: "Live runs", content: { "application/json": { schema: LiveRuns } } } } });
const getRoute = createRoute({ method: "get", path: "/api/v1/companies/{companyId}/runs/{id}", tags, summary: "One run", request: { params: CompanyScopedIdParam }, responses: { 200: runJson("Run"), 404: errorResponse("Not found") } });
const eventsRoute = createRoute({ method: "get", path: "/api/v1/companies/{companyId}/runs/{id}/events", tags, summary: "Run events after a sequence number", request: { params: CompanyScopedIdParam, query: RunEventsQuery }, responses: { 200: { description: "Events", content: { "application/json": { schema: RunEventList } } }, 404: errorResponse("Not found") } });
const logRoute = createRoute({ method: "get", path: "/api/v1/companies/{companyId}/runs/{id}/log", tags, summary: "A byte range of the raw run output", request: { params: CompanyScopedIdParam, query: RunLogRange }, responses: { 200: { description: "Log bytes", content: { "application/json": { schema: RunLogChunk } } }, 404: errorResponse("Not found") } });
const cancelRoute = createRoute({ method: "post", path: "/api/v1/companies/{companyId}/runs/{id}/cancel", tags, summary: "Cancel a queued, scheduled, or running run", request: { params: CompanyScopedIdParam }, responses: { 200: runJson("Cancelled or cancel requested"), 404: errorResponse("Not found"), 409: errorResponse("Already finished") } });
const retryNowRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/runs/{id}/retry-now",
  tags,
  summary: "Retry a scheduled or failed run now (operator only)",
  request: { params: CompanyScopedIdParam },
  responses: { 202: { description: "Retry wake enqueued", content: { "application/json": { schema: WakeupResult } } }, 403: errorResponse("Operator only"), 404: errorResponse("Not found"), 409: errorResponse("Not retryable, or retries exhausted") },
});
const decisionsRoute = createRoute({ method: "get", path: "/api/v1/companies/{companyId}/runs/{id}/watchdog-decisions", tags, summary: "Decisions taken on a silent run, newest first", request: { params: CompanyScopedIdParam }, responses: { 200: { description: "Decisions", content: { "application/json": { schema: WatchdogDecisionList } } }, 404: errorResponse("Not found") } });
const decideRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/runs/{id}/watchdog-decisions",
  tags,
  summary: "Snooze the silence warning, dismiss it for this run, or stop the run (it is retried)",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: WatchdogDecisionCreate } } } },
  responses: { 201: { description: "Recorded", content: { "application/json": { schema: WatchdogDecision } } }, 400: errorResponse("snooze needs snoozeMinutes"), 404: errorResponse("Not found"), 409: errorResponse("Run is not running") },
});
const streamRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/runs/{id}/events/stream",
  tags,
  summary: "Server-sent events: replays events after `after`, then streams new ones until the client disconnects",
  request: { params: CompanyScopedIdParam, query: z.object({ after: z.coerce.number().int().min(0).default(0) }) },
  responses: { 200: { description: "text/event-stream of RunEvent frames; `event` is the kind, `id` the seq", content: { "text/event-stream": { schema: z.string() } } }, 404: errorResponse("Not found") },
});

/**
 * Everything notable happening in this company, for a client that is on some other page.
 *
 * The one stream whose consumer is not already watching a particular run or task: the live toasts, which exist
 * so an operator on the Documents page still learns that a run has failed. It carries terminal `status` frames
 * and nothing else — a stream of every assistant token to every page would be a firehose nobody reads, and
 * `/runs/{id}/events/stream` is still there for a client that wants one run in full.
 *
 * No replay. A toast about something that finished before the page was opened is a notification about history;
 * the inbox and the Overview are where history is read.
 */
const companyStreamRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/events/stream",
  tags,
  summary: "Server-sent events: the terminal status frames of this company's runs, for a page that is watching none of them",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "text/event-stream of RunEvent frames; `event` is the kind, `id` the seq", content: { "text/event-stream": { schema: z.string() } } }, 404: errorResponse("Company not found") },
});

export interface StreamOptions {
  /** The bus channel to subscribe to: a run id, or `company:<id>` for a task's runs. */
  channel: string;
  /** Persisted events to replay before the live frames (empty for a task-wide stream). */
  replay: () => Promise<RunEvent[]>;
  /** Keeps only the frames this stream is about; the run stream takes everything on its channel. */
  accept?: ((event: RunEvent) => boolean) | undefined;
  /**
   * A second filter, asked just before a frame is written, for a question the subscription cannot answer
   * synchronously — whether this particular reader is part of the task the frame is about.
   *
   * Separate from `accept` rather than making that async, because the two do different jobs at different
   * moments: `accept` decides what this stream is *for* and runs on the bus callback; this decides what this
   * *reader* may be told and needs the database. Merging them would put a query on the publish path of every
   * subscriber, including the ones that do not care.
   */
  allow?: ((event: RunEvent) => Promise<boolean>) | undefined;
  /** Keepalive interval; 15 s in the product, shorter in a test. */
  pingMs?: number | undefined;
}

/**
 * One SSE loop for the run stream and the task stream: replay, then drain the bus queue, a `: ping` comment every 15 s and
 * waking at most every 250 ms so an aborted client is noticed and its listener dropped promptly.
 */
export function streamRunEvents(c: Context<AppEnv>, bus: RunEventBus, options: StreamOptions): Response {
  const response = streamSSE(c, async (stream) => {
    let cursor = 0;
    const queue: RunEvent[] = [];
    let notify: (() => void) | null = null;
    const off = bus.subscribe(options.channel, (event) => {
      if (options.accept && !options.accept(event)) return;
      queue.push(event);
      notify?.();
    });
    stream.onAbort(() => {
      off();
      notify?.();
    });
    try {
      // Replay first, so nothing between the GET and the subscribe is lost; the bus queue catches up after.
      for (const event of await options.replay()) {
        await stream.writeSSE({ event: event.kind, id: String(event.seq), data: JSON.stringify(event) });
        cursor = event.seq;
      }
      let lastPing = Date.now();
      while (!stream.aborted) {
        const event = queue.shift();
        if (event) {
          if ((event.seq === 0 || event.seq > cursor) && (!options.allow || (await options.allow(event)))) {
            await stream.writeSSE({ event: event.kind, id: String(event.seq), data: JSON.stringify(event) });
            if (event.seq > 0) cursor = event.seq;
          }
          continue;
        }
        if (Date.now() - lastPing > (options.pingMs ?? 15_000)) {
          await stream.write(": ping\n\n"); // a comment frame: keeps proxies awake and is never dispatched to an EventSource listener
          lastPing = Date.now();
        }
        await new Promise<void>((resolve) => {
          notify = resolve;
          setTimeout(resolve, 250); // short, so an aborted client is noticed and its listener dropped promptly
        });
        notify = null;
      }
    } finally {
      off();
    }
  });
  // streamSSE writes `Cache-Control: no-cache` itself, which is not enough in front of a proxy that compresses:
  // `next start` gzips the proxied /api response and then holds the frames in its compression buffer, so the browser
  // sees nothing until the stream closes. Both hints below are the standard opt-outs (the compression middleware
  // skips `no-transform`; nginx and friends read `x-accel-buffering`).
  response.headers.set("cache-control", "no-cache, no-transform");
  response.headers.set("x-accel-buffering", "no");
  return response;
}

export function runRoutes(deps: { runs: RunService; bus: RunEventBus; watchdog: Watchdog; currentActor: CurrentActorResolver; principal: PrincipalResolver; db: Database; companies: Pick<CompanyService, "get"> }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json(await deps.runs.list(c.req.valid("param").companyId, c.req.valid("query")), 200));
  app.openapi(liveRoute, async (c) => c.json(await deps.runs.live(c.req.valid("param").companyId), 200));
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.runs.get(companyId, id), 200);
  });
  app.openapi(eventsRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const { after, limit } = c.req.valid("query");
    return c.json(await deps.runs.events(companyId, id, after, limit), 200);
  });
  app.openapi(logRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const { offset, limitBytes } = c.req.valid("query");
    c.header("cache-control", "no-cache, no-store");
    return c.json(await deps.runs.readLog(companyId, id, offset, limitBytes), 200);
  });
  app.openapi(cancelRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.runs.requestCancel(companyId, id, "Cancelled by the operator"), 200);
  });
  app.openapi(retryNowRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = await deps.currentActor(c);
    if (actor.kind !== "user") throw new ForbiddenError("Only the operator can retry a run");
    return c.json(await deps.runs.retryNow(companyId, id, actor), 202);
  });
  app.openapi(decisionsRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.watchdog.list(companyId, id), 200);
  });
  app.openapi(decideRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.watchdog.decide(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 201);
  });
  app.openapi(streamRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const { after } = c.req.valid("query");
    await deps.runs.get(companyId, id); // 404 before the stream opens
    return streamRunEvents(c, deps.bus, { channel: id, replay: async () => (await deps.runs.events(companyId, id, after, 1000)).items });
  });
  app.openapi(companyStreamRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    await deps.companies.get(companyId); // 404 before the stream opens, as the per-run stream does
    const reader = await requireUser(deps.principal, c);
    /**
     * One answer per task for the life of the stream.
     *
     * Participation can only grow while somebody is watching — a comment adds a participant, nothing removes
     * one — so a cached `true` can never become wrong, and a cached `false` is at worst one missed toast for
     * somebody who joined the conversation seconds ago and is therefore looking at the task anyway.
     */
    const decided = new Map<string, Promise<boolean>>();
    return streamRunEvents(c, deps.bus, {
      channel: `company:${companyId}`,
      replay: async () => [],
      // Terminal frames only. A run that has only just started is already visible in the standing signal.
      accept: (event) => event.kind === "status" && TERMINAL_RUN_STATUSES.includes(String(event.data.status)),
      /**
       * Paperclip's participation rule, now that there is more than one person to apply it to.
       *
       * A run with no task is company-wide work and reaches everybody: there is no task to be part of, so
       * there is nobody it is not for.
       */
      allow: async (event) => {
        const taskId = typeof event.data.taskId === "string" ? event.data.taskId : null;
        if (!taskId) return true;
        const cached = decided.get(taskId) ?? isParticipant(deps.db, companyId, taskId, reader.id);
        decided.set(taskId, cached);
        return cached;
      },
    });
  });
  return app;
}
