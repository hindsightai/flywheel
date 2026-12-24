import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { streamSSE } from "hono/streaming";
import type { OrganizationEvent } from "@hindsightai/shared";
import type { Database } from "@hindsightai/db";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { CompanyService } from "../services/companies";
import type { OrganizationEventBus, PublishedEvent } from "../services/organization-events";
import { isParticipant } from "../services/task-participation";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

/**
 * Everything notable in this organization, for every open page of it.
 *
 * Each frame is one `OrganizationEvent`: the SSE `event` is its `type` and the SSE `id` is its `id`. A page
 * refreshes the data the event touches. A toast speaks only about an event marked `forYou`.
 *
 * No replay. An event from before the page opened is history, and the page already read history when it loaded.
 */
const organizationStreamRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/events/stream",
  tags: ["Runs"],
  summary: "Server-sent events: the live events of this organization (runs, tasks, comments, requests, work products)",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "text/event-stream of OrganizationEvent frames; `event` is the type, `id` the event id", content: { "text/event-stream": { schema: z.string() } } }, 404: errorResponse("Organization not found") },
});

/** A comment frame this often, so a proxy keeps an idle stream open. */
export const KEEPALIVE_MS = 25_000;

export function organizationEventRoutes(deps: { bus: OrganizationEventBus; principal: PrincipalResolver; db: Database; companies: Pick<CompanyService, "get">; keepaliveMs?: number }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(organizationStreamRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    await deps.companies.get(companyId); // 404 before the stream opens
    const reader = await requireUser(deps.principal, c);
    /**
     * One participation answer per task for the life of the stream.
     *
     * Participation only grows while somebody watches. A reader who comments or answers on a task joins it, so
     * the cache turns true for that task at that event.
     */
    const decided = new Map<string, Promise<boolean>>();
    const participates = (taskId: string): Promise<boolean> => {
      const cached = decided.get(taskId) ?? isParticipant(deps.db, companyId, taskId, reader.id);
      decided.set(taskId, cached);
      return cached;
    };
    /**
     * Whether a toast may speak about this event to this reader.
     *
     * Every frame goes to every reader, so every open page refreshes. A task's events are for the people who
     * are part of it, and a run is also for the person whose answer started it. An event with no task is for
     * everybody, because there is no task to be left out of.
     */
    const forYou = async ({ event, audience }: PublishedEvent): Promise<boolean> => {
      if (audience.silent) return false;
      const taskId = audience.taskId;
      if (!taskId) return true;
      const actedHere = (event.type === "task.comment_posted" && event.author.id === reader.id) || (event.type === "request.settled" && event.by.id === reader.id);
      if (actedHere) decided.set(taskId, Promise.resolve(true));
      if (audience.answeredBy === reader.id) return true;
      return participates(taskId);
    };

    const response = streamSSE(c, async (stream) => {
      const queue: PublishedEvent[] = [];
      let notify: (() => void) | null = null;
      const off = deps.bus.subscribe(companyId, (item) => {
        queue.push(item);
        notify?.();
      });
      stream.onAbort(() => {
        off();
        notify?.();
      });
      try {
        let lastPing = Date.now();
        while (!stream.aborted) {
          const item = queue.shift();
          if (item) {
            const event: OrganizationEvent = { ...item.event, forYou: await forYou(item) };
            await stream.writeSSE({ event: event.type, id: event.id, data: JSON.stringify(event) });
            continue;
          }
          if (Date.now() - lastPing > (deps.keepaliveMs ?? KEEPALIVE_MS)) {
            await stream.write(": ping\n\n"); // a comment frame: an EventSource never dispatches it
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
    // The same proxy hints as the run stream: a compressing proxy holds the frames otherwise.
    response.headers.set("cache-control", "no-cache, no-transform");
    response.headers.set("x-accel-buffering", "no");
    return response;
  });
  return app;
}
