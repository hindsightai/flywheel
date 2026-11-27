import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base, sectionNamed } from "./base";

/** Part 5, Task 5.3: a deliverable closed after a bad outcome. Its agent looks back. */
describe("the look-back", () => {
  const payload = { lookBack: { identifier: "ACME-7", sendBacks: 1, failedReviews: 1, notes: [{ kind: "send_back", note: "Name the pricing tier." }, { kind: "failed_review", note: "The source is two years old." }] } };
  const done = { ...base.task, status: "done" as const };

  it("says why the agent was woken, and gives the counts", () => {
    const { prompt } = buildRunPrompt({ ...base, task: done, wakeReason: "look_back", wakeComments: [], wakePayload: payload });
    expect(prompt).toContain("## Why you run\nThis deliverable is done. It was sent back or failed a review first.");
    expect(prompt).toContain("## Look back on this deliverable\nACME-7 is done. Send-backs by a person: 1. Failed reviews: 1.");
  });

  it("ends after the facts: the counts, the reason and the notes", () => {
    const { prompt } = buildRunPrompt({ ...base, wakeReason: "look_back", wakePayload: { lookBack: { identifier: "ACME-7", sendBacks: 1, failedReviews: 2, ended: "stopped", endNote: "Not needed.", endedBy: { kind: "agent", name: "Wren", title: "Editor" }, notes: [{ kind: "sent_back", note: "Add the source." }] } } });
    const section = sectionNamed(prompt, "## Look back on this deliverable");
    expect(section).toContain("Send-backs by a person: 1. Failed reviews: 2.");
    expect(section).toContain("These are not the person's words.");
    expect(section).not.toMatch(/Answer three questions|record_lookback|lookbacks|Do not record them|change your charter|Do not change the task/);
  });

  it("quotes each note as data, and names who wrote it", () => {
    const { prompt } = buildRunPrompt({ ...base, task: done, wakeReason: "look_back", wakeComments: [], wakePayload: payload });
    expect(prompt).toContain("A person wrote:\n```\nName the pricing tier.\n```");
    expect(prompt).toContain("A reviewer wrote:\n```\nThe source is two years old.\n```");
  });

  it("never tells a look-back run to make a send-back's change", () => {
    const { prompt } = buildRunPrompt({ ...base, task: done, wakeReason: "look_back", wakeComments: [], wakePayload: { ...payload, sentBack: { identifier: "ACME-7", note: "Name the pricing tier." } } });
    expect(prompt).not.toContain("## A person sent a deliverable back");
    expect(prompt).toContain("## Look back on this deliverable");
  });

  it("has no look-back section on any other wake", () => {
    const { prompt } = buildRunPrompt({ ...base, wakePayload: payload });
    expect(prompt).not.toContain("## Look back on this deliverable");
  });
});
