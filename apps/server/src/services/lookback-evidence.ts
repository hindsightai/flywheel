import { producerOf } from "../repos/task-results";
import { readWorkOutcome } from "../repos/work-outcomes";
import { productBaselines } from "../repos/owner-decision-baselines";
import {
  businessFunctions,
  deliverableTypes,
  documentAnnotationComments,
  documentAnnotations,
  documentReviewSubmissions,
  documentRevisions,
  documents,
  pipelines,
  requestReviewObligations,
  requestThreadSources,
  requestThreadAttempts,
  requestThreadMessages,
  requestThreads,
  routines,
  runs,
  skills,
  skillVersions,
  taskActivity,
  taskComments,
  taskInteractions,
  tasks,
  workProductActivity,
  workProductInternalReleases,
  workEvidenceTargets,
  workProductEvidence,
  workProductLookbackHistory as earlier,
  type workProductLookbacks,
  workProducts,
  type Executor,
} from "@hindsightai/db";
import { and, desc, eq, inArray, isNotNull, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { REVIEW, type ReviewRecord } from "./assignment-delivery";
import { mailRecipient } from "../repos/mail-recipient";
import { lookbackThreadScope } from "./lookback-thread-scope";
import { lookbackToolFailures } from "./lookback-run-evidence";
import type { Fact } from "./triggered-tasks";

type Receipt = typeof workProductLookbacks.$inferSelect;

const summary = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim().slice(0, 180);

/** Compact pointers for the review task and the same case-scoped reference set for completion validation. */
export async function lookbackEvidence(
  tx: Executor,
  receipt: Receipt,
): Promise<{ facts: Fact[]; sourceRefs: string[]; sourceLinks: Record<string, string> }> {
  const { companyId, workProductId, businessFunctionId } = receipt;
  const [work] = await tx
    .select({ origin: workProducts.createdByTaskId, title: workProducts.title, stopReason: workProducts.stopReason, policyId: workProducts.finalPolicyId, approved: workProducts.approvedRevisionId })
    .from(workProducts)
    .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, workProductId)));
  if (!work) throw new Error("Lookback work product is missing");
  const taskFields = {
    id: tasks.id,
    identifier: tasks.identifier,
    title: tasks.title,
    status: tasks.status,
    stageId: tasks.workProductStageId,
    owner: tasks.assigneeId,
    note: tasks.noteSourceId,
  };
  const publicTask = and(isNull(tasks.conversationAgentId), isNull(mailRecipient));
  // An assignment may release several products. Reference the producing tasks
  // without adding sibling documents and their threads to this case.
  const producers = await tx.selectDistinct({ id: tasks.id, identifier: tasks.identifier, title: tasks.title })
    .from(workProductInternalReleases)
    .innerJoin(documentRevisions, eq(documentRevisions.id, workProductInternalReleases.revisionId))
    .innerJoin(tasks, eq(tasks.id, documentRevisions.taskId))
    .where(and(eq(workProductInternalReleases.companyId, companyId),
      eq(workProductInternalReleases.workProductId, workProductId), eq(documentRevisions.companyId, companyId),
      eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, businessFunctionId), publicTask));
  const productTasks = await tx
    .select(taskFields)
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, workProductId), publicTask))
    .orderBy(tasks.createdAt);
  // A delegated review can belong to a product task without occupying a stage on the product.
  const productIds = productTasks.map((t) => t.id);
  const delegated = await tx.select(taskFields).from(tasks).where(and(
    eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, businessFunctionId), isNull(tasks.workProductId), publicTask,
    inArray(tasks.parentTaskId, productIds),
  )).orderBy(tasks.createdAt);
  const taskIds = [...productIds, ...delegated.map((task) => task.id)];
  const failures = await lookbackToolFailures(tx, companyId, taskIds);
  const activity = await tx
    .select({ from: workProductActivity.fromStageId, to: workProductActivity.toStageId })
    .from(workProductActivity)
    .where(and(eq(workProductActivity.companyId, companyId), eq(workProductActivity.workProductId, workProductId)))
    .orderBy(workProductActivity.createdAt);
  const reached = new Set(activity.flatMap((a) => [a.from, a.to]).filter(Boolean));
  const threads = await tx
    .select({ id: requestThreads.id, subject: requestThreads.subject })
    .from(requestThreads)
    .where(lookbackThreadScope(receipt))
    .orderBy(requestThreads.createdAt);
  const threadIds = threads.map((t) => t.id);
  // A legacy task interaction can also be the source of a recipient-private inbox exchange.
  const noHiddenThread = sql`not exists (select 1 from ${requestThreads}
    where ${requestThreads.companyId} = ${companyId} and ${notInArray(requestThreads.id, threadIds)}
    and (exists (select 1 from ${requestThreadSources} where ${requestThreadSources.threadId} = ${requestThreads.id}
      and ${requestThreadSources.sourceKind} = 'interaction' and ${requestThreadSources.sourceId} = ${taskInteractions.id}::text)
    or exists (select 1 from ${requestThreadAttempts} where ${requestThreadAttempts.threadId} = ${requestThreads.id}
      and ${requestThreadAttempts.sourceKind} = 'interaction' and ${requestThreadAttempts.sourceId} = ${taskInteractions.id}::text)
    or exists (select 1 from ${requestReviewObligations} where ${requestReviewObligations.threadId} = ${requestThreads.id}
      and ${requestReviewObligations.interactionId} = ${taskInteractions.id})))`;
  const interactions = await tx
    .select({ id: taskInteractions.id, title: taskInteractions.title, status: taskInteractions.status, taskId: taskInteractions.taskId })
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), inArray(taskInteractions.taskId, taskIds), noHiddenThread))
    .orderBy(taskInteractions.createdAt);
  const verdictRows = await tx
    .select({
      id: taskActivity.id,
      taskId: taskActivity.taskId,
      status: sql<string | null>`${taskActivity.data}->>'status'`,
      interactionId: sql<string | null>`${taskActivity.data}->>'interactionId'`,
      note: sql<string | null>`left(${taskActivity.data}->>'note', 180)`,
      actor: taskActivity.actorKind,
      submissionId: sql<string | null>`${taskActivity.data} #>> '{documentReview,submissionId}'`,
    })
    .from(taskActivity)
    .where(and(eq(taskActivity.companyId, companyId), inArray(taskActivity.taskId, taskIds), eq(taskActivity.kind, "approval_decided")))
    .orderBy(taskActivity.createdAt, taskActivity.id);
  const interactionIds = new Set(interactions.map((i) => i.id));
  const originalRevision = alias(documentRevisions, "original_review_revision");
  const reviewerRevision = alias(documentRevisions, "reviewer_review_revision");
  const documentReviews = await tx.select({
    id: documentReviewSubmissions.id, interactionId: documentReviewSubmissions.interactionId,
    taskId: documentReviewSubmissions.taskId, documentId: documentReviewSubmissions.documentId, outcome: documentReviewSubmissions.outcome,
    actorId: documentReviewSubmissions.actorId,
    originalId: originalRevision.id, originalNumber: originalRevision.revisionNumber,
    reviewerId: reviewerRevision.id, reviewerNumber: reviewerRevision.revisionNumber,
  }).from(documentReviewSubmissions)
    .innerJoin(originalRevision, eq(originalRevision.id, documentReviewSubmissions.originalRevisionId))
    .innerJoin(reviewerRevision, eq(reviewerRevision.id, documentReviewSubmissions.reviewerRevisionId))
    .where(and(eq(documentReviewSubmissions.companyId, companyId),
      inArray(documentReviewSubmissions.interactionId, [...interactionIds]),
      or(isNull(documentReviewSubmissions.threadId), inArray(documentReviewSubmissions.threadId, threadIds))))
    .orderBy(documentReviewSubmissions.createdAt);
  const passageThreads = await tx.select({
    id: documentAnnotations.id, reviewId: documentAnnotations.reviewSubmissionId, documentId: documentAnnotations.documentId,
    quote: sql<string>`left(${documentAnnotations.quote}, 120)`, resolvedAt: documentAnnotations.resolvedAt,
  }).from(documentAnnotations).where(and(eq(documentAnnotations.companyId, companyId),
    inArray(documentAnnotations.reviewSubmissionId, documentReviews.map(r => r.id)))).orderBy(documentAnnotations.createdAt);
  const responses = await tx.select({
    annotationId: documentAnnotations.id, documentId: documentAnnotations.documentId, authorId: documentAnnotationComments.authorId,
    kind: documentAnnotationComments.responseKind, revisionId: documentRevisions.id, revisionNumber: documentRevisions.revisionNumber,
    body: sql<string>`left(${documentAnnotationComments.body}, 120)`,
  }).from(documentAnnotationComments)
    .innerJoin(documentAnnotations, eq(documentAnnotations.id, documentAnnotationComments.annotationId))
    .leftJoin(documentRevisions, and(eq(documentRevisions.id, documentAnnotationComments.responseRevisionId),
      eq(documentRevisions.documentId, documentAnnotations.documentId), eq(documentRevisions.companyId, companyId)))
    .where(and(eq(documentAnnotationComments.companyId, companyId), isNotNull(documentAnnotationComments.responseKind),
      inArray(documentAnnotations.id, passageThreads.map(thread => thread.id))))
    .orderBy(documentAnnotationComments.createdAt, documentAnnotationComments.id);
  const rounds = new Map<string, number>();
  const verdicts = verdictRows.flatMap((v) => {
    const round = (rounds.get(v.taskId) ?? 0) + 1;
    rounds.set(v.taskId, round);
    return !v.interactionId || interactionIds.has(v.interactionId) ? [{ ...v, source: `verdict:${v.taskId}:r${round}` }] : [];
  });
  const messages = await tx
    .select({
      id: requestThreadMessages.id,
      thread: requestThreadMessages.threadId,
      body: sql<string>`left(${requestThreadMessages.body}, 180)`,
      sender: requestThreadMessages.sender,
      attempt: requestThreadAttempts.status,
      outcome: sql<string | null>`left(${requestThreadAttempts.outcome}, 180)`,
      review: requestThreadAttempts.review,
    })
    .from(requestThreadMessages)
    .leftJoin(requestThreadAttempts, eq(requestThreadAttempts.messageId, requestThreadMessages.id))
    .where(
      and(
        eq(requestThreadMessages.companyId, companyId),
        inArray(
          requestThreadMessages.threadId,
          threads.map((t) => t.id),
        ),
      ),
    )
    .orderBy(requestThreadMessages.sequence);
  const comments = await tx
    .select({ id: taskComments.id, taskId: taskComments.taskId, body: sql<string>`left(${taskComments.body}, 180)` })
    .from(taskComments)
    .where(
      and(
        eq(taskComments.companyId, companyId),
        inArray(taskComments.taskId, taskIds),
        eq(taskComments.authorKind, "user"),
        isNull(taskComments.sourceTrust),
      ),
    )
    .orderBy(taskComments.createdAt);
  const noteIds = [
    ...comments.map((c) => "comment:" + c.id),
    ...messages.map((m) => "inbox:" + m.id),
    ...interactions.map((i) => "answer:" + i.id),
    ...taskIds.map((id) => "brief:" + id),
    ...verdicts.map((v) => v.source),
  ];
  // Older review notes identify a round on the product task, e.g. verdict:<task uuid>:r2.
  const followups = await tx
    .select(taskFields)
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, businessFunctionId), publicTask, inArray(tasks.noteSourceId, noteIds)))
    .orderBy(tasks.createdAt);
  const reviewTaskId = receipt.leadTaskId;
  const reviewFollowups = reviewTaskId
    ? await tx
        .select(taskFields)
        .from(tasks)
        .where(
          and(
            eq(tasks.companyId, companyId),
            eq(tasks.businessFunctionId, businessFunctionId),
            publicTask,
            or(
              eq(tasks.parentTaskId, reviewTaskId),
              inArray(
                tasks.createdByRunId,
                tx
                  .select({ id: runs.id })
                  .from(runs)
                  .where(and(eq(runs.companyId, companyId), eq(runs.taskId, reviewTaskId))),
              ),
            ),
          ),
        )
        .orderBy(tasks.createdAt)
    : [];
  const linkedIds = [...taskIds, ...followups.map((t) => t.id), ...reviewFollowups.map((t) => t.id)];
  if (reviewTaskId) linkedIds.push(reviewTaskId);
  const previousDocument = alias(documentRevisions, "previous_document_revision");
  const previousSkill = alias(skillVersions, "previous_skill_version");
  const revisions = await tx
    .select({
      id: documentRevisions.id,
      documentId: documents.id,
      previousId: previousDocument.id,
      directionAccounts: documentRevisions.directionAccounts,
      title: documents.title, key: documents.key, createdAt: documentRevisions.createdAt,
      authorKind: documentRevisions.authorKind, authorId: documentRevisions.authorId,
      number: documentRevisions.revisionNumber,
      taskId: documentRevisions.taskId,
    })
    .from(documentRevisions)
    .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
    .leftJoin(
      previousDocument,
      and(
        eq(previousDocument.companyId, companyId),
        eq(previousDocument.documentId, documentRevisions.documentId),
        eq(previousDocument.revisionNumber, sql`${documentRevisions.revisionNumber} - 1`),
      ),
    )
    .where(
      and(
        eq(documentRevisions.companyId, companyId),
        eq(documents.companyId, companyId),
        ne(documents.key, "lookback"),
        or(
          and(eq(documents.ownerKind, "work_product"), eq(documents.ownerId, workProductId)),
          and(
            inArray(documentRevisions.taskId, linkedIds),
            or(
              and(eq(documents.ownerKind, "company"), eq(documents.ownerId, companyId)),
              and(eq(documents.ownerKind, "task"), inArray(documents.ownerId, linkedIds)),
              and(
                eq(documents.ownerKind, "pipeline"),
                or(
                  inArray(
                    documents.ownerId,
                    tx
                      .select({ id: pipelines.id })
                      .from(pipelines)
                      .where(and(eq(pipelines.companyId, companyId), eq(pipelines.businessFunctionId, businessFunctionId))),
                  ),
                  inArray(
                    documents.ownerId,
                    tx
                      .select({ id: businessFunctions.pipelineId })
                      .from(businessFunctions)
                      .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, businessFunctionId))),
                  ),
                  inArray(
                    documents.ownerId,
                    tx
                      .select({ id: deliverableTypes.pipelineId })
                      .from(deliverableTypes)
                      .where(and(eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.businessFunctionId, businessFunctionId))),
                  ),
                ),
              ),
              and(
                eq(documents.ownerKind, "routine"),
                inArray(
                  documents.ownerId,
                  tx
                    .select({ id: routines.id })
                    .from(routines)
                    .where(and(eq(routines.companyId, companyId), eq(routines.businessFunctionId, businessFunctionId))),
                ),
              ),
            ),
          ),
        ),
      ),
    )
    .orderBy(desc(documentRevisions.createdAt), desc(documentRevisions.revisionNumber));
  const versions = await tx
    .select({
      previousId: previousSkill.id,
      id: skillVersions.id,
      skillId: skills.id,
      name: skills.name,
      number: skillVersions.versionNumber,
      taskId: skillVersions.taskId,
    })
    .from(skillVersions)
    .innerJoin(skills, eq(skills.id, skillVersions.skillId))
    .leftJoin(
      previousSkill,
      and(
        eq(previousSkill.companyId, companyId),
        eq(previousSkill.skillId, skillVersions.skillId),
        eq(previousSkill.versionNumber, sql`${skillVersions.versionNumber} - 1`),
      ),
    )
    .where(
      and(
        eq(skillVersions.companyId, companyId),
        or(isNull(skills.teamId), eq(skills.teamId, receipt.teamId)),
        inArray(skillVersions.taskId, linkedIds),
      ),
    )
    .orderBy(desc(skillVersions.createdAt), desc(skillVersions.versionNumber));
  const [usage] = await tx
    .select({
      runs: sql<number>`count(*)::integer`,
      measured: sql<number>`count(${runs.usage})::integer`,
      inputs: sql<string>`sum((${runs.usage}->>'inputTokens')::bigint)`,
      outputs: sql<string>`sum((${runs.usage}->>'outputTokens')::bigint)`,
    })
    .from(runs)
    .where(and(eq(runs.companyId, companyId), inArray(runs.taskId, taskIds)));
  const facts: Fact[] = [];
  const sourceLinks: Record<string, string> = {};
  const ref = (kind: string, id: string, path: string) => {
    const key = `${kind}:${id}`;
    sourceLinks[key] = `/api/v1/companies/${companyId}/${path}`;
    return `[${key}](${sourceLinks[key]})`;
  };
  function list(label: string, lines: string[]) {
    // Keep the task brief small even when the product has hundreds of revisions or requests.
    let remaining = 1700;
    const shown: string[] = [];
    for (const line of lines) {
      if (line.length > remaining) break;
      shown.push(line);
      remaining -= line.length + 4;
    }
    if (shown.length < lines.length) shown.push(`${lines.length - shown.length} more. Read the work-product source for the full index.`);
    if (shown.length) facts.push([label, shown]);
  }
  if (receipt.generation > 1) {
    const previous = await tx.select({ closedAt: earlier.closedAt, outcome: earlier.terminalOutcome, disposition: earlier.disposition,
      revision: documentRevisions.id, doc: documentRevisions.documentId, number: documentRevisions.revisionNumber }).from(earlier)
      .leftJoin(documentRevisions, and(eq(documentRevisions.id, earlier.reportRevisionId), eq(documentRevisions.companyId, companyId)))
      .where(and(eq(earlier.companyId, companyId), eq(earlier.teamId, receipt.teamId), eq(earlier.businessFunctionId, businessFunctionId),
        eq(earlier.workProductId, workProductId), lt(earlier.generation, receipt.generation))).orderBy(desc(earlier.generation));
    list("Earlier reviews of this work", previous.map(r => `${r.outcome} at ${r.closedAt.toISOString()} · ${r.disposition ?? "unfinished"} ${r.revision ? ref("revision", r.revision, `documents/${r.doc}/revisions/${r.number}`) : ""}`));
  }
  const terminalEvents = await tx.select({ id: workProductActivity.id, note: workProductActivity.note,
    kind: workProductActivity.kind, createdAt: workProductActivity.createdAt }).from(workProductActivity)
    .where(and(eq(workProductActivity.companyId, companyId), eq(workProductActivity.workProductId, workProductId),
      inArray(workProductActivity.kind, ["outcome_confirmed", "outcome_corrected"])))
    .orderBy(desc(workProductActivity.createdAt), desc(workProductActivity.id));
  list("Outcome confirmations and corrections", terminalEvents.map(event =>
    `${ref("activity", event.id, `work-products/${workProductId}`)} ${event.createdAt.toISOString()} ${event.kind}: ${summary(event.note)}`));
  const observations = await tx.select({ id: workProductEvidence.id, policyId: workProductEvidence.policyId,
    actorId: workProductEvidence.actorId, reporter: workProductEvidence.reporter, observedAt: workProductEvidence.observedAt,
    recordedAt: workProductEvidence.recordedAt, sourceDocumentRevisionId: workProductEvidence.sourceDocumentRevisionId,
    precision: sql<string | null>`${workProductEvidence.sourceRecord}->>'publicationTimePrecision'`,
    recordedBy: sql<string | null>`case when ${workProductEvidence.sourceRecord}->>'kind' = 'owner_publication_report' then ${workProductEvidence.sourceRecord}->>'recordedBy' end`,
    reportedAt: sql<string | null>`case when ${workProductEvidence.sourceRecord}->>'kind' = 'owner_publication_report' then ${workProductEvidence.sourceRecord}->>'reportedAt' end`,
    current: workEvidenceTargets.observationId }).from(workProductEvidence)
    .leftJoin(workEvidenceTargets, and(eq(workEvidenceTargets.observationId, workProductEvidence.id),
      eq(workEvidenceTargets.workProductId, workProductId), eq(workEvidenceTargets.companyId, companyId)))
    .where(and(eq(workProductEvidence.companyId, companyId), eq(workProductEvidence.workProductId, workProductId)))
    .orderBy(desc(workProductEvidence.recordedAt), desc(workProductEvidence.id));
  const revisionLink = (id: string | null) => {
    const r = id && revisions.find(revision => revision.id === id);
    return r ? ref("revision", r.id, `documents/${r.documentId}/revisions/${r.number}`) : null;
  };
  const outcome = await readWorkOutcome(tx, companyId, workProductId);
  if (outcome?.handedOverAt) facts.push(["Handoff", outcome.handedOverAt]);
  const legacyReceipt = !work.policyId && outcome?.confirmedAt
    ? revisions.find(r => r.key === "publication-receipt" && r.authorKind === "user" && r.createdAt.toISOString() === outcome.confirmedAt)
    : undefined;
  const observation = observations.find(item => item.current && item.policyId === work.policyId);
  const datedOutcome = (at: Date, precision?: string | null) => precision === "day" ? "on " + at.toISOString().slice(0, 10)
    : precision === "observed_by" ? "by " + at.toISOString() + " (exact time unknown)" : "at " + at.toISOString();
  const observationText = (item: typeof observations[number]) =>
    `${ref("observation", item.id, `work-products/${workProductId}`)} · ${item.reporter} ${item.actorId} · observed ${datedOutcome(item.observedAt, item.precision)} · recorded ${item.recordedAt.toISOString()}${item.recordedBy ? " by agent " + item.recordedBy : ""}${item.reportedAt ? " · owner reported " + item.reportedAt : ""}`;
  if (observation) facts.push(["Terminal observation", observationText(observation)]);
  else if (legacyReceipt) facts.push(["Terminal observation", `person ${legacyReceipt.authorId} · observed ${outcome?.completedAt} · recorded ${outcome?.confirmedAt}`]);
  list("Earlier observations", observations.filter(item => item.id !== observation?.id).map(observationText));
  const supporting = [revisionLink(work.approved), revisionLink(observation?.sourceDocumentRevisionId ?? legacyReceipt?.id ?? null)].filter(Boolean);
  if (supporting.length) facts.push(["Delivered revision and supporting receipt", supporting.join(" · ")]);
  const baselines = await productBaselines(tx, companyId, workProductId);
  list("Accepted owner decisions", baselines.map(item =>
    `${ref("inbox", item.id, "mailbox/conversations/" + item.threadId)} ${item.scope}: ${summary(item.approved)}${item.supersedes ? " (amends " + item.supersedes + ")" : ""}`));
  facts.push(
    ["Work product", `${work.title} (${ref("work_product", workProductId, `work-products/${workProductId}`)})`],
    ["Outcome", `${receipt.terminalOutcome} ${datedOutcome(receipt.closedAt, receipt.terminalOutcome === "published" ? observation?.precision : null)} ${summary(work.stopReason)}`.trim()],
  );
  list(
    "Pipeline stages at closure",
    receipt.stages.map((s) => `${s.name} (${s.id}) — ${reached.has(s.id) ? "reached" : "no recorded entry"}`),
  );
  if (work.origin && (await producerOf(tx, companyId, workProductId))?.mode === "assignment") {
    // An ordinary producer has no assignment review document. Its task
    // remains a valid source, without importing the other outputs' evidence.
    const [origin] = await tx.select({ id: tasks.id, identifier: tasks.identifier, title: tasks.title })
      .from(tasks).where(and(eq(tasks.id, work.origin), eq(tasks.companyId, companyId),
        eq(tasks.businessFunctionId, businessFunctionId), publicTask));
    if (origin && !producers.some(t => t.id === origin.id)) producers.push(origin);
    // Use the historical revision at closure. Later edits cannot rewrite this case.
    const [record] = await tx.select({ body: documentRevisions.body, identifier: tasks.identifier })
      .from(tasks).innerJoin(documents, and(eq(documents.ownerId, tasks.id), eq(documents.ownerKind, "task"),
        eq(documents.companyId, companyId), eq(documents.key, REVIEW)))
      .innerJoin(documentRevisions, eq(documentRevisions.documentId, documents.id))
      .where(and(eq(tasks.id, work.origin), eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, businessFunctionId),
        publicTask, sql`${documentRevisions.createdAt} <= ${receipt.closedAt.toISOString()}`))
      .orderBy(desc(documentRevisions.createdAt), desc(documentRevisions.id)).limit(1);
    if (record) {
      const review = JSON.parse(record.body) as ReviewRecord;
      const entry = review.inventory.find(i => i.workProductId === workProductId);
      if (entry && review.status === "accepted") list("Assignment delivery", [
        review.inventory.length + " verified results. This result: " + entry.key + ", revision " + entry.revisionId,
        "Reviewer assessment: " + summary(review.assessment ?? null),
        "Delivery is not evidence of business impact. Check measured outcomes separately.",
      ]);
    }
  }
  if (producers.length) list("Assignments that produced released revisions", producers.map(
    t => `${ref("task", t.id, `tasks/${t.id}`)} ${t.identifier} ${summary(t.title)}`,
  ));
  list(
    "Product tasks",
    productTasks.map(
      (t) => `${ref("task", t.id, `tasks/${t.id}`)} ${t.identifier} ${summary(t.title)} [${t.status}, stage ${t.stageId ?? "unknown"}]`,
    ),
  );
  list(
    "Delegated assignments",
    delegated.map((t) => `${ref("task", t.id, `tasks/${t.id}`)} ${t.identifier} ${summary(t.title)}`),
  );
  list(
    "Failed tool calls",
    failures.map((f) => `${ref("failure", f.id, `runs/${f.runId}/events?after=${f.seq - 1}&limit=1`)} run:${f.runId} task:${f.taskId} event ${f.seq}: ${f.tool} failed`),
  );
  list(
    "Review decisions",
    interactions.map((i) => `${ref("interaction", i.id, `tasks/${i.taskId}/interactions`)} ${summary(i.title)} [${i.status}, task:${i.taskId}]`),
  );
  list(
    "Approval history",
    verdicts.map((v) => `${ref("decision", v.id, `tasks/${v.taskId}/thread`)} ${v.actor} ${v.status ?? ""} ${summary(v.note)}`),
  );
  const decisionBySubmission = new Map(verdicts.filter(v => v.submissionId).map(v => [v.submissionId, v.id]));
  list("Inline document reviews", documentReviews.map(r => {
    const id = decisionBySubmission.get(r.id);
    const decision = id ? ref("decision", id, `tasks/${r.taskId}/thread`) : ref("interaction", r.interactionId, `tasks/${r.taskId}/interactions`);
    return `${decision} ${r.outcome} by user ${r.actorId} · submitted ${ref("revision", r.originalId, `documents/${r.documentId}/revisions/${r.originalNumber}`)} · reviewer version ${ref("revision", r.reviewerId, `documents/${r.documentId}/revisions/${r.reviewerNumber}`)}`;
  }));
  const approvalNotes = new Set(documentReviews.filter(r => r.outcome === "approve").map(r => r.id));
  list("Review passages and responses", passageThreads.map(a => {
    const state = a.reviewId && approvalNotes.has(a.reviewId) ? "approval note" : a.resolvedAt ? "accepted" : "open";
    return `${ref("annotation", a.id, `documents/${a.documentId}/annotations/${a.id}`)} ${state} “${summary(a.quote)}”`;
  }));
  list("Responses to review comments", responses.map(r => {
    const thread = ref("annotation", r.annotationId, `documents/${r.documentId}/annotations/${r.annotationId}`);
    const change = r.revisionId && r.revisionNumber ? " " + ref("revision", r.revisionId, `documents/${r.documentId}/revisions/${r.revisionNumber}`) : "";
    return `${thread} agent ${r.authorId} ${r.kind}: ${summary(r.body)}${change}`;
  }));
  list(
    "Request threads",
    threads.map((t) => `${ref("thread", t.id, `mailbox/conversations/${t.id}`)} ${summary(t.subject)}`),
  );
  list(
    "Request history",
    messages
      .filter((m) => m.attempt || m.sender.kind !== "agent")
      .map(
        (m) =>
          `${ref("inbox", m.id, `mailbox/conversations/${m.thread}`)} thread:${m.thread} ${m.sender.role} ${m.attempt ?? "reply"} ${summary(m.outcome ?? m.body)}${m.review?.workProductId === workProductId ? " revision:" + m.review.revisionId : ""}`,
      ),
  );
  list(
    "Boss comments",
    comments.map((c) => `${ref("comment", c.id, `tasks/${c.taskId}/thread`)} ${summary(c.body)}`),
  );
  list(
    "Feedback follow-ups",
    followups.map(
      (t) =>
        `${ref("task", t.id, `tasks/${t.id}`)} ${t.identifier} ${summary(t.title)} [${t.status}, owner ${t.owner ?? "unassigned"}] from ${t.note}`,
    ),
  );
  list(
    "Lookback follow-ups",
    reviewFollowups.map(
      (t) => `${ref("task", t.id, `tasks/${t.id}`)} ${t.identifier} ${summary(t.title)} [${t.status}, owner ${t.owner ?? "unassigned"}]`,
    ),
  );
  list("How revised passages followed owner direction", revisions.flatMap(revision =>
    (revision.directionAccounts ?? []).map(account =>
      `${ref("revision", revision.id, `documents/${revision.documentId}/revisions/${revision.number}`)} · baseline ${account.baselineId}: ${summary(account.explanation)} · ${account.passages.map(summary).join(" / ")}`)));
  list(
    "Document revisions",
    revisions.map(
      (r) =>
        `${ref("revision", r.id, `documents/${r.documentId}/revisions/${r.number}`)} ${summary(r.title)} v${r.number} ${r.authorKind ?? "unknown"} ${r.authorId ?? ""} ${r.taskId ? "task:" + r.taskId : ""}${r.previousId ? " previous " + ref("revision", r.previousId, `documents/${r.documentId}/revisions/${r.number - 1}`) : ""}`,
    ),
  );
  list(
    "Skill revisions",
    versions.map(
      (r) =>
        `${ref("skill_version", r.id, `skills/${r.skillId}/versions/${r.number}/files`)} ${summary(r.name)} v${r.number} task:${r.taskId}${r.previousId ? " previous " + ref("skill_version", r.previousId, `skills/${r.skillId}/versions/${r.number - 1}/files`) : ""}`,
    ),
  );
  if (usage?.runs) facts.push(["Recorded runs", String(usage.runs)]);
  if (usage?.measured)
    facts.push(["Recorded usage", `${usage.inputs} input and ${usage.outputs} output tokens across ${usage.measured} runs with usage`]);
  facts.push(["Read evidence", "Call read_lookback_source with a sourceRef from this case to read the original."]);
  return { facts, sourceRefs: Object.keys(sourceLinks), sourceLinks };
}
