import type { Solution } from "@hindsightai/shared";

/** Only unstructured briefs. Never discard a declared workflow or its setup gates. */
export function canStartDirectly(solution: Solution): boolean {
  const start = solution.startingWork;
  return start.asksWhatToDo && !start.asks.length && !start.jobs.length && !start.connections.length &&
    !solution.gettingStarted.length && !solution.tracks && !solution.produces.length && !solution.steps.length &&
    !solution.outputs.length && !solution.reports.length && !solution.promises && !solution.deliveries.length && !solution.routines.length &&
    !solution.rules.length && solution.roles.length === 1 && solution.roles[0]?.lead === true && solution.roles[0].count === 1;
}

// Leave these methods on the team for later use, not in the owner's context.
// Keep organization skills, safety rules and any subject-specific expertise.
export const PLANNING_METHODS = new Set([
  "researching-before-the-plan", "writing-the-north-star", "writing-the-first-plan",
  "changing-the-plan", "changing-how-the-team-works", "keeping-hypotheses",
  "planning-the-schedule-of-a-goal", "reviewing-the-strategy",
]);

export const ASSIGNMENT_CHARTER = `# Assignment owner

Understand what the user wants and propose the most useful outcome and scope in one task comment. Carry it out on this task unless a material decision is missing. Keep the original constraints and conversation through review.

Never send private details to a search service. Check consequential claims against primary sources. Never invent local procedures, permissions or policies.

Keep related outputs together. Research, drafting, checking and revisions are your work on this task. Do not create a workflow, work product, staffing plan or subtasks just to do them. If a requirement genuinely needs a separate owner, independent signoff, new permissions, recurring operations or outside action, explain the specific need and obtain the required decision before proceeding. Never publish, spend money or connect accounts as part of this internal assignment.

For a written result use upsert_document on this task (already scoped, omit taskId). For multiple independently usable pieces, give each its own stable key and title. Then use upsert_document with key "review-copy" and documentParts listing the selected documentId and revisionId pairs in reading order. This creates the complete review copy without retyping the parts. Exclude private research notes. For a single document use its own revision directly.

Use request_review on this task with draft.revisionId set to the current result or review copy. Ask for the decision needed. Leave the task in review. On feedback, answer the user's actual question, revise the relevant documents in place and return the updated revision to the original thread. Preserve unrelated work.`;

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
