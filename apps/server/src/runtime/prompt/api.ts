import { CHARTER_DOCUMENT, ORGANIZATION_MISSION_DOCUMENT } from "@hindsight-os/shared";
import type { PromptInput } from "./types";

/** 1 route of the agent API: what it reads or writes, the method with the path, and the body when it has one. */
const ROUTES: ReadonlyArray<readonly [what: string, route: string, body?: string]> = [
  ["A comment on this task", "POST /api/v1/companies/$HOS_COMPANY_ID/tasks/$HOS_TASK_ID/comments", '{"body": "..."}'],
  ["The status of this task", "PATCH /api/v1/companies/$HOS_COMPANY_ID/tasks/$HOS_TASK_ID", '{"status": "in_review" | "done"}'],
  ["A document of this task", "POST /api/v1/companies/$HOS_COMPANY_ID/documents", '{"ownerKind":"task","ownerId":"$HOS_TASK_ID","title":"...","body":"..."}'],
  ["Your tasks", "GET /api/v1/agents/me/inbox"],
  ["A new task", "POST /api/v1/agents/me/tasks", '{"title": "...", "description": "...", "assigneeAgentId": "...", "parentTaskId": "...", "blockedByTaskIds": ["..."], "businessFunctionId": "...", "moves": "<key of the measure>", "workProductId": "...", "stageKey": "<key of the next stage>"}'],
  ["The plan of a function", "POST /api/v1/agents/me/plan", '{"businessFunctionId": "...", "body": "...", "reason": "..."}'],
  ["A request to accept the plan", "POST /api/v1/agents/me/plan/approval", '{"businessFunctionId": "..."}'],
  ["The mission of the organization or your charter", "POST /api/v1/agents/me/documents", `{"ownerKind": "company", "key": "${ORGANIZATION_MISSION_DOCUMENT.key}", "title": ${JSON.stringify(ORGANIZATION_MISSION_DOCUMENT.title)}, "body": "...", "summary": "..."} or {"ownerKind": "agent", "key": "${CHARTER_DOCUMENT.key}", "title": ${JSON.stringify(CHARTER_DOCUMENT.title)}, "body": "...", "summary": "..."}`],
  ["The deliverable of a work product", "GET /api/v1/agents/me/deliverable?workProductId=...&revision=<n>"],
  ["A new version of the deliverable", "PUT /api/v1/agents/me/deliverable", '{"workProductId": "...", "body": "...", "note": "..."}'],
  ["A look-back", "POST /api/v1/agents/me/lookbacks", '{"taskId": "$HOS_TASK_ID", "whatWentWrong": "...", "why": "...", "nextTime": "..."}'],
  ["A suggestion to connect a tool", "POST /api/v1/agents/me/connection-suggestions", '{"businessFunctionId": "...", "slotKey" or "kind": "...", "why": "...", "cost": "..."}'],
];

/** The routes of a run on a harness with no tool server. A harness with the tool server reads its tools through MCP. */
export function apiSection(input: PromptInput): string[] {
  if (input.tools !== "http") return [];
  return [
    "",
    "## The API of this run",
    "This run has no tool server. Each request to the Hindsight OS HTTP API carries `Authorization: Bearer $HOS_API_KEY` and `x-hos-run-id: $HOS_RUN_ID`. The base URL is $HOS_API_URL.",
    ...ROUTES.map(([what, route, body]) => `- ${what}: ${route}${body ? `  ${body}` : ""}`),
  ];
}
