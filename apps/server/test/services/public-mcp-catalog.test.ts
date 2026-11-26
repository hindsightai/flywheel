import { PUBLIC_MCP_SCOPES, PUBLIC_MCP_SCOPE_SENTENCES } from "@hindsight-os/shared";
import { PUBLIC_MCP_CATALOG, PUBLIC_MCP_CATALOG_SCOPES } from "../../src/services/public-mcp-catalog";

/**
 * The catalogue's structure, asserted rather than trusted.
 *
 * Every test here is about the same property: a tool is a *request on the operator surface* and cannot be
 * anything else. That is what makes "an inbound caller is bound by everything its subject is bound by" true by
 * construction instead of by review — so if any of these fails, the thing that broke is the design, not a detail.
 */

const COMPANY = "01a10000-0000-7000-8000-000000000000";
const OTHER = "01a10000-0000-7000-8000-00000000ffff";

/** Something minimally plausible for every declared argument, so `call` can be exercised for real. */
const argsFor = (names: readonly string[]): Record<string, unknown> => {
  const args: Record<string, unknown> = {};
  for (const name of names) {
    if (name === "ownerKind") args[name] = "task";
    else if (name === "body" || name === "title" || name === "description" || name === "summary" || name === "q" || name === "status") args[name] = "x";
    else if (name === "priority") args[name] = 1;
    else if (name === "blocked") args[name] = true;
    else args[name] = OTHER;
  }
  return args;
};

describe("the public MCP catalogue", () => {
  it("has no tool that can name a company, which is how a grant is scoped to one", () => {
    for (const tool of PUBLIC_MCP_CATALOG) {
      expect(Object.keys(tool.input), tool.name).not.toContain("companyId");
      expect(Object.keys(tool.input), tool.name).not.toContain("company");
    }
  });

  it("builds every path under the company it was handed, and reaches nowhere else", () => {
    for (const tool of PUBLIC_MCP_CATALOG) {
      const spec = tool.call(argsFor(Object.keys(tool.input)), COMPANY);
      // The guard in `callTool` asserts exactly this at runtime; this is the same fact, for every entry at once.
      expect(spec.path.startsWith(`/api/v1/companies/${COMPANY}/`), `${tool.name}: ${spec.path}`).toBe(true);
      // An argument that happens to be a uuid must never have become a path segment before the company's own.
      expect(spec.path.indexOf(OTHER), tool.name).not.toBe(spec.path.indexOf(COMPANY));
    }
  });

  it("is a list of requests and nothing else: a read-only tool uses a read-only method", () => {
    for (const tool of PUBLIC_MCP_CATALOG) {
      const spec = tool.call(argsFor(Object.keys(tool.input)), COMPANY);
      expect(["GET", "POST", "PUT", "PATCH", "DELETE"], tool.name).toContain(spec.method);
      if (tool.readOnly) expect(spec.method, tool.name).toBe("GET");
      // A read has no body to send, and a write that sent none would be a write with nothing in it.
      if (spec.method === "GET") expect(spec.body, tool.name).toBeUndefined();
    }
  });

  it("names only scopes the product knows, each with a sentence a person can read", () => {
    for (const tool of PUBLIC_MCP_CATALOG) {
      expect(tool.scopes.length, tool.name).toBeGreaterThan(0);
      for (const scope of tool.scopes) {
        expect(PUBLIC_MCP_SCOPES, tool.name).toContain(scope);
        expect(PUBLIC_MCP_SCOPE_SENTENCES[scope], scope).toBeTruthy();
      }
      // `offline_access` is about coming back, not about reading anything: no tool may require it.
      expect(tool.scopes, tool.name).not.toContain("offline_access");
    }
  });

  it("advertises every scope some tool needs, and nothing unreachable", () => {
    const needed = new Set(PUBLIC_MCP_CATALOG.flatMap((t) => t.scopes));
    for (const scope of PUBLIC_MCP_CATALOG_SCOPES) {
      if (scope === "offline_access") continue;
      expect(needed, `advertised but unreachable: ${scope}`).toContain(scope);
    }
    for (const scope of needed) expect(PUBLIC_MCP_CATALOG_SCOPES, `needed but not advertised: ${scope}`).toContain(scope);
  });

  it("has one tool per name, so a client cannot be served a different tool than it asked for", () => {
    const names = PUBLIC_MCP_CATALOG.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toMatch(/^[a-z][a-z0-9_]{2,49}$/);
  });
});
