import { authorizeMutation } from "../auth/run-authority";
import { memoryContext } from "./work-product-memory-evidence";
import { currentAccount, safeAccountText, accountCitations } from "./terminal-work-account";
import { isVerifiedLegacyLookback } from "./legacy-lookback-identity";
import { requireWorkMemoryBank } from "./work-product-memory-bank";
import { isWorkMemoryCurrent, refreshWorkMemoryWithin } from "./work-product-memory";
import { feedbackCitation } from "./feedback-decisions";
import { createPersonNotes } from "./person-notes";
import { getViewSelectedFields, and, eq, inArray } from "drizzle-orm";
import {
  businessFunctions,
  allWorkProductLookbacks,
  legacyLookbackDocuments,
  documentRevisions,
  tasks,
  workProducts,
  deliverableTypes,
  workProductLookbacks,
  workProductMemoryCases as cases,
  type Database,
  type Executor,
} from "@hindsightai/db";
import { DOCUMENT_MAX_CHARS, Id, type CompleteLookbackInput, type ReflectOnLookbacksInput } from "@hindsightai/shared";
import type { AgentPrincipal } from "../auth/current-actor";
import { ConflictError, ForbiddenError, ValidationError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { leadOfFunction } from "../repos/function-of-task";
import type { createDocumentService } from "./documents";
import type { TaskService } from "./tasks";
import type { TeamBanks } from "./team-banks";
import { lookbackEvidence } from "./work-product-lookbacks";

type Receipt = typeof workProductLookbacks.$inferSelect;
type Reviewer = AgentPrincipal & { runId: string };
const receipts = workProductLookbacks;
const receiptKey = (r: Receipt) => and(eq(receipts.companyId, r.companyId), eq(receipts.workProductId, r.workProductId), eq(receipts.generation, r.generation));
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
    .where(and(eq(receipts.companyId, principal.companyId), eq(tasks.companyId, principal.companyId), eq(tasks.id, principal.taskId)));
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
}) {
  async function complete(principal: Reviewer, input: CompleteLookbackInput) {
    // Gather evidence before taking the organization lock. Recheck assignment and disposition inside the write transaction.
    const initial = await assignedLookback(deps.db, principal);
    if (initial.disposition) return { disposition: initial.disposition, revisionId: initial.reportRevisionId };
    const evidence = input.disposition === "finding" ? await lookbackEvidence(deps.db, initial) : null;
    return deps.db.transaction(async (tx) => {
      await authorizeMutation(tx, principal, { companyId: principal.companyId, productIds: [initial.workProductId] });
      const receipt = await assignedLookback(tx, principal);
      if (receipt.disposition) return { disposition: receipt.disposition, revisionId: receipt.reportRevisionId };
      let accountRevisionId = receipt.accountRevisionId;
      if (input.account) {
        const current = await currentAccount(tx, receipt.companyId, receipt.workProductId, receipt.teamId);
        if (current.revision !== input.account.expectedRevision) throw new ConflictError("The account changed. Read its current revision.");
        const [type] = await tx.select({ policy: deliverableTypes.workMemoryPolicy }).from(workProducts)
          .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId)).where(eq(workProducts.id, receipt.workProductId));
        if (type?.policy && type.policy.mode !== "all") throw new ForbiddenError("This work type restricts descriptive memory.");
        const proof = await lookbackEvidence(tx, receipt);
        const ctx = await memoryContext(tx, receipt.workProductId);
        if (!ctx) throw new ConflictError("The work product changed.");
        const links = await accountCitations(tx, ctx, input.account.passages.flatMap(p => p.sourceRefs), proof.sourceLinks);
        if (!input.account.passages.every(p => safeAccountText(p.text) && p.sourceRefs.every(ref => Object.hasOwn(links, ref))))
          throw new ValidationError("Use shareable text and cite evidence from this work product.");
        const doc = await deps.documents.upsertWithin(tx, receipt.companyId, {
          ownerKind: "work_product", ownerId: receipt.workProductId, key: "terminal-work-account",
          title: "Finished work account", body: JSON.stringify(input.account)
        }, { kind: "agent", id: principal.agentId, runId: principal.runId }, { taskId: principal.taskId! });
        accountRevisionId = doc.row.currentRevisionId;
      }
      const findings: Receipt["findings"] = [];
      let revisionId: string | null = null;
      if (input.disposition === "finding" && evidence) {
        const allowed = new Set(evidence.sourceRefs);
        const citedDecisions = distinct(input.findings.flatMap((f) => f.sourceRefs).filter((ref) => ref.startsWith("feedback_decision:")));
        const notes = createPersonNotes({ db: deps.db });
        for (const ref of citedDecisions) {
          const link = await feedbackCitation(tx, notes, receipt, ref);
          if (link) {
            allowed.add(ref);
            evidence.sourceLinks[ref] = link;
          }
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
          accountRevisionId,
          disposition: input.disposition,
          reportRevisionId: revisionId,
          findings,
          retentionStatus: revisionId ? "pending" : "none",
          nextDeliveryAt: new Date(),
        })
        .where(receiptKey(receipt));
      await refreshWorkMemoryWithin(tx, receipt.workProductId);
      const closed = await deps.tasks.doneWithin(
        tx,
        receipt.companyId,
        receipt.leadTaskId!,
        revisionId ? "Lookback findings saved." : "Reviewed, no finding.",
        { kind: "agent", id: principal.agentId },
      );
      if (!closed) throw new ConflictError("The review task has already closed.");
      return { disposition: input.disposition, revisionId };
    }).catch(async error => {
      if (!(error instanceof ForbiddenError) || error.code !== "run_not_active") throw error;
      // A concurrent completion closes the task before the second writer can
      // acquire it. After rollback the loser has only the ordinary receipt read.
      const saved = await assignedLookback(deps.db, principal);
      if (!saved.disposition || saved.workProductId !== initial.workProductId || saved.generation !== initial.generation) throw error;
      return { disposition: saved.disposition, revisionId: saved.reportRevisionId };
    });
  }

  async function reflect(principal: Reviewer, input: ReflectOnLookbacksInput) {
    const receipt = await assignedLookback(deps.db, principal);
    if (receipt.disposition) throw new ConflictError("This review is already complete.");
    validateStages(receipt, input.stageIds);
    const company = await findCompanyById(deps.db, receipt.companyId);
    const target = company && (await deps.teamBanks.existing(company, receipt.teamId));
    if (!target) return { answer: "No earlier lookbacks were found in this scope.", references: [] };
    await requireWorkMemoryBank(deps.db, receipt.companyId, target);
    const result = await target.hindsight.reflect({
      bankId: target.bankId,
      question: input.question,
      tags: tags(receipt, input.stageIds),
    });
    const ids = distinct(
      result.sources.flatMap((source) => {
        const match = /^(?:work_product|lookback):(.+)$/.exec(source.documentId);
        if (!match) return [];
        const id = Id.safeParse(match[1]);
        return id.success ? [id.data] : [];
      }),
    );
    const unavailable = { answer: "No verified earlier lookbacks were found in this scope.", references: [] };
    if (!ids.length) return unavailable;
    const sources = await deps.db
      .select({ receipt: getViewSelectedFields(allWorkProductLookbacks), doc: documentRevisions.documentId, number: documentRevisions.revisionNumber, account: cases, legacyRevision: legacyLookbackDocuments.reportRevisionId })
      .from(allWorkProductLookbacks)
      .innerJoin(documentRevisions, eq(documentRevisions.id, allWorkProductLookbacks.reportRevisionId))
      .leftJoin(legacyLookbackDocuments, and(eq(legacyLookbackDocuments.companyId, allWorkProductLookbacks.companyId), eq(legacyLookbackDocuments.workProductId, allWorkProductLookbacks.workProductId)))
      .leftJoin(cases, and(eq(cases.workProductId, allWorkProductLookbacks.workProductId), eq(cases.bankId, target.bankId)))
      .where(
        and(
          eq(allWorkProductLookbacks.companyId, receipt.companyId),
          eq(allWorkProductLookbacks.teamId, receipt.teamId),
          eq(allWorkProductLookbacks.businessFunctionId, receipt.businessFunctionId),
          eq(allWorkProductLookbacks.disposition, "finding"),
          inArray(allWorkProductLookbacks.workProductId, ids),
        ),
      );
    const references = [];
    for (const source of result.sources) {
      const match = /^(work_product|lookback):(.+)$/.exec(source.documentId);
      const row = match && sources.find(r => r.receipt.workProductId === match[2] && r.receipt.reportRevisionId ===
        (match[1] === "lookback" ? r.legacyRevision : r.account?.lookbackRevisionId));
      if (
        !row ||
        !row.receipt.reportRevisionId ||
        row.receipt.retiredReason ||
        input.stageIds.some((id) => !row.receipt.findings.some((f) => f.stageIds.includes(id)))
      )
        return unavailable;
      if (match[1] === "lookback") {
        if (
          !(await isVerifiedLegacyLookback(
            deps.db,
            { ...row.receipt, reportRevisionId: row.receipt.reportRevisionId },
            target.bankId,
            target.providerFingerprint,
          ))
        )
          return unavailable;
      } else {
        const account = row.account;
        if (
          !account ||
          account.lookbackRevisionId !== row.receipt.reportRevisionId ||
          account.status !== "delivered" ||
          account.desiredRevision !== account.acknowledgedRevision ||
          !(await isWorkMemoryCurrent(deps.db, account))
        )
          return unavailable;
        const remote = await target.hindsight.getDocumentRevision({ bankId: target.bankId, documentId: source.documentId });
        if (remote?.revision !== String(account.desiredRevision)) return unavailable;
      }
      references.push({
        ...source,
        localDocumentId: row.doc,
        reportUrl: `/api/v1/companies/${receipt.companyId}/documents/${row.doc}/revisions/${row.number}`,
      });
    }
    // Recheck the review assignment after the external request.
    const active = await assignedLookback(deps.db, principal);
    if (active.disposition || active.teamId !== receipt.teamId) return unavailable;
    return { answer: result.text, references };
  }

  return { complete, reflect };
}
