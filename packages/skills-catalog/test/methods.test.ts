import { describe, expect, it } from "vitest";
import { shippedSkills } from "../src/catalog";

/**
 * Each method that the prompt of a run held is in a shipped skill. A row is a skill and a phrase that its file must
 * contain. The change that takes a method out of the prompt adds the row first.
 */
const METHODS: ReadonlyArray<readonly [slug: string, phrase: string]> = [
  ["starting-and-ending-a-task", "Post one comment per step."],
  ["asking-the-person-to-connect-a-tool", "`suggest_connection`"],
  ["starting-and-ending-a-task", "Go on from the last step."],
  ["starting-and-ending-a-task", "`inbox`"],
  ["starting-and-ending-a-task", "`schedule_wake`"],
  ["asking-the-person-to-answer-or-approve", "A comment does not reach the person."],
  ["asking-the-person-to-answer-or-approve", "What the person answered"],
  ["handing-work-to-another-agent", "`get_task_context`"],
  ["handing-work-to-another-agent", "`move_work_product`"],
  ["writing-the-first-plan", "`request_plan_approval`"],
  ["writing-the-first-plan", "`hire_agent`"],
  ["writing-the-first-plan", "Stop the work that the plan does not support"],
  ["changing-the-plan", "`upsert_document`"],
  ["changing-the-plan", "\"The organization's mission\""],
  ["changing-the-plan", "needs no approval"],
  ["changing-the-plan", "make it shorter"],
  ["handing-work-to-another-agent", "the key of the measure"],
  ["starting-and-ending-a-task", "tell the lead of your team"],
  ["handing-work-to-another-agent", "## The task of the next stage"],
  ["handing-work-to-another-agent", "`stageKey`"],
  ["starting-and-ending-a-task", "`read_deliverable`"],
  ["starting-and-ending-a-task", "`write_deliverable`"],
  ["starting-and-ending-a-task", "`waitingOn`"],
  ["starting-and-ending-a-task", "`stop_work_product`"],
  ["asking-for-and-doing-a-review", "Send it back before you mark your task done."],
  ["changing-the-plan", "## A rule's line is gone from a skill"],
  ["changing-the-plan", "Write what the rule asks into the text that the skill has now."],
  ["changing-the-plan", "ask the person to remove the rule"],
  ["learning-from-results", "`whatWentWrong`"],
  ["learning-from-results", "What will you do differently next time?"],
  ["learning-from-results", "Do not record them as a rule from the person."],
  ["asking-the-person-to-answer-or-approve", "What the person told the team"],
  ["starting-and-ending-a-task", "`list_documents`"],
  ["handing-work-to-another-agent", "`create_work_product`"],
  ["asking-the-person-to-connect-a-tool", "Give only a tool that you can reach"],
  ["asking-the-person-to-connect-a-tool", "what goes unmeasured"],
  ["asking-the-person-to-connect-a-tool", "until the person connects the tool"],
  ["learning-from-results", "Your charter is yours."],
  ["learning-from-results", "title \"Charter\""],
  ["learning-from-results", "When the prompt cuts your charter, shorten it."],
  ["starting-and-ending-a-task", "Do not only describe the step."],
  ["starting-and-ending-a-task", "cancelled"],
  ["starting-and-ending-a-task", "## What this run can do"],
  ["starting-and-ending-a-task", "`reassign_task`"],
  ["starting-and-ending-a-task", "turn on network access"],
  ["handing-work-to-another-agent", "`hand_over`"],
  ["handing-work-to-another-agent", "`attach_file`"],
  ["asking-for-and-doing-a-review", "give the agent its next task"],
  ["getting-stopped-work-moving-again", "`get_task_context`"],
  ["getting-stopped-work-moving-again", "`reassign_task`"],
  ["getting-stopped-work-moving-again", "A comment does not wake the lead."],
  ["getting-stopped-work-moving-again", "Do not ask the person for a different setup."],
  ["asking-for-and-doing-a-review", "`lessonChecks`"],
  ["memory-protocol", "`search_library`"],
  ["memory-protocol", "`read_team_page`"],
  ["handing-work-to-another-agent", "as a numbered list"],
  ["handing-work-to-another-agent", "file 1 task for the result first"],
  ["handing-work-to-another-agent", "do not move the work product forward"],
  ["handing-work-to-another-agent", "Give a project a target date only when"],
  ["starting-and-ending-a-task", "`use_skill`"],
  ["starting-and-ending-a-task", "When a rule holds your done for the person"],
  ["starting-and-ending-a-task", "what the reader now has"],
  ["asking-the-person-to-answer-or-approve", "## What to ask"],
  ["asking-the-person-to-answer-or-approve", "write the reason as the question for the person"],
  ["asking-the-person-to-answer-or-approve", "to send out a deliverable"],
  ["starting-and-ending-a-task", "from whom"],
  ["starting-and-ending-a-task", "`blockedByTaskIds` of `block_task`"],
  ["asking-for-and-doing-a-review", "only when each check of your stage passed"],
  ["asking-for-and-doing-a-review", "of a lesson that failed"],
  ["asking-for-and-doing-a-review", "Do not stop a work product to send it back."],
  ["writing-the-first-plan", "makes reachable by that day"],
  ["asking-the-person-to-answer-or-approve", "## A rule that you propose"],
  ["asking-the-person-to-answer-or-approve", "repeats a guardrail or a rule of the team"],
  ["hiring-an-agent", "for a person who is not technical"],
  ["learning-from-results", "Give half the new work each value."],
  ["learning-from-results", "Leave everything else the same."],
  ["learning-from-results", "`list_skills`"],
  ["learning-from-results", "`get_skill`"],
  ["learning-from-results", "`record_reflection`"],
];

describe("the methods that left the prompt", () => {
  it("has no row with an unknown skill", () => {
    const slugs = new Set(shippedSkills().map((skill) => skill.slug));
    for (const [slug] of METHODS) expect(slugs.has(slug), slug).toBe(true);
  });

  it.each(METHODS)("%s holds %s", (slug, phrase) => {
    expect(shippedSkills().find((skill) => skill.slug === slug)!.files[0]!.body).toContain(phrase);
  });
});
