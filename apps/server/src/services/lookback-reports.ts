import { feedbackCitation } from "./feedback-decisions";
import { createPersonNotes } from "./person-notes";
import { and, eq, inArray, lte } from "drizzle-orm";
import {
  businessFunctions,
  documentRevisions,
  tasks,
  workProductLookbacks,
  type Database,
  type Executor,
} from "@hindsight-os/db";
import { DOCUMENT_MAX_CHARS, Id, type CompleteLookbackInput, type ReflectOnLookbacksInput } from "@hindsight-os/shared";
import type { AgentPrincipal } from "../auth/current-actor";
import { ConflictError, ForbiddenError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findCompanyById, lockCompany } from "../repos/companies";
import { leadOfFunction } from "../repos/function-of-task";
import type { createDocumentService } from "./documents";
import type { TaskService } from "./tasks";
import type { TeamBanks } from "./team-banks";
import { lookbackEvidence } from "./work-product-lookbacks";

type Receipt = typeof workProductLookbacks.$inferSelect;
type Reviewer = AgentPrincipal & { runId: string };
const receipts = workProductLookbacks;
const receiptKey = (r: Receipt) => and(eq(receipts.workProductId, r.workProductId), eq(receipts.companyId, r.companyId));
const distinct = (values: string[]) => [...new Set(values)].sort();

function tags(receipt: Receipt, stageIds: string[]) {
  return [
    "kind:lookback",
    `team:${receipt.teamId}`,
    `business_function:${receipt.businessFunctionId}`,
    ...distinct(stageIds).map((id) => `stage:${id}`),
  ];
}

function validateStages(receipt: Receipt, stageIds: string[]) {
  const stages = new Set(receipt.stages.map((stage) => stage.id));
  if (stageIds.some((id) => !stages.has(id))) throw new ValidationError("Choose a pipeline stage listed in this review.");
}

export async function assignedLookback(tx: Executor, principal: Reviewer) {
  const denied = () => new ForbiddenError("Only the function lead assigned to this review can act on it.");
  if (!principal.taskId) throw denied();
  const [row] = await tx
    .select({ receipt: receipts, task: tasks, teamId: businessFunctions.teamId })
    .from(receipts)
    .innerJoin(tasks, eq(tasks.id, receipts.leadTaskId))
    .innerJoin(businessFunctions, eq(businessFunctions.id, receipts.businessFunctionId))
    .where(
      and(eq(receipts.companyId, principal.companyId), eq(tasks.companyId, principal.companyId), eq(tasks.id, principal.taskId)),
    );
  if (
    !row ||
    row.receipt.retiredReason ||
    row.task.assigneeKind !== "agent" ||
    row.task.assigneeId !== principal.agentId ||
    row.teamId !== row.receipt.teamId ||
    row.task.status === "cancelled" ||
    (await leadOfFunction(tx, principal.companyId, row.receipt.businessFunctionId)) !== principal.agentId
  )
    throw denied();
  return row.receipt;
}

export function createLookbackReports(deps: {
  db: Database;
  documents: Pick<ReturnType<typeof createDocumentService>, "upsertWithin">;
  teamBanks: Pick<TeamBanks, "existing" | "ofTeamId">;
  tasks: Pick<TaskService, "doneWithin">;
  log: Logger;
}) {
  async function complete(principal: Reviewer, input: CompleteLookbackInput) {
    // Gather evidence before taking the organization lock. Recheck assignment and disposition inside the write transaction.
    const initial = await assignedLookback(deps.db, principal);
    if (initial.disposition) return { disposition: initial.disposition, revisionId: initial.reportRevisionId };
    const evidence = input.disposition === "finding" ? await lookbackEvidence(deps.db, initial) : null;
    return deps.db.transaction(async (tx) => {
      await lockCompany(tx, principal.companyId);
      const receipt = await assignedLookback(tx, principal);
      if (receipt.disposition) return { disposition: receipt.disposition, revisionId: receipt.reportRevisionId };
      const findings: Receipt["findings"] = [];
      let revisionId: string | null = null;
      if (input.disposition === "finding" && evidence) {
        const allowed = new Set(evidence.sourceRefs);
        const citedDecisions = distinct(input.findings.flatMap(f=>f.sourceRefs).filter(ref=>ref.startsWith("feedback_decision:")));
        const notes=createPersonNotes({db:deps.db});
        for(const ref of citedDecisions){
          const link=await feedbackCitation(tx,notes,receipt,ref);
          if(link){allowed.add(ref);evidence.sourceLinks[ref]=link;}
        }
        const sections = input.findings.map((finding, index) => {
          validateStages(receipt, finding.stageIds);
          if (finding.sourceRefs.some((ref) => !allowed.has(ref)))
            throw new ValidationError("Cite evidence listed in this work-product review.");
          const stageIds = distinct(finding.stageIds);
          const sourceRefs = distinct(finding.sourceRefs);
          const sourceLinks = sourceRefs.map((ref) => evidence.sourceLinks[ref]!);
          findings.push({ stageIds, sourceRefs, sourceLinks });
          return [
            `## Finding ${index + 1}`,
            finding.report,
            `Stages: ${stageIds.map((id) => receipt.stages.find((s) => s.id === id)!.name).join(", ") || "Function-wide"}`,
            `Sources: ${sourceRefs.map((ref, i) => `[${ref}](${sourceLinks[i]})`).join(", ")}`,
          ].join("\n\n");
        });
        const body = [
          `[Work product](/api/v1/companies/${receipt.companyId}/work-products/${receipt.workProductId}) · ${receipt.terminalOutcome} · ${receipt.closedAt.toISOString()}`,
          ...sections,
        ].join("\n\n");
        if (body.length > DOCUMENT_MAX_CHARS) throw new ValidationError("Shorten this report or cite fewer sources.");
        const { row: doc } = await deps.documents.upsertWithin(
          tx,
          receipt.companyId,
          {
            ownerKind: "task",
            ownerId: receipt.leadTaskId!,
            key: "lookback",
            title: "Work-product lookback",
            body,
          },
          { kind: "agent", id: principal.agentId, runId: principal.runId },
          { taskId: receipt.leadTaskId },
        );
        if (!doc.currentRevisionId) throw new Error("Lookback revision was not saved");
        revisionId = doc.currentRevisionId;
      }
      await tx
        .update(receipts)
        .set({
          disposition: input.disposition,
          reportRevisionId: revisionId,
          findings,
          retentionStatus: revisionId ? "pending" : "none",
          nextDeliveryAt: new Date(),
        })
        .where(receiptKey(receipt));
      const closed = await deps.tasks.doneWithin(
        tx,
        receipt.companyId,
        receipt.leadTaskId!,
        revisionId ? "Lookback findings saved." : "Reviewed, no finding.",
        { kind: "agent", id: principal.agentId },
      );
      if (!closed) throw new ConflictError("The review task has already closed.");
      return { disposition: input.disposition, revisionId };
    });
  }

  async function reflect(principal: Reviewer, input: ReflectOnLookbacksInput) {
    const receipt = await assignedLookback(deps.db, principal);
    if (receipt.disposition) throw new ConflictError("This review is already complete.");
    validateStages(receipt, input.stageIds);
    const company = await findCompanyById(deps.db, receipt.companyId);
    const target = company && (await deps.teamBanks.existing(company, receipt.teamId));
    if (!target) return { answer: "No earlier lookbacks were found in this scope.", references: [] };
    const result = await target.hindsight.reflect({
      bankId: target.bankId,
      question: input.question,
      tags: tags(receipt, input.stageIds),
    });
    const ids = distinct(
      result.sources.flatMap((source) => {
        if (!source.documentId.startsWith("lookback:")) return [];
        const id = Id.safeParse(source.documentId.slice("lookback:".length));
        return id.success ? [id.data] : [];
      }),
    );
    const originals = await deps.db
      .select({
        productId: receipts.workProductId,
        documentId: documentRevisions.documentId,
        number: documentRevisions.revisionNumber,
      })
      .from(receipts)
      .innerJoin(documentRevisions, eq(documentRevisions.id, receipts.reportRevisionId))
      .where(
        and(
          eq(receipts.companyId, receipt.companyId),
          eq(receipts.teamId, receipt.teamId),
          eq(receipts.businessFunctionId, receipt.businessFunctionId),
          inArray(receipts.workProductId, ids),
        ),
      );
    const bySource = new Map(originals.map((row) => [`lookback:${row.productId}`, row]));
    const references = result.sources.map((source) => {
      const original = bySource.get(source.documentId);
      if (!original) return source;
      return {
        ...source,
        localDocumentId: original.documentId,
        reportUrl: `/api/v1/companies/${receipt.companyId}/documents/${original.documentId}/revisions/${original.number}`,
      };
    });
    return { answer: result.text, references };
  }

  // nextDeliveryAt is both the retry time and, while an attempt is in flight, its lease expiry.
  // Reclaiming requires the old expiry to have passed, so each new lease has a strictly later value.
  const deliveryLeaseMs = 3 * 60_000;
  const shutdown = new AbortController();
  let background: Promise<void> | undefined;

  async function deliverPending(start = new Date(), signal?: AbortSignal) {
    let delivered = 0;
    const started = performance.now();
    const clock = () => new Date(start.getTime() + Math.floor(performance.now() - started));
    for (let attempt = 0; attempt < 5 && !signal?.aborted; attempt++) {
      const now = clock();
      const leaseUntil = new Date(now.getTime() + deliveryLeaseMs);
      const receipt = await deps.db.transaction(async (tx) => {
        const [candidate] = await tx
          .select()
          .from(receipts)
          .where(and(eq(receipts.retentionStatus, "pending"), lte(receipts.nextDeliveryAt, now)))
          .orderBy(receipts.nextDeliveryAt, receipts.workProductId)
          .limit(1)
          .for("update", { skipLocked: true });
        if (candidate) await tx.update(receipts).set({ nextDeliveryAt: leaseUntil }).where(receiptKey(candidate));
        return candidate;
      });
      if (!receipt) break;
      const revisionId = receipt.reportRevisionId;
      if (!revisionId) throw new Error("Pending lookback has no committed revision");
      const claim = and(
        receiptKey(receipt),
        eq(receipts.reportRevisionId, revisionId),
        eq(receipts.retentionStatus, "pending"),
        eq(receipts.nextDeliveryAt, leaseUntil),
      );
      try {
        const [revision] = await deps.db
          .select()
          .from(documentRevisions)
          .where(and(eq(documentRevisions.id, revisionId), eq(documentRevisions.companyId, receipt.companyId)));
        const company = await findCompanyById(deps.db, receipt.companyId);
        if (!company || !revision) throw new Error("Pending lookback is missing its organization or report");
        const target = await deps.teamBanks.ofTeamId(company, receipt.teamId);
        if (!target) throw new Error("Team no longer exists");
        signal?.throwIfAborted();
        await target.hindsight.retainDocument(
          {
            bankId: target.bankId,
            documentId: `lookback:${receipt.workProductId}`,
            content: revision.body,
            timestamp: receipt.closedAt.toISOString(),
            tags: tags(
              receipt,
              receipt.findings.flatMap((f) => f.stageIds),
            ),
            metadata: {
              work_product_id: receipt.workProductId,
              terminal_outcome: receipt.terminalOutcome,
              closed_at: receipt.closedAt.toISOString(),
              local_report_revision: revision.id,
              source_refs: JSON.stringify(distinct(receipt.findings.flatMap((f) => f.sourceRefs))),
              source_links: JSON.stringify(distinct(receipt.findings.flatMap((f) => f.sourceLinks ?? []))),
              report_url: `/api/v1/companies/${receipt.companyId}/documents/${revision.documentId}/revisions/${revision.revisionNumber}`,
            },
          },
          signal,
        );
      } catch (error) {
        const message = "Team memory delivery failed. The saved report will be retried.";
        const retried = await deps.db
          .update(receipts)
          .set({
            nextDeliveryAt: new Date(clock().getTime() + 60_000),
            lastDeliveryError: message,
          })
          .where(claim)
          .returning({ id: receipts.workProductId });
        if (retried.length)
          deps.log.warn(message, { companyId: receipt.companyId, workProductId: receipt.workProductId, error: String(error) });
        continue;
      }
      const acknowledged = await deps.db
        .update(receipts)
        .set({
          retentionStatus: "delivered",
          retainedRevisionId: revisionId,
          lastDeliveryError: null,
        })
        .where(claim)
        .returning({ id: receipts.workProductId });
      delivered += acknowledged.length;
    }
    return delivered;
  }

  function startDelivery(now: Date) {
    if (background || shutdown.signal.aborted) return;
    background = deliverPending(now, shutdown.signal)
      .then(() => undefined)
      .catch((error) => deps.log.error("Lookback retention worker failed", { error: String(error) }))
      .finally(() => {
        background = undefined;
      });
  }

  async function stopDelivery() {
    shutdown.abort();
    await background;
  }

  return { complete, reflect, deliverPending, startDelivery, stopDelivery, idleDelivery: async () => { await background; } };
}
