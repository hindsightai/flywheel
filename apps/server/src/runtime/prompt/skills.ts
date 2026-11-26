import type { Held } from "./held";
import type { PromptInput } from "./input";
import { fingerprint } from "./safe-text";

/** The skills section. A harness that reads files gets 1 line for each skill. Another harness gets each body. */
export function skillsSection(input: PromptInput, held: Held): string[] {
  const lines: string[] = [];
  const fresh = held.fresh;
  // The path is part of the fingerprint. Each run has new paths, so a resumed session gets the list again.
  const skills = fresh(input.skills, (skill) => fingerprint("skill", skill.slug, skill.description, skill.body, ...(skill.path === undefined ? [] : [skill.path])));
  const heldSkills = input.skills.filter((skill) => !skills.includes(skill));
  // Plan Part A, Task A4: the executor sets a path on every skill or on none. A harness that reads files gets one line per skill.
  const asFiles = input.skills.length > 0 && input.skills.every((skill) => skill.path !== undefined);
  if (asFiles) {
    lines.push("", "## How this company works", "Your skills are files. Each line names a skill, when to use it, and its file. Read the file before you do that work. Follow it.");
    if (heldSkills.length > 0) lines.push(`These skills are earlier in this conversation and did not change: ${heldSkills.map((skill) => skill.slug).join(", ")}. Follow them as written there.`);
    for (const skill of skills) lines.push(`- ${skill.slug}: ${skill.description} Read ${skill.path} before you do that work.`);
  } else if (input.skills.length > 0) {
    // The one section that is instructions rather than data, and it says so. Each skill is its own
    // sub-heading, named by its slug, so the agent can refer to it and a reader of the prompt can find it.
    lines.push("", "## How this company works", "These skills are part of your instructions. Follow them.");
    if (heldSkills.length > 0) lines.push(`These skills are earlier in this conversation and did not change: ${heldSkills.map((skill) => skill.slug).join(", ")}. Follow them as written there.`);
    for (const skill of skills) lines.push("", `### Skill: ${skill.slug}`, skill.description, "", skill.body);
  }
  return lines;
}
