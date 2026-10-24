import { z } from "zod";
import { Id } from "../domain/slug";
import { AccessRequest } from "./access-requests";
import { Agent } from "./agents";
import { Approval, OrgProposalHire } from "./approvals";
import { Assumption } from "./assumptions";
import { Finding } from "./findings";
import { GoalDetail } from "./goals";
import { KeyResultCreate } from "./key-results";

/**
 * P10a: where the Chief of Staff's orientation stands. The stage lives on the server (`chief_orientations.stage`) and
 * moves only through the orientation service, so the home page and the Chief's prompt read the same progression.
 */
export const OrientationStage = z.enum(["objective", "details", "research", "okr", "team_pending", "team", "running", "complete"]);
export type OrientationStage = z.infer<typeof OrientationStage>;

/** The home page's one read: the Chief, the stage, the two boards, and the run whose words are streaming. */
export const ChiefState = z
  .object({
    chief: Agent,
    conversationTaskId: Id,
    stage: OrientationStage,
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
  })
  .meta({ id: "ChiefState" });
export type ChiefState = z.infer<typeof ChiefState>;

/**
 * What the Boss types into the home's composer (Task 9). It becomes an ordinary comment on the conversation task, so the
 * web never needs the task id; the cap is the composer's, smaller than a comment's, because a message is a message.
 */
export const ChiefMessageCreate = z.object({ body: z.string().trim().min(1).max(20000) }).meta({ id: "ChiefMessageCreate" });
export type ChiefMessageCreate = z.infer<typeof ChiefMessageCreate>;

// ---- The Chief's desk tools (Task 7): what `draft_okr`, `mark_okr_agreed`, and `propose_team` send and get back ----

/**
 * The OKR board as the Chief writes it: one objective in words and two or three key results with their numbers. The
 * spec's rule is that the objective carries no number at all; a target belongs to a key result, where it has a date.
 */
export const OkrDraft = z
  .object({
    objective: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(/^\D*$/, "An objective carries no digits; put the number in a key result"),
    keyResults: z.array(KeyResultCreate).min(2).max(3),
  })
  .meta({ id: "OkrDraft" });
export type OkrDraft = z.infer<typeof OkrDraft>;
export type OkrDraftInput = z.input<typeof OkrDraft>;

/** The board after the write: the draft goal with its key results in order. */
export const OkrDraftResult = z.object({ goal: GoalDetail }).meta({ id: "OkrDraftResult" });
export type OkrDraftResult = z.infer<typeof OkrDraftResult>;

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
  })
  .meta({ id: "OrgProposalRequest" });
export type OrgProposalRequest = z.infer<typeof OrgProposalRequest>;
export type OrgProposalRequestInput = z.input<typeof OrgProposalRequest>;

/** The proposal on the Boss's desk: the `org_proposal` approval as the approvals list shows it. */
export const OrgProposalResult = z.object({ approval: Approval }).meta({ id: "OrgProposalResult" });
export type OrgProposalResult = z.infer<typeof OrgProposalResult>;
