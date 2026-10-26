import { Approval, ApprovalDecision, ApprovalKind, ApprovalSubject } from "./approvals";
import { BLOCKED_REASON_CODES, isNeedsYou } from "./blockers";
import { BudgetPolicyUpsert } from "./budgets";
import { Inbox, InboxDecision } from "./inbox";
import { InteractionCreate, InteractionRespond } from "./interactions";
import { CompanySecretProposal } from "./secrets";
import { AgentTrustPatch } from "./trust";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const at = "2026-10-19T00:00:00.000Z";
/** Module scope, beside ID and at: Task 10 adds a second top-level describe that parses `{ ...base, subject }`. */
const base = { id: ID, companyId: ID, kind: "hire_agent", status: "pending", title: "Hire an Engineer", rationale: "We need one.", payload: { agentId: ID }, subject: { kind: "unrenderable" }, requestedBy: { kind: "agent", id: ID }, decisionNote: null, decidedBy: null, decidedAt: null, createdAt: at, updatedAt: at };
/** P5a, module scope beside `base`: both are parsed by their own schema, so a missing field fails here, not in the web. */
const approvalFixture = Approval.parse({ ...base, kind: "generic", title: "Create a page in Notion", rationale: "", payload: {} });
const proposalFixture = CompanySecretProposal.parse({
  id: ID, companyId: ID, kind: "secret", status: "pending", key: "FIGMA_TOKEN", name: "Figma token", description: "",
  justification: "The design task needs it.", targetConnectionId: null, targetConnectionName: null, proposedByAgentId: ID,
  taskId: null, expiresAt: at, resolvedAt: null, createdAt: at,
});

describe("approvals", () => {
  it("parses an approval and rejects an unknown kind", () => {
    expect(Approval.parse(base).kind).toBe("hire_agent");
    expect(Approval.safeParse({ ...base, kind: "promotion" }).success).toBe(false);
    expect(ApprovalDecision.parse({}).decisionNote).toBe("");
  });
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
  it("accepts a decision row next to the task items and rejects an unknown decision kind", () => {
    const approval = { ...base, kind: "generic", title: "Buy", rationale: "", payload: {}, requestedBy: null };
    const parsed = Inbox.parse({ items: [], unreadCount: 0, decisions: [{ kind: "approval", sentence: "generic_approval", params: { requester: "CEO", title: "Buy" }, since: at, actions: ["approve", "decline"], approval, tasks: [] }] });
    expect(parsed.decisions[0]?.kind).toBe("approval");
    expect(Inbox.safeParse({ items: [], unreadCount: 0, decisions: [{ kind: "mention", sentence: "x", params: {}, since: at, actions: [] }] }).success).toBe(false);
  });
  it("trust patch allows preset, extras, revocations, boundary, and assignment only", () => {
    expect(AgentTrustPatch.parse({ preset: "low_trust_review", boundary: { allowedToolClasses: ["git.read"], projectIds: [ID] } }).preset).toBe("low_trust_review");
    expect(AgentTrustPatch.safeParse({ claims: ["company:admin"] }).success).toBe(false);
  });
});

describe("approval subjects", () => {
  it("accepts a post, a document, a task action, a hire, and a budget override, and rejects an unknown subject", () => {
    expect(ApprovalSubject.parse({ kind: "post", body: "We shipped it.", imageUrl: "https://example.test/a.png", account: "linkedin:acme", scheduledAt: at }).kind).toBe("post");
    // Narrowed through `kind` so the union typechecks: a document with no previous body is an original, not a revision.
    const doc = ApprovalSubject.parse({ kind: "document", title: "Launch post", body: "# Launch" });
    expect(doc.kind).toBe("document");
    expect(doc.kind === "document" ? doc.previousBody : undefined).toBeNull();
    expect(ApprovalSubject.parse({ kind: "task_action", action: "Publish the launch post", taskIdentifier: "OPS-12", taskTitle: "Launch" }).kind).toBe("task_action");
    expect(ApprovalSubject.parse({ kind: "hire", name: "Intern", role: "engineer", title: "Engineer", charter: "Ship the site." }).kind).toBe("hire");
    expect(ApprovalSubject.parse({ kind: "budget_override", scopeName: "Writer", windowKind: "month", limitCents: 1000, observedCents: 1200 }).kind).toBe("budget_override");
    // The honest fallback: an approval that cannot show its subject says so rather than showing an id.
    expect(ApprovalSubject.parse({ kind: "unrenderable" }).kind).toBe("unrenderable");
    expect(ApprovalSubject.safeParse({ kind: "linkedin_package", id: ID }).success).toBe(false);
    // Every approval has one; an older row with no subject reads as unrenderable.
    expect(Approval.parse({ ...base, subject: { kind: "unrenderable" } }).subject.kind).toBe("unrenderable");
  });
});

describe("P5a contracts on existing unions", () => {
  it("an approval can be a tool call, and its subject is the call the operator will read", () => {
    const subject = { kind: "tool_call" as const, toolName: "notion__create_page", connectionName: "Notion (team)", argumentsPreview: [{ key: "title", value: "Q4 plan" }], riskLevel: "write" as const };
    expect(ApprovalSubject.parse(subject).kind).toBe("tool_call");
    expect(ApprovalKind.safeParse("tool_action").success).toBe(true);
  });

  it("the two new stalls are the operator's and nothing else is added to Needs you", () => {
    expect(BLOCKED_REASON_CODES).toContain("tool_approval_pending");
    expect(BLOCKED_REASON_CODES).toContain("secret_proposal_pending");
    expect(isNeedsYou({ code: "tool_approval_pending", params: {} })).toBe(true);
    expect(isNeedsYou({ code: "secret_proposal_pending", params: {} })).toBe(true);
  });

  /**
   * Three is the cap, not two: an approval now offers "Request changes" beside Approve and Decline. The cap itself is
   * the point — a decision the operator answers in one row cannot grow an unbounded rack of buttons.
   */
  it("the inbox gains a tool approval and a secret proposal, each with at most three buttons", () => {
    const base = { since: "2026-10-20T00:00:00.000Z", params: {} };
    const tool = InboxDecision.parse({ kind: "tool_approval", ...base, sentence: "tool_approval", actions: ["approve", "decline"], approval: { ...approvalFixture, kind: "tool_action", subject: { kind: "tool_call", toolName: "notion__create_page", connectionName: "Notion (team)", argumentsPreview: [], riskLevel: "write" } }, tasks: [] });
    expect(tool.kind).toBe("tool_approval");
    const proposal = InboxDecision.parse({ kind: "secret_proposal", ...base, sentence: "secret_proposal", actions: ["answer", "decline"], proposal: proposalFixture });
    expect(proposal.actions).toHaveLength(2);
    expect(InboxDecision.safeParse({ kind: "secret_proposal", ...base, sentence: "secret_proposal", actions: ["answer", "decline", "approve"], proposal: proposalFixture }).success).toBe(true);
    expect(InboxDecision.safeParse({ kind: "secret_proposal", ...base, sentence: "secret_proposal", actions: ["answer", "decline", "approve", "connect"], proposal: proposalFixture }).success).toBe(false);
  });
});
