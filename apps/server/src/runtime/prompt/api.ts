import type { PromptInput } from "./types";

/** 1 route of the agent API: what it reads or writes, the method with the path, and the body when it has one. */
const ROUTES: ReadonlyArray<readonly [what: string, route: string, body?: string]> = [
  ["A comment on this task", "POST /api/v1/companies/$FLYWHEEL_COMPANY_ID/tasks/$FLYWHEEL_TASK_ID/comments", '{"body": "..."}'],
  ["The status of this task", "PATCH /api/v1/companies/$FLYWHEEL_COMPANY_ID/tasks/$FLYWHEEL_TASK_ID", '{"status": "done"}'],
  ["A document of this task", "POST /api/v1/companies/$FLYWHEEL_COMPANY_ID/documents", '{"ownerKind":"task","ownerId":"$FLYWHEEL_TASK_ID","title":"...","body":"..."}'],
  ["Your tasks", "GET /api/v1/agents/me/inbox"],
  ["A new task", "POST /api/v1/agents/me/tasks", '{"title": "...", "description": "...", "assigneeAgentId": "...", "parentTaskId": "...", "resultAudience": "<recipient or team>", "returnMode": "<parent for a required answer or record for independent work>", "blockedByTaskIds": ["..."], "businessFunctionId": "...", "moves": "<key of the measure>", "workProductId": "...", "stageKey": "<key of the next stage>"}'],
  ["A transfer of all outstanding returns", "POST /api/v1/agents/me/tasks/<successorTaskId>/transfer-delegation", '{"expectedParentTaskId": "...", "childTaskIds": ["..."], "reason": "..."}'],
  ["The plan of a function", "POST /api/v1/agents/me/plan", '{"businessFunctionId": "...", "baseRevisionId": "<current revision ID or null to create>", "body": "...", "reason": "..."}'],
  ["A request to accept the plan", "POST /api/v1/agents/me/plan/approval", '{"businessFunctionId": "..."}'],
  ["A change of a charter, as `change_charter` makes it", "POST /api/v1/agents/me/charter", '{"agentId": "...", "reason": "...", "replace": {"find": "...", "with": "..."}}'],
  ["The deliverable of a work product", "GET /api/v1/agents/me/deliverable?workProductId=...&revision=<n>"],
  ["A new version of the deliverable", "PUT /api/v1/agents/me/deliverable", '{"workProductId": "...", "baseRevisionId": "<bodyRevisionId from read, or null to create>", "operationId": "<new UUID; reuse for an identical retry>", "body": "...", "note": "..."}'],
  ["Each stage of a function in full, as `list_stages` gives it", "GET /api/v1/agents/me/stages?businessFunctionId=..."],
  ["A skill of your team, as `get_skill` gives it with no path", "GET /api/v1/agents/me/skills/<slug>"],
  ["A file of a skill of your team, as `get_skill` gives it with a path", "GET /api/v1/agents/me/skills/<slug>?path=<path>"],
  ["A suggestion to connect a tool", "POST /api/v1/agents/me/connection-suggestions", '{"businessFunctionId": "...", "slotKey" or "kind": "...", "why": "...", "cost": "..."}'],
];

/** The routes of a run on a harness with no tool server. A harness with the tool server reads its tools through MCP. */
export function apiSection(input: PromptInput): string[] {
  if (input.tools !== "http") return [];
  return [
    "",
    "## The API of this run",
    "This run has no tool server. Each request to the Flywheel HTTP API carries `Authorization: Bearer $FLYWHEEL_API_KEY` and `x-flywheel-run-id: $FLYWHEEL_RUN_ID`. The base URL is $FLYWHEEL_API_URL.",
    ...ROUTES.map(([what, route, body]) => `- ${what}: ${route}${body ? `  ${body}` : ""}`),
  ];
}
