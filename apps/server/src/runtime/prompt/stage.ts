import { oneLine } from "./safe-text";
import type { PromptInput } from "./types";

/**
 * The stage of a task: its key, its owner, its description, its skill and the stages in order. A person or the lead
 * writes each of these on the stage. The section prints them as they are stored. A task with no stage has no section.
 *
 * The skill is the one that the run marks as the stage's skill. 2 skills can have 1 slug, so the slug does not find it.
 * A stage's skill that the run does not hold is off. The section says so, and the agent can tell its lead.
 */
export function stageSection(input: PromptInput): string[] {
  const wp = input.task?.workProduct;
  const stage = wp?.taskStage;
  if (!wp || !stage) return [];
  const lines = ["", "## Your stage", `- Stage: ${JSON.stringify(oneLine(stage.name))}, key ${JSON.stringify(stage.key)}. ${stage.owner ? `Owner: ${oneLine(stage.owner)}.` : "No owner."}`];
  if (oneLine(stage.description) !== "") lines.push(`- Description: ${oneLine(stage.description)}`);
  const skill = input.skills.find((one) => one.ofStage);
  if (skill) lines.push(`- Skill of this stage: ${skill.slug}.${skill.path ? ` File: ${skill.path}` : ""}`);
  else if (stage.skill) lines.push(`- Skill of this stage: ${stage.skill}. It is turned off, so this run does not have it.`);
  if (wp.stage && wp.stage !== stage.name) lines.push(`- The work product is in ${JSON.stringify(oneLine(wp.stage))} now.`);
  if (wp.stages.length > 0) lines.push(`- The stages: ${wp.stages.map((one) => (one.owner ? `${oneLine(one.name)} (${oneLine(one.owner)})` : oneLine(one.name))).join(" → ")}`);
  return lines;
}
