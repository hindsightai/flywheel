import { createHash } from "node:crypto";
import {
  businessFunctions,
  deliverableTypes,
  documentRevisions,
  documents,
  taskInteractions,
  tasks,
  teams,
  workProducts,
  workProductCommissions,
  youtubePublications,
  runs,
  requestThreads,
  requestThreadSources,
  requestThreadAttempts,
  requestReviewObligations,
  type Executor,
  type workProductMemoryCases,
} from "@hindsight-os/db";
import { ApprovePayload, WORK_PRODUCT_DELIVERABLE_KEY, type WorkMemoryPolicy } from "@hindsight-os/shared";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { isTerminal } from "../repos/work-products";
import { functionIdOfTask } from "../repos/function-of-task";
import { mailRecipient } from "../repos/mail-recipient";
import { graphOf } from "./stage-graph";

export type MemoryRow = typeof workProductMemoryCases.$inferSelect;
export const disabledPolicy: WorkMemoryPolicy = { mode: "disabled", terminals: [] };

export async function memoryContext(tx: Executor, workId: string) {
  const [ctx] = await tx
    .select({ work: workProducts, type: deliverableTypes, team: teams, lead: businessFunctions.leadAgentId })
    .from(workProducts)
    .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
    .innerJoin(businessFunctions, eq(businessFunctions.id, workProducts.businessFunctionId))
    .innerJoin(teams, eq(teams.id, businessFunctions.teamId))
    .where(eq(workProducts.id, workId));
  return ctx;
}
type ReceiptRef = MemoryRow["receiptRefs"][number];
function receiptRef(kind: ReceiptRef["kind"], id: string, date: Date): ReceiptRef {
  return { kind, id, at: date.toISOString() };
}

type Context = NonNullable<Awaited<ReturnType<typeof memoryContext>>>;

export function premiseFingerprint(ctx: Context) {
  return createHash("sha256")
    .update(JSON.stringify([ctx.work.title, ctx.work.fields]))
    .digest("hex");
}

async function publicAuthoringTask(tx: Executor, ctx: Context, taskId: string | null, runId: string | null) {
  const companyId = ctx.work.companyId;
  const taskIds = new Set(taskId ? [taskId] : []);
  if (runId) {
    const [run] = await tx
      .select({ taskId: runs.taskId })
      .from(runs)
      .where(and(eq(runs.id, runId), eq(runs.companyId, companyId)));
    if (!run) return false;
    if (run.taskId) taskIds.add(run.taskId);
  }
  if (!taskIds.size) return true;
  const open = await tx
    .select({ id: tasks.id, workId: tasks.workProductId })
    .from(tasks)
    .where(
      and(
        eq(tasks.companyId, companyId),
        inArray(tasks.id, [...taskIds]),
        isNull(tasks.conversationAgentId),
        isNull(mailRecipient),
      ),
    );
  if (open.length !== taskIds.size) return false;
  for (const task of open) {
    if (
      task.workId ? task.workId !== ctx.work.id : (await functionIdOfTask(tx, companyId, task.id)) !== ctx.work.businessFunctionId
    )
      return false;
  }
  return true;
}

async function currentDocument(tx: Executor, ctx: Context, key: string) {
  const [row] = await tx
    .select({ doc: documents, rev: documentRevisions })
    .from(documents)
    .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
    .where(
      and(
        eq(documents.companyId, ctx.work.companyId),
        eq(documents.ownerKind, "work_product"),
        eq(documents.ownerId, ctx.work.id),
        eq(documents.key, key),
      ),
    );
  return row && !row.doc.sourceTrust && (await publicAuthoringTask(tx, ctx, row.rev.taskId, row.rev.runId)) ? row : undefined;
}

export async function accountSource(tx: Executor, ctx: Context, id: string) {
  const [source] = await tx
    .select({ doc: documents, rev: documentRevisions })
    .from(documentRevisions)
    .innerJoin(
      documents,
      and(eq(documents.id, documentRevisions.documentId), eq(documents.currentRevisionId, documentRevisions.id)),
    )
    .where(
      and(
        eq(documentRevisions.id, id),
        eq(documents.companyId, ctx.work.companyId),
        eq(documents.ownerKind, "work_product"),
        eq(documents.ownerId, ctx.work.id),
        or(eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY), eq(documents.key, "team-case-summary")),
      ),
    );
  if (!source || source.doc.sourceTrust || !source.rev.authorId || !["agent", "user"].includes(source.rev.authorKind ?? ""))
    return undefined;
  return (await publicAuthoringTask(tx, ctx, source.rev.taskId, source.rev.runId)) ? source : undefined;
}

/** Exact document/decision identity is necessary on a commissioning task that can create several products. */
export async function commissioning(tx: Executor, ctx: Context, key: string) {
  const whereTask = eq(tasks.workProductId, ctx.work.id);
  const [commission] = ctx.work.createdByTaskId
    ? await tx
        .select({ approvalId: workProductCommissions.approvalId })
        .from(workProductCommissions)
        .where(eq(workProductCommissions.workProductId, ctx.work.id))
    : [];
  const rows = await tx
    .select({ request: taskInteractions, workId: tasks.workProductId })
    .from(taskInteractions)
    .innerJoin(tasks, eq(tasks.id, taskInteractions.taskId))
    .where(
      and(
        eq(taskInteractions.companyId, ctx.work.companyId),
        eq(taskInteractions.kind, "approve"),
        eq(taskInteractions.resolvedByKind, "user"),
        isNull(tasks.conversationAgentId),
        isNull(mailRecipient),
        sql`not exists (select 1 from ${requestThreads}
        where ${requestThreads.companyId} = ${ctx.work.companyId} and (
          ${requestThreads.recipientUserId} is not null or
          (${requestThreads.teamId} is not null and ${requestThreads.teamId} <> ${ctx.team.id}) or
          ${requestThreads.readCapability} <> 'company:read') and (
          exists (select 1 from ${requestThreadSources} where ${requestThreadSources.threadId} = ${requestThreads.id}
            and ${requestThreadSources.sourceKind} = 'interaction' and ${requestThreadSources.sourceId} = ${taskInteractions.id}::text)
          or exists (select 1 from ${requestThreadAttempts} where ${requestThreadAttempts.threadId} = ${requestThreads.id}
            and ${requestThreadAttempts.sourceKind} = 'interaction' and ${requestThreadAttempts.sourceId} = ${taskInteractions.id}::text)
          or exists (select 1 from ${requestReviewObligations} where ${requestReviewObligations.threadId} = ${requestThreads.id}
            and ${requestReviewObligations.interactionId} = ${taskInteractions.id})))`,
        ctx.work.createdByTaskId ? or(whereTask, eq(tasks.id, ctx.work.createdByTaskId)) : whereTask,
      ),
    )
    .orderBy(desc(taskInteractions.resolvedAt));
  for (const { request, workId } of rows) {
    const payload = ApprovePayload.safeParse(request.payload).data;
    if (!payload || (payload.decisionKey !== key && payload.checkpoint !== key)) continue;
    if (workId !== ctx.work.id && commission?.approvalId !== request.id) continue;
    return request;
  }
  return undefined;
}

async function confirmedPayment(tx: Executor, ctx: Context) {
  // A person's reconciliation against a bank record is distinct from the collector's invoice and editable paid-on field.
  const receipt = await currentDocument(tx, ctx, "bank-confirmation");
  if (!receipt || receipt.rev.authorKind !== "user") return null;
  try {
    const r = JSON.parse(receipt.rev.body);
    return r?.kind === "bank_settlement" &&
      r.workProductId === ctx.work.id &&
      r.status === "settled" &&
      typeof r.bankTransactionId === "string" &&
      !!r.bankTransactionId.trim() &&
      typeof r.settledOn === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(r.settledOn) &&
      r.settledOn === ctx.work.fields["paid-on"]
      ? receiptRef("document_revision", receipt.rev.id, receipt.rev.createdAt)
      : null;
  } catch {
    return null;
  }
}

export async function disposition(tx: Executor, ctx: Context) {
  const { work, type } = ctx;
  const policy = type.workMemoryPolicy ?? disabledPolicy;
  if (policy.mode === "disabled") return null;
  if (work.stopReason && work.closedAt)
    return policy.captureStopped
      ? { outcome: "stopped", verified: true, url: null, receiptRefs: [receiptRef("closure", work.id, work.closedAt)] }
      : null;
  if (work.sentOutAt || work.closedAt) {
    const terminal = policy.terminals.find((t) => t.stageId === work.stageId);
    if (!terminal) return null;
    const graph = await graphOf(tx, type);
    const stage = graph?.stages.find((s) => s.id === terminal.stageId);
    if (!graph || !stage || !isTerminal(graph, stage)) return null;
    const receiptRefs: ReceiptRef[] = [receiptRef("closure", work.id, (work.sentOutAt ?? work.closedAt)!)];
    let verified = terminal.evidence === "approved_summary" && !type.isDeliverable;
    let url: string | null = null;
    if (terminal.evidence === "public_youtube") {
      const [release] = await tx.select().from(youtubePublications).where(eq(youtubePublications.workProductId, work.id));
      verified =
        !!work.sentOutAt &&
        !!release &&
        release.visibility === "public" &&
        release.revisionId === work.approvedRevisionId &&
        (await currentDocument(tx, ctx, WORK_PRODUCT_DELIVERABLE_KEY))?.rev.id === release.revisionId;
      if (verified && release) {
        receiptRefs.push(receiptRef("release", work.id, release.observedAt));
        url = "https://www.youtube.com/watch?v=" + encodeURIComponent(release.videoId);
      }
    } else if (terminal.evidence === "bank_confirmation") {
      const proof = await confirmedPayment(tx, ctx);
      verified = !!work.closedAt && !!proof;
      if (proof) receiptRefs.push(proof);
    } else if (type.isDeliverable && work.sentOutAt && terminal.outcome === "completed") {
      const artifact = await currentDocument(tx, ctx, WORK_PRODUCT_DELIVERABLE_KEY);
      verified = !!artifact && artifact.rev.id === work.approvedRevisionId;
      if (verified && artifact) receiptRefs.push(receiptRef("document_revision", artifact.rev.id, artifact.rev.createdAt));
    } else if (type.isDeliverable && work.sentOutAt) {
      // A non-video publisher records a dated, person-verified release against the exact artifact.
      const receipt = await currentDocument(tx, ctx, "publication-receipt");
      if (receipt?.rev.authorKind === "user") {
        try {
          const r = JSON.parse(receipt.rev.body);
          verified =
            r?.kind === "publication" &&
            r.workProductId === work.id &&
            !!work.approvedRevisionId &&
            r.revisionId === work.approvedRevisionId &&
            typeof r.publishedAt === "string" &&
            Date.parse(r.publishedAt) <= Date.now();
          if (verified) receiptRefs.push(receiptRef("document_revision", receipt.rev.id, receipt.rev.createdAt));
        } catch {
          verified = false;
        }
      }
    }
    return { outcome: terminal.outcome, verified, url, receiptRefs };
  }
  if (!policy.commitmentDecisionKey) return null;
  const request = await commissioning(tx, ctx, policy.commitmentDecisionKey);
  if (!request?.resolvedAt) return null;
  const receiptRefs = [receiptRef("approval", request.id, request.resolvedAt)];
  if (request.status === "accepted")
    return { outcome: "committed", verified: true, url: null, approvalId: request.id, receiptRefs };
  if (request?.status === "rejected" && policy.captureStopped)
    return { outcome: "stopped", verified: true, url: null, approvalId: request.id, receiptRefs };
  return null;
}
