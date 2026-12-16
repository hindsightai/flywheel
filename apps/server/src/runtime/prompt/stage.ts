import { oneLine } from "./safe-text";
import type { PromptInput } from "./types";

/** The stages in order on 1 line, each with the name of its owner. */
export const stagesInOrder = (stages: ReadonlyArray<{ name: string; owner: string | null }>): string => stages.map((one) => (one.owner ? `${oneLine(one.name)} (${oneLine(one.owner)})` : oneLine(one.name))).join(" → ");

/** The prompt gives the stages by name, key and owner. A send-back needs the description, the skill and the rules of an earlier stage. */
export const STAGES_IN_FULL = "- `list_stages` gives each stage in full. An agent reads it before it writes the task of a send-back.";

/**
 * The stage of a task: its key, its owner, its description, its skill and the stages in order. A person or the lead
 * writes each of these on the stage. The section prints them as they are stored. A task with no stage has no section.
 *
 * The skill is the one that the run marks as the stage's skill. 2 skills can have 1 slug, so the slug does not find it.
 * A stage's skill that the run does not hold is off. The section says so, and the agent can tell its lead.
 *
 * The business function section prints the stages of the function. The type of a work product can have its own
 * stages. This section prints its list only when the function section does not print the same list.
 */
export function stageSection(input: PromptInput): string[] {
  const wp = input.task?.workProduct;
  const stage = wp?.taskStage;
  if (!wp || !stage) return [];
  const lines = ["", "## Your stage", `- Stage: ${JSON.stringify(oneLine(stage.name))}, key ${JSON.stringify(stage.key)}. ${stage.owner ? `Owner: ${oneLine(stage.owner)}.` : "No owner."}`];
  if (oneLine(stage.description) !== "") lines.push(`- Description: ${oneLine(stage.description)}`);
  if (stage.review) {
    lines.push(`- The owner checkpoint uses request_review on this task with the current ${stage.review.material}. The approval permits: ${oneLine(stage.review.authorizationLabel)}. Use this checkpoint once, including when the stage instructions also ask for owner review.`);
  }
  if (!stage.review) lines.push("- When this stage requires the owner to approve the product itself, submit its pinned revision with request_review and scope.kind product_checkpoint. Describe the decision and changes in the cover note. Keep the work in its revision. Use request_approval for a separate decision about direction.");
  const skill = input.skills.find((one) => one.ofStage);
  if (skill) lines.push(`- Skill of this stage: ${skill.slug}.${skill.path ? ` File: ${skill.path}` : ""}`);
  else if (stage.skill) lines.push(`- Skill of this stage: ${stage.skill}. It is turned off, so this run does not have it.`);
  if (wp.stage && wp.stage !== stage.name) lines.push(`- The work product is in ${JSON.stringify(oneLine(wp.stage))} now.`);
  const list = stagesInOrder(wp.stages);
  if (wp.stages.length > 0 && list !== stagesInOrder(input.businessFunction?.stages ?? [])) lines.push(`- The stages: ${list}`);
  lines.push(STAGES_IN_FULL);
  return lines;
}
