import type { TaskService } from "./tasks";
import { roleIn } from "../auth/capabilities";
import type { User, WorkMemoryReceipt } from "@hindsightai/shared";
import { tasks, taskResults } from "@hindsightai/db";
import { retryOnLockConflict } from "../db/errors";
import { authorizeMutation } from "../auth/run-authority";
import { resultOrigin } from "./assignment-delivery";
import { leadMayRecordPublication, ownerPublicationReport } from "./owner-publication-report";
import { productBaselines } from "../repos/owner-decision-baselines";
import { assertProtectedSelection } from "./owner-review-view";
import { readWorkOutcome } from "../repos/work-outcomes";
import { lockCompany } from "../repos/companies";
import type { DocumentService } from "./documents";
import { z } from "zod";
import { effectiveDefinition, validatePatchVersion } from "./work-definitions";
import { getWorkMemoryPolicy, refreshWorkMemoryWithin } from "./work-product-memory";
import { currentCompletionEvidence, pinCurrentEvidencePolicy, recordPersonEvidenceWithin } from "./work-evidence";
import { deliverableTypes, workProductEvidence, workProductCommissions, taskInteractions, newId, workProducts as workProductsTable, type Database, type Executor } from "@hindsightai/db";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { findDeliveryApproval } from "../repos/interactions";
import { visibleDocumentReview } from "../repos/request-reviews";
import type { RequestThreadActor } from "../repos/request-threads";
import { stageVisits } from "./stage-visits";
import { can, verifiesAfterHandoff, type ConfirmPublication, type ReconcilePublication, type TenancySlot, Id, WorkProductHistoryOutcome, WORK_PRODUCT_DELIVERABLE_KEY, type WorkProductHistoryQuery, type WorkProductHistoryPage, type Actor, type DeliverableField, type DeliverableMedia, type WorkProductCreate, type WorkProductDetail, type WorkProductFact, type WorkProductListItem, type WorkProductListQuery, type WorkProductMove, type WorkProductPatch, type WorkProductStop } from "@hindsightai/shared";
import type { RequestActor } from "../auth/current-actor";
import { toBlockedReason } from "../db/blocked";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { wipCapOfFunction, type DeliverableTypeRow } from "../repos/business-functions";
import { findDocumentByOwnerKey, findRevisionById, listRevisions } from "../repos/documents";
import * as reads from "../repos/work-product-reads";
import * as repo from "../repos/work-products";
import { identityFieldIn } from "../repos/function-of-task";
import { validateTaskFields } from "./deliverable-fields";
import { hoursAfterSentOut, isEarly, type ReadingWorkProduct } from "./measure-value";
import { graphOf, typeOf } from "./stage-graph";
import { pilotGateWithin, recordPilotWithin } from "./getting-started";
import { actorOf, type ScheduledStart, type StageMoves, type WorkProductOutcome, type WrittenStageTask } from "./stage-moves";

/**
 * Work products: what a function delivers or works, such as an article or a ticket.
 *
 * A work product is in one stage of its type's pipeline. Entering a stage starts the task that an agent wrote for it.
 * When the last open task is done and the stage has one forward transition, the work product moves on. A move to an
 * earlier stage needs no transition. A stage with no forward transition is terminal: the work product is out.
 */

const HistoryCursor = z.object({
  companyId: Id, teamId: Id, typeId: Id, outcome: WorkProductHistoryOutcome,
  id: Id, finishedAt: z.iso.datetime({ precision: 6 }).refine(value => !value.startsWith("0000")),
});

function historyPosition(companyId: string, query: WorkProductHistoryQuery) {
  if (query.cursor === undefined) return undefined;
  try {
    const bytes = Buffer.from(query.cursor, "base64url");
    if (bytes.toString("base64url") === query.cursor) {
      const cursor = HistoryCursor.parse(JSON.parse(bytes.toString("utf8")));
      if (cursor.companyId === companyId && cursor.teamId === query.teamId && cursor.typeId === query.typeId && cursor.outcome === query.outcome) return cursor;
    }
  } catch {
    // Invalid encoding, JSON or tuple.
  }
  throw new ValidationError("Invalid history cursor for this selection", { field: "cursor" });
}

interface WorkProductServiceDeps {
  tenancy: TenancySlot;
  tasks: Pick<TaskService, "patch">;
  webUrl: string;
  documents: Pick<DocumentService, "upsertWithin">;
  db: Database;
  log: Logger;
  /** Each change of stage that a create, a move or a stop of this service makes. */
  moves: Pick<StageMoves, "openGivenTask" | "enter" | "moveWithin" | "stopWithin" | "afterStop" | "finishOwnerlessWithin" | "applyOutcomeWithin">;
  now?: () => Date;
}

export class WorkProductCapacityError extends ConflictError {
  constructor(readonly waiting: number, readonly cap: number) {
    super(`The server created no work product. Finished work products that wait to go out: ${waiting}. The cap is ${cap}.`, { code: "wip_cap", waiting, cap });
  }
}

type WorkProductSource = "agent" | "person" | "routine" | "external";

interface WorkProductCreateInput {
  /** Another output of an existing direct assignment uses its production task. */
  resultKey?: string;
  companyId: string;
  functionId: string;
  typeId: string;
  title: string;
  fields?: Record<string, unknown>;
  source: WorkProductSource;
  externalRef?: string | null;
  by: RequestActor | null;
  createdByTaskId?: string | null;
  commitmentApprovalId?: string | undefined;
  /** The task of the first stage, written by the creator. A type with no owner of its first stage takes none. */
  task: WrittenStageTask | null;
  /** An item on the schedule creates the work product: who gets the first task, when it starts and the goal it serves. Null for any other create. */
  scheduled: ScheduledStart | null;
}

const iso = (at: Date | null) => (at ? at.toISOString() : null);

type FactRow = Awaited<ReturnType<typeof reads.factsOfWorkProducts>>[number];
/** When the work product went out, and the result wait of its type. */
const sentOutOf = (row: reads.WorkProductListRow): ReadingWorkProduct => ({ sentOutAt: row.workProduct.sentOutAt, resultAfterHours: row.type.resultAfterHours });

/** One reading as a page shows it, marked with how long after the work product went out it was read. */
const toFact = (row: FactRow, workProduct: ReadingWorkProduct): WorkProductFact => ({
  id: row.id,
  measureId: row.measureId,
  measureKey: row.measureKey,
  measureName: row.measureName,
  unit: row.unit,
  ...(row.currency ? { currency: row.currency } : {}),
  value: row.value,
  readAt: row.readAt.toISOString(),
  taskId: row.taskId,
  hoursAfterSentOut: hoursAfterSentOut(workProduct.sentOutAt, row.readAt),
  early: isEarly(workProduct, row.readAt),
});

/** How many facts a list item carries. */
const LATEST_FACTS = 3;

/** Why a task is blocked, as a page shows it. Null for a task that is not blocked. */
const reasonOf = (task: reads.WorkProductTaskRow) => toBlockedReason(task.blockedReasonCode, task.blockedReasonParams, task.blockedSince);

export function createWorkProductService(deps: WorkProductServiceDeps) {
  const { log } = deps;
  const now = deps.now ?? (() => new Date());

  /**
   * The list items for these rows: task counts, the task worked on now, the flags and the newest facts. A fixed
   * number of queries for any number of rows.
   */
  async function itemsOf(tx: Executor, companyId: string, rows: reads.WorkProductListRow[], factsPer: number | null) {
    const ids = rows.map((row) => row.workProduct.id);
    const taskRows = await reads.tasksOfWorkProducts(tx, companyId, ids);
    const openTasks = taskRows.filter((task) => reads.isOpen(task.status));
    const [waiting, running, factRows, previews] = await Promise.all([
      reads.tasksWaitingOnPerson(tx, companyId, openTasks),
      reads.runningOnTasks(tx, companyId, openTasks.map((task) => task.id)),
      reads.factsOfWorkProducts(tx, companyId, ids, factsPer),
      reads.previewsOfWorkProducts(tx, companyId, ids),
    ]);
    const items = rows.map((row): WorkProductListItem => {
      const wp = row.workProduct;
      const preview = previews.get(wp.id);
      if (preview && row.assignmentTitle) preview.title = row.assignmentTitle;
      const mine = taskRows.filter((task) => task.workProductId === wp.id);
      const open = mine.filter((task) => reads.isOpen(task.status));
      // Newest run first, so the first one of this work product is the one that started last.
      const run = running.find((entry) => entry.taskId !== null && mine.some(task => task.id === entry.taskId));
      const runTask = run && mine.find(task => task.id === run.taskId);
      return {
        id: wp.id,
        companyId: wp.companyId,
        title: wp.title,
        fields: wp.fields,
        function: row.fn,
        type: { id: row.type.id, key: row.type.key, label: row.type.label, isDeliverable: row.type.isDeliverable, deliverableMedia: (row.type.deliverableMedia as DeliverableMedia | null) ?? null },
        stage: row.stage,
        outcome: row.outcome,
        enteredStageAt: iso(wp.enteredStageAt),
        sentOutAt: iso(wp.sentOutAt),
        closedAt: iso(wp.closedAt),
        stopReason: wp.stopReason,
        source: wp.source as WorkProductListItem["source"],
        createdAt: wp.createdAt.toISOString(),
        updatedAt: wp.updatedAt.toISOString(),
        tasks: { done: mine.filter((task) => task.status === "done").length, total: mine.length, open: open.length },
        workingNow:
          run && runTask
            ? { agent: { id: run.agentId, name: run.agentName }, task: { id: runTask.id, identifier: runTask.identifier, title: runTask.title }, since: (run.startedAt ?? run.createdAt).toISOString() }
            : null,
        flags: {
          ...(row.revising && { revising: true }),
          waitingOnYou: row.outcome.canConfirmPublication || open.some((task) => waiting.has(task.id)),
          blocked: open.some((task) => task.status === "blocked"),
          blockedReason: open.map(reasonOf).find((reason) => reason !== null) ?? null,
        },
        latestFacts: factRows.filter((fact) => fact.workProductId === wp.id).slice(0, LATEST_FACTS).map((fact) => toFact(fact, sentOutOf(row))),
        preview: preview ?? null,
      };
    });
    return { items, taskRows, waiting, factRows };
  }

  async function detailWithin(tx: Executor, companyId: string, id: string): Promise<WorkProductDetail> {
    const [row] = await reads.listWorkProductRows(tx, companyId, {}, 1, id);
    if (!row) throw new NotFoundError("Work product not found", { workProductId: id });
    const { items, taskRows, waiting, factRows } = await itemsOf(tx, companyId, [row], null);
    const item = items[0]!;
    const activityRows = await repo.listWorkProductActivity(tx, id);
    const deliverableDoc = await findDocumentByOwnerKey(tx, companyId, "work_product", id, WORK_PRODUCT_DELIVERABLE_KEY);
    const [deliverableRevisions, deliverableCurrent] = deliverableDoc
      ? await Promise.all([listRevisions(tx, companyId, deliverableDoc.id), deliverableDoc.currentRevisionId ? findRevisionById(tx, companyId, deliverableDoc.currentRevisionId) : Promise.resolve(null)])
      : [[], null];
    const sameFileAs = await reads.sameFileAsByRevision(tx, companyId, id, deliverableRevisions.map((revision) => ({ id: revision.id, number: revision.revisionNumber, sameFile: revision.sameFile })));
    const stageIds = [...new Set(activityRows.flatMap((entry) => [entry.fromStageId, entry.toStageId]).filter((stageId): stageId is string => stageId !== null))];
    const pin = row.workProduct.approvedRevisionId;
    const approvalReceipt = pin ? await findDeliveryApproval(tx, companyId, id, pin, true) : null;
    const authorized = pin && (approvalReceipt || row.workProduct.deliveryAuthorization?.revisionId === pin);
    const actors = [
      ...(approvalReceipt?.resolvedByKind === "user" && approvalReceipt.resolvedById ? [{ kind: "user" as const, id: approvalReceipt.resolvedById }] : []),
      ...taskRows.flatMap((task) => (task.assigneeKind && task.assigneeId ? [{ kind: task.assigneeKind, id: task.assigneeId }] : [])),
      ...activityRows.flatMap((entry) => (entry.actorKind && entry.actorId ? [{ kind: entry.actorKind, id: entry.actorId }] : [])),
      ...deliverableRevisions.flatMap((revision) => (revision.authorKind && revision.authorId ? [{ kind: revision.authorKind, id: revision.authorId }] : [])),
    ];
    const [stages, transitions, names, people, artifactRows, approved] = await Promise.all([
      row.type.pipelineId ? reads.stagesWithOwners(tx, row.type.pipelineId) : Promise.resolve([]),
      row.type.pipelineId ? repo.transitionsOfPipeline(tx, row.type.pipelineId) : Promise.resolve([]),
      reads.stageNames(tx, stageIds),
      reads.actorNames(tx, companyId, actors),
      reads.artifactsOfWorkProduct(tx, companyId, id, taskRows.map((task) => task.id)),
      reads.approvedVersionOf(tx, companyId, id),
    ]);
    const completion = await currentCompletionEvidence(tx, companyId, row.workProduct);
    const evidenceHistory = await tx.select().from(workProductEvidence)
      .where(and(eq(workProductEvidence.companyId, companyId), eq(workProductEvidence.workProductId, id)))
      .orderBy(desc(workProductEvidence.observedAt), desc(workProductEvidence.recordedAt), desc(workProductEvidence.id));
    const taskById = new Map(taskRows.map((task) => [task.id, task]));
    const named = (kind: Actor["kind"] | null, actorId: string | null) => (kind && actorId ? { kind, id: actorId, name: people.get(`${kind}:${actorId}`) ?? null } : null);
    const stageRef = (stageId: string | null) => (stageId ? { id: stageId, name: names.get(stageId) ?? "" } : null);
    return {
      ...item,
      assignment: await resultOrigin(tx, row.workProduct),
      definition: await effectiveDefinition(tx,companyId,row.workProduct.typeId,row.workProduct.definitionVersion),
      stages,
      transitions,
      stageVisits: stageVisits(activityRows, row.workProduct.stageId, row.workProduct.enteredStageAt).map(visit => ({ ...visit, stageName: names.get(visit.stageId) ?? null })),
      tasks: {
        ...item.tasks,
        items: taskRows.map((task) => ({
          id: task.id,
          identifier: task.identifier,
          title: task.title,
          status: task.status,
          assignee: named(task.assigneeKind, task.assigneeId),
          stageId: task.workProductStageId,
          createdAt: task.createdAt.toISOString(),
          completedAt: iso(task.completedAt),
          waitsOnPerson: waiting.has(task.id),
          blockedReason: reasonOf(task),
        })),
      },
      activity: [...activityRows].reverse().map((entry) => {
        const task = entry.taskId ? taskById.get(entry.taskId) : undefined;
        return {
          id: entry.id,
          kind: entry.kind as WorkProductDetail["activity"][number]["kind"],
          fromStage: stageRef(entry.fromStageId),
          toStage: stageRef(entry.toStageId),
          actor: named(entry.actorKind, entry.actorId),
          task: task ? { id: task.id, identifier: task.identifier } : null,
          note: entry.note,
          observationId: entry.observationId,
          createdAt: entry.createdAt.toISOString(),
        };
      }),
      artifacts: artifactRows.map((artifact) => ({ id: artifact.id, kind: artifact.kind, title: artifact.title, createdAt: artifact.createdAt.toISOString(), taskId: artifact.taskId, sha256: artifact.sha256 ?? null })),
      facts: factRows.map((fact) => toFact(fact, sentOutOf(row))),
      deliverable:
        deliverableDoc && deliverableCurrent
          ? {
              documentId: deliverableDoc.id,
              title: row.assignmentTitle ?? deliverableDoc.title,
              body: deliverableCurrent.body,
              format: deliverableDoc.format,
              revisions: deliverableRevisions.map((revision) => ({
                id: revision.id,
                number: revision.revisionNumber,
                createdAt: revision.createdAt.toISOString(),
                author: named(revision.authorKind, revision.authorId),
                taskId: revision.taskId,
                note: revision.summary,
                ...(revision.directionAccounts && { directionAccounts: revision.directionAccounts }),
                mediaArtifactId: revision.mediaArtifactId,
                sameFileAs: sameFileAs.get(revision.id) ?? null,
              })),
            }
          : null,
      approved: authorized ? approved : null,
      deliveryDecision: authorized && approved ? {
        revisionId: approved.revisionId, number: approved.number, kind: approvalReceipt?.resolvedByKind === "user" ? "review" : "policy",
        decidedAt: iso(approvalReceipt?.resolvedAt ?? null), reviewerName: people.get(`user:${approvalReceipt?.resolvedById}`) ?? null,
      } : null,
      completionEvidence: completion && { policyId: completion.policyId, evidenceType: completion.evidenceType,
        definition: completion.definition, accepted: completion.accepted, observationId: completion.observation?.id ?? null },
      evidenceHistory: evidenceHistory.map(e => ({ id:e.id, policyId:e.policyId, revisionId:e.revisionId, taskId:e.taskId, reporter:e.reporter,
        actorId:e.actorId, note:e.note, values:e.values,target:e.target,observedAt:e.observedAt.toISOString(),recordedAt:e.recordedAt.toISOString() })),
    };
  }

  /** A person's or an agent's write through the company routes. The source says which. */
  const sourceOf = (by: RequestActor): WorkProductSource => (by.kind === "agent" ? "agent" : by.kind === "system" ? "routine" : "person");

  async function recordPublication(companyId: string, id: string, by:
    | { kind: "operator"; actor: RequestActor; input: ConfirmPublication }
    | { kind: "lead"; agentId: string; taskId: string; runId: string; input: ReconcilePublication }) {
    const { input } = by;
    const actor: RequestActor = by.kind === "lead" ? { kind: "agent", id: by.agentId, runId: by.runId } : by.actor;
    if (by.kind === "operator" && actor.kind !== "user") throw new ForbiddenError("A person must confirm publication.");
    return deps.db.transaction(async tx => {
      await authorizeMutation(tx, actor, { companyId, productIds: [id] });
      await lockCompany(tx, companyId);
      const work = await repo.findWorkProduct(tx, companyId, id, { lock: true });
      if (!work) throw new NotFoundError("Work product unavailable.");
      const policy = await currentCompletionEvidence(tx, companyId, work);
      const outcome = await readWorkOutcome(tx, companyId, id);
      if (!policy || !verifiesAfterHandoff(policy.definition) || !outcome?.handedOverAt || work.stopReason ||
          !work.approvedRevisionId || work.approvedRevisionId !== input.revisionId ||
          work.deliveryAuthorization?.revisionId !== input.revisionId) {
        throw new ConflictError("Confirm the revision handed over under this publication policy.");
      }
      const scope = work.deliveryAuthorization.scope;
      if (by.kind === "lead") {
        if (!leadMayRecordPublication(policy.definition) ||
            (scope && (scope.operation !== "manual_handoff" || scope.actor !== "owner" || scope.method !== "manual"))) {
          throw new ForbiddenError("This delivery policy requires direct confirmation from the owner.");
        }
        const live = new URL(by.input.externalReference);
        if (live.username || live.password || (live.origin === new URL(deps.webUrl).origin && /^\/c\/[^/]+\/work\//.test(live.pathname)))
          throw new ValidationError("Give the public release URL you checked.");
      }
      const owner = by.kind === "lead" ? await ownerPublicationReport(tx, deps.tenancy, deps.webUrl, {
        companyId, workProductId: id, functionId: work.businessFunctionId, workLinkTurnId: by.input.workLinkTurnId, agentId: by.agentId,
        taskId: by.taskId, ownerTurnId: by.input.ownerTurnId, handedOverAt: outcome.handedOverAt,
      }) : null;
      const publicationTimePrecision = input.publishedAt ? (input.publishedAt.length === 10 ? "day" : "instant") : "observed_by";
      const observedAt = input.publishedAt ?? owner?.reportedAt.toISOString();
      if (!observedAt) throw new ValidationError("Publication time is required.");
      const publishedAt = new Date(observedAt);
      const source = by.kind === "lead" && owner ? {
        kind: "owner_publication_report", ownerTurnId: owner.turnId, workLinkTurnId: owner.workLinkTurnId, ownerId: owner.ownerId, reportedAt: owner.reportedAt.toISOString(),
        publicationTimePrecision, recordedBy: by.agentId, runId: by.runId, taskId: by.taskId, dateSource: by.input.dateSource,
      } : undefined;
      if (owner && publishedAt > owner.reportedAt) throw new ValidationError("The publication must precede the owner’s report.");
      if (publishedAt > now()) throw new ValidationError("Publication time is in the future.");
      if (policy.observation && policy.accepted) {
        const prior = policy.observation;
        const sameSource = !source || (source.publicationTimePrecision === prior.sourceRecord?.publicationTimePrecision &&
          source.ownerTurnId === prior.sourceRecord?.ownerTurnId && source.workLinkTurnId === prior.sourceRecord?.workLinkTurnId &&
          source.dateSource === prior.sourceRecord?.dateSource);
        if (prior.revisionId !== input.revisionId || prior.observedAt.getTime() !== publishedAt.getTime() ||
            prior.values.externalReference !== input.externalReference || !sameSource)
          throw new ConflictError("Publication was already confirmed with different details.");
        return detailWithin(tx, companyId, id);
      }
      const receipt = await deps.documents.upsertWithin(tx, companyId, {
        ownerKind: "work_product", ownerId: id, key: "publication-receipt", title: "Confirmed publication",
        body: JSON.stringify({ revisionId: input.revisionId, publishedAt: input.publishedAt, externalReference: input.externalReference, source, kind: "publication", workProductId: id }),
      }, actor);
      const observation = await recordPersonEvidenceWithin(tx, {
        companyId, actorId: actor.id, ...(source && { ownerReport: source }), workProductId: id, sourceDocumentRevisionId: receipt.row.currentRevisionId!,
        input: {
          evidenceType: policy.evidenceType, revisionId: input.revisionId, observedAt: publishedAt.toISOString(),
          ...(by.kind === "lead" && { observedUrl: by.input.externalReference, note: by.input.dateSource }),
          values: { ...policy.definition.boundValues, ...policy.definition.acceptedValues, revisionId: input.revisionId,
            ...(input.externalReference && { externalReference: input.externalReference }) },
          idempotencyKey: `publication:${work.finalPolicyId}:${input.revisionId}`,
        },
      });
      await repo.insertWorkProductActivity(tx, {
        companyId, workProductId: id, kind: "outcome_confirmed", actor, observationId: observation.observationId,
        note: source ? "The team lead recorded the published revision after checking the public release and the owner’s conversation." : "Confirmed publication of the delivered revision.",
      });
      await deps.moves.applyOutcomeWithin(tx, work, { kind: "publication", observationId: observation.observationId, ...(source && { publicationTimePrecision }) });
      return detailWithin(tx, companyId, id);
    });
  }

  function inboxDestination(graph: repo.StageGraph | null, by: RequestActor | null) {
    const first = graph?.stages[0];
    if (!graph || !first || by?.kind !== "agent" || first.ownerAgentId !== by.id)
      throw new ConflictError("Only the first stage owner can save an inbox result directly.");
    const next = repo.forwardOf(graph, first.id);
    const end = next[0];
    if (next.length !== 1 || !end || end.ownerAgentId || !repo.isTerminal(graph, end))
      throw new ConflictError("This work requires its normal stage tasks.");
    return { from: first.id, to: end.id };
  }

  const service = {
    async recordReceipt(companyId: string, id: string, input: WorkMemoryReceipt, by: User) {
      if (input.kind === "publication" && await roleIn(deps, by, companyId) !== "owner")
        throw new ForbiddenError("The organization owner confirms publication.");
      return deps.db.transaction(async (tx) => {
        await lockCompany(tx, companyId);
        const work = await repo.findWorkProduct(tx, companyId, id, { lock: true });
        if (!work) throw new NotFoundError("Work product unavailable.");
        const { policy, missingStageIds } = await getWorkMemoryPolicy(tx, companyId, work.typeId);
        const mapping = policy.terminals.find((t) => t.stageId === work.stageId);
        const gate = await currentCompletionEvidence(tx, companyId, work);
        const configured = gate?.definition.receipt;
        if (gate && (!configured || configured.kind !== input.kind || work.stopReason))
          throw new ConflictError("This final stage does not accept that receipt.");
        if (!gate && (policy.mode === "disabled" || !mapping || missingStageIds.includes(mapping.stageId)))
          throw new ConflictError("Choose a mapped terminal stage of an enabled work type.");
        const bank = input.kind === "bank_settlement";
        const paymentDateField = configured?.kind === "bank_settlement" ? configured.settledOnField : null;
        if (bank) {
          const recorded = work.fields[paymentDateField ?? "paid-on"];
          if (
            (!configured && mapping?.evidence !== "bank_confirmation") ||
            (recorded !== input.settledOn && (!paymentDateField || recorded != null)) ||
            input.settledOn > new Date().toISOString().slice(0, 10)
          )
            throw new ConflictError("The date on the bank statement must match the work product's payment date.");
        } else {
          if (configured?.kind === "publication" && configured.afterHandoff)
            throw new ConflictError("Use Confirm publication after the recipient receives the revision.");
          const authorized = work.deliveryAuthorization?.revisionId === input.revisionId ||
            !!await findDeliveryApproval(tx, companyId, id, input.revisionId, true);
          if (!authorized) throw new ConflictError("Verify the authorized delivery revision before confirming publication.");
          const current = await findDocumentByOwnerKey(tx, companyId, "work_product", id, WORK_PRODUCT_DELIVERABLE_KEY);
          if (
            (!configured && (mapping?.outcome !== "published" || mapping?.evidence !== "approved_summary")) ||
            !work.approvedRevisionId ||
            work.approvedRevisionId !== input.revisionId ||
            current?.currentRevisionId !== input.revisionId ||
            Date.parse(input.publishedAt) > Date.now()
          )
            throw new ConflictError("Verify the release of the current approved revision at the observed time.");
        }
        const key = bank ? "bank-confirmation" : "publication-receipt";
        const body = JSON.stringify({ ...input, workProductId: id, ...(bank ? { status: "settled" } : {}) });
        if (!bank && !gate && !work.sentOutAt) throw new ConflictError("Hand over the selected revision before confirming publication.");
        if (!bank && work.sentOutAt) {
          const prior = await findDocumentByOwnerKey(tx, companyId, "work_product", id, key);
          const version = prior?.currentRevisionId && await findRevisionById(tx, companyId, prior.currentRevisionId);
          if (version && version.authorKind === "user") {
            if (version.body === body) return { revisionId: version.id };
            if ((await readWorkOutcome(tx, companyId, id))?.status === "published")
              throw new ConflictError("An owner receipt already exists for this publication.");
          }
        }
        const saved = await deps.documents.upsertWithin(
          tx,
          companyId,
          {
            ownerKind: "work_product",
            ownerId: id,
            key,
            title: bank ? "Verified bank settlement" : "Verified publication",
            body,
          },
          { kind: "user", id: by.id },
        );
        const revisionId = saved.row.currentRevisionId;
        if (!revisionId || saved.row.sourceTrust || (await findRevisionById(tx, companyId, revisionId))?.authorKind !== "user")
          throw new ConflictError("The receipt needs an unrestricted, person-authored revision.");
        if (gate && configured) {
          const observedAt = bank ? new Date(input.settledOn + "T00:00:00Z").toISOString() : input.publishedAt;
          const values = bank
            ? {
                ledger: String(gate.definition.boundValues?.ledger ?? ""),
                bankTransactionId: input.bankTransactionId,
                status: "settled",
                settledOn: input.settledOn,
              }
            : { status: "published", revisionId: input.revisionId };
          const observation = await recordPersonEvidenceWithin(tx, {
            companyId,
            actorId: by.id,
            sourceDocumentRevisionId: revisionId,
            workProductId: id,
            input: {
              evidenceType: gate.evidenceType,
              observedAt,
              values,
              idempotencyKey: "receipt:" + revisionId,
              ...(!bank && { revisionId: input.revisionId }),
            },
          });
          if (bank && paymentDateField && work.fields[paymentDateField] == null) {
            await repo.updateWorkProduct(tx, companyId, id, { fields: { ...work.fields, [paymentDateField]: input.settledOn } });
            await repo.insertWorkProductActivity(tx, {
              companyId,
              workProductId: id,
              kind: "fields_changed",
              actor: { kind: "user", id: by.id },
              observationId: observation.observationId,
              note: `Recorded ${paymentDateField} from the verified settlement.`,
            });
          }
          if (!work.sentOutAt && !work.closedAt) {
            const current = (await repo.openTasksOf(tx, companyId, id)).filter(
              (t) => t.workProductStageId === work.stageId && !t.waitsForStage,
            );
            const actor = { kind: "user", id: by.id } as const;
            if (current.length === 1) {
              const [hold] = await tx
                .select({ id: taskInteractions.id })
                .from(taskInteractions)
                .where(
                  and(
                    eq(taskInteractions.companyId, companyId),
                    eq(taskInteractions.taskId, current[0]!.id),
                    eq(taskInteractions.status, "pending"),
                    eq(taskInteractions.kind, "approve"),
                  ),
                )
                .limit(1);
              if (!hold)
                await deps.tasks.patch(
                  companyId,
                  current[0]!.id,
                  { status: "done", resolution: "Delivery verified by the boss." },
                  actor,
                  { transaction: tx },
                );
            } else if (!current.length) await deps.moves.finishOwnerlessWithin(tx, companyId, id, actor);
          }
        }
        if (!bank && work.sentOutAt) {
          await deps.moves.applyOutcomeWithin(tx, work, { kind: "publication", revisionId: input.revisionId });
        }
        return { revisionId };
      });
    },

    confirmPublication(companyId: string, id: string, input: ConfirmPublication, actor: RequestActor) {
      return recordPublication(companyId, id, { kind: "operator", actor, input });
    },
    reconcilePublication(companyId: string, id: string, input: ReconcilePublication, agent: { agentId: string; runId: string; taskId: string }) {
      return recordPublication(companyId, id, { kind: "lead", ...agent, input });
    },

    /** The Work page: work products with their type, stage, task counts, who works on one now, flags and newest facts. */
    async list(companyId: string, query: WorkProductListQuery): Promise<{ items: WorkProductListItem[] }> {
      return deps.db.transaction(
        async (tx) => {
          const rows = await reads.listWorkProductRows(tx, companyId, query, query.limit);
          return { items: (await itemsOf(tx, companyId, rows, LATEST_FACTS)).items };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
    },

    async history(companyId: string, query: WorkProductHistoryQuery): Promise<WorkProductHistoryPage> {
      const rows = await reads.workProductHistoryRows(deps.db, companyId, query, historyPosition(companyId, query));
      if (rows.length <= query.limit) return { items: rows, nextCursor: null };
      const items = rows.slice(0, query.limit);
      const { id, finishedAt } = items[items.length - 1]!;
      const cursor = { companyId, teamId: query.teamId, typeId: query.typeId, outcome: query.outcome, id, finishedAt };
      return { items, nextCursor: Buffer.from(JSON.stringify(cursor)).toString("base64url") };
    },

    /** The work product page: the list item, the type's stages, every task, what happened, artifacts and facts. */
    async get(companyId: string, id: string, viewer?: RequestThreadActor): Promise<WorkProductDetail> {
      return deps.db.transaction(async tx => {
        const detail = await detailWithin(tx, companyId, id);
        const doc = detail.deliverable;
        const revision = doc?.revisions[0];
        if (viewer && can(viewer.role, "decisions:answer") && doc && revision) {
          const pending = await visibleDocumentReview(tx, viewer, id, doc.documentId, revision.id);
          if (pending) detail.pendingDocumentReview = { ...pending, revisionId: revision.id, revisionNumber: revision.number };
        }
        return detail;
      }, { isolationLevel: "repeatable read", accessMode: "read only" });
    },

    /** A work product made through the company routes. It starts in its first stage. */
    async create(companyId: string, input: WorkProductCreate, by: RequestActor): Promise<WorkProductDetail> {
      return deps.db.transaction(async (tx) => {
        const { workProduct } = await service.createWithin(tx, { companyId, functionId: input.functionId, typeId: input.typeId, title: input.title, fields: input.fields, source: sourceOf(by), by, task: input.task ?? null, scheduled: null });
        return detailWithin(tx, companyId, workProduct.id);
      });
    },

    /** A new title or new field values. The fields are checked against the type, as on create. */
    async patch(companyId: string, id: string, input: WorkProductPatch, by: RequestActor): Promise<WorkProductDetail> {
      return deps.db.transaction(async (tx) => {
        await authorizeMutation(tx, by, { companyId, productIds: [id] });
        const workProduct = await repo.findWorkProduct(tx, companyId, id, { lock: true });
        if (!workProduct) throw new NotFoundError("Work product not found", { workProductId: id });
        const changes: repo.WorkProductChanges = {};
        if (input.title !== undefined) {
          const title = input.title.trim();
          if (title === "") throw new ValidationError("A work product needs a title", { field: "title" });
          if (title !== workProduct.title) changes.title = title;
        }
        if (input.fields !== undefined) {
          if (workProduct.sentOutAt || workProduct.closedAt) throw new ConflictError("This work product is finished.");
          const merged = {...workProduct.fields,...input.fields};
          assertProtectedSelection(await productBaselines(tx, companyId, id, "enforce"), { fields: merged });
          await validatePatchVersion(tx,companyId,workProduct.typeId,workProduct.definitionVersion,input.expectedVersion,merged);
          if (JSON.stringify(merged) !== JSON.stringify(workProduct.fields)) changes.fields = merged;
        }
        if (Object.keys(changes).length > 0) {
          await repo.updateWorkProduct(tx, companyId, id, changes);
          await refreshWorkMemoryWithin(tx, id);
          const changed = [...(changes.title !== undefined ? ["title"] : []), ...(changes.fields !== undefined ? ["fields"] : [])];
          await repo.insertWorkProductActivity(tx, { companyId, workProductId: id, kind: "fields_changed", toStageId: workProduct.stageId, actor: actorOf(by), note: `Changed ${changed.join(" and ")}` });
        }
        return detailWithin(tx, companyId, id);
      });
    },

    /** A move through the company routes. A move to a later stage needs a transition. */
    async move(companyId: string, id: string, input: WorkProductMove, by: RequestActor): Promise<WorkProductDetail> {
      let moveRefusal: ConflictError | undefined;
      const detail = await retryOnLockConflict(() => deps.db.transaction(async (tx) => {
        const open = await repo.openTasksOf(tx, companyId, id);
        await authorizeMutation(tx, by, { companyId, lockCompany: true, taskIds: open.map(t => t.id), productIds: [id] });
        const outcome = await deps.moves.moveWithin(tx, { companyId, workProductId: id, ...(input.stageId ? { toStageId: input.stageId } : {}), ...(input.stageKey ? { toStageKey: input.stageKey } : {}), by, note: input.note ?? null });
        if (outcome.held) moveRefusal = new ConflictError(outcome.held.refusal, { ...(outcome.held.preparation ? { code: "review_material_required", ...outcome.held.preparation } : { code: "held", requestId: outcome.held.requestId }), ruleId: outcome.held.ruleId, workProductId: id });
        else if (outcome.asked) moveRefusal = new ConflictError(outcome.asked, { code: "next_task_asked", workProductId: id });
        return detailWithin(tx, companyId, id);
      }));
      // The comment and the wake are committed. The refusal comes after, so the throw does not undo them.
      if (moveRefusal) throw moveRefusal;
      return detail;
    },

    /** A person stops the work product before its last stage. */
    async stop(companyId: string, id: string, input: WorkProductStop, by: RequestActor): Promise<WorkProductDetail> {
      const { detail, closedTaskIds } = await retryOnLockConflict(() => deps.db.transaction(async (tx) => {
        const open = await repo.openTasksOf(tx, companyId, id);
        await authorizeMutation(tx, by, { companyId, lockCompany: true, taskIds: open.map(t => t.id), productIds: [id] });
        const stopped = await deps.moves.stopWithin(tx, { companyId, workProductId: id, reason: input.reason, by, taskId: null });
        return { detail: await detailWithin(tx, companyId, id), closedTaskIds: stopped.closedTaskIds };
      }));
      await deps.moves.afterStop(companyId, closedTaskIds, by);
      return detail;
    },

    /**
     * One open work product per identity value. A second create with the same value answers the open one, so two
     * agents that find the same subject do not make it twice. A work product that is out does not count: a new one
     * starts the subject again.
     */
    async openWithIdentity(tx: Executor, companyId: string, type: DeliverableTypeRow, fields: Record<string, unknown>): Promise<string | null> {
      const identity = identityFieldIn(type.fields);
      const value = identity ? fields[identity] : undefined;
      if (!identity || value === undefined || value === null || value === "") return null;
      const [row] = await tx
        .select({ id: workProductsTable.id })
        .from(workProductsTable)
        .where(and(eq(workProductsTable.companyId, companyId), eq(workProductsTable.typeId, type.id), isNull(workProductsTable.sentOutAt), isNull(workProductsTable.closedAt), sql`${workProductsTable.fields}->>${identity} = ${String(value)}`))
        .limit(1);
      return row?.id ?? null;
    },

    /** What a new work product of the type needs: field values that the type takes. A create and the schedule use this 1 check. */
    checkNew(type: DeliverableTypeRow, fields: Record<string, unknown>): void {
      validateTaskFields((type.fields as DeliverableField[] | null) ?? [], fields, true);
    },

    /** An inbox thread has no production task to finish. Use the normal delivery checks on first save. */
    async finishInboxResultWithin(tx: Executor, row: repo.WorkProductRow, by: RequestActor) {
      const type = await typeOf(tx, row.companyId, row.typeId);
      const end = inboxDestination(await graphOf(tx, type), by);
      if (type.completedBy !== "internal_assignment" || row.finalPolicyId || row.stageId !== end.from)
        throw new ConflictError("This work requires its normal stage tasks.");
      await deps.moves.moveWithin(tx, { companyId: row.companyId, workProductId: row.id,
        toStageId: end.to, by, taskId: row.createdByTaskId });
    },

    /**
     * A new work product. Its fields are checked against its type. It starts in the first stage of the
     * type. The owner of that stage gets the task that the creator wrote.
     */
    async createWithin(tx: Executor, input: WorkProductCreateInput): Promise<WorkProductOutcome> {
      const [type] = await tx.select().from(deliverableTypes).where(and(eq(deliverableTypes.id,input.typeId),eq(deliverableTypes.companyId,input.companyId))).for("share");
      if (!type) throw new NotFoundError("Work product type not found.");
      if (type.businessFunctionId !== input.functionId) throw new ValidationError("That work product type belongs to another business function", { field: "typeId" });
      const fields = input.fields ?? {};
      service.checkNew(type, fields);
      // Part 3: a function whose entry has a pilot makes no work before the pilot step, and only the pilot during it.
      // It holds scheduled work too, so it sits outside the cap's check. The boss's own work product is never refused.
      const pilotRow = await pilotGateWithin(tx, input.companyId, input.functionId, type, input.source === "person");
      const title = input.title.trim();
      if (title === "") throw new ValidationError("A work product needs a title", { field: "title" });
      const graph = await graphOf(tx, type);
      const first = graph?.stages[0] ?? null;
      const task = input.task ? { title: input.task.title.trim(), description: input.task.description.trim() } : null;
      // The item on the schedule is the first task, so a scheduled create needs the task for every type.
      if (input.resultKey && (type.completedBy !== "internal_assignment" || !input.createdByTaskId || input.scheduled || task || !first?.ownerAgentId))
        throw new ValidationError("Only a direct assignment can share its production task.");
      const [producer] = input.resultKey ? await tx.select().from(tasks)
        .where(and(eq(tasks.companyId, input.companyId), eq(tasks.id, input.createdByTaskId!))).for("update") : [];
      if (input.resultKey && (!producer || (!producer.conversationAgentId && producer.businessFunctionId !== input.functionId)))
        throw new ConflictError("The result requires a matching producer.");
      const inbox = !!producer?.conversationAgentId;
      if (inbox) inboxDestination(graph, input.by);
      if (!input.resultKey && (first?.ownerAgentId || input.scheduled) && !(task?.title && task.description)) throw new ValidationError(`The server created no work product. The call gave no title and description of the task of ${first?.name ?? type.label}.`, { field: "task", ...(first ? { stage: first.name } : {}) });
      if (!first?.ownerAgentId && !input.scheduled && task) throw new ValidationError(`${type.label} has no first stage with an owner, so it takes no task.`, { field: "task" });
      const by = actorOf(input.by);
      if (input.commitmentApprovalId) {
        const [origin] = input.createdByTaskId ? await tx.select({ id: taskInteractions.id }).from(taskInteractions)
          .where(and(eq(taskInteractions.id, input.commitmentApprovalId), eq(taskInteractions.companyId, input.companyId),
            eq(taskInteractions.taskId, input.createdByTaskId), eq(taskInteractions.kind, "approve"), eq(taskInteractions.status, "accepted"))).for("update") : [];
        if (!origin) throw new ValidationError("Choose an accepted commissioning approval from the creating task.");
        const [bound] = await tx.select({ id: workProductCommissions.workProductId }).from(workProductCommissions)
          .where(eq(workProductCommissions.approvalId, origin.id));
        if (bound) throw new ConflictError("The commissioning approval already belongs to a work product.");
      }
      // An agent starts no new work product while the cap is full. The person owns the cap, and the start of a scheduled item waits for it.
      if (input.source === "agent" && !input.scheduled) {
        const [waiting, cap] = await Promise.all([reads.waitingToGoOut(tx, input.companyId, input.functionId), wipCapOfFunction(tx, input.functionId)]);
        if (cap !== null && waiting >= cap) throw new WorkProductCapacityError(waiting, cap);
      }
      const workProduct = await repo.insertWorkProduct(tx, {
        id: newId(),
        companyId: input.companyId,
        businessFunctionId: input.functionId,
        typeId: type.id,
        definitionVersion: type.activeVersion,
        title,
        fields,
        stageId: first?.id ?? null,
        enteredStageAt: first ? now() : null,
        source: input.source,
        externalRef: input.externalRef ?? null,
        createdByKind: by?.kind ?? null,
        createdById: by?.id ?? null,
        createdByTaskId: input.createdByTaskId ?? null,
      });
      if (producer && input.resultKey) await tx.insert(taskResults).values({ companyId: input.companyId,
        taskId: producer.id, workProductId: workProduct.id, bindingKind: "producer", resultKey: input.resultKey });
      workProduct.finalPolicyId = await pinCurrentEvidencePolicy(tx,input.companyId,workProduct);
      if (inbox && workProduct.finalPolicyId) throw new ConflictError("This work requires its normal stage tasks.");
      if (input.commitmentApprovalId) await tx.insert(workProductCommissions)
        .values({companyId:input.companyId,workProductId:workProduct.id,approvalId:input.commitmentApprovalId});
      if (pilotRow) await recordPilotWithin(tx, pilotRow, workProduct.id);
      await repo.insertWorkProductActivity(tx, { companyId: input.companyId, workProductId: workProduct.id, kind: "created", toStageId: first?.id ?? null, actor: by, taskId: input.createdByTaskId ?? null });
      await refreshWorkMemoryWithin(tx, workProduct.id);
      log.info("work product created", { companyId: input.companyId, workProductId: workProduct.id, typeId: type.id });
      // The work product waits in its first stage until the start of the item. The assignee of the item gets the task.
      if (input.scheduled) return { workProduct, openedTask: await deps.moves.openGivenTask(tx, workProduct, first, input.by, task!, input.scheduled) };
      if (input.resultKey || !graph || !first) return { workProduct, openedTask: null };
      return deps.moves.enter(tx, workProduct, type, graph, first, input.by, input.createdByTaskId ?? null, task);
    },

  };
  return service;
}

export type WorkProductService = ReturnType<typeof createWorkProductService>;
