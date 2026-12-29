import { and, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { businessFunctions, documents, documentRevisions, taskActivity, tasks, type Executor } from "@hindsightai/db";
import type { FunctionDashboardLifecycle } from "@hindsightai/shared";
import { REVIEW, SPEC, ReviewRecord, SpecRecord } from "./assignment-review";
import { responsibilityCreation } from "./assignment-origin";
import { mailRecipient } from "./mail-recipient";

type Decision = NonNullable<FunctionDashboardLifecycle["reviewedDecision"]>;

/** One snapshot for all visible threads. Only the last review at close can pin the specification. */
export async function reviewedDecisions(db: Executor, companyId: string,
  scope: { functionId: string } | { assignmentIds: string[] }) {
  const decisions = new Map<string, Decision>();
  if ("assignmentIds" in scope && !scope.assignmentIds.length) return decisions;
  const spec = alias(documentRevisions, "pinned_spec");
  const decision = alias(documentRevisions, "pinned_decision");
  const source = alias(documents, "decision_source");
  // A corrupt record cannot hide the inbox or cause a fallback to a newer plan.
  const json = (body: typeof documentRevisions.body | typeof spec.body) =>
    sql`case when pg_input_is_valid(${body}, 'jsonb') then ${body}::jsonb end`;
  const release = db.select({ record: json(documentRevisions.body).as("record") })
    .from(documents).innerJoin(documentRevisions, and(eq(documentRevisions.documentId, documents.id),
      eq(documentRevisions.companyId, companyId), lte(documentRevisions.createdAt, tasks.completedAt)))
    .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "task"),
      eq(documents.ownerId, tasks.id), eq(documents.key, REVIEW)))
    .orderBy(desc(documentRevisions.createdAt), desc(documentRevisions.id)).limit(1).as("release_review");
  const rows = await db.select({ id: tasks.id, review: release.record, specification: json(spec.body),
    documentId: source.id, revisionId: decision.id, revisionNumber: decision.revisionNumber }).from(tasks)
    .innerJoin(businessFunctions, and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, tasks.businessFunctionId)))
    .innerJoin(taskActivity, and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, tasks.id), responsibilityCreation))
    .innerJoinLateral(release, sql`true`)
    .innerJoin(documents, and(eq(documents.companyId, companyId), eq(documents.ownerKind, "task"),
      eq(documents.ownerId, tasks.id), eq(documents.key, SPEC)))
    .innerJoin(spec, and(eq(spec.companyId, companyId), eq(spec.documentId, documents.id),
      sql`${spec.id}::text = ${release.record}->>'specRevisionId'`))
    .innerJoin(source, and(eq(source.companyId, companyId), eq(source.ownerKind, "pipeline"),
      eq(source.ownerId, businessFunctions.pipelineId)))
    .innerJoin(decision, and(eq(decision.companyId, companyId), eq(decision.documentId, source.id),
      sql`${decision.id}::text = (${json(spec.body)}) #>> '{spec,responsibility,decisionRevisionId}'`))
    .where(and(eq(tasks.companyId, companyId), eq(tasks.status, "done"), isNull(tasks.conversationAgentId), isNull(mailRecipient),
      "functionId" in scope ? eq(tasks.businessFunctionId, scope.functionId) : inArray(tasks.id, scope.assignmentIds)))
    .orderBy(desc(tasks.completedAt), desc(tasks.id));
  for (const { id, review, specification, ...revision } of rows) {
    const verdict = ReviewRecord.safeParse(review).data;
    if (verdict?.status !== "accepted" || verdict.reviewedKind !== "ongoing") continue;
    const duty = SpecRecord.safeParse(specification).data?.spec.responsibility;
    if (duty?.kind === "ongoing") decisions.set(id, { summary: duty.decision, ...revision });
  }
  return decisions;
}
