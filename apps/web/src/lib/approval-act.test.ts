import type { ApprovalSubject } from "@hindsight-os/shared";
import { approvalAct, excerpt } from "./approval-act";

/** The one formatter the sentence needs, stubbed so the assertion is about the sentence and not about a locale. */
const at = (iso: string) => `AT(${iso})`;
const act = (subject: ApprovalSubject) => approvalAct(subject, at);

describe("approvalAct", () => {
  it("names the act, the thing and the time on a scheduled post", () => {
    expect(act({ kind: "post", body: "Carnegie gave away libraries.\nMore below.", imageUrl: null, account: "linkedin:acme", scheduledAt: "2026-10-28T13:00:00.000Z" })).toEqual({
      key: "act.postAt",
      values: { excerpt: "Carnegie gave away libraries.", account: "linkedin:acme", at: "AT(2026-10-28T13:00:00.000Z)" },
    });
  });

  it("says a post with no time goes out on the approval itself", () => {
    expect(act({ kind: "post", body: "Now", imageUrl: null, account: "linkedin:acme", scheduledAt: null })?.key).toBe("act.postNow");
  });

  it("tells accepting a document apart from replacing one", () => {
    expect(act({ kind: "document", title: "Q4 plan", body: "b", previousBody: null, documentId: null })).toEqual({ key: "act.document", values: { title: "Q4 plan" } });
    expect(act({ kind: "document", title: "Q4 plan", body: "b", previousBody: "a", documentId: null })?.key).toBe("act.documentRevision");
  });

  it("names the task an action acts on, the hire it starts, and the window a budget raise widens", () => {
    expect(act({ kind: "task_action", action: "Cancel the shoot", taskIdentifier: "OPS-12", taskTitle: "Shoot", taskId: null })).toEqual({
      key: "act.taskAction",
      values: { action: "Cancel the shoot", identifier: "OPS-12" },
    });
    expect(act({ kind: "hire", name: "Mara Quinn", role: "general", title: "Head of Content", charter: "" })).toEqual({ key: "act.hire", values: { name: "Mara Quinn", title: "Head of Content" } });
    expect(act({ kind: "budget_override", scopeName: "Writer", windowKind: "week", limitCents: 100, observedCents: 120 })).toEqual({ key: "act.budget.week", values: { scope: "Writer" } });
  });

  /** "Cannot be undone" is the whole of what the operator needs, and a badge inside a card is not a sentence. */
  it("says a destructive tool call cannot be undone, and does not say it of the others", () => {
    const call = (riskLevel: "read" | "write" | "destructive"): ApprovalSubject => ({ kind: "tool_call", toolName: "notion__delete_page", connectionName: "Notion (team)", argumentsPreview: [], riskLevel });
    expect(act(call("destructive"))?.key).toBe("act.toolCallDestructive");
    expect(act(call("write"))?.key).toBe("act.toolCall");
    expect(act(call("read"))?.key).toBe("act.toolCall");
  });

  /**
   * A team proposal's own sentence already names the Chief, the count and the objective, and its itemised list
   * names each hire. A second sentence here would repeat both.
   */
  it("says nothing about a team proposal or an unrenderable subject", () => {
    expect(act({ kind: "org_proposal", objective: "Grow", budgetCents: 0, templateKey: null, hires: [], keyResults: [], notDoing: [] })).toBeNull();
    expect(act({ kind: "unrenderable" })).toBeNull();
  });
});

describe("excerpt", () => {
  it("takes the first line and trims it", () => {
    expect(excerpt("  one  \ntwo")).toBe("one");
    expect(excerpt("")).toBe("");
  });

  it("cuts a long first line at the limit and marks that it was cut", () => {
    expect(excerpt("a".repeat(80))).toBe(`${"a".repeat(60)}…`);
    expect(excerpt("a".repeat(60))).toBe("a".repeat(60));
    // No trailing space before the ellipsis when the cut lands on one.
    expect(excerpt("word ".repeat(20), 10)).toBe("word word…");
  });
});
