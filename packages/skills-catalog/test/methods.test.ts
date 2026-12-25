import { describe, expect, it } from "vitest";
import { allSolutionSkills, shippedSkills } from "../src/catalog";

/**
 * Each method that the prompt of a run held is in a shipped skill. A row is a skill and a phrase that its file must
 * contain. The change that takes a method out of the prompt adds the row first. A method that an entry held is in a
 * skill of that entry.
 */
const METHODS: ReadonlyArray<readonly [slug: string, phrase: string]> = [
  ["starting-and-ending-a-task", "Make reversible decisions within the assignment yourself."],
  ["asking-the-person-to-answer-or-approve", "If the answer would only change a future action, wait until that action is in scope."],
  ["starting-and-ending-a-task", "Keep task-specific material on the task or work product. Use a business-function document only when you can identify a future use across assignments."],
  ["changing-how-the-team-works", "Keep task-specific material on the task or work product. Use a business-function document only when you can identify a future use across assignments."],
  ["starting-and-ending-a-task", "Link the revision you checked."],
  ["starting-and-ending-a-task", "Add a reusable finding to that reference with a link to its source."],
  ["starting-and-ending-a-task", "Post one comment per step."],
  ["asking-the-person-to-connect-a-tool", "`suggest_connection`"],
  ["starting-and-ending-a-task", "Go on from the last step."],
  ["starting-and-ending-a-task", "`inbox`"],
  ["starting-and-ending-a-task", "`schedule_wake`"],
  ["asking-the-person-to-answer-or-approve", "A comment does not reach the boss."],
  ["asking-the-person-to-answer-or-approve", "What the boss answered"],
  ["handing-work-to-another-agent", "`get_task_context`"],
  ["handing-work-to-another-agent", "`move_work_product`"],
  ["writing-the-first-plan", "before any heading"],
  ["writing-the-first-plan", "first delivery"],
  ["writing-the-first-plan", "`request_plan_approval`"],
  ["writing-the-first-plan", "`hire_agent`"],
  ["writing-the-first-plan", "Stop the work that the plan does not support"],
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
  ["asking-the-person-to-answer-or-approve", "What the boss told the team"],
  ["starting-and-ending-a-task", "`get_document`"],
  ["starting-and-ending-a-task", "The outline gives each heading and the size of its section."],
  ["starting-and-ending-a-task", "## A change to a document"],
  ["starting-and-ending-a-task", "When the maker of the task attached a document, its line says who attached it."],
  ["handing-work-to-another-agent", "## The documents of the task"],
  ["handing-work-to-another-agent", "`documentIds`"],
  ["handing-work-to-another-agent", "input for another agent"],
  ["handing-work-to-another-agent", "requested output itself"],
  ["starting-and-ending-a-task", "the refusal gives the count of the places that match"],
  ["handing-work-to-another-agent", "`create_work_product`"],
  ["asking-the-person-to-connect-a-tool", "Give only a tool that you can reach"],
  ["asking-the-person-to-connect-a-tool", "what goes unmeasured"],
  ["asking-the-person-to-connect-a-tool", "until the boss connects the tool"],
  ["learning-from-results", "Your charter is yours."],
  ["learning-from-results", "call `change_charter`"],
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
  ["getting-stopped-work-moving-again", "set `clearsBlock` to true with `add_comment`"],
  ["getting-stopped-work-moving-again", "leave `clearsBlock` out"],
  ["getting-stopped-work-moving-again", "A comment does not wake the lead."],
  ["getting-stopped-work-moving-again", "Do not ask the boss for a different setup."],
  ["handing-work-to-another-agent", "as a numbered list"],
  ["handing-work-to-another-agent", "file 1 task for the result first"],
  ["handing-work-to-another-agent", "do not move the work product forward"],
  ["handing-work-to-another-agent", "Give a project a target date only when"],
  ["handing-work-to-another-agent", "The server refuses the done of your task while the task of the next stage is not written."],
  ["handing-work-to-another-agent", "Write the task. Then make the same call again."],
  ["handing-work-to-another-agent", "The last stage has no next stage."],
  ["handing-work-to-another-agent", "The boss can ask to move the work product."],
  ["handing-work-to-another-agent", "`task` of `create_work_product`"],
  ["handing-work-to-another-agent", "## What the task of a stage says"],
  ["handing-work-to-another-agent", "`list_stages` gives any other stage."],
  ["handing-work-to-another-agent", "A send-back needs `list_stages`, because the prompt gives no earlier stage in full."],
  ["asking-for-and-doing-a-review", "The section \"What the task of a stage says\" of the skill `handing-work-to-another-agent` gives the content of that task."],
  ["handing-work-to-another-agent", "If the stage has a skill, read it."],
  ["handing-work-to-another-agent", "When it gives no path, and for any other stage, read the skill with `get_skill` and its slug."],
  ["handing-work-to-another-agent", "Each choice that the boss made for this piece of work."],
  ["handing-work-to-another-agent", "Do not repeat the method of the skill in the task."],
  ["handing-work-to-another-agent", "The task of a send-back also gives each change that the earlier stage must make."],
  ["asking-the-person-to-answer-or-approve", "Do not ask the boss to approve, upload or publish it again."],
  ["asking-the-person-to-answer-or-approve", "the server asks the boss itself"],
  ["asking-for-and-doing-a-review", "Write the task of that stage in `task`"],
  ["asking-for-and-doing-a-review", "The send-back closes your task."],
  ["starting-and-ending-a-task", "`use_skill`"],
  ["starting-and-ending-a-task", "When a rule holds your done for the boss"],
  ["starting-and-ending-a-task", "what the reader now has"],
  ["asking-the-person-to-answer-or-approve", "## What to ask"],
  ["asking-the-person-to-answer-or-approve", "write the reason as what the boss must do or hand over"],
  ["asking-the-person-to-answer-or-approve", "to send out a deliverable"],
  ["starting-and-ending-a-task", "from whom"],
  ["starting-and-ending-a-task", "`blockedByTaskIds` of `block_task`"],
  ["starting-and-ending-a-task", "Write the check that you did not run in a document on the task."],
  ["starting-and-ending-a-task", "When your charter does not cover the task, do not do the work."],
  ["starting-and-ending-a-task", "only when the thread or your prompt shows it"],
  ["asking-for-and-doing-a-review", "only when each check of your stage passed"],
  ["asking-for-and-doing-a-review", "Do not stop a work product to send it back."],
  ["writing-the-first-plan", "makes reachable by that day"],
  ["asking-the-person-to-answer-or-approve", "## A rule that you propose"],
  ["asking-the-person-to-answer-or-approve", "repeats a rule of the team"],
  ["hiring-an-agent", "for a person who is not technical"],
  ["learning-from-results", "Give half the new work each value."],
  ["learning-from-results", "Leave everything else the same."],
  ["learning-from-results", "`list_skills`"],
  ["learning-from-results", "`get_skill`"],
  ["writing-the-first-plan", "## Before you write the plan"],
  ["writing-the-first-plan", "`request_access`"],
  ["writing-the-first-plan", "Do not wait for a tool."],
  ["writing-the-first-plan", "Wait until a delivery is ready"],
  ["asking-the-person-to-connect-a-tool", "a step you are doing now"],
  ["writing-the-first-plan", "`list_connections`"],
  ["writing-the-first-plan", "\"handed over\""],
  ["writing-the-first-plan", "nobody is hired before the plan is accepted"],
  // 2026-11-30: a lead asked the boss for a new sign-in and never opened the browser with the saved login.
  ["researching-before-the-plan", "## When a page shows little, open it in the browser"],
  ["researching-before-the-plan", "`browser_profiles`"],
  ["researching-before-the-plan", "which pages you read signed in, which you read publicly"],
  ["asking-the-person-to-answer-or-approve", "## Before you ask for a sign-in, or say that a sign-in is the wrong one"],
  ["asking-the-person-to-answer-or-approve", "Ask only for what the look showed is missing."],
  ["asking-the-person-to-connect-a-tool", "## When a sign-in looks like the wrong one"],
  ["asking-the-person-to-connect-a-tool", "Say which page you opened and what the page showed."],
  // 2026-11-30: a saved login closed a request for an account that the login could not reach.
  ["asking-the-person-to-answer-or-approve", "call `request_access` again and give `seenInBrowser`"],
  ["asking-the-person-to-connect-a-tool", "call `request_access` again and give `seenInBrowser`"],
  ["asking-the-person-to-connect-a-tool", "When the page still shows another account, call `request_access` again with what you saw."],
  ["writing-the-first-plan", "in the browser with a saved login"],
  ["reviewing-the-strategy", "## When a goal reaches its end day"],
  ["reviewing-the-strategy", "`change_scheduled_work`"],
  ["reviewing-the-strategy", "`decide_hypothesis`"],
  ["keeping-hypotheses", "`decide_team_test`"],
  ["keeping-hypotheses", "`otherCausesChecked`"],
  ["keeping-hypotheses", "Look for other causes in the same days"],
  ["changing-how-the-team-works", "## 4. Find every place that the change affects"],
  ["changing-how-the-team-works", "When nothing changed, the resolution says so and says why."],
  ["changing-how-the-team-works", "Change it with `change_charter`: give `agentId`, the reason, and the 1 part that changes."],
  ["learning-from-results", "Record one reading for each measure, with the `workProductId`."],
  ["learning-from-results", "record the numbers its plan names"],
  ["changing-the-plan", "`list_routines`"],
  ["changing-the-plan", "Give each task an end that an agent can reach."],
  ["planning-the-schedule-of-a-goal", "When `read_plan_needs` gives no reason"],
  ["planning-the-schedule-of-a-goal", "Give 1 sentence for each goal. Then mark the task done."],
  ["planning-the-schedule-of-a-goal", "An item with a kind of work creates its work product at once."],
  ["planning-the-schedule-of-a-goal", "The title and the description of the item are the first task of the work product."],
  ["planning-the-schedule-of-a-goal", "stop the work product with `stop_work_product`"],
  ["handing-work-to-another-agent", "An item on the schedule creates its work product."],
  ["planning-the-schedule-of-a-goal", "The refusal gives the period that is full."],
  ["planning-the-schedule-of-a-goal", "While the cap is full, the server starts no scheduled work product"],
  ["briefing-a-search-page", "Say the gap: what none of the results you read answers well."],
  ["outlining-a-search-page", "Plan in it the hook, each short story and each call to action."],
  ["drafting-a-search-page", "Never show a competitor ahead of ours."],
  ["reviewing-a-search-page", "Send back a page that does not sound like the examples in the style guide."],
  ["publishing-a-search-page", "Do not ask the boss which tool the boss uses."],
  ["publishing-a-search-page", "Add the line with `edit_document`."],
  ["choosing-search-terms-from-evidence", "Write the list as the next revision of the document `ranked-terms`."],
  ["content-strategy", "The next pages come from the ordered list in the strategy and from the last revision of the document `ranked-terms`."],
  ["content-strategy", "Give it the title of the page as the field `title`."],
];

const everySkill = () => [...shippedSkills(), ...allSolutionSkills()];

describe("the methods that left the prompt", () => {
  it("has no row with an unknown skill", () => {
    const slugs = new Set(everySkill().map((skill) => skill.slug));
    for (const [slug] of METHODS) expect(slugs.has(slug), slug).toBe(true);
  });

  it.each(METHODS)("%s holds %s", (slug, phrase) => {
    expect(everySkill().find((skill) => skill.slug === slug)!.files[0]!.body).toContain(phrase);
  });

  /** In a walk of 1 article, the owners called the done before they wrote the next task, 5 times of 6. */
  it("the skill for a hand-over gives the task of the next stage first, and the order of the 2 calls", () => {
    const skill = shippedSkills().find((entry) => entry.slug === "handing-work-to-another-agent")!;
    const body = skill.files[0]!.body;
    expect(String(skill.frontmatter.description)).toContain("when your task is a stage of a work product");
    expect(body.indexOf("\n## ")).toBe(body.indexOf("\n## The task of the next stage"));
    expect(body.indexOf("1. Write the task of the next stage with `create_task`.")).toBeLessThan(body.indexOf("2. Mark your own task done."));
    expect(body.indexOf("2. Mark your own task done.")).toBeLessThan(body.indexOf("\n## When to delegate"));
  });

  it.each(["briefing-a-search-page", "outlining-a-search-page", "drafting-a-search-page", "reviewing-a-search-page"])("%s puts the task of the next stage before the done", (slug) => {
    const body = allSolutionSkills().find((entry) => entry.slug === slug)!.files[0]!.body;
    expect(body).toContain("Write the task of the next stage before you mark your own task done.");
    expect(body.indexOf("Write the task of the next stage before you mark your own task done.")).toBeLessThan(body.indexOf("Mark your task done") === -1 ? body.length : body.indexOf("Mark your task done"));
  });

  it("the skill of the search terms holds no method of the Brief stage", () => {
    expect(everySkill().find((skill) => skill.slug === "choosing-search-terms-from-evidence")!.files[0]!.body).not.toContain("## Brief one article");
  });
});

it("keeps one assignment together without weakening required independent review", () => {
  const plan = shippedSkills().find(s => s.slug === "writing-the-first-plan")!.files[0]!.body;
  expect(plan).not.toContain("file 1 task for each subject");
  expect(plan).not.toContain("someone other than its author must check it");
  expect(plan).toContain("one owner and one production task");
  expect(plan).toContain("required independent review");
  expect(plan).toContain("documentParts");
});
