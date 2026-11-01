import type { MiddlewareHandler } from "hono";
import type { Database } from "@hindsight-os/db";
import type { AppEnv } from "../env";
import { NotFoundError } from "../errors";
import { findTaskByIdentifier } from "../repos/tasks";
import { parseBearer } from "./agent-keys";
import type { PrincipalResolver } from "./current-actor";

/**
 * Run six, fault 12: four agent calls failed with "BATTLE-7 is not an id".
 *
 * An agent reads identifiers in its prompt, in the thread and in the documents. Every route takes a task's id. So an
 * agent's call is read once before routing: each task slot in the path, the query and the JSON body that holds an
 * identifier gets the task's id instead, and the call goes to the routes again. A call that names no identifier
 * passes through untouched. An identifier that names no task of the agent's organization is a 404 that names it.
 */
const IDENTIFIER = /^[A-Z][A-Z0-9]*-[1-9][0-9]*$/;

/** The path segment after one of these names a task. */
const TASK_SEGMENTS: readonly (readonly string[])[] = [
  ["api", "v1", "companies", "*", "tasks"],
  ["api", "v1", "agents", "me", "tasks"],
  ["api", "v1", "agents", "me", "supervision", "tasks"],
];

/** The body and query fields that hold one task. `ownerId` holds one only beside `ownerKind: "task"`. */
const TASK_FIELDS = ["taskId", "parentTaskId", "relatedTaskId", "blockerTaskId"] as const;
const TASK_LISTS = ["blockedByTaskIds", "taskIds"] as const;

export function taskIdentifierResolver(db: Database, principal: PrincipalResolver, dispatch: (request: Request) => Promise<Response>): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (parseBearer(c.req.header("authorization")) === null) return next();
    const url = new URL(c.req.url);
    const segments = url.pathname.split("/").filter(Boolean);
    const pathSlots = TASK_SEGMENTS.flatMap((prefix) => (prefix.every((want, i) => want === "*" || segments[i] === want) && segments.length > prefix.length && IDENTIFIER.test(segments[prefix.length]!) ? [prefix.length] : []));
    const queryNames = [...TASK_FIELDS, "ownerId"].filter((name) => {
      const value = url.searchParams.get(name);
      return value !== null && IDENTIFIER.test(value) && (name !== "ownerId" || url.searchParams.get("ownerKind") === "task");
    });
    const isJson = (c.req.header("content-type") ?? "").includes("application/json") && c.req.method !== "GET";
    const text = isJson ? await c.req.raw.clone().text() : "";
    let body: Record<string, unknown> | null = null;
    if (text) {
      try {
        const parsed = JSON.parse(text) as unknown;
        body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
      } catch {
        body = null;
      }
    }
    const bodyNames = body ? bodyIdentifierFields(body) : [];
    if (pathSlots.length === 0 && queryNames.length === 0 && bodyNames.length === 0) return next();

    const p = await principal(c);
    if (p.kind !== "agent") return next();
    const cache = new Map<string, string>();
    const resolve = async (identifier: string): Promise<string> => {
      const known = cache.get(identifier);
      if (known) return known;
      const task = await findTaskByIdentifier(db, p.companyId, identifier);
      if (!task) throw new NotFoundError(`No task in this organization is ${identifier}.`, { identifier });
      cache.set(identifier, task.id);
      return task.id;
    };
    for (const at of pathSlots) segments[at] = await resolve(segments[at]!);
    url.pathname = `/${segments.join("/")}`;
    for (const name of queryNames) url.searchParams.set(name, await resolve(url.searchParams.get(name)!));
    if (body) {
      for (const name of bodyNames) {
        const value = body[name];
        if (typeof value === "string") body[name] = await resolve(value);
        else if (Array.isArray(value)) body[name] = await Promise.all(value.map((item) => (typeof item === "string" && IDENTIFIER.test(item) ? resolve(item) : item)));
      }
    }
    const headers = new Headers(c.req.raw.headers);
    headers.set("x-request-id", c.get("requestId"));
    const init: RequestInit = { method: c.req.method, headers, ...(body ? { body: JSON.stringify(body) } : text ? { body: text } : {}) };
    return dispatch(new Request(url.toString(), init));
  };
}

function bodyIdentifierFields(body: Record<string, unknown>): string[] {
  const names: string[] = [];
  for (const name of TASK_FIELDS) if (typeof body[name] === "string" && IDENTIFIER.test(body[name] as string)) names.push(name);
  if (body.ownerKind === "task" && typeof body.ownerId === "string" && IDENTIFIER.test(body.ownerId)) names.push("ownerId");
  for (const name of TASK_LISTS) {
    const value = body[name];
    if (Array.isArray(value) && value.some((item) => typeof item === "string" && IDENTIFIER.test(item))) names.push(name);
  }
  return names;
}
