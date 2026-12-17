import { renderBlockedSentence } from "../../src/lib/blocked-reason";
import { renderDecisionSentence } from "../../src/lib/decisions";

describe("renderDecisionSentence", () => {
  it("renders one sentence per decision kind from its key and params", () => {
    expect(renderDecisionSentence({ sentence: "hire_approval", params: { requester: "CEO", name: "Intern" } })).toBe("CEO wants to hire Intern.");
    expect(renderDecisionSentence({ sentence: "generic_approval", params: { requester: "Writer", title: "Spend $200 on ads" } })).toBe("Writer is asking you to approve: Spend $200 on ads.");
    expect(renderDecisionSentence({ sentence: "question", params: { agent: "Writer", title: "Which name?", identifier: "OPS-12" } })).toBe("Writer is waiting on an answer about OPS-12: Which name?");
    expect(renderDecisionSentence({ sentence: "confirmation", params: { agent: "Writer", title: "Delete the old files?" } })).toBe("Writer needs a yes or no: Delete the old files?");
    expect(renderDecisionSentence({ sentence: "suggested_tasks", params: { agent: "Writer", title: "Two follow-ups" } })).toBe("Writer suggested some follow-up tasks: Two follow-ups.");
    expect(renderDecisionSentence({ sentence: "budget_incident", params: { scope: "Writer", window: "month" } })).toBe("Writer has spent its budget for the month and is paused.");
    expect(renderDecisionSentence({ sentence: "promotion", params: { agent: "Intern", title: "Findings" } })).toBe("Intern wrote something while under review: Findings.");
  });

  it("appends the age when the row has waited a day or more, and fills a missing name", () => {
    expect(renderDecisionSentence({ sentence: "generic_approval", params: { requester: "Writer", title: "Spend $200", days: 1 } })).toBe("Writer is asking you to approve: Spend $200. Waiting since yesterday.");
    expect(renderDecisionSentence({ sentence: "generic_approval", params: { requester: "Writer", title: "Spend $200", days: 3 } })).toBe("Writer is asking you to approve: Spend $200. Waiting 3 days.");
    expect(renderDecisionSentence({ sentence: "question", params: { title: "Which name?", identifier: "OPS-12" } })).toContain("The agent");
  });

  it("renders each of P3's eleven new stall sentences with no leftover placeholder", () => {
    for (const code of [
      "approval_pending",
      "question_pending",
      "confirmation_pending",
      "budget_hard_stop",
      "budget_would_exceed",
      "budget_unpriced",
      "supervisor_retried",
      "supervisor_retried_failed",
      "supervisor_reconciled",
      "supervisor_released",
      "supervisor_quota_cleared",
    ] as const) {
      const sentence = renderBlockedSentence({ code, params: { agent: "Writer", title: "Spend $200", scope: "Writer", window: "month", detail: "crashed", attempts: 3 }, since: "2026-10-19T00:00:00.000Z" });
      expect(sentence).not.toContain("{");
      expect(sentence.length).toBeGreaterThan(10);
    }
  });
});
