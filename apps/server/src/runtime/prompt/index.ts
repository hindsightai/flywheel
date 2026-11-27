import { answersSection } from "./answers";
import { apiSection } from "./api";
import { lessonsToCheckSection, librarySection, ownLessonsSection, teamInstructionsSection } from "./capped-sections";
import { systemPrompt } from "./charter";
import { functionSection } from "./function";
import { createHeld } from "./held";
import { knownSection } from "./known";
import { briefSection, learnedSection } from "./learned";
import { lookBackSection } from "./look-back";
import { missionSection, planSection } from "./mission-and-plan";
import { outcomeSection } from "./outcome";
import { recordsSection } from "./records";
import { rulesSection } from "./rules";
import { skillsSection } from "./skills";
import { stageSection } from "./stage";
import { taskSection, taskTreeSection } from "./task";
import { thisRunSection } from "./this-run";
import { teamRuntimeFaultsSection, teamWorkSection } from "./team-work";
import { documentsSection, threadSection } from "./thread-and-documents";
import { titleLines } from "./title";
import { toolsSection } from "./tools";
import type { BuiltPrompt, PromptInput } from "./types";
import { choiceSection, sentBackSection, wakeCommentLines, wakeSection } from "./wake";
import { workProductSection } from "./work-product";

export * from "./types";
export { LIBRARY_LIST_SIZE, TOOL_LESSONS_PER_TOOL, ownLessonsFit, teamInstructionsFit } from "./capped-sections";
export { fence, lessonLine, missionBody } from "./safe-text";
export { RESULT_DOCUMENTS_MAX, RESULT_SUMMARY_MAX_CHARS, RESULTS_MAX_TASKS } from "./task";

/**
 * The prompt of 1 run. This list is the order of the prompt. Each section is in its own file, takes the input of the
 * run, and decides by itself whether it prints.
 *
 * `held` records what a resumed session holds. Each of the 4 sections that take it reads what the session held before
 * this prompt, and adds what it sends. So their order is free.
 */
export function buildRunPrompt(input: PromptInput): BuiltPrompt {
  const held = createHeld(input.held);
  const prompt = [
    ...titleLines(input),
    ...missionSection(input),
    ...rulesSection(input),
    // Why the run exists: the wake, the team's stopped work, a change that a person asked for, a choice, the look-back, the answers.
    ...wakeSection(input),
    ...teamWorkSection(input),
    ...teamRuntimeFaultsSection(input),
    ...sentBackSection(input),
    ...choiceSection(input),
    ...lookBackSection(input),
    ...wakeCommentLines(input),
    ...answersSection(input),
    // The work: the function, the task, the work product, its stage and the plan.
    ...functionSection(input),
    ...taskSection(input),
    ...taskTreeSection(input),
    ...workProductSection(input),
    ...stageSection(input),
    ...planSection(input),
    // What the team knows. The memory work decides these sections.
    ...teamInstructionsSection(input),
    ...outcomeSection(input),
    ...recordsSection(input),
    ...briefSection(input),
    ...learnedSection(input),
    ...ownLessonsSection(input),
    ...lessonsToCheckSection(input),
    ...knownSection(input, held),
    ...librarySection(input),
    ...skillsSection(input, held),
    ...toolsSection(input),
    ...thisRunSection(input),
    ...apiSection(input),
    ...threadSection(input, held),
    ...documentsSection(input, held),
  ].join("\n");
  return { prompt, systemPrompt: systemPrompt(input), held: held.sent(), metrics: { chars: prompt.length, memories: input.memory.length, comments: input.thread.length, documents: input.documents.length, skills: input.skills.length, skillSlugs: input.skills.map((skill) => skill.slug), leftOut: held.leftOut() } };
}
