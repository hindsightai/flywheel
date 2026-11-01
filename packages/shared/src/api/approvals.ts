import { z } from "zod";
import { Id } from "../domain/slug";
import { Actor } from "./actors";
import { TaskSummary } from "./tasks";

export const ApprovalKind = z.enum(["hire_agent", "generic", "tool_action"]);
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
/** One number on the agreed tree, as the plan states it: what is measured, where it has to get to, and by when. */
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
    /** A tool call: what would be called, through which connection, and the arguments the operator will read. */
    z.object({ kind: z.literal("tool_call"), toolName: z.string().min(1).max(200), connectionName: z.string().min(1).max(120), argumentsPreview: z.array(z.object({ key: z.string().max(64), value: z.string().max(500) })).max(20), riskLevel: z.enum(["read", "write", "destructive"]) }),
    /** The honest fallback: the requester sent nothing renderable, and the card says so. */
    z.object({ kind: z.literal("unrenderable") }),
  ])
  .meta({ id: "ApprovalSubject" });
export type ApprovalSubject = z.infer<typeof ApprovalSubject>;
export type ApprovalSubjectInput = z.input<typeof ApprovalSubject>;

/**
 * What saying yes does.
 *
 * Approving a video is not a note on a row; it publishes the video. The effect names the work rather than the
 * file, because the work is what the person was looking at.
 *
 * `send_out` marks a deliverable task done, which sends it out. `publish_deliverable` resolves a case. It stays
 * until Task 3.19 drops cases.
 */
export const ApprovalEffect = z
  .discriminatedUnion("kind", [z.object({ kind: z.literal("publish_deliverable"), caseId: Id }), z.object({ kind: z.literal("send_out"), taskId: Id })])
  .meta({ id: "ApprovalEffect" });
export type ApprovalEffect = z.infer<typeof ApprovalEffect>;

export const APPROVAL_EFFECT_STATES = ["pending", "done", "failed"] as const;
/**
 * Where the effect got to, separately from the decision.
 *
 * Publishing can fail after the row says approved. A `tool_action` approval already settles with `failed` and
 * says why; a `generic` approval had no way to say it, so the row read as approved while nothing went out.
 */
export const ApprovalEffectState = z.enum(APPROVAL_EFFECT_STATES);
export type ApprovalEffectState = z.infer<typeof ApprovalEffectState>;

const approvalShape = {
  id: Id,
  companyId: Id,
  kind: ApprovalKind,
  status: ApprovalStatus,
  title: Title,
  rationale: Rationale,
  payload: z.record(z.string(), z.unknown()),
  subject: ApprovalSubject,
  /** What saying yes does. Null when saying yes only records the decision. */
  effect: ApprovalEffect.nullable(),
  /** Where the effect got to. Null when there is no effect. */
  effectState: ApprovalEffectState.nullable(),
  /** Why the effect failed, for the person who has to act on it. Null unless `effectState` is `failed`. */
  effectError: z.string().nullable(),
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
 * `tool_action` approval is opened by the invocation path for the same reason.
 */
export const ApprovalCreate = z
  .object({
    kind: ApprovalKind.exclude(["hire_agent", "tool_action"]).default("generic"),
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

/** What the operator sends with a decision. */
export const ApprovalDecision = z.object({ decisionNote: Note.default("") }).meta({ id: "ApprovalDecision" });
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
