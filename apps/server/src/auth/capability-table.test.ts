import { beforeAll, describe, expect, it } from "vitest";
import { CAPABILITIES, type Capability } from "@hindsight-os/shared";
import { createTestContext, type TestContext } from "../test/harness";
import { COMPANY_ITSELF, ROUTE_CAPABILITIES, UNGATED_COMPANY_WRITES, buildMatcher, gateFor } from "./capability-table";
import { registeredCompanyRoutes } from "./capabilities";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});

const PREFIX = "/api/v1/companies/{companyId}/";

/** Every company-scoped write the server actually serves, read from the document it publishes. */
async function servedWrites(): Promise<string[]> {
  const doc = await (await ctx.request("GET", "/openapi.json")).json();
  const rows: string[] = [];
  for (const [path, operations] of Object.entries(doc.paths as Record<string, Record<string, unknown>>)) {
    // `/companies/{id}` is the company row itself and reaches the same guard, because the middleware's `*`
    // matches an empty rest. It is spelled `{id}` rather than `{companyId}`, so it needs naming explicitly.
    const root = path === "/api/v1/companies/{id}";
    if (!path.startsWith(PREFIX) && !root) continue;
    for (const method of Object.keys(operations)) {
      const upper = method.toUpperCase();
      if (upper === "GET" || upper === "HEAD" || upper === "OPTIONS") continue;
      rows.push(`${upper} ${root ? COMPANY_ITSELF : path.slice(PREFIX.length)}`);
    }
  }
  return rows.sort();
}

describe("the route capability table", () => {
  /**
   * The test this table exists for.
   *
   * Without it the gate is only as good as the memory of whoever adds the next route: a write with no entry
   * would have to be noticed by a human, and the failure mode is an open door rather than a broken page. With
   * it, adding a route without deciding who may call it fails the suite.
   */
  it("covers exactly the company-scoped writes the server serves — no more, no fewer", async () => {
    const declared = [...ROUTE_CAPABILITIES.map(([method, path]) => `${method} ${path}`), ...UNGATED_COMPANY_WRITES.map(([method, path]) => `${method} ${path}`)].sort();
    expect(declared).toEqual(await servedWrites());
  });

  it("names only capabilities that exist", () => {
    const known = new Set<string>(CAPABILITIES);
    for (const [, path, capability] of ROUTE_CAPABILITIES) expect(known.has(capability), `${path} wants ${capability}`).toBe(true);
  });

  it("refuses a write it has never heard of, rather than letting it through", () => {
    expect(gateFor("POST", "something/nobody/declared")).toEqual({ kind: "unmapped" });
  });

  it("matches a value against a placeholder, and only within one segment", () => {
    expect(gateFor("PATCH", "tasks/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01")).toEqual({ kind: "capability", capability: "tasks:write" });
    // A placeholder must not swallow a slash, or `tasks/{id}` would answer for `tasks/{id}/comments`.
    expect(gateFor("PATCH", "tasks/one/two")).toEqual({ kind: "unmapped" });
  });

  /**
   * Marking something read is deliberately only `company:read`, and it sits under `tasks/{id}`, whose
   * authority is `tasks:write`. Different lengths, so the shipped table separates them on segment count.
   */
  it("keeps the personal, non-mutating writes at company:read", () => {
    expect(gateFor("PUT", "tasks/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01/read")).toEqual({ kind: "capability", capability: "company:read" });
    expect(gateFor("POST", "tasks/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01/dismiss")).toEqual({ kind: "capability", capability: "company:read" });
  });

  /**
   * The ordering rule, proved against a collision the shipped table does not yet contain.
   *
   * Written this way on purpose: asserting it against the real table would pass whatever the sort did, because
   * no two of its patterns share a length today. The first person to add `secrets/import/rotate` beside
   * `secrets/{key}/rotate` needs this rule to already be true and already be tested.
   */
  it("prefers the pattern that guessed least when two of the same length could match", () => {
    const match = buildMatcher(
      [
        ["POST", "secrets/{key}/rotate", "secrets:write"],
        ["POST", "secrets/import/rotate", "company:import"],
      ],
      [],
    );
    expect(match("POST", "secrets/import/rotate")).toEqual({ kind: "capability", capability: "company:import" });
    expect(match("POST", "secrets/openai/rotate")).toEqual({ kind: "capability", capability: "secrets:write" });
  });

  it("leaves asking to join ungated, because the asker is by definition not a member", () => {
    expect(gateFor("POST", "join-requests")).toEqual({ kind: "ungated" });
    // Deciding one is not: that is the company's move, not the asker's.
    expect(gateFor("POST", "join-requests/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01/approve")).toEqual({ kind: "capability", capability: "members:manage" });
  });

  it("keeps every sharp control out of reach of an operator", () => {
    const sharp: Capability[] = ["agents:configure", "secrets:write", "tools:configure", "policies:configure", "budgets:configure", "connections:configure"];
    const guarded = new Set(ROUTE_CAPABILITIES.filter(([, , capability]) => sharp.includes(capability)).map(([, path]) => path));
    // The routes an attacker would reach for, each named so this fails if one is ever re-mapped to something softer.
    for (const path of ["agents/{id}", "agents/{id}/trust", "secrets/{key}", "tool-policies", "tool-profiles", "aggregators/{provider}"]) {
      expect(guarded.has(path), `${path} is no longer behind a sharp capability`).toBe(true);
    }
  });
});

describe("knowing a route from a path", () => {
  it("recognises a registered company route, whatever spelling each side uses", () => {
    const is = registeredCompanyRoutes([
      { method: "PATCH", path: "/api/v1/companies/:companyId/tasks/:id" },
      { method: "POST", path: "/api/v1/companies/:companyId/tool-profiles/:id/entries" },
      { method: "DELETE", path: "/api/v1/companies/:id" },
    ]);
    expect(is("PATCH", "tasks/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01")).toBe(true);
    expect(is("POST", "tool-profiles/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01/entries")).toBe(true);
    expect(is("DELETE", COMPANY_ITSELF)).toBe(true);
  });

  /**
   * The reason this exists. Before it, `POST /companies/{id}/interactions/{id}/cancel` — a route that was
   * deliberately never built — answered 403 "no capability declared" instead of 404, which is both the wrong
   * answer and a disclosure: it tells an unauthorised caller which paths are real.
   */
  it("does not recognise a path nobody registered, so it stays a 404", () => {
    const is = registeredCompanyRoutes([{ method: "POST", path: "/api/v1/companies/:companyId/interactions/:id/accept" }]);
    expect(is("POST", "interactions/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01/cancel")).toBe(false);
    expect(is("POST", "interactions/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01/accept")).toBe(true);
  });

  it("ignores the middleware mounts, which match everything and mean nothing", () => {
    const is = registeredCompanyRoutes([
      { method: "ALL", path: "/api/v1/companies/:companyId/*" },
      { method: "GET", path: "/api/v1/companies/:companyId/*" },
    ]);
    expect(is("POST", "anything")).toBe(false);
  });
});
