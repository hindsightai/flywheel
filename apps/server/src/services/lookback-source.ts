import { memoryContext } from "./work-product-memory-evidence";
import { accountCitations, terminalReadings, currentAccount } from "./terminal-work-account";
import {
  documentAnnotationComments, documentAnnotations, documentReviewSubmissions, documentRevisions, requestThreadMessages, skillFiles, skillVersions, taskActivity, taskComments, taskInteractions, tasks,
  workProducts, workProductEvidence, workProductActivity, type Database,
} from "@hindsightai/db";
import type { LookbackSource } from "@hindsightai/shared";
import { and, eq, sql } from "drizzle-orm";
import type { AgentPrincipal } from "../auth/current-actor";
import { ConflictError, NotFoundError } from "../errors";
import { assignedLookback } from "../repos/lookback-duty";
import { readFailureSequence } from "./lookback-run-evidence";
import { readLookbackThread } from "./lookback-thread";
import { lookbackEvidence } from "./work-product-lookbacks";

/** Authorize the ref and read its exact source in one snapshot. */
export function readLookbackSource(db: Database, principal: AgentPrincipal & { runId: string }, sourceRef: string): Promise<LookbackSource> {
  return db.transaction(async tx => {
    const receipt = await assignedLookback(tx, principal);
    if (receipt.disposition || receipt.retiredReason) throw new ConflictError("This review is already closed.");
    const missing = () => new NotFoundError("Source not found in this review.");
    const { sourceRefs, sourceLinks } = await lookbackEvidence(tx, receipt);
    if (!sourceRefs.includes(sourceRef)) throw missing();
    const [kind, id] = sourceRef.split(":") as [string, string];
    const { companyId } = receipt;
    let content: Record<string, unknown> | undefined;
    switch (kind) {
      case "inbox":
      case "thread": {
        let threadId = id;
        if (kind === "inbox") {
          const [message] = await tx.select({ threadId: requestThreadMessages.threadId }).from(requestThreadMessages)
            .where(and(eq(requestThreadMessages.companyId, companyId), eq(requestThreadMessages.id, id)));
          if (!message) throw missing();
          threadId = message.threadId;
        }
        content = await readLookbackThread(tx, receipt, threadId);
        break;
      }
      case "work_product":
        [content] = await tx.select({ id: workProducts.id, title: workProducts.title, fields: workProducts.fields,
          stopReason: workProducts.stopReason, closedAt: workProducts.closedAt, sentOutAt: workProducts.sentOutAt }).from(workProducts)
          .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, id)));
        if (content) {
          const ctx = await memoryContext(tx, receipt.workProductId);
          const shareableSources = ctx ? Object.keys(await accountCitations(tx, ctx, sourceRefs, sourceLinks)) : [];
          content = { ...content, account: await currentAccount(tx, companyId, receipt.workProductId, receipt.teamId),
            acceptsAccount: !ctx?.type.workMemoryPolicy || ctx.type.workMemoryPolicy.mode === "all",
            readings: ctx ? await terminalReadings(tx, ctx) : [], shareableSources,
            outcome: receipt.terminalOutcome, stagesAtClosure: receipt.stages, sourceRefs };
        }
        break;
      case "observation":
        [content] = await tx.select({ id: workProductEvidence.id, policyId: workProductEvidence.policyId, revisionId: workProductEvidence.revisionId,
          reporter: workProductEvidence.reporter, actorId: workProductEvidence.actorId, recordedAt: workProductEvidence.recordedAt,
          observedAt: workProductEvidence.observedAt, publicationTimePrecision: sql<string | null>`${workProductEvidence.sourceRecord}->>'publicationTimePrecision'`,
          sourceDocumentRevisionId: workProductEvidence.sourceDocumentRevisionId })
          .from(workProductEvidence).where(and(eq(workProductEvidence.companyId, companyId),
            eq(workProductEvidence.workProductId, receipt.workProductId), eq(workProductEvidence.id, id)));
        break;
      case "activity":
        [content] = await tx.select().from(workProductActivity).where(and(eq(workProductActivity.companyId, companyId),
          eq(workProductActivity.workProductId, receipt.workProductId), eq(workProductActivity.id, id)));
        break;
      case "failure":
        content = await readFailureSequence(tx, companyId, id);
        break;
      case "task":
        [content] = await tx.select({ id: tasks.id, title: tasks.title, description: tasks.description, createdAt: tasks.createdAt, stageId: tasks.workProductStageId, assigneeKind: tasks.assigneeKind,
          assigneeId: tasks.assigneeId, status: tasks.status, resolution: tasks.resolution }).from(tasks)
          .where(and(eq(tasks.companyId, companyId), eq(tasks.id, id)));
        break;
      case "interaction":
        [content] = await tx.select({ id: taskInteractions.id, title: taskInteractions.title, kind: taskInteractions.kind, status: taskInteractions.status,
          payload: taskInteractions.payload, result: taskInteractions.result, requestedByAgentId: taskInteractions.requestedByAgentId,
          resolvedByKind: taskInteractions.resolvedByKind, resolvedById: taskInteractions.resolvedById, resolvedAt: taskInteractions.resolvedAt }).from(taskInteractions)
          .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.id, id)));
        break;
      case "decision":
        [content] = await tx.select().from(taskActivity).where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.id, id)));
        break;
      case "comment":
        [content] = await tx.select().from(taskComments).where(and(eq(taskComments.companyId, companyId), eq(taskComments.id, id)));
        break;
      case "annotation": {
        const [row] = await tx.select({ annotation: documentAnnotations, review: {
          interactionId: documentReviewSubmissions.interactionId, originalRevisionId: documentReviewSubmissions.originalRevisionId,
          reviewerRevisionId: documentReviewSubmissions.reviewerRevisionId, outcome: documentReviewSubmissions.outcome,
          actorId: documentReviewSubmissions.actorId,
        } }).from(documentAnnotations)
          .innerJoin(documentReviewSubmissions, eq(documentReviewSubmissions.id, documentAnnotations.reviewSubmissionId))
          .where(and(eq(documentAnnotations.companyId, companyId), eq(documentAnnotations.id, id)));
        if (!row) throw missing();
        const comments = await tx.select().from(documentAnnotationComments)
          .where(and(eq(documentAnnotationComments.companyId, companyId), eq(documentAnnotationComments.annotationId, id)))
          .orderBy(documentAnnotationComments.createdAt, documentAnnotationComments.id);
        content = { ...row.annotation, review: row.review, comments };
        break;
      }
      case "revision":
        [content] = await tx.select().from(documentRevisions).where(and(eq(documentRevisions.companyId, companyId), eq(documentRevisions.id, id)));
        break;
      case "skill_version": {
        const [version] = await tx.select().from(skillVersions).where(and(eq(skillVersions.companyId, companyId), eq(skillVersions.id, id)));
        if (!version) throw missing();
        const files = await tx.select({ path: skillFiles.path, body: skillFiles.body }).from(skillFiles)
          .where(and(eq(skillFiles.companyId, companyId), eq(skillFiles.versionId, id))).orderBy(skillFiles.path);
        content = { ...version, files };
        break;
      }
    }
    if (!content) throw missing();
    return { sourceRef, content };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
