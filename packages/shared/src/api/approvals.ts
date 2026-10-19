import { z } from "zod";
import { Id } from "../domain/slug";
import { Actor } from "./actors";
import { TaskSummary } from "./tasks";

export const ApprovalKind = z.enum(["hire_agent", "budget_override", "generic"]);
export type ApprovalKind = z.infer<typeof ApprovalKind>;

export const ApprovalStatus = z.enum(["pending", "revision_requested", "approved", "rejected", "cancelled"]);
export type ApprovalStatus = z.infer<typeof ApprovalStatus>;

const Title = z.string().trim().min(1).max(200);
/** The requester's one paragraph: what is asked and why. Shown under the inbox sentence verbatim. */
const Rationale = z.string().trim().max(2000);
const Note = z.string().trim().max(2000);

const approvalShape = {
  id: Id,
  companyId: Id,
  kind: ApprovalKind,
  status: ApprovalStatus,
  title: Title,
  rationale: Rationale,
  payload: z.record(z.string(), z.unknown()),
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

/** A user or an agent requests one. `hire_agent` payloads are produced by the hire action, never posted raw. */
export const ApprovalCreate = z
  .object({
    kind: ApprovalKind.exclude(["budget_override", "hire_agent"]).default("generic"),
    title: Title,
    rationale: Rationale.default(""),
    payload: z.record(z.string(), z.unknown()).default({}),
    taskIds: z.array(Id).max(20).default([]),
  })
  .meta({ id: "ApprovalCreate" });
export type ApprovalCreate = z.infer<typeof ApprovalCreate>;
export type ApprovalCreateInput = z.input<typeof ApprovalCreate>;

export const ApprovalDecision = z.object({ decisionNote: Note.default("") }).meta({ id: "ApprovalDecision" });
export type ApprovalDecision = z.infer<typeof ApprovalDecision>;

export const ApprovalResubmit = z.object({ rationale: Rationale.optional(), payload: z.record(z.string(), z.unknown()).optional() }).meta({ id: "ApprovalResubmit" });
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
