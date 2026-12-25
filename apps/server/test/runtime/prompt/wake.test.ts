import { buildRunPrompt } from "../../../src/runtime/prompt";
import { ACCOUNT_ANSWERED_FACT, ANSWERED_AFTER_DONE_FACT, WAKE_FACTS } from "../../../src/runtime/prompt/wake";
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

  it.each([...Object.entries(WAKE_FACTS), ["question_answered on a done task", ANSWERED_AFTER_DONE_FACT], ["question_answered for an account", ACCOUNT_ANSWERED_FACT]])("the sentence of %s gives no order, and uses the words of the product", (_reason, sentence) => {
    expect(sentence).not.toMatch(/\b(look at|finish|continue|review the|make it|plan the|look back|follow|read|call|do not|decide|operator|company)\b/i);
  });
});

describe("the other texts of a wake", () => {
  const run = (over: Partial<Parameters<typeof buildRunPrompt>[0]>) => buildRunPrompt({ ...base, ...over }).prompt;

  it("identifies the original approval on a capacity retry", () => {
    const section = sectionNamed(run({ wakeReason: "continuation", wakePayload: { capacityFunctionId: "function", commitmentApprovalId: "original-approval" } }), "## Why you run");
    expect(section).toContain("finished-work capacity");
    expect(section).toContain("original-approval");
  });

  it("a carry-on run states that the last run stopped, and gives no order", () => {
    expect(sectionNamed(run({ wakeReason: "continuation", wakePayload: { carryOn: true } }), "## Why you run").split("\n")[1]).toBe("Your last run moved this task forward, then stopped with nothing scheduled.");
  });

  it("a run that came before a wake the agent booked says that the booked wake is cancelled, with the agent's note in a fence", () => {
    const section = sectionNamed(run({ wakeReason: "commented", wakePayload: { bookedWakes: [{ at: "2026-12-01T11:39:00.000Z", note: "Look again." }] } }), "## Why you run");
    expect(section).toContain("- You booked a wake on this task for 2026-12-01T11:39:00.000Z. This run came first, so that wake is cancelled.");
    expect(section).toContain(["Your note on that wake:", "```", "Look again.", "```"].join("\n"));
  });

  it("an answer to a request for an account is 1 fact", () => {
    expect(sectionNamed(run({ wakeReason: "question_answered", wakePayload: { accessRequestId: "r-1" } }), "## Why you run").split("\n")[1]).toBe("A request of yours for an account has an answer.");
  });

  it("shows the late answer to a requester who does not own the finished task", () => {
    const section = sectionNamed(run({ wakeReason: "question_answered", wakePayload: {
      feedbackTaskId: "t-1", feedbackBody: "Use the early schedule.",
    } }), "## Why you run");
    expect(section).toContain("t-1");
    expect(section).toContain("Use the early schedule.");
  });

  it("a filed task that closed is 1 fact", () => {
    expect(sectionNamed(run({ wakePayload: { filedTask: { identifier: "ACME-8", title: "Check the prices", status: "done" } } }), "## Why you run").split("\n")[1]).toBe('A task you filed is done: ACME-8 "Check the prices".');
  });

  it("a change that the boss asked for gives the tool that asks again, as a label", () => {
    expect(sectionNamed(run({ wakePayload: { sentBack: { identifier: "ACME-7", again: "request_review", note: "Add the source." } } }), "## The boss asked for a change").split("\n").slice(1, 4)).toEqual(["The boss asked for a change to ACME-7.", "- The tool that asks again: request_review.", "The boss wrote:"]);
  });

  it("offers terminal dispositions on the exact owner reply alongside returning a real decision", () => {
    const prompt = run({ wakeReason: "question_answered", wakePayload: { requestThreadReplies: [{
      threadId: "review", attemptId: "shown", messageId: "latest", intent: "question", body: "Why this request?",
    }] } });
    for (const text of ["disposition=answered", "disposition=withdrawn", "expectedOwnerMessageId latest", "original structured request tool"]) expect(prompt).toContain(text);
  });

  it("restores feedback outcomes and the owner-edited document on a supervisor retry", () => {
    const prompt = run({ wakeReason: "continuation", wakePayload: { reviewRecovery: {
      threadId: "quote-thread", revisionId: "owner-version", intent: "feedback", expectedAttemptId: "shown-attempt",
      expectedOwnerMessageId: "owner-message", lastReply: "Why this price? Correct the quote.", documentReviewInteractionId: "quote-review",
    } } });
    expect(prompt).toContain("beginRework: true");
    expect(prompt).toContain("expectedOwnerMessageId owner-message");
    expect(prompt).toContain("read_document_review with interactionId quote-review");
    expect(prompt).toContain("Why this price? Correct the quote.");
  });

  it("directs the reworker to the exact reviewer version and every comment", () => {
    const prompt = run({ wakePayload: { sentBack: { interactionId: "review-1", documentReview: {
      documentId: "doc", reviewerRevisionId: "reviewer-version", annotationIds: ["first", "second"],
    } } } });
    expect(prompt).toContain("read_document_review with interactionId review-1");
    expect(prompt).toContain("reviewer-version");
    expect(prompt).toContain("respond_to_review_comment");
    expect(prompt).toContain("copyedits");
  });

  it("a deliverable that the boss sent back states where the work product is", () => {
    expect(sectionNamed(run({ wakePayload: { sentBack: { identifier: "ACME-7", note: "Add the source." } } }), "## The boss sent a deliverable back").split("\n")[1]).toBe("The boss asked for a change to ACME-7 before it goes out. Its work product is back in your stage.");
  });

  it("a choice of the next stage lists the stages", () => {
    const prompt = run({ wakeComments: [], wakePayload: { workProductChoice: { title: "Pricing", workProductId: "wp-1", stage: "Brief", identifier: "ACME-7", options: [{ name: "Draft" }, { name: "Dropped" }] } } });
    expect(sectionNamed(prompt, "## A work product waits for you to choose its next stage").trimEnd().split("\n").at(-1)).toBe("- It can go to: Draft or Dropped.");
  });
});

describe("the decision on a held call", () => {
  const run = (wakeReason: "approval_approved" | "question_answered", wakePayload: Record<string, unknown>) => sectionNamed(buildRunPrompt({ ...base, wakeReason, wakePayload }).prompt, "## Why you run");

  it("gives the tool, the status of the call and its result, fenced", () => {
    const section = run("approval_approved", { toolActionRequestId: "r-1", toolName: "mail__send", status: "executed", result: "Sent to 3 people." });
    expect(section).toContain('- Approved: the call of "mail__send". The call ran.');
    expect(section).toContain(["The call answered:", "```", "Sent to 3 people.", "```"].join("\n"));
  });

  it("says that an approved call failed, with the answer of the tool", () => {
    const section = run("approval_approved", { toolActionRequestId: "r-1", toolName: "mail__send", status: "failed", result: "No such list." });
    expect(section).toContain('- Approved: the call of "mail__send". The call failed.');
    expect(section).toContain("No such list.");
  });

  it("says that a change of a rule decided the call, when no person did", () => {
    expect(run("approval_approved", { toolActionRequestId: "r-1", toolName: "mail__send", status: "executed", result: "", byRule: true })).toContain("- A change of a rule decided this. The boss did not.");
  });

  it("gives a refused call with the note of the boss", () => {
    const section = run("question_answered", { toolActionRequestId: "r-1", toolName: "mail__send", status: "rejected", note: "Not this list." });
    expect(section).toContain('- Refused: the call of "mail__send".');
    expect(section).toContain(["The boss wrote:", "```", "Not this list.", "```"].join("\n"));
  });

  it("gives the key of an approved secret", () => {
    expect(run("approval_approved", { secretProposalId: "p-1", key: "MAIL_API_KEY", status: "approved" })).toContain('- Approved: the secret "MAIL_API_KEY".');
  });
});

describe("a wake that the agent booked", () => {
  it("gives the note of the agent", () => {
    const section = sectionNamed(buildRunPrompt({ ...base, wakeReason: "scheduled", wakePayload: { note: "Read the build." } }).prompt, "## Why you run");
    expect(section).toContain(["Your note:", "```", "Read the build.", "```"].join("\n"));
  });
});

describe("a deliverable the boss sent back", () => {
  it("gives the deliverable, and quotes the boss's note", () => {
    const { prompt } = buildRunPrompt({ ...base, task: null, wakeReason: "commented", wakeComments: [], wakePayload: { sentBack: { interactionId: "a1", taskId: "t1", identifier: "ACME-10", note: "Name the pricing tier." } } });
    expect(prompt).toContain("## The boss sent a deliverable back\nThe boss asked for a change to ACME-10 before it goes out. Its work product is back in your stage.\nThe boss wrote:");
    expect(prompt).toContain("The boss wrote:\n```\nName the pricing tier.\n```");
  });
});

describe("the page to a lead", () => {
  it("a page to a lead lists the stopped tasks of its team", () => {
    const prompt = buildRunPrompt({ ...base, task: null, wakeReason: "supervision", wakeComments: [], wakePayload: { stalls: [{ taskIdentifier: "ACME-7", cause: "awaiting_reply", stoppedForMinutes: 40 }, { taskIdentifier: "ACME-9", cause: "unproductive_streak" }] } }).prompt;
    expect(prompt).toContain("## Why you run\nThe server woke you as the lead of your team. The list below gives the tasks and the agents that stopped.");
    expect(prompt).toContain('## What looks stuck\n- "ACME-7": awaiting_reply, stopped 40 min\n- "ACME-9": unproductive_streak');
  });

  it("a page that an agent caused states that the agent blocked its task", () => {
    const prompt = buildRunPrompt({ ...base, task: null, wakeReason: "supervision", wake: { at: "2026-11-26T10:00:00.000Z", by: "Wren" }, wakeComments: [], wakePayload: { stalls: [{ taskIdentifier: "ACME-7", cause: "agent_blocked", agent: "Wren", detail: "I need the login." }], agents: [] } }).prompt;
    expect(sectionNamed(prompt, "## Why you run").split("\n").slice(1, 3)).toEqual(["An agent of your team blocked its task. You are the lead of the team.", '- Asked by "Wren" at 2026-11-26T10:00:00.000Z.']);
    expect(prompt).toContain('## What looks stuck\n- "ACME-7": agent_blocked\n  Wren blocked it and wrote:');
  });

  it("a page with no task says so", () => {
    const prompt = buildRunPrompt({ ...base, task: null, wakeReason: "supervision", wakeComments: [], wakePayload: { stalls: [] } }).prompt;
    expect(prompt).toContain("## What looks stuck\nNo task is listed.");
  });

  it("a page lists each agent with a fault, and the fault", () => {
    const prompt = buildRunPrompt({ ...base, task: null, wakeReason: "supervision", wakeComments: [], wakePayload: { stalls: [], agents: [{ agent: "Wren", cause: "agent_error" }] } }).prompt;
    expect(prompt).toContain('## What looks stuck\nNo task is listed.\n- Agent "Wren": agent_error');
  });

  it("a wake of another reason has no list", () => {
    const prompt = buildRunPrompt({ ...base, wakePayload: { mutation: "create" } }).prompt;
    expect(prompt).not.toContain("What looks stuck");
  });
});

describe("a task the agent filed closed", () => {
  it("gives the task that closed, and no sentence about a subtask that does not exist", () => {
    const prompt = buildRunPrompt({ ...base, task: null, wakeReason: "children_completed", wakeComments: [], wakePayload: { filedTask: { id: "t9", identifier: "ACME-9", title: "Topic list", status: "done" } } }).prompt;
    expect(prompt).toContain('## Why you run\nA task you filed is done: ACME-9 "Topic list".');
    expect(prompt).not.toContain("Every subtask of this task is finished.");
    const cancelled = buildRunPrompt({ ...base, task: null, wakeReason: "cancelled", wakeComments: [], wakePayload: { filedTask: { id: "t9", identifier: "ACME-9", title: "Topic list", status: "cancelled" } } }).prompt;
    expect(cancelled).toContain('A task you filed was cancelled: ACME-9 "Topic list".');
  });
});

it("keeps attribution honest in the opening of a private reply and preserves the collection window", () => {
  const input = { ...base, privateTurns: [{ id: "t1", body: "Did the new route reduce delays?" }] };
  const { prompt } = buildRunPrompt(input);
  expect(prompt).toContain("including the first sentence");
  expect(prompt).toContain("observed difference");
  expect(prompt).toContain("shorter window");
  expect(buildRunPrompt(base).prompt).not.toContain("including the first sentence");
});
