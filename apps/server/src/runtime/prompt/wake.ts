import { OWNER_FEEDBACK_DIRECTIONS } from "./review-recovery";
import type { WakeReason } from "@hindsightai/shared";
import { payloadOf } from "./payload";
import { fence } from "./safe-text";
import type { PromptInput } from "./types";

/** A continuation after a run that moved the work: the agent stopped with nothing scheduled and asked nobody anything. */
const CARRY_ON_FACT = "Your last run moved this task forward, then stopped with nothing scheduled.";

/** A page to a lead that an agent caused: the agent blocked its task. The job causes each other page. */
const BLOCKED_FOR_THE_LEAD_FACT = "An agent of your team blocked its task. You are the lead of the team.";

/** The boss answered a question that did not stop its task, after the task was done. The run is on the done task. */
export const ANSWERED_AFTER_DONE_FACT = "The boss answered a question that you asked on this task. The task was done before the answer came.";

/** A request of the agent for an account has an answer. The section of the answers says what the answer is. */
export const ACCOUNT_ANSWERED_FACT = "A request of yours for an account has an answer.";

/** The fact of each wake reason. A sentence holds no order and no value. The line after it says who asked and when. */
export const WAKE_FACTS: Record<WakeReason, string> = {
  assigned: "This task was assigned to you.",
  reassigned: "This task was handed to you from another agent.",
  commented: "Someone commented on your task.",
  mentioned: "You were mentioned.",
  children_completed: "All required subtasks have finished.",
  continuation: "Your last run ended and did not change the task.",
  dependency_cleared: "A dependency on this task has cleared.",
  reopened: "This task was reopened.",
  cancelled: "A related task was cancelled.",
  approval_approved: "Your request was approved.",
  checked_out: "You checked this task out.",
  scheduled: "You asked to be woken now.",
  timer: "This is your scheduled check-in.",
  manual: "Someone woke you by hand.",
  retry: "Your previous run failed. This run is a retry.",
  recovery: "A restart interrupted your previous run.",
  question_answered: "The boss answered your request.",
  supervision: "The server woke you as the lead of your team. The list below gives the tasks and the agents that stopped.",
  // Nothing enqueues this reason any more. The database enum keeps it, so the words stay plain.
  task_closed_by_other: "Someone else closed this task.",
  scheduled_start: "Planned work starts now.",
  plan_ahead: "The schedule of your function is due for its plan.",
  goal_ended: "A goal reached its end day.",
  strategy_review: "The review of the strategy is due.",
  setup_change: "The boss asked for a change to how the team works.",
  rule_made: "The boss made a rule for your function.",
  rule_changed: "The boss changed a rule of your function.",
  rule_removed: "The boss removed a rule of your function.",
};

/** What the wake row says about a decision on a held call or a secret, or the note of a wake that the agent booked. */
function decisionLines(reason: WakeReason, payload: Record<string, unknown>): string[] {
  const lines: string[] = [];
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  if (typeof payload.toolActionRequestId === "string") {
    const tool = JSON.stringify(text(payload.toolName) || "a tool");
    if (payload.status === "rejected") lines.push(`- Refused: the call of ${tool}.`);
    else lines.push(`- Approved: the call of ${tool}. ${payload.status === "failed" ? "The call failed." : "The call ran."}`);
    if (payload.byRule === true) lines.push("- A change of a rule decided this. The boss did not.");
    // The answer of a tool is text from outside the organization. It is data, so it is in a fence.
    if (text(payload.result)) lines.push("The call answered:", fence(text(payload.result)));
    if (text(payload.note)) lines.push(payload.byRule === true ? "The reason:" : "The boss wrote:", fence(text(payload.note)));
  }
  if (typeof payload.secretProposalId === "string" && text(payload.key)) lines.push(`- ${payload.status === "approved" ? "Approved" : "Refused"}: the secret ${JSON.stringify(text(payload.key))}.`);
  if (reason === "scheduled") {
    if (Array.isArray(payload.circularWaitTasks) && payload.circularWaitTasks.length) {
      lines.push(`Your earlier reminder waits on ${payload.circularWaitTasks.join(", ")}. Those tasks depend on your current task. Continue the current assignment so they can resume.`);
    } else if (text(payload.note)) lines.push("Your note:", fence(text(payload.note)));
  }
  return lines;
}

/** The wakes the agent booked on the task that this run replaced. The run came first, so none of them runs at its time. */
function bookedWakeLines(payload: Record<string, unknown>): string[] {
  const lines: string[] = [];
  for (const booked of Array.isArray(payload.bookedWakes) ? (payload.bookedWakes as Array<Record<string, unknown>>) : []) {
    lines.push(`- You booked a wake on this task for ${String(booked.at ?? "a later time")}. This run came first, so that wake is cancelled.`);
    if (typeof booked.note === "string" && booked.note.trim()) lines.push("Your note on that wake:", fence(booked.note));
  }
  return lines;
}

/** Why the run started, and what looks stuck. */
export function wakeSection(input: PromptInput): string[] {
  const payload = payloadOf(input);
  const lines: string[] = [];
  const carryOn = input.wakeReason === "continuation" && payload.carryOn === true ? CARRY_ON_FACT : null;
  const blockedForTheLead = input.wakeReason === "supervision" && input.wake?.by ? BLOCKED_FOR_THE_LEAD_FACT : null;
  const answeredAfterDone = input.wakeReason === "question_answered" && payload.answeredAfterDone === true ? ANSWERED_AFTER_DONE_FACT : null;
  const accountAnswered = input.wakeReason === "question_answered" && typeof payload.accessRequestId === "string" ? ACCOUNT_ANSWERED_FACT : null;
  const confirmedPlanGoal = typeof payload.confirmedNorthStarId === "string" ? "The north star for this plan has been confirmed." : null;
  const capacityAvailable = typeof payload.capacityFunctionId === "string";
  lines.push("", "## Why you run", (input.wakeReason === "continuation" && capacityAvailable ? "The function has finished-work capacity again." : null) ?? confirmedPlanGoal ?? carryOn ?? blockedForTheLead ?? answeredAfterDone ?? accountAnswered ?? (Array.isArray(payload.legacyRequests) && payload.legacyRequests.length ? "An inbox request needs an explanation from its owner." : WAKE_FACTS[input.wakeReason]));
  if (input.wakeReason === "question_answered" && typeof payload.feedbackTaskId === "string" && typeof payload.feedbackBody === "string") {
    lines.push("Feedback on completed task " + payload.feedbackTaskId + ":", fence(payload.feedbackBody));
  }
  if (input.wake) lines.push(`- Asked by ${input.wake.by ? JSON.stringify(input.wake.by) : "the server"} at ${input.wake.at}.`);
  if (input.privateTurns?.length || payload.requestThreadReplies) {
    lines.push("Apply one-off corrections to this work only. For lasting feedback, the lead updates the shared method and records the verified change. Keep explicitly confidential material out of shared work, memory and lookbacks.");
  }
  if (payload.legacyRequests || payload.requestThreadReplies || payload.requestThread) {
    lines.push("Write to the person who will read this conversation. Answer their latest question first. For a correction, say what you changed or will change. When you initiate, explain what deserves their judgment and what their choice authorizes. With an attachment, single out the part needing judgment and leave the rest for them to see. If the button already asks for approval, describe its consequence once. A missing reading means you do not know yet. A reservation, intention or edit to one item proves only that fact. Claim a new default only when a saved instruction confirms it.");
  }
  if (payload.reviewPreparation) lines.push("Prepare the required preview of the current revision and send the boss your review offer. If a newer revision exists, use that version.", fence(JSON.stringify(payload.reviewPreparation)));
  const recoveringTurn = payload.privateReplyRecovery && (!input.privateTurns || input.privateTurns.some(turn => turn.id === payload.privateReplyRecovery));
  if (recoveringTurn && typeof payload.savedReplyResult === "string") lines.push("The earlier run recorded this result:", fence(payload.savedReplyResult));
  if (recoveringTurn && !payload.savedReplyResult) lines.push("There is no saved run summary. Use any recorded evidence or tell the boss what you could not verify.");
  if (recoveringTurn) lines.push("This run is only to deliver the missing answer. Read the recorded result of the work and reply with it. Do not perform the business operation again.");
  if (input.assignmentComments?.length)
    lines.push("Answer these assignment comments in order with add_comment and assignmentResponse (turnId and assignmentEffect): " + input.assignmentComments.join(", "));
  if (input.privateTurns) {
    if (input.assignmentConversation && input.privateTurns.length)
      lines.push("Answer in order. Include assignmentEffect on each final reply. Use unchanged for acknowledgments or questions that leave the work intact, amend for changed requirements (name productIds only for a scoped change). State what will change. If unclear, ask with a progress reply instead.");
    lines.push("You own the reply. Use reply_to_message with the turnId to answer the boss. Answer their question first. Keep working notes on the task. When your authored review request delivers the work requested in this turn, wait for the review. Do not send another summary. State the result and anything still needed from them. For comparisons, report the observed difference. Unless the evidence isolates a cause, keep attribution tentative throughout, including the first sentence. Do not present a projection as an achieved result. Keep a shorter window separate from the regular series when recording totals.");
    for (const turn of input.privateTurns) {
      lines.push(`Unanswered turnId ${turn.id}`, fence(turn.body));
      if (turn.requireAcceptance) lines.push(`Use request_review with a draft for turnId ${turn.id}. The sender requires approval before this work is done.`);
    }
    if (!input.privateTurns.length) lines.push("There is no unanswered message. A routine check with nothing new can finish silently.");
  }
  lines.push(...decisionLines(input.wakeReason, payload));
  if (capacityAvailable) {
    lines.push("Retry the original work product on this assignment.");
    if (typeof payload.commitmentApprovalId === "string") lines.push(`Original commitment approval ID: ${JSON.stringify(payload.commitmentApprovalId)}.`);
  }
  if (payload.browserVerificationOnly === true) lines.push("A browser is available again. Verify the current state of the existing work by reading it and report what you observe. Any publication, schedule change, or other external write requires a separate decision.");
  else if (typeof payload.browserCapacityWaitId === "string") lines.push("A browser is available again. Retry the browser start for this task.");
  if (payload.evidenceVerification) {
    lines.push("", "## Delivery verification",
      "This is a read-only delivery check for the work product and revision below. An earlier revision’s external item does not establish delivery of this revision.",
      fence(JSON.stringify(payload.evidenceVerification)));
  }
  const requestThread = payload.requestThread && typeof payload.requestThread === "object" ? payload.requestThread as Record<string, unknown> : null;
  if (requestThread) {
    lines.push(`- Request thread ${String(requestThread.threadId)}: ${JSON.stringify(requestThread.subject)}. Attempt: ${String(requestThread.attemptId)}.`);
    if (requestThread.revisionId) lines.push(`- The decision was for revision ${String(requestThread.revisionId)}.`);
    if (requestThread.decision) lines.push("- The boss’s decision:", fence(JSON.stringify(requestThread.decision)));
    lines.push("- Use reply_to_request to follow up here, or give this threadId to the typed request tool if you need another decision.");
  }
  for (const verification of Array.isArray(payload.accessVerifications) ? payload.accessVerifications : []) {
    lines.push(`- Check access request ${String(verification.requestId)}. Read its exact resource with the authorized account. If the saved operation is a sentence, use classify_access_request on this attempt first to identify read, write or the declared capability from the original requirement. For browser verification pass the target resourceId to browser_read and read the report dimension and metric. Call verify_access with the handoff ID, observed resource and successful tool invocation ID as observationRef. For the configured team Hindsight bank use source=team_memory. For write access use a read-only permission probe or an existing authorized operation receipt. Report a mismatch only with an observed resource denial on the requested access path. A different resource, missing proof, or verifier failure stays with the team.`, fence(JSON.stringify(verification)));
  }
  for (const legacy of Array.isArray(payload.legacyRequests) ? payload.legacyRequests : []) {
    lines.push("", "## Write an inbox message to the boss",
      `Request thread ${String(legacy.threadId)}${legacy.sourceTaskId ? ` on task ${String(legacy.sourceTaskId)}` : ""}: ${JSON.stringify(legacy.subject)}`,
      "Read the source task for facts. Write a fresh subject and message in your own words for someone who has never seen the task. Name the goal, explain why you need their help now, and ask for one concrete next step. For a connection, name the service and which account to choose if known. Describe only choices that are available. If feedback is optional, say what you will do in the meantime. Confirm the request still needs an answer. If the boss already answered or the work has stopped, do not reopen it.",
      legacy.fromBlock
        ? "If the work depends on signing in, use request_access with draft.threadId above and name the real account, resource, reason and sign-in page. If you need an answer instead, send the appropriate typed question with the same draft.threadId."
        : "Use reply_to_request to explain what the boss needs to decide, why you need it, and what happens next. Keep the existing structured action in this thread and do not send another request for the same decision.",
      ...(legacy.authorAttemptId ? [`For reply_to_request include authorAttemptId ${String(legacy.authorAttemptId)} to deliver your words as the opening message with its existing controls.`] : []),
      fence(JSON.stringify(legacy.payload)));
  }
  const replies = Array.isArray(payload.requestThreadReplies) ? payload.requestThreadReplies : [];
  for (const reply of replies) {
    lines.push("", "## Reply from the boss", `Request thread ${String(reply.threadId)}: ${JSON.stringify(reply.subject)}`);
    if (reply.sourceTaskId) lines.push(`Source task: ${String(reply.sourceTaskId)}`);
    if (reply.accessRequestId) {
      if (typeof reply.body === "string") lines.push(fence(reply.body));
      lines.push(`Access request ${String(reply.accessRequestId)}, attempt ${String(reply.attemptId)}, is with you. If the exact target or operation is missing, or the saved operation is a prose description, use classify_access_request with this attempt, the original conversation and authorized account inventory. For a purely informational request answered by the owner, call acknowledge_access_answer with the original attempt. If the owner asked you a question, answer in this thread. If the owner supplied access, check the requested operation on the exact resource using the authorized account. Use the verification handoff above when provided. If a detail is missing, renew the original request in this thread and ask only for that detail. Report a request as closed only after the server confirms it.`);
      continue;
    }
    if (reply.intent || reply.keepApprovalOpen) {
      if (typeof reply.body === "string") lines.push(fence(reply.body));
      lines.push(`The owner handed this decision back to you (${String(reply.intent ?? "question")}).`);
      if (reply.interactionId) lines.push(`Original approval interaction: ${String(reply.interactionId)}.`);
      if (reply.workProductId || reply.documentId) lines.push(`Reviewed ${reply.workProductId ? "work product" : "document"}: ${String(reply.workProductId ?? reply.documentId)}.`);
      if (reply.revisionId) lines.push(`Version the owner reviewed: ${String(reply.revisionId)}.`);
      if (reply.documentReview && reply.interactionId) lines.push(`Owner edits and anchored comments are available through read_document_review with interactionId ${String(reply.interactionId)}.`);
      if (reply.intent === "feedback") lines.push(OWNER_FEEDBACK_DIRECTIONS);
      lines.push("A progress message leaves the decision with you. If the question is answered and no decision remains, finish with reply_to_request and disposition=answered. If your discretionary request was unnecessary or superseded, explain why with disposition=withdrawn and optionally replacementThreadId. When a decision is still required, return the answer or change summary and decision together using the original structured request tool, or reviewOffer for a held completion.",
        `Include threadId ${String(reply.threadId)}, expectedAttemptId ${String(reply.attemptId)}, and expectedOwnerMessageId ${String(reply.messageId)} in the draft. Use the latest owner's message if further replies arrived.`,
        reply.intent === "request_changes" ? "Supply the revised material and its current revisionId." : "Check the current material and action before returning the decision. Supply its revisionId for document review.");
      continue;
    }
    if (reply.attemptId) lines.push(`The boss's reply closed request attempt ${String(reply.attemptId)} and hands the turn to you. A written reply does not authorize the requested action.`);
    if (reply.revisionId) lines.push(`Version shown: ${String(reply.revisionId)}`);
    if (typeof reply.body === "string") lines.push(fence(reply.body));
    lines.push("Answer a factual question with reply_to_request in this thread. Example: ‘The opening uses the lower voice; the ending uses the original recording.’",
      "When the completed stage still needs approval, answer and renew in one message. For a held completion use update_task with reviewOffer containing your answer, threadId, expectedAttemptId and current revisionId. For a new decision about this same work, send the typed request tool with draft.threadId and the original subject. Example: ‘I replaced the opening narration. Please approve the revised cut.’",
      "Use request_access for sign-in. Name the account and the specific channel or workspace, why this work needs it, and the sign-in page. Example: ‘Please connect the Gopher channel in YouTube Studio so I can review retention on the latest video.’");
  }
  lines.push(...bookedWakeLines(payload));
  if (input.wakeReason === "supervision") {
    const stalls = Array.isArray(payload.stalls) ? (payload.stalls as Array<Record<string, unknown>>) : [];
    lines.push("", "## What looks stuck");
    if (stalls.length === 0) lines.push("No task is listed.");
    for (const stall of stalls) {
      lines.push(`- ${JSON.stringify(String(stall.taskIdentifier ?? "?"))}: ${String(stall.cause ?? "unknown")}${typeof stall.stoppedForMinutes === "number" ? `, stopped ${stall.stoppedForMinutes} min` : ""}`);
      if (stall.cause === "review_handoff_exhausted") {
        lines.push(`  Review assignment ${stall.threadId}, attempt ${stall.attemptId}, owner message ${stall.ownerMessageId}, assigned agent ${stall.agentId}. ${stall.deliveries} recovery deliveries ended without a recorded outcome.`,
          "  Check the current assignment and worker history before intervening. Keep the owner’s original decision and do not create another approval.");
      }
      if (stall.cause === "stalled_review_handoff") {
        lines.push(`  Review task ${stall.taskIdentifier} (${stall.taskId}) blocks the author's task ${stall.blockedTaskIdentifier} (${stall.blockedTaskId}). Admission refused wake ${stall.refusedWakeId} for this dependency.`,
          "  Read both tasks with get_task_context. If the reviewer requested a revision that the author still owes, comment on the review task asking its assignee to use request_task_changes with the author's task ID and the revision instructions.");
      }
      // An agent that blocked its task for the lead says what it needs. The lead does that, or tells it how.
      if (typeof stall.detail === "string" && stall.detail.trim()) lines.push(`  ${String(stall.agent ?? "The agent")} blocked it and wrote:`, fence(stall.detail));
    }
    for (const agent of Array.isArray(payload.agents) ? (payload.agents as Array<Record<string, unknown>>) : []) {
      lines.push(`- Agent ${JSON.stringify(String(agent.agent ?? "?"))}: ${String(agent.cause ?? "unknown")}`);
    }
  }
  return lines;
}

/** The boss asked for a change. */
export function sentBackSection(input: PromptInput): string[] {
  const payload = payloadOf(input);
  const lines: string[] = [];
  // The boss sent a deliverable back. The note is why the run exists, so it comes before the thread.
  const sentBack = typeof payload.sentBack === "object" && payload.sentBack !== null ? (payload.sentBack as Record<string, unknown>) : null;
  if (sentBack) {
    // The work product goes out when the last task before its last stage is done.
    // A request the agent made itself names the tool that asks again. A deliverable names none.
    const again = typeof sentBack.again === "string" && sentBack.again ? sentBack.again : null;
    const identifier = String(sentBack.identifier ?? (again ? "your task" : "a deliverable"));
    if (again) lines.push("", "## The boss asked for a change", `The boss asked for a change to ${identifier}.`, `- The tool that asks again: ${again}.`);
    else lines.push("", "## The boss sent a deliverable back", `The boss asked for a change to ${identifier} before it goes out. Its work product is back in your stage.`);
    const review = sentBack.documentReview as { reviewerRevisionId?: string } | undefined;
    if (review?.reviewerRevisionId) lines.push(
      `Call read_document_review with interactionId ${sentBack.interactionId}. Start from the reviewer's exact version ${review.reviewerRevisionId}.`,
      "Preserve the reviewer's direction, factual claims, emphasis, voice and deliberate wording. Correct clear spelling and grammar when meaning stays intact. Make broader changes only when requested.",
      "If wording is ambiguous or conflicts with a comment, preserve it and explain the specific decision needed. Reply to each open comment with respond_to_review_comment and link the revision that addresses it.",
      "When you return the work, compare it with the reviewer's version and include copyedits. A correction for this work becomes a standing team preference only through the rule proposal and approval process.",
    );
    if (typeof sentBack.note === "string" && sentBack.note.trim()) lines.push("The boss wrote:", fence(sentBack.note));
  }
  return lines;
}

/** A work product waits for the stage owner to choose its next stage. */
export function choiceSection(input: PromptInput): string[] {
  const payload = payloadOf(input);
  const lines: string[] = [];
  // The last task of a stage with two or more next stages is done. The stage owner chooses.
  const choice = typeof payload.workProductChoice === "object" && payload.workProductChoice !== null ? (payload.workProductChoice as Record<string, unknown>) : null;
  if (choice) {
    const options = Array.isArray(choice.options) ? (choice.options as Array<Record<string, unknown>>).map((option) => String(option.name ?? option.key ?? "?")) : [];
    lines.push(
      "",
      "## A work product waits for you to choose its next stage",
      `${JSON.stringify(String(choice.title ?? "A work product"))} (workProductId ${String(choice.workProductId ?? "?")}) is in ${String(choice.stage ?? "your stage")}, and its last task, ${String(choice.identifier ?? "?")}, is done.`,
      `- It can go to: ${options.join(" or ")}.`,
    );
  }
  return lines;
}

/** The comments that came with the wake. */
export function wakeCommentLines(input: PromptInput): string[] {
  const lines: string[] = [];
  for (const c of input.wakeComments) lines.push("", `${JSON.stringify(c.author)} wrote (${c.createdAt}):`, fence(c.body));
  return lines;
}
