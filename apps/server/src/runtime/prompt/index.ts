import { answersSection } from "./answers";
import { apiSection } from "./api";
import { lessonsToCheckSection, librarySection, ownLessonsSection, teamInstructionsSection } from "./capped-sections";
import { charterLines, systemPrompt } from "./charter";
import { closingLines } from "./closing";
import { functionSection } from "./function";
import { createHeld } from "./held";
import { howToWorkSection } from "./how-to-work";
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
import { teamRuntimeFaultsSection, teamWorkSection } from "./team-work";
import { documentsSection, threadSection } from "./thread-and-documents";
import { titleLines } from "./title";
import { toolsSection } from "./tools";
import type { BuiltPrompt, PromptInput } from "./types";
import { choiceSection, sentBackSection, wakeCommentLines, wakeSection } from "./wake";

export * from "./types";
export { LIBRARY_LIST_SIZE, TOOL_LESSONS_PER_TOOL, ownLessonsFit, teamInstructionsFit } from "./capped-sections";
export { fence, lessonLine, missionBody } from "./safe-text";
export { PLAN_ACCEPTED, PLAN_LEAD, PLAN_LEAD_OTHERS, PLAN_NOT_ACCEPTED, PLAN_OPENS_THE_WORK } from "./mission-and-plan";
export { RESULT_DOCUMENTS_MAX, RESULT_SUMMARY_MAX_CHARS, RESULTS_MAX_TASKS } from "./task";

/**
 * The prompt of 1 run. This list is the order of the prompt. Each section is in its own file, takes the input of the
 * run, and decides by itself whether it prints.
 *
 * `held` records what a resumed session holds. The 4 sections that take it must run in this order, because each one
 * adds to it.
 */
export function buildRunPrompt(input: PromptInput): BuiltPrompt {
  const held = createHeld(input.held);
  const prompt = [
    ...titleLines(input),
    ...rulesSection(input),
    ...missionSection(input),
    ...planSection(input),
    ...teamInstructionsSection(input),
    ...outcomeSection(input),
    ...recordsSection(input),
    ...briefSection(input),
    ...learnedSection(input),
    // Why the run exists comes before the task: the wake, a change that a person asked for, a choice, the look-back.
    ...wakeSection(input),
    ...teamWorkSection(input),
    ...teamRuntimeFaultsSection(input),
    ...sentBackSection(input),
    ...choiceSection(input),
    ...lookBackSection(input),
    ...wakeCommentLines(input),
    ...answersSection(input),
    ...skillsSection(input, held),
    ...ownLessonsSection(input),
    ...lessonsToCheckSection(input),
    ...knownSection(input, held),
    ...taskSection(input),
    ...stageSection(input),
    ...functionSection(input),
    ...taskTreeSection(input),
    ...threadSection(input, held),
    ...librarySection(input),
    ...documentsSection(input, held),
    ...toolsSection(input),
    ...howToWorkSection(input),
    ...apiSection(input),
    ...charterLines(input),
    ...closingLines(),
  ].join("\n");
  return { prompt, systemPrompt: systemPrompt(input), held: held.sent(), metrics: { chars: prompt.length, memories: input.memory.length, comments: input.thread.length, documents: input.documents.length, skills: input.skills.length, skillSlugs: input.skills.map((skill) => skill.slug), leftOut: held.leftOut() } };
}
