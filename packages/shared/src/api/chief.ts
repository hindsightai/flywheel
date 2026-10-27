import { z } from "zod";
import { Id } from "../domain/slug";
import { AccessRequest } from "./access-requests";
import { Agent } from "./agents";
import { Approval, OrgProposalHire } from "./approvals";
import { Assumption } from "./assumptions";
import { BlockedReason } from "./blockers";
import { Finding } from "./findings";
import { GoalDetail } from "./goals";
import { Project } from "./projects";
import { OrientationShape } from "./shapes";
import { Task } from "./tasks";
import { WORKSTREAMS_MAX, Workstream } from "./workstreams";

/**
 * P10a: where the Chief of Staff's orientation stands. The stage lives on the server (`chief_orientations.stage`) and
 * moves only through the orientation service, so the home page and the Chief's prompt read the same progression.
 */
export const OrientationStage = z.enum(["objective", "details", "research", "okr", "team_pending", "team", "running", "complete"]);
export type OrientationStage = z.infer<typeof OrientationStage>;

/**
 * D1: the shape and the sentence under it, as `start_decomposition` and `set_shape` both take it. The reason is
 * required: a choice with no reason is a choice the Boss cannot argue with.
 */
export const ShapeChoice = z.object({ shape: OrientationShape, because: z.string().trim().min(1).max(300) }).meta({ id: "ShapeChoice" });
export type ShapeChoice = z.infer<typeof ShapeChoice>;

/** What `set_shape` answers: the shape now recorded, the stage it was recorded at, and what she said to the Boss. */
export const ShapeChosen = z.object({ shape: OrientationShape, stage: OrientationStage, line: z.string() }).meta({ id: "ShapeChosen" });
export type ShapeChosen = z.infer<typeof ShapeChosen>;

/** The home page's one read: the Chief, the stage, the two boards, and the run whose words are streaming. */
export const ChiefState = z
  .object({
    chief: Agent,
    conversationTaskId: Id,
    stage: OrientationStage,
    /** D1: the shape the Chief picked. Null until she has picked, which is every company before the handoff. */
    shape: OrientationShape.nullable(),
    /** Her one sentence saying why that shape. Null until she has picked. */
    shapeBecause: z.string().nullable(),
    /** The OKR board: the draft goal with its key results, or null before the Chief has drafted one. */
    draftGoal: GoalDetail.nullable(),
    /** The open `org_proposal` approval; its subject is rendered by the web. Null until the Chief proposes, and after a decision. */
    proposal: Approval.nullable(),
    /** The Chief's running (or queued) run on the conversation task, for the typing stream; null when she is not mid-reply. */
    liveRunId: Id.nullable(),
    /** P10b: the project her own research and drafting tasks live in, opened at the handoff. Null before she has asked for her few hours. */
    objectiveProjectId: Id.nullable(),
    /** P10b: what she found, so the Boss can read the board and the evidence under it on one page. Newest first. */
    findings: z.array(Finding),
    /** What she is acting on without knowing it, with the task that will settle each one. */
    assumptions: z.array(Assumption),
    /** The accounts she is waiting on, pending only: a decided ask is no longer a thing the Boss has to do. */
    accessRequests: z.array(AccessRequest),
    /**
     * Why she is not answering, when something stops her. The home page says this sentence above the composer, so a
     * message that cannot reach her does not look sent and forgotten. Null when nothing blocks the conversation.
     */
    blocked: BlockedReason.nullable(),
  })
  .meta({ id: "ChiefState" });
export type ChiefState = z.infer<typeof ChiefState>;

/**
 * What the Boss types into the home's composer (Task 9). It becomes an ordinary comment on the conversation task, so the
 * web never needs the task id; the cap is the composer's, smaller than a comment's, because a message is a message.
 */
export const ChiefMessageCreate = z.object({ body: z.string().trim().min(1).max(20000) }).meta({ id: "ChiefMessageCreate" });
export type ChiefMessageCreate = z.infer<typeof ChiefMessageCreate>;

// ---- The Chief's desk tools: what `draft_okr_tree`, `mark_okr_agreed`, and `propose_team` send and get back ----
//
// P10b: the board the Chief writes is a *tree*, so what she sends and gets back lives in `./okr-tree` beside the
// rules that make a tree hold (`OkrTreeDraft`, `OkrTreeResult`). P10a's single-objective `OkrDraft` is gone with
// its route (D12): one writer of the board, and it is the tree.

/**
 * P10b Task 8: the handoff, as `start_decomposition` answers it — the project the breakdown runs in, the two tasks
 * it is made of (the research first, the draft blocked behind it), and the sentence she said to the Boss, so a
 * caller can read back what the Boss is now looking at without a second request.
 */
export const DecompositionStarted = z
  .object({
    project: Project,
    /** The research task first, then the draft that is blocked by it: the order the work happens in. */
    tasks: z.array(Task),
    /** Her own words on the conversation, posted by the same call. Fixed, so the Boss hears the same sentence every time. */
    line: z.string(),
    /** D1: the sentence naming the shape and saying why, posted on the conversation just before `line`. */
    shapeLine: z.string(),
  })
  .meta({ id: "DecompositionStarted" });
export type DecompositionStarted = z.infer<typeof DecompositionStarted>;

/** "That's right, Chief" recorded: the stage the orientation moved to. */
export const OkrAgreed = z.object({ stage: OrientationStage }).meta({ id: "OkrAgreed" });
export type OkrAgreed = z.infer<typeof OkrAgreed>;

/**
 * The team the Chief proposes for the agreed objective. The objective defaults to the draft goal's title; the hires
 * each name the key result they will own, which must be one of the draft's. `templateKey` names the team template
 * the proposal came from, or is omitted for a custom team.
 */
export const OrgProposalRequest = z
  .object({
    objective: z.string().trim().min(1).max(160).optional(),
    budgetCents: z.number().int().min(0).default(0),
    templateKey: z.string().trim().max(40).nullable().default(null),
    /** One line under the proposal's title; defaults to "The team to deliver the agreed objective". */
    rationale: z.string().trim().min(1).max(2000).optional(),
    hires: z.array(OrgProposalHire).min(2).max(4),
    /**
     * What this company is not doing. An objective is a choice, and a plan that names no alternative has not
     * made one; the Boss reads it on the same page he approves the team on. The numbers are not sent: the
     * server reads those off the agreed tree, so the plan cannot describe a number the board does not have.
     */
    notDoing: z.array(z.string().trim().min(1).max(200)).max(5).default([]),
    /**
     * P11c D3: how the work gets done. One to eight pieces of work, each with a deliverable and, for an
     * initiative, the number it moves. The route holds the rules, because they depend on the shape and a Zod
     * schema cannot read the orientation.
     *
     * Optional rather than defaulted: a `.default()` makes the field required in the inferred output type.
     */
    workstreams: z.array(Workstream).max(WORKSTREAMS_MAX).optional(),
    /**
     * D2: the one thing this project hands over. Required for a project and refused for an initiative, where the
     * key results on the agreed tree are the answer. Optional here and checked in the route, because the shape
     * lives on the orientation and a Zod shape cannot read it.
     */
    deliverable: z.string().trim().min(1).max(200).nullable().optional(),
  })
  .meta({ id: "OrgProposalRequest" });
export type OrgProposalRequest = z.infer<typeof OrgProposalRequest>;
export type OrgProposalRequestInput = z.input<typeof OrgProposalRequest>;

/** The proposal on the Boss's desk: the `org_proposal` approval as the approvals list shows it. */
export const OrgProposalResult = z.object({ approval: Approval }).meta({ id: "OrgProposalResult" });
export type OrgProposalResult = z.infer<typeof OrgProposalResult>;
