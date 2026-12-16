import { describe, expect, it, vi } from "vitest";
import type { Database } from "@hindsightai/db";
import { silentLog } from "../support/harness";
import { agentActionAuditor, shapeOf } from "../../src/auth/agent-audit";

/** The two things the resolver reads off a context, and a response to inspect afterwards. */
function context(method: string, path: string, status = 201) {
  return {
    req: { method, path, header: (name: string) => (name.toLowerCase() === "authorization" ? "Bearer flywheel_ak_test" : undefined) },
    res: new Response(JSON.stringify({ ok: true }), { status, headers: { "content-type": "application/json" } }),
    set: () => {},
    get: () => undefined,
  } as never;
}

const agentPrincipal = (async () => ({ kind: "agent" as const, agentId: "a", companyId: "c", keyId: "k", claims: [], runId: null, taskId: null })) as never;

describe("the agent action auditor", () => {
  /**
   * The property that matters most, and the one that cannot be tested against a real database without
   * breaking its schema — which is exactly what a first attempt at this test did, leaving a `check (false)`
   * behind that failed every insert in the suite afterwards.
   *
   * A fake writer that throws proves it without touching anything.
   */
  it("does not fail the action when the audit row cannot be written", async () => {
    const db = { insert: () => ({ values: () => Promise.reject(new Error("no")) }) } as unknown as Database;
    const middleware = agentActionAuditor(db, agentPrincipal, silentLog);
    const next = vi.fn(async () => {});
    await expect(middleware(context("POST", "/api/v1/agents/me/tasks"), next)).resolves.toBeUndefined();
    expect(next).toHaveBeenCalledOnce();
  });

  it("records nothing for a read, without even resolving who is asking", async () => {
    const insert = vi.fn();
    const db = { insert } as unknown as Database;
    const principal = vi.fn();
    const middleware = agentActionAuditor(db, principal as never, silentLog);
    await middleware(context("GET", "/api/v1/agents/me/tasks"), async () => {});
    expect(insert).not.toHaveBeenCalled();
    expect(principal).not.toHaveBeenCalled();
  });

  it("records nothing when the caller is not an agent", async () => {
    const insert = vi.fn();
    const db = { insert } as unknown as Database;
    const asUser = (async () => ({ kind: "user" as const, user: { id: "u" } })) as never;
    await agentActionAuditor(db, asUser, silentLog)(context("POST", "/api/v1/agents/me/tasks"), async () => {});
    expect(insert).not.toHaveBeenCalled();
  });

  it("reads the refusal's code out of the body rather than storing a number", async () => {
    const captured: Record<string, unknown>[] = [];
    const db = { insert: () => ({ values: async (row: Record<string, unknown>) => void captured.push(row) }) } as unknown as Database;
    const forbidden = {
      req: { method: "POST", path: "/api/v1/agents/me/tasks", header: (name: string) => (name.toLowerCase() === "authorization" ? "Bearer flywheel_ak_test" : undefined) },
      res: new Response(JSON.stringify({ error: { code: "missing_claim", details: { claim: "tasks:write" } } }), { status: 403, headers: { "content-type": "application/json" } }),
      set: () => {},
      get: () => undefined,
    };
    await agentActionAuditor(db, agentPrincipal, silentLog)(forbidden as never, async () => {});
    expect(captured[0]).toMatchObject({ status: 403, result: "missing_claim" });
    expect(forbidden.res.headers.get("content-type")).toBe("application/json");
    expect(await forbidden.res.json()).toEqual({ error: { code: "missing_claim", details: { claim: "tasks:write" } } });
  });

  it("falls back to the status when the body is not readable, rather than losing the row", async () => {
    const captured: Record<string, unknown>[] = [];
    const db = { insert: () => ({ values: async (row: Record<string, unknown>) => void captured.push(row) }) } as unknown as Database;
    const opaque = {
      req: { method: "POST", path: "/api/v1/agents/me/tasks", header: (name: string) => (name.toLowerCase() === "authorization" ? "Bearer flywheel_ak_test" : undefined) },
      res: new Response("not json", { status: 502 }),
      set: () => {},
      get: () => undefined,
    };
    await agentActionAuditor(db, agentPrincipal, silentLog)(opaque as never, async () => {});
    expect(captured[0]).toMatchObject({ status: 502, result: "status_502" });
    expect(await opaque.res.text()).toBe("not json");
  });

  it("records nothing for a call with no bearer, without resolving who is asking", async () => {
    const insert = vi.fn();
    const principal = vi.fn();
    const noBearer = { req: { method: "POST", path: "/api/v1/companies/c/projects", header: () => undefined }, res: new Response(null, { status: 201 }), set: () => {}, get: () => undefined } as never;
    await agentActionAuditor({ insert } as unknown as Database, principal as never, silentLog)(noBearer, async () => {});
    expect(insert).not.toHaveBeenCalled();
    expect(principal).not.toHaveBeenCalled();
  });

  it("records the task the path names before the task of the run", async () => {
    const captured: Record<string, unknown>[] = [];
    const db = { insert: () => ({ values: async (row: Record<string, unknown>) => void captured.push(row) }) } as unknown as Database;
    const onRunTask = (async () => ({ kind: "agent" as const, agentId: "a", companyId: "c", keyId: "k", claims: [], runId: "r", taskId: "run-task" })) as never;
    const task = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01";
    await agentActionAuditor(db, onRunTask, silentLog)(context("POST", `/api/v1/companies/c/tasks/${task}/comments`), async () => {});
    await agentActionAuditor(db, onRunTask, silentLog)(context("POST", "/api/v1/agents/me/documents"), async () => {});
    expect(captured.map((row) => row.taskId)).toEqual([task, "run-task"]);
  });

  it("keeps the shape of a path and never an id", () => {
    expect(shapeOf("/api/v1/agents/me/tasks/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01/release")).toBe("/agents/me/tasks/{id}/release");
    expect(shapeOf("/api/v1/companies/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01/tasks/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f02")).toBe("/companies/{id}/tasks/{id}");
  });
});
