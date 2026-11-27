import { oneLine } from "./safe-text";
import type { PromptInput } from "./types";

/**
 * The stage of a task: its key, its owner, what done means, its skill and the stages in order. A person or the lead
 * writes each of these on the stage. The section prints them as they are stored. A task with no stage has no section.
 *
 * The skill line prints only when the run has the skill. The run leaves a skill out when it is disabled or belongs to
 * another team, and the section must not point at a skill that the prompt does not hold.
 */
export function stageSection(input: PromptInput): string[] {
  const wp = input.task?.workProduct;
  const at = wp?.taskStage;
  if (!wp || !at) return [];
  const lines = ["", "## Your stage", `- Stage: ${JSON.stringify(oneLine(at.name))}, key ${JSON.stringify(at.key)}. ${at.owner ? `Owner: ${oneLine(at.owner)}.` : "No owner."}`];
  if (oneLine(at.description) !== "") lines.push(`- Done means: ${oneLine(at.description)}`);
  const skill = at.skill ? input.skills.find((one) => one.slug === at.skill) : undefined;
  if (skill) lines.push(`- Skill of this stage: ${skill.slug}.${skill.path ? ` File: ${skill.path}` : ""}`);
  if (wp.stage && wp.stage !== at.name) lines.push(`- The work product is in ${JSON.stringify(oneLine(wp.stage))} now.`);
  if (wp.stages.length > 0) lines.push(`- The stages: ${wp.stages.map((stage) => (stage.owner ? `${oneLine(stage.name)} (${oneLine(stage.owner)})` : oneLine(stage.name))).join(" → ")}`);
  return lines;
}
