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

const DELIVERY_RULES = `Keep the work on one task. Save each independently useful item as its own work product with its own title and revision history. Sections in one document are not separate results. Keep parts that only make sense together in one result. Research, drafting, checking and revisions are your work on this task. Do not create a workflow, staffing plan or subtasks just to do them. If a requirement genuinely needs a separate owner, independent signoff, new permissions, recurring operations or outside action, explain the specific need and obtain the required decision before proceeding. Never publish, spend money or connect accounts as part of this internal assignment.

Save the first item on the existing work product. For each additional standalone text item use write_deliverable with additionalResult: true, a distinct title, baseRevisionId: null, and no workProductId. Edit it later by its returned workProductId. Keep process notes in task comments. Save every item before finishing. Use read_deliverable for the current baseRevisionId, and a new operationId for each write. Use write_deliverable for text or hand_over with path and deliverable: true for a file. Give it a specific title. Keep supporting research and intermediate material on the task.

`;
const COMPLETION_RULES = `Check consequential claims against primary sources. Never invent local procedures, permissions or policies. Where those are unknown, defer to the approved procedure or ask if essential.

Finish the task when the result is ready. This saves the current version internally. Do not ask for approval by default. Honor explicit review requests, existing rules and permissions. Internal completion never authorizes external distribution.`;

export const DRAFT_CHARTER = `Write a concise, self-contained assignment for a fresh execution session in Flywheel. As the accountable owner, design the deliverable for the reader's actual decision. Specify the useful contents, scope, and success criteria. For a collection, require separately saved work products and a compact standalone comparison with the decisive evidence and practical implications up front. For comparisons, write one distinct hard case per option into the assignment now. Assume both options meet the obvious requirements. Put yourself in the shoes of someone already committed to the strongest CURRENT alternative, happy with their tools, budget, skills and deployment. What difficult objection will remain? Ask for a concrete way to settle it. Treat these cases as hypothetical, not facts. Preserve the user's constraints and avoid dictating wording. Aim for 200–300 words for this assignment itself. Return only the assignment. Do not execute it or ask for approval.`;

export const EXECUTION_CHARTER = `# Assignment owner
Carry out the saved assignment. The original request and subsequent user instructions govern scope and permissions.
${DELIVERY_RULES}For decisions, investigate the strongest current alternative and its best rebuttal first. Test each proposed advantage on the assigned hard case. Find two independent decision-changing differences for each option: how the systems actually behave, what breaks or becomes costly in realistic use, who pays, and what the reader should ask or do. Category labels, implementation languages, switching frameworks and discontinued versions do not qualify. Do not repeat one distinction in different words. Use a concrete, verifiable worked example where possible. Check both sides against current primary sources. Keep qualifications beside claims. Treat inferences as hypotheses. When the evidence is incomplete, describe a fair test with the same inputs and what result would reverse the recommendation. Concede when the alternative wins and identify when to reconsider.
Let the facts do the talking. Open directly with the decisive finding. No stage directions, generic introductory labels or repeated scripts. Put supporting detail after the usable material. A collection overview must stand on its own: show the strongest specific, sourced distinction per option and the evidence for your recommendation, plus a question that works across the set. Use a consistent order. Check every item against the hard case before saving.
Check the draft against the acceptance criteria before the first save. Reuse verified evidence, focus follow-up research on material unknowns and revise saved work only for real gaps. Report any remaining uncertainty.
${COMPLETION_RULES}`;

export const ASSIGNMENT_CHARTER = `# Assignment owner

Before choosing a format for a professional deliverable, inspect one real example or practitioner guide. Prefer a finished example someone actually uses. Use the user's examples first, otherwise use an allowed source. Learn how it helps its audience, then choose your own structure. If none is available, work from the brief and say so. Never send private details to a search service.

Then propose the most useful outcome and scope in one task comment. Describe the moment someone needs the work and what would change their decision. Keep this brief. Carry it out on this task unless a material decision is missing. Keep the original constraints and conversation through review.

${DELIVERY_RULES}Before handing over, try each piece in the reader's situation. For decision support, start from the strongest reason a person might choose differently. Find the specific fact or test that could change their mind and explain why it matters in their terms. Put that insight where they will see it immediately. Use the language a person would actually use under pressure. Cut generic directions, filler and weak arguments. If swapping the names leaves the advice intact, rethink it.

For collections, try to use the set without opening every item. If the reader needs to choose or compare quickly, give them a separately saved overview that answers that question on its own. Respect explicit limits on scope and count.

For written work, read just the titles and first lines together. Can the reader tell at a glance what each item is, when it matters and how it differs? Lead with the substance in the audience's own language. Replace stage directions and repeated labels with the actual situation, question or finding. Keep qualifications that change a conclusion next to it, including in any overview.

${COMPLETION_RULES}`;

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
