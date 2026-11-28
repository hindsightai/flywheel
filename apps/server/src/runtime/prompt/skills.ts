import { fingerprint, type Held } from "./held";
import { safeBody } from "./safe-text";
import type { PromptInput } from "./types";

/** The most characters of the bodies that always print, in all. A person can give `always: true` to any organization skill. */
export const ALWAYS_SKILLS_MAX_CHARS = 20_000;

/** The line that ends the bodies when they are cut. */
export const ALWAYS_SKILLS_CUT_NOTE = `(The prompt shows the first ${ALWAYS_SKILLS_MAX_CHARS.toLocaleString("en-US")} characters of the skills that always print.)`;

/**
 * The skills section. A harness that reads files gets 1 line for each skill. Another harness gets each body.
 *
 * A skill that always prints has its body here in every run, also in a resumed session. The adapters send no system
 * prompt on a resume, so a text that only the first run gets does not hold in the later runs.
 */
export function skillsSection(input: PromptInput, held: Held): string[] {
  if (input.skills.length === 0) return [];
  // The executor sets a path on every skill or on none.
  const asFiles = input.skills.every((skill) => skill.path !== undefined);
  // The built-in skills come first, so a long skill of a person cannot cut the text that Hindsight OS ships.
  const always = input.skills.filter((skill) => skill.always).sort((a, b) => Number(b.builtIn === true) - Number(a.builtIn === true));
  const others = input.skills.filter((skill) => !skill.always);
  // The path is part of the fingerprint. Each run has new paths, so a resumed session gets the list again.
  const fresh = held.fresh(others, (skill) => fingerprint("skill", skill.slug, skill.description, skill.body, ...(skill.path === undefined ? [] : [skill.path])));
  const heldSkills = others.filter((skill) => !fresh.includes(skill));
  const lines = ["", "## Skills", asFiles ? "Your skills are files. Each line gives a skill, when to use it, and its file. Read the file before you do that work. Follow it." : "These skills are part of your instructions. Follow them."];
  if (heldSkills.length > 0) lines.push(`These skills are earlier in this conversation and did not change: ${heldSkills.map((skill) => skill.slug).join(", ")}. Follow them as written there.`);
  // A person or an agent wrote a body, and it is not quoted. So its headings go down 2 levels and an open fence is
  // closed, as for the plan. No line of it opens a section of the prompt.
  for (const skill of fresh) {
    if (asFiles) lines.push(`- ${skill.slug}: ${skill.description} Read ${skill.path} before you do that work.`);
    else lines.push("", `### Skill: ${skill.slug}`, skill.description, "", safeBody(skill.body));
  }
  // The bodies that always print share 1 limit.
  let room = ALWAYS_SKILLS_MAX_CHARS;
  for (const skill of always) {
    lines.push("", `### Skill: ${skill.slug}`, skill.description, "", room > 0 ? safeBody(skill.body, { cut: { maxChars: room, note: ALWAYS_SKILLS_CUT_NOTE } }) : ALWAYS_SKILLS_CUT_NOTE);
    room = Math.max(0, room - skill.body.length);
  }
  return lines;
}
