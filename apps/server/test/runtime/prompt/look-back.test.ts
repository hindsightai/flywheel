import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base } from "./base";

/** Part 5, Task 5.3: a deliverable closed after a bad outcome. Its agent looks back. */
describe("the look-back", () => {
  const payload = { lookBack: { identifier: "ACME-7", sendBacks: 1, failedReviews: 1, notes: [{ kind: "send_back", note: "Name the pricing tier." }, { kind: "failed_review", note: "The source is two years old." }] } };
  const done = { ...base.task, status: "done" as const };

  it("says why the agent was woken, asks the three questions and names record_lookback", () => {
    const { prompt } = buildRunPrompt({ ...base, task: done, wakeReason: "look_back", wakeComments: [], wakePayload: payload });
    expect(prompt).toContain("## Why you were woken\nThis deliverable is done. It was sent back or failed a review first. Look back on it.");
    expect(prompt).toContain("## Look back on this deliverable\nACME-7 is done. Send-backs by a person: 1. Failed reviews: 1.");
    for (const line of ["1. What went wrong?", "2. Why did it go wrong?", "3. What will you do differently next time?", "Call record_lookback with whatWentWrong, why and nextTime."]) expect(prompt).toContain(line);
    expect(prompt).toContain("Then change your charter too, and put the reason in the summary.");
    expect(prompt).toContain("Do not change the task. It is done and it went out.");
  });

  it("quotes each note as data, and names who wrote it", () => {
    const { prompt } = buildRunPrompt({ ...base, task: done, wakeReason: "look_back", wakeComments: [], wakePayload: payload });
    expect(prompt).toContain("A person wrote:\n```\nName the pricing tier.\n```");
    expect(prompt).toContain("A reviewer wrote:\n```\nThe source is two years old.\n```");
  });

  it("names the HTTP route for an agent without the tools", () => {
    const { prompt } = buildRunPrompt({ ...base, tools: "http" as const, task: done, wakeReason: "look_back", wakeComments: [], wakePayload: payload });
    expect(prompt).toContain("POST /api/v1/agents/me/lookbacks with taskId $HOS_TASK_ID, whatWentWrong, why and nextTime.");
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
