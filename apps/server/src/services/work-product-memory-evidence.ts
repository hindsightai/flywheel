import { leadMayRecordPublication } from "./owner-publication-report";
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
  workProductActivity,
  workProductEvidence,
  finalStagePolicies,
  evidenceTypeVersions,
  workProductCommissions,
  runs,
  requestThreads,
  requestThreadSources,
  requestThreadAttempts,
  requestReviewObligations,
  type Executor,
  type workProductMemoryCases,
} from "@hindsight-os/db";
import { ApprovePayload, EvidencePublicLink, memoryObservationRequirements, WORK_PRODUCT_DELIVERABLE_KEY, type EvidenceDefinition, type WorkMemoryPolicy } from "@hindsight-os/shared";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { workOutcomeSql } from "../repos/work-outcomes";
import { currentCompletionEvidence } from "../repos/completion-evidence";
import { isTerminal } from "../repos/work-products";
import { functionIdOfTask } from "../repos/function-of-task";
import { mailRecipient } from "../repos/mail-recipient";
import { graphOf } from "./stage-graph";

export type MemoryRow = typeof workProductMemoryCases.$inferSelect;
export const disabledPolicy: WorkMemoryPolicy = { mode: "disabled", terminals: [] };

export async function memoryContext(tx: Executor, workId: string) {
  const [ctx] = await tx
    .select({ work: workProducts, type: deliverableTypes, team: teams, lead: businessFunctions.leadAgentId, outcome: workOutcomeSql() })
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

export async function publicAuthoringTask(tx: Executor, ctx: Context, taskId: string | null, runId: string | null) {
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

export async function currentDocument(tx: Executor, ctx: Context, key: string) {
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

function observationUrl(link: EvidenceDefinition["publicLink"], target: Record<string, unknown>) {
  if (!EvidencePublicLink.safeParse(link).success || !link) return null;
  const identity = target[link.identityField];
  if (typeof identity !== "string" && typeof identity !== "number") return null;
  const url = new URL(link.origin);
  url.pathname = link.path;
  url.searchParams.set(link.queryParameter, String(identity));
  return url.href;
}

export async function disposition(tx: Executor, ctx: Context) {
  const { work, type } = ctx;
  const policy = type.workMemoryPolicy ?? disabledPolicy;
  if (policy.mode === "disabled" && (type.workMemoryPolicy || !work.finalPolicyId || !(work.sentOutAt || work.closedAt))) return null;
  if (work.stopReason && work.closedAt)
    return policy.captureStopped
      ? { outcome: "stopped", verified: true, url: null, receiptRefs: [receiptRef("closure", work.id, work.closedAt)] }
      : null;
  if (work.sentOutAt || work.closedAt) {
    const terminal = policy.terminals.find((t) => t.stageId === work.stageId);
    const requirements = memoryObservationRequirements(terminal?.evidence);
    // New transitions capture the exact observation that authorized delivery. Read that immutable
    // decision even if a lead later changes the stage, source configuration or current target.
    if (work.finalPolicyId) {
      const [decision] = await tx
        .select({ observation: workProductEvidence, definition: evidenceTypeVersions.definition })
        .from(workProductActivity)
        .innerJoin(workProductEvidence, eq(workProductEvidence.id, workProductActivity.observationId))
        .innerJoin(finalStagePolicies, eq(finalStagePolicies.id, workProductEvidence.policyId))
        .innerJoin(evidenceTypeVersions, eq(evidenceTypeVersions.id, finalStagePolicies.evidenceVersionId))
        .where(
          and(
            eq(workProductActivity.workProductId, work.id),
            eq(workProductActivity.companyId, work.companyId),
            eq(workProductActivity.kind, work.sentOutAt ? "sent_out" : "closed"),
            eq(workProductEvidence.workProductId, work.id),
            eq(workProductEvidence.policyId, work.finalPolicyId),
          ),
        )
        .orderBy(desc(workProductActivity.createdAt))
        .limit(1);
      const refs = [receiptRef("closure", work.id, (work.sentOutAt ?? work.closedAt)!)];
      // Imported observations attest the historical outcome without changing its original terminal event.
      const imported = decision && ctx.outcome.status !== "published" ? null : await currentCompletionEvidence(tx, work.companyId, work);
      const proof = imported?.accepted && imported.observation &&
        (ctx.outcome.status === "published" || imported.observation.reporter === "legacy_agent_observation")
        ? { definition: imported.definition, observation: imported.observation } : decision;
      const verified = !!proof && (terminal?.outcome !== "published" || ctx.outcome.status === "published") &&
        (!requirements?.receiptKind || (proof.definition.receipt?.kind === requirements.receiptKind &&
          proof.definition.reporter === "person" && !!proof.observation.sourceDocumentRevisionId &&
          (proof.observation.reporter === "person" || (proof.observation.reporter === "team_lead" &&
            leadMayRecordPublication(proof.definition) && proof.observation.sourceRecord?.kind === "owner_publication_report")))) &&
        (!requirements?.browserOrigin || proof.definition.browserOrigin === requirements.browserOrigin) &&
        (!requirements?.approvedRevision || (!!work.sentOutAt && !!work.approvedRevisionId && proof.observation.revisionId === work.approvedRevisionId)) &&
        Object.entries(requirements?.acceptedValues ?? {}).every(([k,v]) => proof.observation.values[k] === v);
      let url: string | null = null;
      if (verified && proof) {
        url = observationUrl(proof.definition.publicLink, proof.observation.target);
        refs.push(receiptRef("observation", proof.observation.id, proof.observation.observedAt));
        if (proof.observation.sourceDocumentRevisionId)
          refs.push(receiptRef("document_revision", proof.observation.sourceDocumentRevisionId, proof.observation.observedAt));
      }
      // Only declared acceptance criteria describe the result. Identity and account fields can contain private values.
      const description = verified && proof && await publicAuthoringTask(tx, ctx, proof.observation.taskId, proof.observation.runId)
        ? Object.entries(proof.definition.acceptedValues).filter(([key, value]) =>
            !proof.definition.identityFields.includes(key) && !Object.hasOwn(proof.definition.boundValues ?? {}, key) &&
            (typeof value !== "string" || /^[a-z0-9 _-]{1,60}$/i.test(value)))
          .map(([key,value]) => key + " = " + String(value)).join(", ") : "";
      return { description, outcome: terminal?.outcome ?? ctx.outcome.status, verified, url, receiptRefs: refs };
    }
    if (!terminal) return null;
    const graph = await graphOf(tx, type);
    const stage = graph?.stages.find((s) => s.id === terminal.stageId);
    if (!graph || !stage || !isTerminal(graph, stage)) return null;
    const receiptRefs: ReceiptRef[] = [receiptRef("closure", work.id, (work.sentOutAt ?? work.closedAt)!)];
    let verified = terminal.evidence === "approved_summary" && !type.isDeliverable;
    if (terminal.evidence === "bank_confirmation") {
      const proof = await confirmedPayment(tx, ctx);
      verified = !!work.closedAt && !!proof;
      if (proof) receiptRefs.push(proof);
    } else if (requirements) {
      // No final-stage decision is pinned. A sent timestamp alone cannot establish publication.
      return { outcome: terminal.outcome, verified: false, url: null, receiptRefs };
    } else if (type.isDeliverable && work.sentOutAt && terminal.outcome === "completed") {
      const artifact = await currentDocument(tx, ctx, WORK_PRODUCT_DELIVERABLE_KEY);
      verified = !!artifact && artifact.rev.id === work.approvedRevisionId;
      if (verified && artifact) receiptRefs.push(receiptRef("document_revision", artifact.rev.id, artifact.rev.createdAt));
    } else if (type.isDeliverable && ctx.outcome.status === "published") {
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
    return { outcome: terminal.outcome, verified, url: null, receiptRefs };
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
