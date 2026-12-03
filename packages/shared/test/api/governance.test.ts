import { ApprovalSubject } from "../../src/api/approval-subject";
import { BLOCKED_REASON_CODES, isNeedsYou, isNormalWait, isRequestWait } from "../../src/api/blockers";
import { BudgetPolicyUpsert } from "../../src/api/budgets";
import { Inbox, InboxDecision } from "../../src/api/inbox";
import { ASK_AT_MOST_TWO, ASK_PROMPT_MAX, ASK_SHORT_PROMPT, ASK_WITH_OPTIONS, InteractionAsk, InteractionCreate, InteractionRespond, QuestionsPayload, interactionHoldsTask, requestOfAsk } from "../../src/api/interactions";
import { CompanySecretProposal } from "../../src/api/secrets";
import { AgentTrustPatch } from "../../src/api/trust";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const at = "2026-10-19T00:00:00.000Z";
/** P5a: parsed by its own schema, so a missing field fails here, not in the web. */
const proposalFixture = CompanySecretProposal.parse({
  id: ID, companyId: ID, kind: "secret", status: "pending", key: "FIGMA_TOKEN", name: "Figma token", description: "",
  justification: "The design task needs it.", targetConnectionId: null, targetConnectionName: null, proposedByAgentId: ID,
  taskId: null, expiresAt: at, resolvedAt: null, createdAt: at,
});

describe("interactions", () => {
  it("requires at least one question with at least one option unless free text is allowed", () => {
    const ok = InteractionCreate.safeParse({ kind: "questions", title: "Two things", payload: { questions: [{ id: "q1", prompt: "Which?", options: [{ id: "a", label: "A" }] }] } });
    expect(ok.success).toBe(true);
    const bad = InteractionCreate.safeParse({ kind: "questions", title: "x", payload: { questions: [{ id: "q1", prompt: "Which?", options: [] }] } });
    expect(bad.success).toBe(false);
    expect(InteractionRespond.parse({ answers: [{ questionId: "q1", optionIds: ["a"] }] }).answers[0]?.otherText).toBeUndefined();
  });
  it("rejects a confirmation payload on a questions interaction", () => {
    expect(InteractionCreate.safeParse({ kind: "questions", title: "x", payload: { prompt: "Go?" } }).success).toBe(false);
  });

  describe("what an agent asks", () => {
    const option = (id: string) => ({ id, label: `Option ${id}` });
    const question = (id: string, options = [option("a"), option("b")]) => ({ id, prompt: `Question ${id}?`, options });
    const ask = (questions: unknown[]) => InteractionAsk.safeParse({ kind: "questions", title: "A choice", payload: { questions } });

    it("takes 1 or 2 questions, and the boss can always write another answer, also when an agent sends allowOther false", () => {
      const two = ask([question("q1"), { ...question("q2"), allowOther: false }]);
      expect(two.success).toBe(true);
      const request = requestOfAsk(two.data!);
      const questions = request.kind === "questions" ? request.payload.questions : [];
      expect(questions.map((q) => q.allowOther)).toEqual([true, true]);
    });

    it("refuses a third question, and says to ask the ones that change what the agent does next", () => {
      const three = ask([question("q1"), question("q2"), question("q3")]);
      expect(three.error?.issues.map((issue) => issue.message)).toEqual([ASK_AT_MOST_TWO]);
      expect(ASK_AT_MOST_TWO).toContain("Ask the ones that change what you do next.");
    });

    it("refuses a question with fewer than 2 options, and says to build options from what the agent found", () => {
      for (const options of [[], [option("a")]]) {
        const open = ask([{ ...question("q1", options), allowOther: true }]);
        expect(open.error?.issues.map((issue) => issue.message)).toEqual([ASK_WITH_OPTIONS]);
      }
      expect(ASK_WITH_OPTIONS).toContain("Turn an open question into options that you build from what you found.");
    });

    // Issue #10: a card of 200 words put too much on the boss.
    it("refuses a prompt over 400 characters, and says what to cut, but still reads a longer stored question", () => {
      expect(ask([{ ...question("q1"), prompt: "x".repeat(ASK_PROMPT_MAX) }]).success).toBe(true);
      const long = ask([{ ...question("q1"), prompt: "x".repeat(ASK_PROMPT_MAX + 1) }]);
      expect(long.error?.issues.map((issue) => issue.message)).toEqual([ASK_SHORT_PROMPT]);
      expect(ASK_SHORT_PROMPT).toContain("Cut the research recap, the reasons and the view counts.");
      expect(QuestionsPayload.safeParse({ questions: [{ ...question("q1"), prompt: "x".repeat(2000) }] }).success).toBe(true);
    });

    it("leaves the other kinds of request as they were", () => {
      const confirmation = InteractionAsk.parse({ kind: "confirmation", title: "Go?", payload: { prompt: "Go?" } });
      expect(requestOfAsk(confirmation)).toBe(confirmation);
      expect(interactionHoldsTask(confirmation.payload)).toBe(true);
    });

    it("stops the task only when the agent says so, and the stored request carries the one mark the reads use", () => {
      const goesOn = requestOfAsk(ask([question("q1")]).data!);
      expect(goesOn.payload).toMatchObject({ blocksTask: false });
      expect(goesOn.payload).not.toHaveProperty("stopsTheTask");
      expect(interactionHoldsTask(goesOn.payload)).toBe(false);
      const stops = requestOfAsk(InteractionAsk.parse({ kind: "questions", title: "A choice", payload: { questions: [question("q1")], stopsTheTask: true } }));
      expect(interactionHoldsTask(stops.payload)).toBe(true);
      // The server writes its own request with the stored form, and the mark survives the parse.
      expect(InteractionCreate.parse(goesOn).payload).toMatchObject({ blocksTask: false });
    });
  });

  it("still reads a stored request with 10 questions, and a question with no options", () => {
    const stored = { questions: Array.from({ length: 10 }, (_, index) => ({ id: `q${index}`, prompt: "Which?", selectionMode: "single", required: true, allowOther: true, options: [] })) };
    expect(QuestionsPayload.safeParse(stored).success).toBe(true);
  });
});

describe("budgets, blockers, inbox, trust", () => {
  it("defaults warnPercent 80, hard stop on, unpriced allowed, window month", () => {
    const p = BudgetPolicyUpsert.parse({ scopeKind: "agent", scopeId: ID, amountCents: 5000 });
    // Unpriced allowed, because a harness that reports no cost must not stop an agent whose budget is untouched.
    expect(p).toMatchObject({ windowKind: "month", warnPercent: 80, hardStopEnabled: true, unpricedUsagePolicy: "allow", reservationCents: 0 });
    expect(BudgetPolicyUpsert.safeParse({ scopeKind: "agent", scopeId: ID, amountCents: 5000, warnPercent: 100 }).success).toBe(false);
  });
  it("adds the governance codes and marks the ones only the operator can clear as needs-you", () => {
    for (const code of ["approval_pending", "question_pending", "confirmation_pending", "budget_hard_stop", "budget_would_exceed", "budget_unpriced", "supervisor_retried", "supervisor_retried_failed", "supervisor_reconciled", "supervisor_released", "supervisor_quota_cleared"]) expect(BLOCKED_REASON_CODES).toContain(code);
    expect(isNeedsYou({ code: "approval_pending", params: {}, since: at })).toBe(true);
    expect(isNeedsYou({ code: "supervisor_retried", params: {}, since: at })).toBe(false);
    expect(isNeedsYou({ code: "supervisor_retried_failed", params: {}, since: at })).toBe(true);
  });
  it("names a wait on a person as a normal wait, and a failure as no wait", () => {
    for (const code of ["approval_pending", "tool_approval_pending", "question_pending", "confirmation_pending"] as const) {
      expect(isRequestWait(code)).toBe(true);
      expect(isNormalWait(code)).toBe(true);
    }
    // These have no request on the task, so their sentence says what the person must do.
    for (const code of ["secret_proposal_pending", "hire_pending_approval", "dependency"] as const) {
      expect(isRequestWait(code)).toBe(false);
      expect(isNormalWait(code)).toBe(true);
    }
    for (const code of ["adapter_failed", "retry_exhausted", "agent_error", "budget_hard_stop", "run_incomplete"] as const) expect(isNormalWait(code)).toBe(false);
    // A scheduled start that waits for the cap is a normal wait, and the person is not asked for it.
    expect(isNormalWait("wip_cap")).toBe(true);
    expect(isNeedsYou({ code: "wip_cap", params: { waiting: 1, cap: 1 }, since: at })).toBe(false);
  });
  it("accepts a decision row next to the task items and rejects an unknown decision kind", () => {
    const parsed = Inbox.parse({ items: [], unreadCount: 0, decisions: [{ kind: "secret_proposal", sentence: "secret_proposal", params: {}, since: at, actions: ["answer", "decline"], proposal: proposalFixture }] });
    expect(parsed.decisions[0]?.kind).toBe("secret_proposal");
    expect(Inbox.safeParse({ items: [], unreadCount: 0, decisions: [{ kind: "mention", sentence: "x", params: {}, since: at, actions: [] }] }).success).toBe(false);
    // Task 3.18: a request is a question row. No approval row is left.
    expect(InboxDecision.safeParse({ kind: "approval", sentence: "generic_approval", params: {}, since: at, actions: [] }).success).toBe(false);
  });
  it("trust patch allows preset, extras, revocations, boundary, and assignment only", () => {
    expect(AgentTrustPatch.parse({ preset: "low_trust_review", boundary: { allowedToolClasses: ["git.read"], projectIds: [ID] } }).preset).toBe("low_trust_review");
    expect(AgentTrustPatch.safeParse({ claims: ["company:admin"] }).success).toBe(false);
  });
});

describe("approval subjects", () => {
  it("accepts a post, a document, a task action, and a hire, and rejects an unknown subject", () => {
    expect(ApprovalSubject.parse({ kind: "post", body: "We shipped it.", imageUrl: "https://example.test/a.png", account: "linkedin:acme", scheduledAt: at }).kind).toBe("post");
    // Narrowed through `kind` so the union typechecks: a document with no previous body is an original, not a revision.
    const doc = ApprovalSubject.parse({ kind: "document", title: "Launch post", body: "# Launch" });
    expect(doc.kind).toBe("document");
    expect(doc.kind === "document" ? doc.previousBody : undefined).toBeNull();
    expect(ApprovalSubject.parse({ kind: "task_action", action: "Publish the launch post", taskIdentifier: "OPS-12", taskTitle: "Launch" }).kind).toBe("task_action");
    expect(ApprovalSubject.parse({ kind: "hire", name: "Intern", role: "engineer", title: "Engineer", charter: "Ship the site." }).kind).toBe("hire");
    // The honest fallback: an approval that cannot show its subject says so rather than showing an id.
    expect(ApprovalSubject.parse({ kind: "unrenderable" }).kind).toBe("unrenderable");
    expect(ApprovalSubject.safeParse({ kind: "linkedin_package", id: ID }).success).toBe(false);
  });
});

describe("P5a contracts on existing unions", () => {
  it("a request's subject can be a tool call, the call the operator will read", () => {
    const subject = { kind: "tool_call" as const, toolName: "notion__create_page", connectionName: "Notion (team)", argumentsPreview: [{ key: "title", value: "Q4 plan" }], riskLevel: "write" as const };
    expect(ApprovalSubject.parse(subject).kind).toBe("tool_call");
  });

  it("the two new stalls are the operator's and nothing else is added to Needs you", () => {
    expect(BLOCKED_REASON_CODES).toContain("tool_approval_pending");
    expect(BLOCKED_REASON_CODES).toContain("secret_proposal_pending");
    expect(isNeedsYou({ code: "tool_approval_pending", params: {} })).toBe(true);
    expect(isNeedsYou({ code: "secret_proposal_pending", params: {} })).toBe(true);
  });

  /** Three is the cap. A decision the operator answers in one row cannot grow an unbounded rack of buttons. */
  it("the inbox gains a secret proposal, with at most three buttons", () => {
    const base = { since: "2026-10-20T00:00:00.000Z", params: {} };
    const proposal = InboxDecision.parse({ kind: "secret_proposal", ...base, sentence: "secret_proposal", actions: ["answer", "decline"], proposal: proposalFixture });
    expect(proposal.actions).toHaveLength(2);
    expect(InboxDecision.safeParse({ kind: "secret_proposal", ...base, sentence: "secret_proposal", actions: ["answer", "decline", "approve"], proposal: proposalFixture }).success).toBe(true);
    expect(InboxDecision.safeParse({ kind: "secret_proposal", ...base, sentence: "secret_proposal", actions: ["answer", "decline", "approve", "connect"], proposal: proposalFixture }).success).toBe(false);
  });
});
