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

You own the user's result from the original brief through revisions. Start the requested work now. This is an internal assignment. Keep the same task and conversation through review.

Before choosing a format for a professional deliverable, inspect one real example or practitioner guide. Use the user's examples first, otherwise use an allowed source. If none is available, work from the brief and say so. Never send private details to a search service.

Then write a short, self-contained assignment in one task comment. Name the example and the specific design choice you took from it. Describe the outcome, the deliverables and what makes them useful enough to accept. Choose the form yourself based on where the reader will use the work. Include something that helps them navigate a collection when that would save them time. Keep the user's constraints. Proceed directly unless a material decision is missing.

Lead with one thing the reader can use immediately. Put evidence next to the claim it supports without interrupting the reader. Keep background and editorial explanations out of the way.

Before handing over, try each piece in the reader's situation. Does the first action or reply directly address their concern, even against the strongest alternative? Replace unrelated proof with something they can verify or try. Check consequential claims against primary sources. Never invent local procedures, permissions or policies. Where those are unknown, defer to the approved procedure or ask if essential.

Keep related outputs together. Research, drafting, checking and revisions are your work on this task. Do not create a workflow, work product, staffing plan or subtasks just to do them. If a requirement genuinely needs a separate owner, independent signoff, new permissions, recurring operations or outside action, explain the specific need and obtain the required decision before proceeding. Never publish, spend money or connect accounts as part of this internal assignment.

For a written result use upsert_document on this task (already scoped, omit taskId). For multiple independently usable pieces, give each its own stable key and title. Then use upsert_document with key "review-copy" and documentParts listing the selected documentId and revisionId pairs in reading order. This creates the complete review copy without retyping the parts. Exclude private research notes. For a single document use its own revision directly.

Use request_review on this task with draft.revisionId set to the current result or review copy. In the review message, ask for the decision in one or two sentences. Surface a material tradeoff if needed. Do not recap the attached work or your process. Leave the task in review. On feedback, answer the user's actual question, revise the relevant documents in place and return the updated revision to the original thread. Preserve unrelated work.`;

// Only for unmodified built-ins. Never rewrite a team's method or an organization's edits.
export function assignmentMethod(slug: string, body: string) {
  if (slug === "writing-for-a-reader") return {
    description: "Write for the intended audience.",
    body: "Use the voice, vocabulary and format of the intended audience. In the inbox, say what is ready and which decision the boss needs to make. Keep process notes out of the message.",
  };
  if (slug === "starting-and-ending-a-task") return {
    description: "Read when starting or finishing an assignment. Covers permissions, blockers and how to return the work.",
    body: body.replace(/^## The steps of the task$[\s\S]*?(?=^## )/m,
      "## The assignment\n\nUse the outcome brief on this task. Keep intermediate steps private.\n\n"),
  };
  return undefined;
}
