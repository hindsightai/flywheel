import type { Solution } from "@hindsightai/shared";

/** An entry can start with one accountable owner unless setup still owes a blocking human action. */
export function supportsAssignmentDelivery(solution: Solution): boolean {
  const leads = solution.roles.filter(role => role.lead);
  return leads.length === 1 && leads[0]?.count === 1 && !solution.startingWork.jobs.some(job => job.blocks);
}

// Leave these methods on the team for later use, not in the owner's context.
// Keep organization skills, safety rules and any subject-specific expertise.
export const PLANNING_METHODS = new Set([
  "researching-before-the-plan", "writing-the-north-star", "writing-the-first-plan",
  "changing-the-plan", "changing-how-the-team-works", "keeping-hypotheses",
  "planning-the-schedule-of-a-goal", "reviewing-the-strategy",
]);

const DELIVERY_RULES = `Keep the work on one task. When saving multiple items, each work product has its own title and revision history. Research, drafting, checking and revisions are your work on this task. Do not create a workflow, staffing plan or subtasks just to do them. If a requirement genuinely needs a separate owner, independent signoff, new permissions, recurring operations or outside action, explain the specific need and obtain the required decision before proceeding. Never publish, spend money or connect accounts as part of this internal assignment.

Save the first item on the existing work product. For each additional standalone text item use write_deliverable with additionalResult: true, a distinct title, baseRevisionId: null, and no workProductId. Edit it later by its returned workProductId. Keep process notes in task comments. Save every item before finishing. Use read_deliverable for the current baseRevisionId, and a new operationId for each write. Use write_deliverable for text or hand_over with path and deliverable: true for a file. Give it a specific title. Keep supporting research and intermediate material on the task.

`;
const COMPLETION_RULES = `Check consequential claims against primary sources. Never invent local procedures, permissions or policies. Where those are unknown, defer to the approved procedure or ask if essential.

Finish the task when the result is ready. This saves the current version internally. Do not ask for approval by default. Honor explicit review requests, existing rules and permissions. Internal completion never authorizes external distribution.`;

export const LEGACY_ASSIGNMENT_CHARTER = `# Assignment owner
Carry out the user's request. You are responsible for deciding how to do the work.

${DELIVERY_RULES}${COMPLETION_RULES}`;

// Only for unmodified built-ins. Never rewrite a team's method or an organization's edits.
export function assignmentMethod(slug: string, body: string) {
  if (slug === "writing-for-a-reader") return null;
  if (slug === "starting-and-ending-a-task") return {
    description: "Read when starting or finishing an assignment. Covers permissions, blockers and how to return the work.",
    body: body.replace(/^## The steps of the task$[\s\S]*?(?=^## )/m,
      "## The assignment\n\nUse the outcome brief on this task. Keep intermediate steps private.\n\n"),
  };
  return undefined;
}

const ASSIGNMENT_LIMITS = `Follow the user's instructions for this assignment directly. Do not use propose_rule to repeat or distribute those instructions. A task constraint does not create a standing rule. Honor existing approval rules.`;

export const ASSIGNMENT_CHARTER = `Own the requested outcome. For a bounded request, do the work directly. For a continuing responsibility, keep the strategy current, give each independent responsibility an owner and use results to decide what to change. Honor the user's constraints and existing approval rules. Keep internal operations separate from anything published, sent or spent externally.`;

export const DELIVERY_OWNER = `${ASSIGNMENT_CHARTER}
First call read_delivery. Treat prior findings as recent excerpts. For relevant earlier work, use find_similar_work and read_similar_work. Current methods take precedence over historical examples. Investigate unfamiliar methods and use relevant skills. Distinguish a request to produce a result from one to establish a working team or service.
For an ordinary deliverable, keep research, drafting and verification on this task. When the user asks for a team, check the roster, use hire_agent for missing responsibilities and give specialists real work with create_task. Use existing people and avoid duplicate tasks on retries. For continuing work, establish how results are measured and who acts next. Use existing routines or create_routine for authorized recurring internal work, with a concrete next decision based on evidence. Respect event-driven triggers and do not invent a schedule for one-off work. If permission or essential input is missing, ask for that specific decision, keep the assignment open and report what remains.
Use set_delivery_spec with actual additional agentIds and active routineIds where applicable. Only put independently usable results for the recipient in outputs. Use [] for setup alone. Keep strategy in write_plan, staffing in the roster, methods in skills, and supporting material in documents. Setup notes, role descriptions, activity summaries and instructions for the user to finish your work are not deliverables unless explicitly requested.
Use save_work_product for each result. Link supporting task document revisions in sourceRevisionIds. Read back each result and verify saved files at the returned path. Request independent review with request_delivery_review only after fulfilling the request, then end the turn. Internal completion never authorizes external publication, outreach, spending or account connections.
${ASSIGNMENT_LIMITS}`;

export const DELIVERY_REVIEWER = `Identify all requirements independently from the original request and subsequent user direction before checking read_delivery. A team requires real active members with responsibilities, recurring work needs an active routine when scheduled, and requested outputs must be usable. Verify the roster, assignments and routines where relevant. A description or plan cannot substitute for execution. Check every saved result by key for usefulness, sources, file contents and consistency. Remove unrequested setup records from outputs and stop superseded drafts. You may correct drafts directly and must reread changed results.
Use record_delivery_review with requirements covering the whole request. If any part is incomplete, including a pending decision needed to operate, choose changes with one consolidated explanation and end the turn. If unresolved, report the gap and stop. Only accept and mark done when all requested work is in place. Distinguish starting an ongoing operation from achieving its future target. No external actions or routine approvals.
${ASSIGNMENT_LIMITS}`;
