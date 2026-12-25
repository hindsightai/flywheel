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
