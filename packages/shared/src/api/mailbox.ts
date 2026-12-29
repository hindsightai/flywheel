import { ReviewedDecision } from "./business-functions";
import { ApprovalSubject } from "./approval-subject";
import { OwnerDecisionBaseline } from "./owner-decision";
import { DocumentReviewSubmit } from "./document-review";
import { SharedMessageDocument } from "./request-message";
import { ReviewPreviewUrl } from "./request-message";
import { Capability } from "../domain/capabilities";
import { TaskInteraction } from "./interactions";
import { TaskComment } from "./tasks";
import { z } from "zod";
import { AccessRequest } from "./access-requests";
import { InboxDecision, InboxItem } from "./inbox";
import { WaitingRule } from "./waiting";
export const MailboxRow = z.object({
  businessFunctionId: z.uuid().nullable().optional(),
  teamSlug: z.string().nullable().optional(),
  sender: z.string().optional(),
  key: z.string(),
  view: z.enum(["required", "updates"]),
  since: z.string(),
  source: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("harness"), provider: z.enum(["claude_local", "codex_local"]), action: z.enum(["login", "key"]), taskCount: z.number().int(), teams: z.array(z.string()) }),
    z.object({ kind: z.literal("publication"), workProductId: z.uuid(), revisionId: z.uuid().optional(), title: z.string() }),
    z.object({ kind: z.literal("decision"), decision: InboxDecision }),
    z.object({ kind: z.literal("login"), identityId: z.string(), connectionId: z.string(), name: z.string(), taskId: z.uuid().optional() }),
    z.object({ kind: z.literal("task"), item: InboxItem }),
    z.object({ kind: z.literal("rule"), rule: WaitingRule }),
  ]),
  access: AccessRequest.nullable(),
});
export type MailboxRow = z.infer<typeof MailboxRow>;
export const Mailbox = z.object({
  teamNeedsActionCounts: z.record(z.string(), z.number().int().nonnegative()).optional(),
  rows: z.array(MailboxRow),
  needsActionCount: z.number().int().nonnegative(),
});
export type Mailbox = z.infer<typeof Mailbox>;

export const MailThread = z.object({
  reviewedDecision: ReviewedDecision.optional(),
  introductionFor: z.uuid().nullable(),
  discussionAction: z.enum(["pause", "resume"]).optional(),
  id: z.uuid(),
  subject: z.string(),
  agentId: z.uuid(),
  role: z.string(),
  team: z.string().nullable(),
  teamSlug: z.string().nullable(),
  updatedAt: z.iso.datetime(),
  preview: z.string(),
  unread: z.boolean(),
});
export type MailThread = z.infer<typeof MailThread>;
export const MailThreadList = z.object({ items: z.array(MailThread) });
export const MailReply = z.object({ assignmentAction: z.enum(["pause", "resume"]).optional(), deliveryKey: z.uuid(), body: z.string().trim().min(1).max(10000) });
export const MailCompose = MailReply.extend({ requireAcceptance: z.boolean().optional(), agentId: z.uuid(), subject: z.string().trim().min(1).max(160) });

export const FeedbackItem = z.object({
  connection: z.boolean(),
  expiredFeedback: z.boolean().optional(),
  teamSlug: z.string().nullable(),
  sender: z.string(),
  id: z.uuid(),
  taskId: z.uuid(),
  identifier: z.string(),
  subject: z.string(),
  course: z.string(),
  question: z.string(),
  personalOutcome: z.string().optional(),
  answer: z.string().nullable().optional(),
  outcome: z.string().nullable(),
  at: z.iso.datetime(),
  agentId: z.uuid().nullable(),
});
export type FeedbackItem = z.infer<typeof FeedbackItem>;
export const FeedbackList = z.object({ items: z.array(FeedbackItem) });
export const MailThreadId = z.object({ id: z.uuid() });
export const MailMessageList = z.object({ items: z.array(TaskComment) });
export const MailReceipt = z.object({
  actor: z.string().nullable(),
  teamSlug: z.string().nullable(),
  id: z.string(),
  title: z.string(),
  outcome: z.string(),
  at: z.iso.datetime(),
  taskId: z.uuid().nullable(),
});
export type MailReceipt = z.infer<typeof MailReceipt>;
export const MailReceipts = z.object({ items: z.array(MailReceipt) });

export const RequestMessageSender = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("agent"), id: z.uuid(), role: z.string(), team: z.string().nullable() }),
  z.object({ kind: z.literal("user"), id: z.uuid(), role: z.string(), team: z.null() }),
  z.object({ kind: z.literal("system"), id: z.null(), role: z.string(), team: z.string().nullable() }),
]);
export type RequestMessageSender = z.infer<typeof RequestMessageSender>;

export const RequestThreadAction = z.object({ key: z.string(), label: z.string(), capability: Capability, optional: z.boolean().optional(), mode: z.literal("source").optional() });
export type RequestThreadAction = z.infer<typeof RequestThreadAction>;
export const RequestAttemptStatus = z.enum(["open", "answered", "accepted", "refused", "superseded", "cancelled"]);
export type RequestAttemptStatus = z.infer<typeof RequestAttemptStatus>;

export const RequestThreadAttachment = z.object({
  id: z.uuid(),
  assetId: z.uuid().optional(),
  contentUrl: z.string(),
  filename: z.string().nullable(),
  contentType: z.string(),
});
export type RequestThreadAttachment = z.infer<typeof RequestThreadAttachment>;

export const RequestReviewEvidence = z.object({
  decisionScope: z.enum(["investigation", "direction", "exact_material"]).optional(),
  workProductId: z.uuid(),
  revisionId: z.uuid(),
  revisionNumber: z.number().int().positive(),
  mediaArtifactId: z.uuid().nullable(),
  assetId: z.uuid().nullable(),
  effectKind: z.enum(["complete_task", "send_out"]),
  title: z.string().optional(),
  authorizationLabel: z.string().optional(),
  material: z.enum(["preview", "revision"]).optional(),
  ownerView: z.object({
    primary: z.enum(["asset", "document", "preview", "selection"]),
    sections: z.array(z.object({ heading: z.string(), markdown: z.string() })).optional(),
    fields: z.array(z.object({ name: z.string(), value: z.string(), valueType: z.enum(["string", "number", "boolean", "object"]).optional() })).optional(),
  }).optional(),
  previewUrl: ReviewPreviewUrl.nullable(),
});
export type RequestReviewEvidence = z.infer<typeof RequestReviewEvidence>;

export const DecisionReceipt = z.object({
  baseline: OwnerDecisionBaseline.optional(),
  reviewSubmissionId: z.uuid().optional(),
  attemptId: z.uuid(),
  kind: z.enum(["selection", "approval", "refusal", "revision_request", "feedback"]),
  actionLabel: z.string().optional(),
  subject: z.string().optional(),
  revisionId: z.uuid().nullable(),
  selections: z.array(z.object({ question: z.string(), answer: z.string() })),
});
export type DecisionReceipt = z.infer<typeof DecisionReceipt>;

export const SavedInboxMessage = z.object({ threadId: z.uuid(), body: z.string() });

export const RequestThreadMessage = z.object({
  acceptedSubject: ApprovalSubject.optional(),
  viaOwner: z.literal(true).optional(),
  sharedDocument: SharedMessageDocument.optional(),
  id: z.uuid(),
  sender: RequestMessageSender,
  receipt: DecisionReceipt.nullable().optional(),
  body: z.string(),
  createdAt: z.iso.datetime(),
  attachments: z.array(RequestThreadAttachment),
  examples: z.array(z.object({ artifactId: z.uuid(), attachmentId: z.uuid(), label: z.string() })).optional(),
  document: z.object({ revisionId: z.uuid().optional(), documentId: z.uuid().optional(), revisionNumber: z.number().int().positive().optional(), title: z.string(), documentType: z.string().optional(), body: z.string(), previousBody: z.string().nullable(), decisionVersion: z.string().optional() }).optional(),
  review: RequestReviewEvidence.extend({ markdown: z.string().nullable(), title: z.string().nullable().optional() }).nullable().optional(),
  attempt: z.object({ id: z.uuid(), status: RequestAttemptStatus, outcome: z.string().nullable() }).nullable(),
});
export type RequestThreadMessage = z.infer<typeof RequestThreadMessage>;

export const RequestReplyIntent = z.enum(["reply", "question", "request_changes", "feedback"]);
export type RequestReplyIntent = z.infer<typeof RequestReplyIntent>;

export const RequestThreadSummary = z.object({
  /** Latest notice was posted by the system for the agent who requested this approval. */
  viaOwner: z.literal(true).optional(),
  kind: z.literal("request"),
  id: z.uuid(),
  subject: z.string(),
  ownerAgentId: z.uuid().nullable(),
  privateHomeId: z.uuid().nullable().optional(),
  ownerRole: z.string().nullable().optional(),
  waitingReason: RequestReplyIntent.nullable().optional(),
  approvalAttemptId: z.uuid().nullable().optional(),
  hasOpenAttempt: z.boolean().optional(),
  decisionRecorded: z.boolean().optional(),
  inactiveTaskNotice: z.boolean().optional(),
  expiredFeedback: z.boolean().optional(),
  sender: RequestMessageSender,
  teamSlug: z.string().nullable(),
  sourceTaskId: z.uuid().nullable(),
  updatedAt: z.iso.datetime(),
  preview: z.string(),
  unread: z.boolean(),
  needsAction: z.boolean(),
});
export type RequestThreadSummary = z.infer<typeof RequestThreadSummary>;

export const PrivateConversationSummary = MailThread.extend({
  kind: z.literal("private"),
  decisions: z.array(RequestThreadSummary).optional(),
});
export const ConversationList = z.object({
  aliases: z.record(z.string(), z.uuid()).optional(),
  items: z.array(z.discriminatedUnion("kind", [PrivateConversationSummary, RequestThreadSummary])),
});
export type ConversationList = z.infer<typeof ConversationList>;

export const RequestThreadDetail = RequestThreadSummary.extend({
  originTaskIdentifier: z.string().optional(),
  supportsReviewFeedback: z.boolean().optional(),
  messages: z.array(RequestThreadMessage),
  currentAttemptId: z.uuid().nullable(),
  actions: z.array(RequestThreadAction),
  source: z.object({ kind: z.string(), id: z.string() }).nullable().optional(),
  interaction: TaskInteraction.nullable().optional(),
});
export type RequestThreadDetail = z.infer<typeof RequestThreadDetail>;
export const ConversationDetail = z.discriminatedUnion("kind", [
  PrivateConversationSummary.extend({ messages: z.array(TaskComment) }),
  RequestThreadDetail,
]);

export const RequestThreadRead = z.object({ messageId: z.uuid() });

export const RequestThreadReply = z.object({
  intent: RequestReplyIntent.optional(),
  shownRevisionId: z.uuid().nullable().optional(),
  shownDocument: z.string().max(128).optional(),
  documentReview: DocumentReviewSubmit.pick({ body: true, comments: true, acceptedAnnotationIds: true }).optional(),
  keepApprovalOpen: z.literal(true).optional(),
  deliveryKey: z.uuid(),
  expectedAttemptId: z.uuid().nullable(),
  body: z.string().max(4000).refine((body) => body.trim().length > 0, "Reply cannot be blank"),
});
export type RequestThreadReply = z.infer<typeof RequestThreadReply>;

export const RequestThreadAct = z.object({
  deliveryKey: z.uuid(),
  attemptId: z.uuid(),
  action: z.string().min(1).max(100),
  input: z.record(z.string(), z.unknown()).optional(),
});
export type RequestThreadAct = z.infer<typeof RequestThreadAct>;

export const RequestThreadMutationResult = z.object({
  messageId: z.uuid().nullable(),
  attemptId: z.uuid().nullable(),
  status: RequestAttemptStatus.nullable(),
});
export type RequestThreadMutationResult = z.infer<typeof RequestThreadMutationResult>;
