import { z } from "zod";
import { RequestAttemptStatus, RequestMessageSender, RequestThreadAction } from "./mailbox";
import { Id } from "../domain/slug";

export const LookbackFinding = z.strictObject({
  report: z.string().trim().min(1).max(10000),
  sourceRefs: z.array(z.string().trim().min(1).max(2048)).min(1).max(100),
  stageIds: z.array(Id).max(100),
});

export const TerminalWorkAccount = z.strictObject({
  expectedRevision: z.number().int().nonnegative(),
  passages: z.array(z.strictObject({
    text: z.string().trim().min(1).max(1200),
    sourceRefs: z.array(z.string().max(100)).min(1).max(12),
  })).min(1).max(6),
});

export const CompleteLookbackInput = z.discriminatedUnion("disposition", [
  z.strictObject({ disposition: z.literal("no_finding"), account: TerminalWorkAccount.optional() }),
  z.strictObject({ disposition: z.literal("finding"), account: TerminalWorkAccount.optional(), findings: z.array(LookbackFinding).min(1).max(50) }),
]);
export type CompleteLookbackInput = z.infer<typeof CompleteLookbackInput>;

export const CompleteLookbackResult = z.object({
  disposition: z.enum(["no_finding", "finding"]),
  revisionId: Id.nullable(),
});

export const ReflectOnLookbacksInput = z.strictObject({
  question: z.string().trim().min(1).max(4000),
  stageIds: z.array(Id).max(100),
});
export type ReflectOnLookbacksInput = z.infer<typeof ReflectOnLookbacksInput>;

export const ReflectOnLookbacksResult = z.object({
  answer: z.string(),
  references: z.array(z.object({ documentId: z.string(), text: z.string(), reportUrl: z.string().optional(), localDocumentId: Id.optional() })),
});

export const LookbackThread = z.object({
  id: Id,
  subject: z.string(),
  messages: z.array(z.object({
    id: Id,
    sender: RequestMessageSender,
    body: z.string(),
    createdAt: z.iso.datetime(),
    attempt: z.object({ id: Id, status: RequestAttemptStatus, actions: z.array(RequestThreadAction), outcome: z.string().nullable(), closedAt: z.iso.datetime().nullable() }).nullable(),
    reviewText: z.object({ title: z.string(), body: z.string(), previousBody: z.string().nullable() }).nullable(),
    attachments: z.array(z.object({ id: Id, filename: z.string().nullable(), contentType: z.string() })),
    revisionId: Id.nullable(),
  })),
});
export type LookbackThread = z.infer<typeof LookbackThread>;

export const LookbackSourceRef = z.string().regex(/^(work_product|activity|observation|task|failure|interaction|decision|thread|inbox|comment|annotation|revision|skill_version):[0-9a-f-]{36}$/i);
export const LookbackSource = z.object({ sourceRef: LookbackSourceRef, content: z.record(z.string(), z.unknown()) });
export type LookbackSource = z.infer<typeof LookbackSource>;
