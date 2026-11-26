import { PACING_DEFAULTS, WRITING_STYLE_INSTRUCTION } from "@hindsight-os/shared";
import { functionSection } from "./function";
import { createHeld } from "./held";
import type { BuiltPrompt, PromptInput } from "./input";
import { lookBackSection } from "./look-back";
import { briefSection, knownSection, learnedSection, lessonsToCheckSection, librarySection, ownLessonsSection, teamInstructionsSection } from "./memory";
import { missionSection, planSection } from "./mission-and-plan";
import { outcomeSection, recordsSection } from "./outcome";
import { rulesSection } from "./rules";
import { withCurrentRules } from "./safe-text";
import { skillsSection } from "./skills";
import { taskSection, taskTreeSection, titleLines } from "./task";
import { teamRuntimeFaultsSection, teamWorkSection } from "./team-work";
import { documentsSection, threadSection } from "./thread-and-documents";
import { closingLines, howToWorkSection, toolsSection } from "./tools";
import { answersSection, choiceSection, sentBackSection, wakeCommentLines, wakeSection } from "./wake";

export * from "./input";
export { charterBody, fence, hasText, missionBody, withCurrentRules, CHARTER_CUT_NOTE, MISSION_CUT_NOTE } from "./safe-text";
export { CHARTER_OWNED, MISSION_INITIATIVE, ORGANIZATION_MISSION_LEAD, PLAN_ACCEPTED, PLAN_CUT_NOTE, PLAN_LEAD, PLAN_LEAD_OTHERS, PLAN_NOT_ACCEPTED, PLAN_OPENS_THE_WORK } from "./mission-and-plan";
export { RESULT_DOCUMENTS_MAX, RESULT_SUMMARY_MAX_CHARS, RESULTS_MAX_TASKS } from "./task";
export { TEAM_RUNTIME_FAULTS_WORDS } from "./team-work";

/** The prompt of 1 run. The sections are in the order an agent reads them. Each section is in its own file. */
export function buildRunPrompt(input: PromptInput): BuiltPrompt {
  const held = createHeld(input.held);
  const payload = input.wakePayload ?? {};
  const plan = planSection(input);
  const lines = [
    ...titleLines(input),
    ...rulesSection(input),
    ...missionSection(input),
    ...plan.lines,
    // Plan Task F3: after the Plan, the team's instructions. A person wrote them, so they are not quoted, the same as the plan.
    ...teamInstructionsSection(input.teamInstructions ?? []),
    // PRD 4.7: after the Plan. A run with no task shows it too.
    ...(input.outcome ? outcomeSection(input.outcome) : []),
    // Plan 2026-11-24, Task G2: after the outcome section, the records of the lead's function.
    ...recordsSection(input.records),
    // Plan Part E, Task E2: after the outcome section, the brief for this work, quoted as data.
    ...briefSection(input.brief),
    // Right after the Plan: the team's models, quoted as data.
    ...learnedSection(input.learned ?? [], (input.pacing ?? PACING_DEFAULTS).learnedPromptChars),
    ...wakeSection(input, payload),
    /*
     * A run with no task shows the team's open work. On 2026-11-19 the Editor and the Producer were woken by hand, read
     * only "The operator woke you", and ended with "I have no open task" while three tasks of the team waited on them.
     */
    ...(!input.task && input.teamWork && input.wakeReason !== "supervision" ? teamWorkSection(input.teamWork) : []),
    ...(input.teamRuntimeFaults && input.teamRuntimeFaults.length > 0 ? teamRuntimeFaultsSection(input.teamRuntimeFaults) : []),
    ...sentBackSection(input, payload),
    ...choiceSection(payload),
    // Part 5, Task 5.3: a deliverable closed after a bad outcome. The look-back is why the run exists.
    ...(input.wakeReason === "look_back" ? lookBackSection(input, payload) : []),
    ...wakeCommentLines(input),
    ...answersSection(input),
    ...skillsSection(input, held),
    // Plan Task F3: the agent's own lessons, after the skills. Each lesson is one line, so none can open a section.
    ...ownLessonsSection(input.ownLessons ?? []),
    // Plan Task F2: a reviewer answers each lesson of the skill that made the version.
    ...lessonsToCheckSection(input.lessonsToCheck ?? []),
    ...knownSection(input, held),
    ...taskSection(input),
    ...functionSection(input, plan),
    ...taskTreeSection(input),
    ...threadSection(input, held),
    // Plan Task F3: a task on a skill that reads the library lists the titles and the dates of related documents.
    ...librarySection(input.library ?? []),
    ...documentsSection(input, held),
    ...toolsSection(input.connections, input.toolLessons),
    ...howToWorkSection(input),
    ...closingLines(input),
  ];
  const prompt = lines.join("\n");
  // Every run gets the writing rule, after the charter, so a company that edits a charter cannot drop it.
  const systemPrompt = [`You are ${input.agent.name}, ${input.agent.title} at ${input.company.name}.`, withCurrentRules(input.agent.charter) ? `\n${withCurrentRules(input.agent.charter)}` : "", `\n${WRITING_STYLE_INSTRUCTION}`].join("\n").trim();
  return { prompt, systemPrompt, held: held.sent(), metrics: { chars: prompt.length, memories: input.memory.length, comments: input.thread.length, documents: input.documents.length, skills: input.skills.length, skillSlugs: input.skills.map((skill) => skill.slug), leftOut: held.leftOut() } };
}
