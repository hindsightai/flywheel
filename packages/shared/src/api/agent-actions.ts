/**
 * An agent's write, as a person reads it in the audit.
 *
 * The audit stores the route shape (`POST /agents/me/tasks/{id}/reassign`). The screen shows a sentence. This file
 * maps each shape to the key of that sentence in the web's messages. The test in `packages/agent-mcp` asserts that
 * every write tool in the catalog reaches a shape this map knows.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The route, not the instance: `/agents/me/tasks/019a…/block` becomes `/agents/me/tasks/{id}/block`.
 * The ids are already in the audit row's `taskId` and `runId` where they matter.
 */
export function shapeOf(path: string): string {
  return path
    .replace(/^\/api\/v1/, "")
    .split("/")
    .map((segment) => (UUID.test(segment) ? "{id}" : segment))
    .join("/");
}

export const AGENT_ACTION_SENTENCES = Object.freeze({
  "POST /agents/me/tasks": "createTask",
  "PATCH /companies/{id}/tasks/{id}": "updateTask",
  // Spec 2026-11-03 dropped move_task and its route. The key stays, so old audit rows still read as a sentence.
  "POST /companies/{id}/tasks/{id}/move": "moveTask",
  "POST /agents/me/work-products": "createWorkProduct",
  "POST /agents/me/work-products/{id}/move": "moveWorkProduct",
  "POST /agents/me/feedback-decisions": "recordFeedbackDecision",
  "POST /agents/me/feedback-decisions/reflect": "reflectOnFeedbackDecisions",
  "POST /agents/me/similar-work/{id}/source": "writeWorkMemorySource",
  "POST /agents/me/similar-work/{id}/summary": "recordWorkSummary",
  "POST /agents/me/similar-work": "findSimilarWork",
  "POST /agents/me/work-products/{id}/reconcile-publication": "recordPublication",
  "POST /agents/me/work-products/{id}/evidence": "recordWorkEvidence",
  "PUT /companies/{id}/business-functions/{id}/dashboard-layout": "updateDashboardLayout",
  "POST /companies/{id}/business-functions/{id}/work-definitions": "manageWorkDefinition",
  "POST /companies/{id}/business-functions/{id}/evidence-policies": "configureWorkEvidence",
  "POST /agents/me/lookback/complete": "completeLookback",
  "POST /agents/me/lookback/reflect": "reflectOnLookbacks",
  "POST /agents/me/work-products/{id}/review": "recordReview",
  "POST /agents/me/work-products/{id}/stop": "stopWorkProduct",
  "PATCH /agents/me/work-products/{id}": "updateWorkProduct",
  "POST /agents/me/assignment-delivery": "assignmentDelivery",
  "PUT /agents/me/deliverable": "writeDeliverable",
  "POST /agents/me/tasks/{id}/checkout": "checkoutTask",
  "POST /agents/me/tasks/{id}/release": "releaseTask",
  "POST /companies/{id}/tasks/{id}/comments": "addComment",
  "POST /agents/me/document-reviews/{id}/responses": "respondToReviewComment",
  "POST /agents/me/documents": "writeDocument",
  "POST /agents/me/documents/{id}/edit": "editDocument",
  "POST /agents/me/charter": "changeCharter",
  "POST /agents/me/plan": "writePlan",
  "POST /agents/me/plan/approval": "requestPlanApproval",
  "POST /agents/me/connection-suggestions": "suggestConnection",
  "POST /agents/me/artifacts": "handOver",
  "POST /agents/me/tasks/{id}/read-file": "readTaskFile",
  "POST /agents/me/tasks/{id}/attachments": "attachFile",
  "POST /agents/me/tasks/{id}/interactions": "askPerson",
  "POST /agents/me/interactions/{id}/withdraw": "withdrawQuestion",
  "POST /agents/me/tasks/{id}/request-changes": "requestTaskChanges",
  "POST /agents/me/tasks/{id}/request-review": "requestReview",
  "POST /agents/me/tasks/{id}/block": "blockTask",
  "PUT /agents/me/tasks/{id}/dependencies": "setDependencies",
  "POST /agents/me/tasks/{id}/schedule-wake": "scheduleWake",
  "POST /agents/me/tasks/{id}/transfer-delegation": "transferDelegation",
  "POST /agents/me/tasks/{id}/reassign": "reassignTask",
  "POST /agents/me/tasks/{id}/cancel": "cancelTask",
  "POST /agents/me/testing": "changeTesting",
  "PATCH /agents/me/pacing": "changePacing",
  "POST /agents/me/north-star/changes": "changeNorthStar",
  "POST /agents/me/hypotheses": "proposeHypothesis",
  "PATCH /agents/me/hypotheses/{id}": "decideHypothesis",
  "POST /agents/me/goals": "setGoal",
  "PATCH /agents/me/goals/{id}": "changeGoal",
  "POST /agents/me/goals/{id}/decide": "decideGoal",
  "POST /agents/me/goals/{id}/hold-plan": "holdPlan",
  "POST /agents/me/team-tests": "startTeamTest",
  "POST /agents/me/team-tests/{id}/decide": "decideTeamTest",
  "POST /agents/me/schedule": "scheduleWork",
  "PATCH /agents/me/schedule/{id}": "changeScheduledWork",
  "POST /agents/me/hires": "hireAgent",
  "POST /agents/me/agents/{id}/retire": "retireAgent",
  "POST /agents/me/teams": "createTeam",
  "POST /agents/me/business-functions": "createFunction",
  "POST /agents/me/solutions/install": "installCatalogEntry",
  "POST /agents/me/approvals": "requestApproval",
  "POST /agents/me/rules": "proposeRule",
  "POST /agents/me/secret-proposals": "requestCredential",
  "POST /agents/me/request-threads/{id}/messages": "replyToRequest",
  "POST /agents/me/access-requests/{id}/recheck": "recheckAccess",
  "POST /agents/me/access-requests/{id}/acknowledge": "acknowledgeAccess",
  "POST /agents/me/access-requests/{id}/classify": "classifyAccess",
  "POST /agents/me/access-requests/{id}/verify": "reportAccountAccess",
  "POST /agents/me/access-requests": "requestAccess",
  "POST /agents/me/collect-metric": "collectSourceReadings",
  "POST /agents/me/result-checks": "reportResultCheck",
  "POST /agents/me/facts": "recordFact",
  "POST /agents/me/tasks/{id}/skill": "useSkill",
  "POST /companies/{id}/business-functions/{id}/deliverable-types": "declareDeliverableType",
  "POST /companies/{id}/routines": "createRoutine",
  "PATCH /companies/{id}/routines/{id}": "updateRoutine",
  "DELETE /companies/{id}/routines/{id}": "deleteRoutine",
  "POST /companies/{id}/business-functions/{id}/measures": "declareMeasure",
  "PATCH /companies/{id}/business-functions/{id}/measures": "updateMeasure",
  "POST /agents/me/kpi-targets": "setTarget",
  "PUT /agents/me/commitment": "setCadence",
  "POST /agents/me/experiments": "startExperiment",
  "POST /agents/me/experiments/{id}/decide": "decideExperiment",
  "POST /agents/me/skills": "writeSkill",
  "POST /agents/me/skills/{slug}/edit": "editSkill",
  "PATCH /agents/me/stages": "updateStage",
  "POST /agents/me/stages": "addStage",
  "DELETE /agents/me/stages": "removeStage",
  // Task 3.19 dropped cases and their routes. These five keys stay, so old audit rows still read as a sentence.
  "POST /companies/{id}/cases": "fileCase",
  "POST /companies/{id}/cases/{id}/claim": "claimCase",
  "POST /companies/{id}/cases/{id}/transition": "moveCase",
  "POST /companies/{id}/cases/{id}/blockers": "blockCase",
  "POST /companies/{id}/cases/{id}/resolve": "resolveCase",
  // The server's GitHub code went on 2026-11-26, with these 4 routes. The keys stay, so old audit rows still read as a sentence.
  "POST /agents/me/pull-requests": "openPullRequest",
  "POST /agents/me/pull-requests/{id}/merge": "mergePullRequest",
  "POST /agents/me/pull-requests/{id}/close": "closePullRequest",
  "POST /agents/me/repository": "chooseRepository",
  // The supervisor agent went on 2026-11-26, with these 10 routes. The keys stay, so old audit rows still read as a sentence.
  "POST /agents/me/supervision/wake": "wakeAgent",
  "POST /agents/me/supervision/agents/{id}/pause": "pauseAgent",
  "POST /agents/me/supervision/agents/{id}/resume": "resumeAgent",
  "POST /agents/me/supervision/agents/{id}/clear-error": "clearAgentError",
  "POST /agents/me/supervision/agents/{id}/budget": "setAgentBudget",
  "POST /agents/me/supervision/runs/{id}/cancel": "cancelRun",
  "POST /agents/me/supervision/runs/{id}/retry": "retryRun",
  "POST /agents/me/supervision/tasks/{id}/force-release": "forceRelease",
  "POST /agents/me/supervision/budget-incidents/{id}/raise": "raiseBudget",
  "POST /agents/me/supervision/findings": "recordFinding",
  "POST /companies/{id}/facts": "recordFact",
} as const satisfies Record<string, string>);

/** A call to a tool the agent was granted. The shape keeps the tool's name: it is a name, not an id. */
const TOOL_CALL = /^POST \/agents\/me\/tools\/([^/]+)\/call$/;

/** An `edit_skill` call. The shape keeps the slug of the skill: a slug is no id, so `shapeOf` leaves it. */
const SKILL_EDIT = /^POST \/agents\/me\/skills\/[^/]+\/edit$/;

export type AgentActionSentenceKey = (typeof AGENT_ACTION_SENTENCES)[keyof typeof AGENT_ACTION_SENTENCES] | "useTool";

/** The sentence key for a stored action (`METHOD /shape`), or null for a shape the map does not know. */
export function agentActionSentenceKey(action: string): AgentActionSentenceKey | null {
  if (TOOL_CALL.test(action)) return "useTool";
  if (SKILL_EDIT.test(action)) return "editSkill";
  return (AGENT_ACTION_SENTENCES as Record<string, AgentActionSentenceKey>)[action] ?? null;
}

/** The tool a stored action called (`notion__search_pages`), or null when the action is not a tool call. */
export function agentActionTool(action: string): string | null {
  const name = TOOL_CALL.exec(action)?.[1];
  if (!name) return null;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}
