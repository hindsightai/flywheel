import { buildRunPrompt } from "../../../src/runtime/prompt";
import { WAKE_FACTS } from "../../../src/runtime/prompt/wake";
import { base, sectionNamed } from "./base";

describe("why the run started", () => {
  it("opens with the heading, the fact of the reason, and who asked and when", () => {
    const { prompt } = buildRunPrompt({ ...base, wakeReason: "assigned", wake: { at: "2026-11-26T10:00:00.000Z", by: "Ada" } });
    expect(sectionNamed(prompt, "## Why you run").split("\n").slice(0, 3)).toEqual(["## Why you run", "This task was assigned to you.", '- Asked by "Ada" at 2026-11-26T10:00:00.000Z.']);
  });

  it("says that the server asked, when the wake row gives nobody", () => {
    const { prompt } = buildRunPrompt({ ...base, wakeReason: "timer", wake: { at: "2026-11-26T10:00:00.000Z", by: null } });
    expect(sectionNamed(prompt, "## Why you run")).toContain("- Asked by the server at 2026-11-26T10:00:00.000Z.");
  });

  it.each(Object.entries(WAKE_FACTS).filter(([reason]) => reason !== "supervision"))("the sentence of %s gives no order, and uses the words of the product", (_reason, sentence) => {
    expect(sentence).not.toMatch(/\b(look at|finish|continue|review the|make it|plan the|look back|follow|read|call|do not|decide|operator|company)\b/i);
  });
});

describe("a deliverable a person sent back", () => {
  it("names the deliverable, tells the agent to send it on again, and quotes the person's note", () => {
    const { prompt } = buildRunPrompt({ ...base, task: null, wakeReason: "commented", wakeComments: [], wakePayload: { sentBack: { interactionId: "a1", taskId: "t1", identifier: "ACME-10", note: "Name the pricing tier." } } });
    expect(prompt).toContain("## A person sent a deliverable back\nA person asked for a change to ACME-10 before it goes out. Its work product is back in your stage. Make the change, then mark the task done with update_task.");
    expect(prompt).toContain("The person wrote:\n```\nName the pricing tier.\n```");
  });
});

describe("the page to a lead", () => {
  it("a page to a lead lists the stopped tasks of its team", () => {
    const prompt = buildRunPrompt({ ...base, task: null, wakeReason: "supervision", wakeComments: [], wakePayload: { stalls: [{ taskIdentifier: "ACME-7", cause: "awaiting_reply", stoppedForMinutes: 40 }, { taskIdentifier: "ACME-9", cause: "unproductive_streak" }] } }).prompt;
    expect(prompt).toContain("## Why you run\nYou lead this team.");
    expect(prompt).toContain('## What looks stuck\n- "ACME-7": awaiting_reply, stopped 40 min\n- "ACME-9": unproductive_streak');
  });

  it("a page with no task says so", () => {
    const prompt = buildRunPrompt({ ...base, task: null, wakeReason: "supervision", wakeComments: [], wakePayload: { stalls: [] } }).prompt;
    expect(prompt).toContain("## What looks stuck\nNo task is listed.");
  });

  it("a wake of another reason has no list", () => {
    const prompt = buildRunPrompt({ ...base, wakePayload: { mutation: "create" } }).prompt;
    expect(prompt).not.toContain("What looks stuck");
  });

  it("no prompt holds a tool or a section of the supervisor agent", () => {
    const prompt = buildRunPrompt({ ...base, task: null, wakeReason: "supervision", wakeComments: [], wakePayload: { stalls: [], supervisorInstructions: "Close the duplicate." } }).prompt;
    expect(prompt).not.toMatch(/company_status|The supervisor asks|Close the duplicate|your schedule/);
  });
});

describe("a task the agent filed closed", () => {
  it("names the task and sends the agent to read its result, not to a subtask that does not exist", () => {
    const prompt = buildRunPrompt({ ...base, task: null, wakeReason: "children_completed", wakeComments: [], wakePayload: { filedTask: { id: "t9", identifier: "ACME-9", title: "Topic list", status: "done" } } }).prompt;
    expect(prompt).toContain('## Why you run\nA task you filed is done: ACME-9 "Topic list".');
    expect(prompt).not.toContain("Every subtask of this task is finished.");
    expect(prompt).toContain("Read its result with get_task_context");
    const cancelled = buildRunPrompt({ ...base, task: null, wakeReason: "cancelled", wakeComments: [], wakePayload: { filedTask: { id: "t9", identifier: "ACME-9", title: "Topic list", status: "cancelled" } } }).prompt;
    expect(cancelled).toContain('A task you filed was cancelled: ACME-9 "Topic list".');
  });
});
