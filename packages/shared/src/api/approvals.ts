import { z } from "zod";
import { CalendarDate } from "../domain/dates";
import { Id } from "../domain/slug";
import { KeyResultDirection, KeyResultUnit } from "./key-results";
import { Actor } from "./actors";
import { OrientationShape } from "./shapes";
import { TaskSummary } from "./tasks";
import { WORKSTREAMS_MAX, Workstream } from "./workstreams";

/** P10a: `org_proposal` is the Chief of Staff's team proposal; the hires are created on approval, so a decline leaves nothing behind. */
export const ApprovalKind = z.enum(["hire_agent", "budget_override", "generic", "tool_action", "org_proposal"]);
export type ApprovalKind = z.infer<typeof ApprovalKind>;

export const ApprovalStatus = z.enum(["pending", "revision_requested", "approved", "rejected", "cancelled"]);
export type ApprovalStatus = z.infer<typeof ApprovalStatus>;

const Title = z.string().trim().min(1).max(200);
/** The requester's one paragraph: what is asked and why. Shown under the inbox sentence verbatim. */
const Rationale = z.string().trim().max(2000);
const Note = z.string().trim().max(2000);

/**
 * P10a: one hire on the Chief of Staff's team proposal. The agent is created on approval, never before, so this is the
 * whole hire until then: who, with what title, from which template role, and the key result it will own.
 */
export const OrgProposalHire = z.object({
  name: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(120),
  templateKey: z.string().trim().max(40).nullable().default(null),
  roleKey: z.string().trim().max(40).nullable().default(null),
  lead: z.boolean().default(false),
  mission: z.string().trim().min(1).max(600),
  ownsKeyResultId: Id.nullable().default(null),
});
export type OrgProposalHire = z.infer<typeof OrgProposalHire>;
export type OrgProposalHireInput = z.input<typeof OrgProposalHire>;

/** One number on the agreed tree, as the plan states it: what is measured, where it has to get to, and by when. */
export const OrgProposalKeyResult = z.object({
  id: Id,
  metric: z.string().trim().min(1).max(200),
  current: z.number(),
  target: z.number(),
  unit: KeyResultUnit,
  direction: KeyResultDirection,
  dueDate: CalendarDate,
});
export type OrgProposalKeyResult = z.infer<typeof OrgProposalKeyResult>;

/**
 * What is actually being approved, in a form the web can render as the thing itself (roadmap allowed enhancement 2).
 * Paperclip stores a free-form payload and renders field lists, so an approval about a post showed no post; here the
 * subject is typed, and the one shape that cannot be rendered says so. `payload` stays for the machinery (ids, the
 * agent to activate, the policy to raise); `subject` is what a person reads.
 */
export const ApprovalSubject = z
  .discriminatedUnion("kind", [
    /** A post as it will appear: the body, the image, the account it goes out from, and when. */
    z.object({
      kind: z.literal("post"),
      body: z.string().max(20000),
      imageUrl: z.url().nullable().default(null),
      /** The destination as the agent names it ("linkedin:acme"), not an internal id. */
      account: z.string().trim().min(1).max(200),
      scheduledAt: z.iso.datetime().nullable().default(null),
    }),
    /** A document, with the previous body when this revises one, so the web can mark what changed. */
    z.object({ kind: z.literal("document"), title: Title, body: z.string().max(500000), previousBody: z.string().max(500000).nullable().default(null), documentId: Id.nullable().default(null) }),
    /** An action on a task, in one sentence, with the task it acts on. */
    z.object({ kind: z.literal("task_action"), action: z.string().trim().min(1).max(500), taskIdentifier: z.string().trim().min(1).max(32), taskTitle: Title, taskId: Id.nullable().default(null) }),
    /** A hire: Paperclip's HireAgentPayload fields, in this product's vocabulary. */
    z.object({ kind: z.literal("hire"), name: z.string().trim().min(1).max(120), role: z.string().trim().min(1).max(32), title: z.string().trim().min(1).max(120), charter: z.string().max(20000).default("") }),
    /** A budget override: Paperclip's BudgetOverridePayload fields. */
    z.object({ kind: z.literal("budget_override"), scopeName: z.string().trim().min(1).max(200), windowKind: z.enum(["day", "week", "month"]), limitCents: z.number().int().min(0), observedCents: z.number().min(0) }),
    /** A tool call: what would be called, through which connection, and the arguments the operator will read. */
    z.object({ kind: z.literal("tool_call"), toolName: z.string().min(1).max(200), connectionName: z.string().min(1).max(120), argumentsPreview: z.array(z.object({ key: z.string().max(64), value: z.string().max(500) })).max(20), riskLevel: z.enum(["read", "write", "destructive"]) }),
    /**
     * P10a: the Chief of Staff's team proposal, and the one page the Boss reads before anything is hired.
     *
     * The plan document and the objective tree were the same promise written twice: one readable and
     * unmeasurable, one measurable and unreadable. This is both, and it is the thing he ticks. It answers four
     * questions in order: what we are trying to do (`objective`), how we will know (`keyResults`), who will do
     * it (`hires`, each with the number it owns), and what we are not doing (`notDoing`).
     */
    z.object({
      kind: z.literal("org_proposal"),
      objective: z.string().trim().min(1).max(160),
      budgetCents: z.number().int().min(0),
      /** The template the team came from (`TEAM_TEMPLATE_KEYS`), or null for a custom team. Each hire repeats it so a single hire can be traced too. */
      templateKey: z.string().trim().max(40).nullable().default(null),
      hires: z.array(OrgProposalHire).min(2).max(4),
      /**
       * How we will know, in the tree's own words. Filled by the server from the agreed tree, never by the
       * agent: the card then says what the board says, and a proposal cannot describe a number that is not there.
       */
      keyResults: z.array(OrgProposalKeyResult).max(20).default([]),
      /**
       * What this company is not doing, from the Chief. An objective is a choice, and a plan that names no
       * alternative has not made one. Empty when she named none.
       */
      notDoing: z.array(z.string().trim().min(1).max(200)).max(5).default([]),
      /**
       * P11c D3: how we will deliver it. The fourth question the plan answers, after what we are trying to do, how
       * we will know, and before who will do it and what we are not doing.
       *
       * Absent on a proposal written before this layer existed, which is how those still read.
       */
      workstreams: z.array(Workstream).max(WORKSTREAMS_MAX).optional(),
      /** P11b D1: which shape this plan is for. Absent on a proposal written before the two shapes existed. */
      shape: OrientationShape.nullable().optional(),
      /** D2: the one thing a tactical project hands over. Null for an initiative, where the key results say it. */
      deliverable: z.string().trim().max(200).nullable().optional(),
    }),
    /** The honest fallback: the requester sent nothing renderable, and the card says so. */
    z.object({ kind: z.literal("unrenderable") }),
  ])
  .meta({ id: "ApprovalSubject" });
export type ApprovalSubject = z.infer<typeof ApprovalSubject>;
export type ApprovalSubjectInput = z.input<typeof ApprovalSubject>;

const approvalShape = {
  id: Id,
  companyId: Id,
  kind: ApprovalKind,
  status: ApprovalStatus,
  title: Title,
  rationale: Rationale,
  payload: z.record(z.string(), z.unknown()),
  subject: ApprovalSubject,
  requestedBy: Actor.nullable(),
  decisionNote: z.string().nullable(),
  decidedBy: Actor.nullable(),
  decidedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};
export const Approval = z.object(approvalShape).meta({ id: "Approval" });
export type Approval = z.infer<typeof Approval>;

export const ApprovalComment = z
  .object({ id: Id, companyId: Id, approvalId: Id, author: Actor.nullable(), body: z.string(), createdAt: z.iso.datetime() })
  .meta({ id: "ApprovalComment" });
export type ApprovalComment = z.infer<typeof ApprovalComment>;

export const ApprovalDetail = z.object({ ...approvalShape, tasks: z.array(TaskSummary), comments: z.array(ApprovalComment) }).meta({ id: "ApprovalDetail" });
export type ApprovalDetail = z.infer<typeof ApprovalDetail>;

/**
 * A user or an agent requests one. `hire_agent` payloads are produced by the hire action, never posted raw, and a
 * `tool_action` approval is opened by the invocation path for the same reason, and an `org_proposal` by the Chief's own route.
 */
export const ApprovalCreate = z
  .object({
    kind: ApprovalKind.exclude(["budget_override", "hire_agent", "tool_action", "org_proposal"]).default("generic"),
    title: Title,
    rationale: Rationale.default(""),
    payload: z.record(z.string(), z.unknown()).default({}),
    /** Omitted means `unrenderable`: the card then says so plainly instead of showing an identifier. */
    subject: ApprovalSubject.default({ kind: "unrenderable" }),
    taskIds: z.array(Id).max(20).default([]),
  })
  .meta({ id: "ApprovalCreate" });
export type ApprovalCreate = z.infer<typeof ApprovalCreate>;
export type ApprovalCreateInput = z.input<typeof ApprovalCreate>;

/**
 * What the operator sends with a decision: the note, and on a team proposal the hires they actually want.
 *
 * `approvedHires` omitted means every hire on the proposal. Names, not positions: the Chief can replace a proposal
 * while the Boss reads it, and a stale selection then names somebody who is not there and is refused, rather than
 * hiring whoever moved into that slot.
 */
export const ApprovalDecision = z
  .object({ decisionNote: Note.default(""), approvedHires: z.array(z.string().trim().min(1).max(120)).min(1).max(4).optional() })
  .meta({ id: "ApprovalDecision" });
export type ApprovalDecision = z.infer<typeof ApprovalDecision>;

/** A revision usually changes the thing, not the rationale, so the subject can be sent again. */
export const ApprovalResubmit = z.object({ rationale: Rationale.optional(), payload: z.record(z.string(), z.unknown()).optional(), subject: ApprovalSubject.optional() }).meta({ id: "ApprovalResubmit" });
export type ApprovalResubmit = z.infer<typeof ApprovalResubmit>;

export const ApprovalCommentCreate = z.object({ body: z.string().trim().min(1).max(20000) }).meta({ id: "ApprovalCommentCreate" });
export type ApprovalCommentCreate = z.infer<typeof ApprovalCommentCreate>;

export const ApprovalLink = z.object({ taskId: Id }).meta({ id: "ApprovalLink" });
export type ApprovalLink = z.infer<typeof ApprovalLink>;

/** `status=pending` means pending or revision_requested (both need the operator); `all` lists everything. */
export const ApprovalListQuery = z.object({ status: z.enum(["pending", "all"]).default("pending") });
export type ApprovalListQuery = z.infer<typeof ApprovalListQuery>;

export const ApprovalList = z.object({ items: z.array(Approval) }).meta({ id: "ApprovalList" });
export type ApprovalList = z.infer<typeof ApprovalList>;
