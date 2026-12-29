import { ApprovedMaterial, OwnerDecisionScope, OwnerAmendment } from "./owner-decision";
import { DeliveryScope } from "./work-evidence";
import { ReviewScope, RequestMessageDraft } from "./request-message";
import {MilestoneKey} from "./business-functions";
import { z } from "zod";
import { ActKind, RuleTool } from "../domain/guardrails";
import { TaskPriority } from "../domain/priority";
import { CalendarDate } from "../domain/dates";
import { NorthStarBody, NorthStarMeasureKeys, NorthStarStatement } from "../domain/north-star";
import { Id, Slug } from "../domain/slug";
import { PERMISSION_SOURCES, TOOL_PERMISSIONS } from "../domain/tool-permission";
import { Actor } from "./actors";
import { ApprovalSubject } from "./approval-subject";
import { PacingChange } from "./pacing";
import { ReasonLinkFields } from "./reason-link";
import { SkillFile } from "./skills";

/**
 * `approve` is the request to approve one thing. The server makes it: a rule hold, an agent's request, a held tool
 * call or a held hire. An agent never posts one through `InteractionCreate`.
 */
export const InteractionKind = z.enum(["questions", "confirmation", "checkbox_confirmation", "item_verdicts", "suggested_tasks", "approve"]);
export type InteractionKind = z.infer<typeof InteractionKind>;

/**
 * `withdrawn` is the asking agent taking it back. `cancel` and `skip` do not exist, under standing rule 2 (Decisions), and nothing replaces them.
 *
 * `change_requested` is an `approve` request the person sent back with a note. The next try makes it pending again.
 */
export const InteractionStatus = z.enum(["pending", "answered", "accepted", "rejected", "withdrawn", "change_requested"]);
export type InteractionStatus = z.infer<typeof InteractionStatus>;

/** How the answer reached the agent. `not_applicable` for pending and withdrawn rows. */
export const DeliveryStatus = z.enum(["not_applicable", "pending", "delivered", "failed"]);
export type DeliveryStatus = z.infer<typeof DeliveryStatus>;

const Key = z.string().trim().min(1).max(64);
const Label = z.string().trim().min(1).max(200);
const Prompt = z.string().trim().min(1).max(4000);

/**
 * A file an agent handed over and shows the boss on a request: a sample to hear, a picture to see, a video, or a
 * document. `artifactId` is the id `hand_over` returned. The server refuses an artifact of another organization or of
 * another business function than the task the request is on.
 */
export const RequestAttachment = z.object({ artifactId: Id, caption: z.string().trim().max(200).default("") });
export type RequestAttachment = z.infer<typeof RequestAttachment>;
/** The most files one request shows. */
export const REQUEST_ATTACHMENTS_MAX = 6;
export const RequestAttachments = z.array(RequestAttachment).max(REQUEST_ATTACHMENTS_MAX, `Attach at most ${REQUEST_ATTACHMENTS_MAX} files to one request.`);

/** `artifactId`: the file this choice is, such as one sample of a voice. The card shows it above the label. */
export const QuestionOption = z.object({ id: Key, label: Label, description: z.string().max(1000).optional(), artifactId: Id.optional() });
export const Question = z
  .object({
    id: Key,
    prompt: Prompt,
    selectionMode: z.enum(["single", "multi"]).default("single"),
    required: z.boolean().default(true),
    allowOther: z.boolean().default(false),
    options: z.array(QuestionOption).max(20),
  })
  .refine((q) => q.options.length > 0 || q.allowOther, "A question needs options or free text");
/**
 * `fromBlock`: the server made this from an agent's block. The agent's next question on the task replaces it.
 * `northStar`: the setup question that sets the north star. Its options are the measures, and the answer carries
 * `northStar` with the statement and the measure.
 * `blocksTask`: false on a question that does not stop its task. See `interactionHoldsTask`.
 */
export const FeedbackContext = z.object({currentCourse:z.string().trim().min(1).max(1000), closesAt:z.iso.datetime().optional(),untilMilestone:MilestoneKey.optional(),revision:z.object({documentId:z.uuid(),revisionId:z.uuid()}).optional()});
export const QuestionsPayload = z.object({
  questions: z.array(Question).min(1).max(10),
  fromBlock: z.boolean().optional(),
  northStar: z.boolean().optional(),
  blocksTask: z.boolean().optional(),
  feedback: FeedbackContext.optional(),
  /** The files the card shows above the questions. */
  attachments: RequestAttachments.optional(),
});

/** What an agent reads when it asks more than 2 questions in one call. */
export const ASK_AT_MOST_TWO = "Ask 1 or 2 questions in one call. Ask the ones that change what you do next. Ask the others when the work reaches them.";
/** What an agent reads when it marks a question not required. */
export const ASK_REQUIRED = "Every question needs an answer. Leave required out. Ask a question only when you need its answer.";
/** What an agent reads when a question has fewer than 2 options. */
export const ASK_WITH_OPTIONS = "Give each question at least 2 options. Turn an open question into options that you build from what you found. The boss can pick Something else and write an answer.";

/** Issue #10: the longest prompt of a question an agent asks. A card of 200 words put too much on the boss. */
export const ASK_PROMPT_MAX = 400;
/** What an agent reads when a question's prompt is longer than `ASK_PROMPT_MAX`. */
export const ASK_SHORT_PROMPT = `Keep each question's prompt under ${ASK_PROMPT_MAX} characters: one line on what you found, one line with your recommendation, and one line for each example link. Cut the research recap, the reasons and the view counts. Put those in a document.`;

/**
 * A question as an agent asks it: at least 2 options. The boss can always pick "Something else" and write another
 * answer, so an agent sends no `allowOther`, and `requestOfAsk` stores it as true. `Question` reads every stored
 * question, also one with no options that the server made, and one that an older agent asked with `allowOther` false.
 */
export const AskedQuestion = z.object({
  id: Key,
  prompt: z.string().trim().min(1).max(ASK_PROMPT_MAX, ASK_SHORT_PROMPT),
  selectionMode: z.enum(["single", "multi"]).default("single"),
  /** Every question an agent asks needs an answer. `false` is refused with `ASK_REQUIRED`. */
  required: z.literal(true, ASK_REQUIRED).default(true),
  options: z.array(QuestionOption).min(2, ASK_WITH_OPTIONS).max(20),
});
/**
 * The questions of one ask of an agent: 1 or 2. `stopsTheTask` is true when the task cannot go on without the answer.
 * The task then waits on the boss. With false, the agent goes on with the task and is woken on it with the answer.
 */
export const AskedQuestionsPayload = z.object({
  questions: z.array(AskedQuestion).min(1).max(2, ASK_AT_MOST_TWO),
  stopsTheTask: z.boolean().default(false),
  feedback: FeedbackContext.optional(),
  attachments: RequestAttachments.default([]),
  /** Part 3: the key of the getting-started step whose checkpoint this answer is. The task then waits for the answer. */
  checkpoint: Slug.optional(),
});

export const ConfirmationPayload = z.object({
  prompt: Prompt,
  details: z.string().max(20000).default(""),
  acceptLabel: Label.default("Approve"),
  rejectLabel: Label.default("Decline"),
  rejectRequiresReason: z.boolean().default(false),
  /** The person answers in their own words. The card shows a text field, and the yes sends the words as its note. */
  inWords: z.boolean().default(false),
});

export const CheckboxPayload = ConfirmationPayload.extend({
  options: z.array(QuestionOption).min(1).max(200),
  defaultSelectedOptionIds: z.array(Key).default([]),
  minSelected: z.number().int().min(0).default(0),
  maxSelected: z.number().int().min(1).optional(),
});

export const VerdictItem = z.object({ id: Key, label: Label, description: z.string().max(4000).optional(), href: z.url().optional() });
export const ItemVerdictsPayload = z.object({
  prompt: Prompt,
  items: z.array(VerdictItem).min(1).max(100),
  verdicts: z.array(z.enum(["approve", "reject", "defer"])).min(1).default(["approve", "reject", "defer"]),
  requireReasonOn: z.array(z.enum(["approve", "reject", "defer"])).default(["reject"]),
});

export const SuggestedTask = z.strictObject({
  clientKey: Key,
  title: z.string().trim().min(1).max(200),
  description: z.string().max(50000).default(""),
  priority: TaskPriority.default(0),
  assignee: Actor.nullable().default(null),
  parentClientKey: Key.nullable().default(null),
});
export const SuggestedTasksPayload = z.object({ prompt: Prompt.default("Create these tasks?"), tasks: z.array(SuggestedTask).min(1).max(50) });
/** The one payload the server reads back field by field: an accepted suggestion becomes a real task. */
export type SuggestedTasksPayload = z.infer<typeof SuggestedTasksPayload>;

/**
 * The north star an agent asks for. A request made before a north star had a body and several measures holds one
 * `measureKey`, and it reads as that one measure.
 */
export const NorthStarAsked = z.preprocess(
  (stored) => (stored && typeof stored === "object" && "measureKey" in stored && !("measureKeys" in stored) ? { ...stored, measureKeys: [stored.measureKey] } : stored),
  z.object({ statement: NorthStarStatement, body: NorthStarBody.nullable().default(null), measureKeys: NorthStarMeasureKeys }),
);
export type NorthStarAsked = z.infer<typeof NorthStarAsked>;

/**
 * The decision on a hypothesis that an agent asks for. The rules of each field are those of `HypothesisDecide` and
 * `HypothesisEvidence` in `outcome.ts`. `outcome.ts` imports this file through `tasks.ts`, so the lists stay here.
 * `evidence` holds the links the ask adds.
 */
export const HypothesisAsked = z.object({
  status: z.enum(["proposed", "testing", "held", "failed", "dropped"]),
  decision: z.string().trim().min(1).max(2000).nullable(),
  evidence: z.array(z.object({ kind: z.enum(["goal", "test", "team-test", "reading", "finding", "change"]), ref: z.string().min(1).max(200), note: z.string().max(1000) })).max(200),
});

/**
 * The change of a goal that an agent asks for. The rules of each field are those of `GoalChange` in `outcome.ts`. Each
 * field is optional, and an ask that changes nothing gives an empty object.
 */
const GoalAsked = z.object({
  target: z.number().optional(),
  endOn: CalendarDate.optional(),
  approach: z.string().trim().min(1).max(1000).optional(),
});

/**
 * One item of planned work that an agent asks to put on the schedule. The rules of each field are those of
 * `ScheduleItem` in `outcome.ts`, which imports this file through `tasks.ts`, so the rules stay here.
 */
const ScheduleItemAsked = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(50000),
  assignee: Actor,
  deliverableType: Slug.nullable(),
  fields: z.record(z.string(), z.unknown()).default({}),
  startsAt: z.iso.datetime(),
  goalId: Id.nullable(),
});

/** One ask of `schedule_work`: items to put on the schedule, or one scheduled task to move. A null `startsAt` cancels the task. */
const ScheduleAsked = z.union([z.object({ agentId: Id, items: z.array(ScheduleItemAsked).min(1) }), z.object({ agentId: Id, taskId: Id, startsAt: z.iso.datetime().nullable() })]);

/**
 * What a yes to an `approve` request does.
 *
 * `send_out` marks a deliverable task done, which sends it out. `complete_task` marks a task done after a review.
 * `run_tool_call` makes the held tool call once, as it was sealed. `hire_agent` starts the held hire. `accept_plan`
 * accepts a revision of a business function's plan. `write_skill` writes the skill change an agent asked for.
 */
export const RequestEffect = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("send_out"), taskId: Id, scope: DeliveryScope.optional(), resumeDelivery: z.literal(true).optional(), move: z.object({ workProductId: Id, fromStageId: Id, toStageId: Id, note: z.string().nullable(), task: z.object({ title: z.string(), description: z.string(), documentIds: z.array(Id).optional() }).nullable() }).optional() }),
    z.object({ kind: z.literal("complete_task"), taskId: Id }),
    z.object({ kind: z.literal("run_tool_call"), toolActionRequestId: Id }),
    z.object({ kind: z.literal("hire_agent"), agentId: Id }),
    /** Part 9, Task 9.3: the person accepts this revision of the function's plan. Then the lead may hire. */
    z.object({ kind: z.literal("accept_plan"), businessFunctionId: Id, documentId: Id, revisionId: Id, deliveryScopes: z.array(DeliveryScope).optional(), tests: z.boolean().optional() }),
    /**
     * Part C2: a rule with the act `change_skill` held this write. The yes writes the files as a new version of the
     * team's skill, or as a new skill. `agentIds` is the set of agents that get it. Null keeps the set the skill has.
     */
    z.object({ kind: z.literal("write_skill"), proposedAt: z.iso.datetime().optional(), baselineVersionId: Id.nullable().optional(), reviewVersion: z.number().int().positive().optional(), teamId: Id, slug: z.string().min(1).max(200), files: z.array(SkillFile).min(1).max(100), agentIds: z.array(Id).max(500).nullable(), reason: z.string().min(1).max(500), agentId: Id, taskId: Id.optional(), ...ReasonLinkFields }),
    /** Part C5: a rule with the act `cancel_task` held this cancel. `agentId` is the lead that asked. The yes cancels the task with the reason. */
    z.object({ kind: z.literal("cancel_task"), taskId: Id, agentId: Id, reason: z.string().min(1).max(2000) }),
    /** Part C5: a rule with the act `change_testing` held this change. The yes turns testing of the function on or off. */
    z.object({ kind: z.literal("change_testing"), businessFunctionId: Id, tests: z.boolean(), agentId: Id, reason: z.string().min(1).max(2000) }),
    /**
     * A rule with the act `change_pacing` held this change. `change` holds every key the agents asked for, and the yes
     * writes it over the function's stored values. `agentId` and `reason` are of the last ask. `asks` keeps each ask
     * that waits in this request, oldest first, so the person reads why each key was asked.
     */
    z.object({
      kind: z.literal("change_pacing"),
      businessFunctionId: Id,
      change: PacingChange,
      agentId: Id,
      reason: z.string().min(1).max(2000),
      asks: z.array(z.object({ agentId: Id, change: PacingChange, reason: z.string().min(1).max(2000) })).min(1).optional(),
    }),
    /**
     * A rule with the act `change_north_star` held this change. `change` is the north star of the last ask, and the yes
     * ends the active north star and writes it. `agentId` and `reason` are of the last ask. `asks` keeps each ask that
     * waits in this request, oldest first.
     */
    z.object({
      kind: z.literal("change_north_star"),
      businessFunctionId: Id,
      change: NorthStarAsked,
      agentId: Id,
      reason: z.string().min(1).max(2000),
      asks: z.array(z.object({ agentId: Id, change: NorthStarAsked, reason: z.string().min(1).max(2000) })).min(1),
    }),
    /**
     * A rule with the act `decide_hypothesis` held this decision. `change` is the decision of the last ask, and the yes
     * writes it on the hypothesis. `agentId` and `reason` are of the last ask. `asks` keeps each ask that waits in this
     * request, oldest first.
     */
    z.object({
      kind: z.literal("decide_hypothesis"),
      businessFunctionId: Id,
      hypothesisId: Id,
      change: HypothesisAsked,
      agentId: Id,
      reason: z.string().min(1).max(2000),
      asks: z.array(z.object({ agentId: Id, change: HypothesisAsked, reason: z.string().min(1).max(2000) })).min(1),
    }),
    /**
     * A rule with the act `set_goal` held this goal. `change` is null for a new goal: the yes makes the proposed goal
     * active, and a no declines it. For an active goal, `change` holds the fields of every ask that waits, merged, and
     * the yes writes them. `agentId` and `reason` are of the last ask. `asks` keeps each ask, oldest first.
     */
    z.object({
      kind: z.literal("set_goal"),
      businessFunctionId: Id,
      goalId: Id,
      change: GoalAsked.nullable(),
      agentId: Id,
      reason: z.string().min(1).max(2000),
      asks: z.array(z.object({ agentId: Id, change: GoalAsked.nullable(), reason: z.string().min(1).max(2000) })).min(1),
    }),
    /**
     * A rule with the act `decide_goal` held the end of this goal. `status` is of the last ask, and the yes writes it.
     * `agentId` and `reason` are of the last ask. `asks` keeps each ask, oldest first.
     */
    z.object({
      kind: z.literal("decide_goal"),
      businessFunctionId: Id,
      goalId: Id,
      status: z.enum(["met", "missed", "dropped"]),
      agentId: Id,
      reason: z.string().min(1).max(2000),
      asks: z.array(z.object({ agentId: Id, status: z.enum(["met", "missed", "dropped"]), reason: z.string().min(1).max(2000) })).min(1),
    }),
    /**
     * Part E, Task E3b: a fault in an agent's runtime that one setting clears. The server asks, and no rule holds it.
     * The yes turns on network access for the agent's shell and starts `taskId` again. `error` is the raw error, which
     * the card shows only under Details.
     */
    /**
     * Part E, Task E3b. `harnessKind` is the harness the card was made for. The yes changes the setting only while the
     * agent still runs on that harness and the setting is still off.
     */
    z.object({ kind: z.literal("turn_on_shell_network"), agentId: Id, agentName: z.string().min(1).max(120), taskId: Id, error: z.string().max(2000), harnessKind: z.string().min(1).max(60).optional() }),
    /** Part C5: a rule with the act `retire_agent` held this retirement. `agentId` is the lead that asked. The yes retires `retireAgentId`. */
    /**
     * A rule with the act `schedule_work` held these changes to the schedule. `asks` keeps each ask that waits, oldest
     * first. The yes does each ask in order. `agentId` is of the last ask.
     */
    z.object({ kind: z.literal("schedule_work"), businessFunctionId: Id, agentId: Id, asks: z.array(ScheduleAsked).min(1) }),
    z.object({ kind: z.literal("retire_agent"), retireAgentId: Id, agentId: Id, reason: z.string().min(1).max(2000) }),
    /**
     * Part C5b: a rule with the act `create_function` held this creation. `agentId` is the agent that asked. `target`
     * names what the yes creates, so a second ask for the same thing writes the same request again.
     */
    z.object({
      kind: z.literal("create_function"),
      agentId: Id,
      reason: z.string().min(1).max(2000),
      target: z.string().min(1).max(300),
      create: z.discriminatedUnion("what", [
        z.object({ what: z.literal("team"), name: z.string().min(1).max(120), slug: z.string().min(1).max(64) }),
        z.object({ what: z.literal("function"), teamId: Id, name: z.string().min(1).max(120), slug: z.string().min(1).max(64) }),
        // The pick is a `SolutionInstantiate`. This file cannot import it, because the solutions file imports tasks, which import this file.
        z.object({ what: z.literal("install"), solutionKey: z.string().min(1).max(120), pick: z.record(z.string(), z.unknown()) }),
      ]),
    }),
  ])
  .meta({ id: "RequestEffect" });
export type RequestEffect = z.infer<typeof RequestEffect>;

/**
 * True when a person can ask for a change on a request with this effect. A change sends the work back to the agent
 * that did it. Every other act takes only a yes or a no: the server answers a change with 409, and the request card
 * offers a decline in its place. The server and the card read this one list.
 */
export const TAKES_A_CHANGE: Readonly<Record<RequestEffect["kind"], boolean>> = {
  send_out: true,
  complete_task: true,
  accept_plan: true,
  write_skill: true,
  run_tool_call: false,
  hire_agent: false,
  cancel_task: false,
  change_testing: false,
  change_pacing: false,
  change_north_star: true,
  decide_hypothesis: false,
  set_goal: false,
  decide_goal: false,
  schedule_work: false,
  retire_agent: false,
  create_function: false,
  turn_on_shell_network: false,
};

/** Where the effect got to after the person decided. It lives in the request's `result`. */
export const RequestEffectState = z.enum(["pending", "done", "failed"]);
export type RequestEffectState = z.infer<typeof RequestEffectState>;

/**
 * What a held tool call records on its request. A guardrail 6 request that a person approved is the record that the
 * team has done this kind of act once.
 */
export const HeldCall = z.object({
  catalogEntryId: Id,
  versionHash: z.string(),
  connectionId: Id,
  /** The application of the tool, such as `composio`. Old payloads do not have it. */
  applicationKey: z.string().optional(),
  invocationId: Id,
  agentId: Id,
  ruleAct: z.enum(["delete_outside", "new_kind_of_act"]).nullable(),
  scopeKey: z.string().nullable(),
  /** The functions of the scope. Old payloads do not have them. */
  scopeFunctionIds: z.array(Id).optional(),
  /** True when only the rule asked. Then a yes to guardrail 6 remembers the tool. */
  ruleChangedDecision: z.boolean(),
  /** True when a tool setting of the person allowed the call before the rule held it. Old payloads do not have it. */
  personAllowed: z.boolean().optional(),
  /**
   * The tool's permission, when the permission held the call: Ask me first, from a row of the person, from a row that
   * a migration wrote, or from the default. The card names it. Old payloads do not have it, and a call that a rule or a policy held does not have it.
   */
  permission: z
    .object({
      permission: z.enum(TOOL_PERMISSIONS),
      source: z.enum(PERMISSION_SOURCES),
      /** What the tool does, when the default asked: a delete, a spend or a publish. The card names it. Old payloads do not have it. */
      effect: z.enum(["delete", "spend", "publish", "other"]).optional(),
    })
    .optional(),
  /**
   * True when a yes with `allowTool` can write allow rules for this call. The server decides it when the request
   * opens, with the same check the yes runs. Old payloads do not have it, and the card then offers no allow.
   */
  canAllow: z.boolean().optional(),
  /** How many allow rules that yes writes: one for each tool the call runs, in each function of its scope. */
  allowRuleCount: z.number().int().nonnegative().optional(),
  /** How many tools those rules name. */
  allowToolCount: z.number().int().nonnegative().optional(),
  /**
   * True when the server cannot read which tools the call runs, and a yes with `allowConnection` can write a rule for
   * every tool of the connection. That rule passes the call. Old payloads do not have it.
   */
  canAllowConnection: z.boolean().optional(),
  /** How many rules that yes writes: one in each function of the scope. */
  allowConnectionRuleCount: z.number().int().nonnegative().optional(),
  /**
   * Part E2: the one allow rule that a yes can write, when the call runs one tool. A clean yes keeps it on the rule
   * that held the call, and the rule offers it after enough clean yeses.
   */
  allowTool: z.object({ tool: RuleTool, text: z.string() }).optional(),
});
export type HeldCall = z.infer<typeof HeldCall>;

/** The payload of an `approve` request. The server writes it. The person reads `title`, `detail` and `subject`. */
/** A server-resolved revision of a document attached to the reviewed task. */
export const ReviewedDocumentRevision = z.object({ documentId: Id, revisionId: Id, revisionNumber: z.number().int().positive(), title: z.string() });
export type ReviewedDocumentRevision = z.infer<typeof ReviewedDocumentRevision>;

export const ApprovePayload = z.object({
  /** Original owner-facing terms of a returned text-only approval. Set by the server. */
  decisionTermsMessageId: Id.optional(),
  decisionScope: OwnerDecisionScope.optional(),
  amendment: OwnerAmendment.optional(),
  amendmentMaterial: ApprovedMaterial.optional(),
  reviewScope: ReviewScope.optional(),
  artifactRevisionId: Id.optional(),
  initiatingTaskId: Id.optional(),
  initiatingAgentId: Id.optional(),
  decisionKey: Slug.optional(),
  independentPurpose: Slug.optional(),
  checkpoint: Slug.optional(),
  title: Label,
  detail: z.string().max(20000).optional(),
  effect: RequestEffect.optional(),
  /** The rule that held the act. A decision on the request counts on this rule. */
  ruleId: Id.optional(),
  /**
   * The act of the rule that held the request, when it is not the act of the effect. A hire rule holds an install when
   * no creation rule does, so the card names a hire rule. A held tool call keeps its act in `call.ruleAct`.
   */
  ruleAct: ActKind.optional(),
  /**
   * Part E1: where the act sits in the sample of its rule. A rule change reads the hold again at this place. Only on
   * an act with no sequence of its own, such as a tool call or a hire.
   */
  samplePlace: z.number().int().positive().optional(),
  /**
   * The version of the work product's deliverable the request shows. The server refuses a yes when a newer version
   * exists, and the request then names the newest version (MYORGA-818).
   */
  revisionId: Id.optional(),
  requestAttemptId: Id.optional(),
  reviewedDocument: ReviewedDocumentRevision.optional(),
  subject: ApprovalSubject.optional(),
  /** Only on a held tool call. */
  call: HeldCall.optional(),
  /** True when the task exists only for this request. The decision closes it. */
  closesTask: z.boolean().optional(),
  /** The files the agent shows with the request. */
  attachments: RequestAttachments.optional(),
});
export type ApprovePayload = z.infer<typeof ApprovePayload>;

/** The implicit owner is the recipient of a manual handoff, not an external account. */
export function reviewDestination(scope: Pick<DeliveryScope, "operation" | "actor" | "destination" | "account">): string | undefined {
  if (scope.operation === "manual_handoff" && scope.actor === "owner" && scope.destination === "Owner" && scope.account === "owner") return undefined;
  return `${scope.destination} (${scope.account})`;
}

/** Describe only the consequence the server bound to this decision. */
export function reviewDecisionLabel(payload: ApprovePayload): string | null {
  if (payload.reviewScope?.kind === "task_artifact") return "Accept artifact";
  if (payload.effect?.kind === "send_out" && payload.effect.scope) {
    return { manual_handoff: "Approve for manual delivery", upload_draft: "Approve draft upload", publish: "Authorize publication" }[payload.effect.scope.operation];
  }
  if (payload.effect?.kind === "complete_task") return "Approve task completion";
  if (payload.effect?.kind === "send_out") return "Approve for sending out";
  if (!payload.effect && !payload.reviewedDocument) return "Record agreement";
  return null;
}

/**
 * What an agent posts to `request_approval`. The server makes an `approve` request on the named task, or on the
 * run's task. `kind` and `payload` are read and dropped, so an older agent's body still parses.
 */
export const ApproveRequestCreate = z
  .object({
    decisionScope: OwnerDecisionScope.extract(["investigation", "direction", "exact_material"]).optional(),
    amendment: OwnerAmendment.optional(),
    draft: RequestMessageDraft.optional(),
    kind: z.literal("generic").optional(),
    decisionKey: Slug.optional(),
    independentPurpose: Slug.optional(),
    replacesAttemptId: Id.optional(),
    title: Label,
    rationale: z.string().trim().max(2000).default(""),
    payload: z.record(z.string(), z.unknown()).optional(),
    /** Omitted means `unrenderable`: the card then says so plainly instead of showing an identifier. */
    subject: ApprovalSubject.default({ kind: "unrenderable" }),
    taskIds: z.array(Id).max(20).default([]),
    /** The files the boss sees with the request. Hand each one over with `hand_over` first and give its id. */
    attachments: RequestAttachments.default([]),
    /** Part 3: the key of the getting-started step whose checkpoint this decision is. */
    checkpoint: Slug.optional(),
  })
  .refine((request) => !(request.decisionKey || request.independentPurpose) || request.draft, { message: "A decision key requires an inbox message", path: ["draft"] })
  .refine((request) => !request.amendment || request.draft?.threadId, { message: "Name the accepted decision conversation", path: ["draft", "threadId"] })
  .refine((request) => !request.replacesAttemptId || request.draft?.threadId, { message: "Name the thread of the approval to replace", path: ["draft", "threadId"] })
  .meta({ id: "ApproveRequestCreate" });
export type ApproveRequestCreate = z.infer<typeof ApproveRequestCreate>;

/** The requests that are not questions. An agent and the server write them in the same form. */
const OTHER_REQUESTS = [
  z.object({ kind: z.literal("confirmation"), title: Label, payload: ConfirmationPayload }),
  z.object({ kind: z.literal("checkbox_confirmation"), title: Label, payload: CheckboxPayload }),
  z.object({ kind: z.literal("item_verdicts"), title: Label, payload: ItemVerdictsPayload }),
  z.object({ kind: z.literal("suggested_tasks"), title: Label, payload: SuggestedTasksPayload }),
] as const;

/** One create body for every kind; the payload is validated against the kind. The server writes a request in this form. */
export const InteractionCreate = z.discriminatedUnion("kind", [z.object({ kind: z.literal("questions"), title: Label, payload: QuestionsPayload }), ...OTHER_REQUESTS]).meta({ id: "InteractionCreate" });
export type InteractionCreate = z.infer<typeof InteractionCreate>;
export type InteractionCreateInput = z.input<typeof InteractionCreate>;

/** What an agent posts to ask the boss. Its questions take the limits of `AskedQuestionsPayload`. */
export const InteractionAsk = z.discriminatedUnion("kind", [z.object({ kind: z.literal("questions"), title: Label, payload: AskedQuestionsPayload, draft: RequestMessageDraft.optional() }), ...OTHER_REQUESTS.map((schema) => schema.extend({ draft: RequestMessageDraft.optional() }))]).meta({ id: "InteractionAsk" });
export type InteractionAsk = z.infer<typeof InteractionAsk>;

/**
 * The request the server writes for an ask. The questions carry `blocksTask`, which every read of a task's open
 * requests uses. Each question carries `allowOther: true`, so the boss can write another answer.
 */
export function requestOfAsk(ask: InteractionAsk): InteractionCreate {
  if (ask.kind !== "questions") return ask;
  const { stopsTheTask, questions, attachments } = ask.payload;
  return { ...ask, payload: { questions: questions.map((question) => ({ ...question, allowOther: true })), blocksTask: stopsTheTask, ...(!stopsTheTask && ask.payload.feedback ? {feedback:ask.payload.feedback}:{}), ...(attachments.length > 0 ? { attachments } : {}) } };
}

export const Answer = z.object({ questionId: Key, optionIds: z.array(Key).default([]), otherText: z.string().trim().max(4000).optional() });
/** The answers to a questions request. */
export const InteractionRespond = z
  .object({ answers: z.array(Answer).max(10).default([]) })
  .refine((input) => input.answers.length > 0, { message: "Give an answer", path: ["answers"] })
  .meta({ id: "InteractionRespond" });
export type InteractionRespond = z.infer<typeof InteractionRespond>;

/**
 * `note` is the person's own words beside a yes. A setup confirmation keeps them as its answer.
 *
 * `rememberForThisTool` is read only on a held tool call: the person stops being asked about this one tool.
 * `allowTool` is read only on a held tool call: the server sets the tool to Allow for the call's team.
 * `allowConnection` is read only on a held tool call whose tools the server cannot read: the Allow is for every tool
 * of the connection.
 */
/**
 * `shownRevision` is the version of the deliverable the person saw. The server refuses the yes when it is not the newest.
 */
export const InteractionAccept = z
  .object({ selectedOptionIds: z.array(Key).optional(), selectedClientKeys: z.array(Key).optional(), note: z.string().trim().max(4000).optional(), rememberForThisTool: z.boolean().optional(), allowTool: z.boolean().optional(), allowConnection: z.boolean().optional(), shownRevision: Id.optional(), shownAttemptId: Id.optional() })
  .meta({ id: "InteractionAccept" });
export type InteractionAccept = z.infer<typeof InteractionAccept>;

export const InteractionReject = z.object({ reason: z.string().trim().max(4000).default(""), shownAttemptId: Id.optional() }).meta({ id: "InteractionReject" });
export type InteractionReject = z.infer<typeof InteractionReject>;

/** The person sends an `approve` request back. The note says what to change. */
export const InteractionRequestChange = z.object({ note: z.string().trim().min(1).max(4000), shownAttemptId: Id.optional() }).meta({ id: "InteractionRequestChange" });
export type InteractionRequestChange = z.infer<typeof InteractionRequestChange>;

export const Verdict = z.object({ id: Key, verdict: z.enum(["approve", "reject", "defer"]), reason: z.string().trim().max(4000).default("") });
export const InteractionVerdicts = z.object({ verdicts: z.array(Verdict).min(1).max(100) }).meta({ id: "InteractionVerdicts" });
export type InteractionVerdicts = z.infer<typeof InteractionVerdicts>;

export const TaskInteraction = z
  .object({
    id: Id,
    companyId: Id,
    taskId: Id,
    kind: InteractionKind,
    status: InteractionStatus,
    title: Label,
    payload: z.record(z.string(), z.unknown()),
    result: z.record(z.string(), z.unknown()).nullable(),
    requestThreadId: Id.optional(),
    requestAttemptId: Id.optional(),
    receiptId: Id.optional(),
    disposition: z.enum(["already_pending", "already_closed"]).optional(),
    requestedByAgentId: Id.nullable(),
    sourceRunId: Id.nullable(),
    resolvedBy: Actor.nullable(),
    resolvedAt: z.iso.datetime().nullable(),
    delivery: DeliveryStatus,
    deliveredAt: z.iso.datetime().nullable(),
    /** When the request last became pending. */
    pendingSince: z.iso.datetime(),
    /** How many times a person asked for a change. */
    changesRequested: z.number().int().min(0),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "TaskInteraction" });
export type TaskInteraction = z.infer<typeof TaskInteraction>;

export const NoDecisionRequest = z.object({ taskId: Id, disposition: z.enum(["continue", "internal_review"]) });
export const DecisionResult = z.union([TaskInteraction, NoDecisionRequest]);
export type DecisionResult = z.infer<typeof DecisionResult>;

/**
 * True when a request holds its task. A question that an agent asked without `stopsTheTask` carries
 * `blocksTask: false`. The person sees it and answers it, but it never blocks, holds, settles or hides anything about
 * its task. Every read that decides something about a task from its open requests uses this.
 */
export function interactionHoldsTask(payload: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return payload?.blocksTask !== false;
}

/** Optional feedback can carry a question, but answering it is never owed by the owner. */
export function isOptionalInteraction(payload: Readonly<Record<string, unknown>>): boolean {
  return payload.optional === true || !interactionHoldsTask(payload) || Boolean(payload.feedback);
}

export const TaskInteractionList = z.object({ items: z.array(TaskInteraction) }).meta({ id: "TaskInteractionList" });
export type TaskInteractionList = z.infer<typeof TaskInteractionList>;
