import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base, sectionNamed } from "./base";

const ROUTES = [
  "POST /api/v1/companies/$FLYWHEEL_COMPANY_ID/tasks/$FLYWHEEL_TASK_ID/comments",
  "PATCH /api/v1/companies/$FLYWHEEL_COMPANY_ID/tasks/$FLYWHEEL_TASK_ID",
  "POST /api/v1/companies/$FLYWHEEL_COMPANY_ID/documents",
  "GET /api/v1/agents/me/inbox",
  "POST /api/v1/agents/me/tasks",
  "POST /api/v1/agents/me/tasks/<successorTaskId>/transfer-delegation",
  "POST /api/v1/agents/me/plan",
  "POST /api/v1/agents/me/plan/approval",
  "POST /api/v1/agents/me/charter",
  "GET /api/v1/agents/me/deliverable",
  "PUT /api/v1/agents/me/deliverable",
  "GET /api/v1/agents/me/stages",
  "GET /api/v1/agents/me/skills/<slug>",
  "GET /api/v1/agents/me/skills/<slug>?path=<path>",
  "POST /api/v1/agents/me/connection-suggestions",
];

describe("the API of a run on the HTTP harness", () => {
  const section = () => sectionNamed(buildRunPrompt({ ...base, tools: "http" }).prompt, "## The API of this run");

  it("gives each of the supported routes", () => {
    for (const route of ROUTES) expect(section(), route).toContain(route);
  });

  it("gives each route as 1 row: what it reads or writes, the method, the path and the body", () => {
    const rows = section().split("\n").filter((line) => line.startsWith("- "));
    expect(rows).toHaveLength(ROUTES.length);
    for (const row of rows) expect(row).toMatch(/^- [A-Z][^:.]*: (GET|POST|PUT|PATCH) \/api\/v1\/\S+( {2}\{.*\})?$/);
  });

  it("the status row gives done only, because the server refuses in_review from an agent on this route", () => {
    expect(section().split("\n")).toContain('- The status of this task: PATCH /api/v1/companies/$FLYWHEEL_COMPANY_ID/tasks/$FLYWHEEL_TASK_ID  {"status": "done"}');
  });

  it("says how a request is signed, as a fact", () => {
    expect(section().split("\n")[1]).toBe("This run has no tool server. Each request to the Flywheel HTTP API carries `Authorization: Bearer $FLYWHEEL_API_KEY` and `x-flywheel-run-id: $FLYWHEEL_RUN_ID`. The base URL is $FLYWHEEL_API_URL.");
  });

  it("is absent for a harness with the tool server", () => {
    expect(buildRunPrompt({ ...base, tools: "mcp" }).prompt).not.toContain("## The API of this run");
  });
});
