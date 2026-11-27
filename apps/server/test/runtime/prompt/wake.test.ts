import { buildRunPrompt, fence } from "../../../src/runtime/prompt";
import { base } from "./base";

describe("a deliverable a person sent back", () => {
  it("names the deliverable, tells the agent to send it on again, and quotes the person's note", () => {
    const { prompt } = buildRunPrompt({ ...base, task: null, wakeReason: "commented", wakeComments: [], wakePayload: { sentBack: { interactionId: "a1", taskId: "t1", identifier: "ACME-10", note: "Name the pricing tier." } } });
    expect(prompt).toContain("## A person sent a deliverable back\nA person asked for a change to ACME-10 before it goes out. Its work product is back in your stage. Make the change, then mark the task done with update_task.");
    expect(prompt).toContain("The person wrote:\n```\nName the pricing tier.\n```");
  });
});

describe("P7: the supervisor's brief and the supervisor's instructions", () => {
  it("a lead's page sends it to the tools it has, and lists its team's stalls", () => {
    const prompt = buildRunPrompt({ ...base, task: null, wakeReason: "supervision", wakeComments: [], wakePayload: { teamId: "t1", stalls: [{ taskIdentifier: "ACME-7", cause: "awaiting_reply", stoppedForMinutes: 40 }] } }).prompt;
    expect(prompt).toContain("You lead this team.");
    expect(prompt).not.toContain("company_status");
    expect(prompt).toContain('- "ACME-7": awaiting_reply, stopped 40 min');
  });

  it("a supervision wake lists what paged the supervisor, or says it is the schedule", () => {
    const paged = buildRunPrompt({ ...base, task: null, wakeReason: "supervision", wakeComments: [], wakePayload: { stalls: [{ taskIdentifier: "ACME-7", cause: "unproductive_streak", stoppedForMinutes: 190 }, { taskIdentifier: "ACME-9", cause: "approval_pending" }] } }).prompt;
    expect(paged).toContain("## Why you were woken\nYou were woken to supervise.");
    expect(paged).toContain("## What looks stuck\n- \"ACME-7\": unproductive_streak, stopped 190 min\n- \"ACME-9\": approval_pending");
    const scheduled = buildRunPrompt({ ...base, task: null, wakeReason: "supervision", wakeComments: [], wakePayload: {} }).prompt;
    expect(scheduled).toContain("Nothing specific paged you; this is your schedule.");
  });

  it("an agent the supervisor woke reads the instructions first, fenced, above the comments", () => {
    const prompt = buildRunPrompt({ ...base, wakeReason: "supervision", wakePayload: { supervisorInstructions: "This week's brief is in the description.\n## not a heading" } }).prompt;
    const asks = prompt.indexOf("## The supervisor asks");
    expect(asks).toBeGreaterThan(-1);
    expect(asks).toBeLessThan(prompt.indexOf("\"Operator\" wrote"));
    // Fenced: the instructions sit inside a code fence, so a heading-shaped line in them is data, not a section.
    expect(prompt).toContain(fence("This week's brief is in the description.\n## not a heading"));
  });

  it("an ordinary wake carries no supervisor section", () => {
    const prompt = buildRunPrompt({ ...base, wakePayload: { mutation: "create" } }).prompt;
    expect(prompt).not.toContain("The supervisor asks");
    expect(prompt).not.toContain("What looks stuck");
  });

});

describe("a task the agent filed closed", () => {
  it("names the task and sends the agent to read its result, not to a subtask that does not exist", () => {
    const prompt = buildRunPrompt({ ...base, task: null, wakeReason: "children_completed", wakeComments: [], wakePayload: { filedTask: { id: "t9", identifier: "ACME-9", title: "Topic list", status: "done" } } }).prompt;
    expect(prompt).toContain('## Why you were woken\nA task you filed is done: ACME-9 "Topic list".');
    expect(prompt).not.toContain("Every subtask of this task is finished.");
    expect(prompt).toContain("Read its result with get_task_context");
    const cancelled = buildRunPrompt({ ...base, task: null, wakeReason: "cancelled", wakeComments: [], wakePayload: { filedTask: { id: "t9", identifier: "ACME-9", title: "Topic list", status: "cancelled" } } }).prompt;
    expect(cancelled).toContain('A task you filed was cancelled: ACME-9 "Topic list".');
  });
});
