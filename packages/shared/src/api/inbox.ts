import { z } from "zod";
import { AccessRequest } from "./access-requests";
import { Approval } from "./approvals";
import { BlockedReasonParams } from "./blockers";
import { BudgetIncident } from "./budgets";
import { TaskInteraction } from "./interactions";
import { CompanySecretProposal } from "./secrets";
import { Task, TaskSummary } from "./tasks";
import { Promotion } from "./trust";

/** Why a task is in the inbox (spec §6, P2). `needs_you` wins over everything (a stall only the operator can clear); `waiting` is a stall the runtime will clear itself. */
export const InboxReason = z.enum(["needs_you", "awaiting_review", "assigned_to_you", "waiting"]);
export type InboxReason = z.infer<typeof InboxReason>;

export const InboxItem = z
  .object({
    task: Task,
    reason: InboxReason,
    /** Roadmap P0: no read mark for the current user, or activity on the task since it. */
    unread: z.boolean(),
    /**
     * How many open tasks are stopped behind this one, however deep the chain.
     *
     * The Boss could not tell a question he could answer next week from the one that had halted the
     * company. VPRG-6 sat in his inbox for six hours as a single line, and four tasks waited on it with
     * nothing else to run.
     */
    stoppedBehind: z.number().int().nonnegative(),
    /**
     * When this task last became the person's to answer, or null when it is not waiting on them.
     *
     * The row's age is the time since the last thing happened on the task, so answering a question the
     * person had held for six hours made the row read "1m". This is the age that says how late they are.
     */
    waitingSince: z.iso.datetime().nullable(),
  })
  .meta({ id: "InboxItem" });
export type InboxItem = z.infer<typeof InboxItem>;

/** The one or two verbs a decision row offers. The web maps each to a button and one request. */
/** `request_revision` sends an approval back to whoever asked, with the operator's words, instead of killing it. */
/** `sign_in` opens a browser at the account's own sign-in page, which is the only door a named sign-in page has. */
export const InboxAction = z.enum(["approve", "decline", "request_revision", "answer", "keep_paused", "dismiss_warning", "raise_budget", "publish", "keep_hidden", "connect", "sign_in", "allow_web"]);
export type InboxAction = z.infer<typeof InboxAction>;

/** The `en.json` key under `decisions.sentence.*` the web renders with `params`. */
export const InboxSentenceKey = z.enum(["hire_approval", "generic_approval", "question", "confirmation", "suggested_tasks", "budget_incident", "budget_warning", "promotion", "tool_approval", "secret_proposal", "access_request"]);
export type InboxSentenceKey = z.infer<typeof InboxSentenceKey>;

const decision = { sentence: InboxSentenceKey, params: BlockedReasonParams, since: z.iso.datetime(), actions: z.array(InboxAction).max(3) };

/** P3: everything that needs one answer from the operator, one row each, no read state (it leaves when answered). */
export const InboxDecision = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("approval"), ...decision, approval: Approval, tasks: z.array(TaskSummary) }),
    z.object({ kind: z.literal("question"), ...decision, interaction: TaskInteraction, task: TaskSummary }),
    z.object({ kind: z.literal("budget_incident"), ...decision, incident: BudgetIncident }),
    z.object({ kind: z.literal("promotion"), ...decision, promotion: Promotion, task: TaskSummary.nullable() }),
    // P5a: a call waiting on the operator, and an agent asking for a credential it does not have.
    z.object({ kind: z.literal("tool_approval"), ...decision, approval: Approval, tasks: z.array(TaskSummary) }),
    z.object({ kind: z.literal("secret_proposal"), ...decision, proposal: CompanySecretProposal }),
    /**
     * P10b D7: an agent asking for an *account* the work needs, which is not a value and not a task.
     *
     * `connect` is the only inbox action that is not a request: the operator connects the account on the
     * Connectors page, where the product already does that, and the row links there rather than growing a
     * second connector flow inside a list item. Declining is a decision, and stays one.
     *
     * `sign_in` replaces `connect` on an ask that names its sign-in pages. The server opens a browser at the
     * first of them and the person signs in there. The Connectors page holds no card for a site, so an ask
     * that names one was sent to a search page that could not answer it.
     *
     * `allow_web` replaces `connect` on an ask that wants to read the web rather than to hold an account
     * (`asksToReadTheWeb`). No connector grants `WebSearch` and `WebFetch`; the asking agent's own harness switch
     * does, so that answer turns the switch on and closes the ask in one request.
     */
    z.object({ kind: z.literal("access_request"), ...decision, request: AccessRequest }),
  ])
  .meta({ id: "InboxDecision" });
export type InboxDecision = z.infer<typeof InboxDecision>;

/** Dismissed tasks are left out until something happens on them. The sidebar badge is `unreadCount + decisions.length`. */
export const Inbox = z.object({ items: z.array(InboxItem), unreadCount: z.number().int().nonnegative(), decisions: z.array(InboxDecision) }).meta({ id: "Inbox" });
export type Inbox = z.infer<typeof Inbox>;
