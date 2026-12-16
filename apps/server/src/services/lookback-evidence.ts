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
  type workProductLookbacks,
  workProducts,
  type Executor,
} from "@hindsight-os/db";
import { and, desc, eq, inArray, isNotNull, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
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
    .select({ title: workProducts.title, stopReason: workProducts.stopReason })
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
      title: documents.title,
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
  const baselines = await productBaselines(tx, companyId, workProductId);
  list("Accepted owner decisions", baselines.map(item =>
    `${ref("inbox", item.id, "mailbox/conversations/" + item.threadId)} ${item.scope}: ${summary(item.approved)}${item.supersedes ? " (amends " + item.supersedes + ")" : ""}`));
  facts.push(
    ["Work product", `${work.title} (${ref("work_product", workProductId, `work-products/${workProductId}`)})`],
    ["Outcome", `${receipt.terminalOutcome} at ${receipt.closedAt.toISOString()} ${summary(work.stopReason)}`.trim()],
  );
  list(
    "Pipeline stages at closure",
    receipt.stages.map((s) => `${s.name} (${s.id}) — ${reached.has(s.id) ? "reached" : "no recorded entry"}`),
  );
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
