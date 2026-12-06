import { isDeepStrictEqual } from "node:util";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  agents,
  workProducts,
  workProductLookbacks,
  routines,
  businessFunctions,
  deliverableTypes,
  documentRevisions,
  documents,
  feedbackDecisions as bindings,
  feedbackDecisionRevisions as revisions,
  pipelineStages,
  pipelines,
  requestThreadMessages,
  requestThreads,
  taskInteractions,
  runs,
  rules,
  skillFiles,
  skillVersions,
  skills,
  tasks,
  type Database,
  type Executor,
} from "@hindsight-os/db";
import {
  ApprovePayload,
  Id,
  type FeedbackDecisionReport,
  type RecordFeedbackDecision,
  type ReflectOnLookbacksInput,
} from "@hindsight-os/shared";
import type { AgentPrincipal } from "../auth/current-actor";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { functionIdOfTask, leadOfFunction } from "../repos/function-of-task";
import { mailRecipient } from "../repos/mail-recipient";
import { bindFeedback } from "./feedback-bindings";
import type { PersonNotes, ReadNote } from "./person-notes";
import type { TeamBanks } from "./team-banks";

type Lead = AgentPrincipal & { runId: string };
type Entry = FeedbackDecisionReport["entries"][number];
type Binding = typeof bindings.$inferSelect;
const denied = () => new ForbiddenError("Only the assigned function lead can read or record this feedback.");
const invalid = () => new ValidationError("Cite the saved change from this feedback assignment.");
export const feedbackTags = (team: string, fn: string, stages: string[]) => [
  "kind:feedback_decision",
  "team:" + team,
  "business_function:" + fn,
  ...[...new Set(stages)].sort().map((id) => "stage:" + id),
];

async function assignment(tx: Executor, p: Lead) {
  if (!p.taskId) throw denied();
  const [task] = await tx
    .select()
    .from(tasks)
    .where(and(eq(tasks.companyId, p.companyId), eq(tasks.id, p.taskId)));
  if (!task || task.assigneeKind !== "agent" || task.assigneeId !== p.agentId || ["cancelled", "done"].includes(task.status))
    throw denied();
  const fn = await functionIdOfTask(tx, p.companyId, task.id);
  if (!fn || (await leadOfFunction(tx, p.companyId, fn)) !== p.agentId) throw denied();
  const [scope] = await tx
    .select()
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, p.companyId), eq(businessFunctions.id, fn)));
  if (!scope) throw denied();
  const stages = await tx
    .select({ id: pipelineStages.id })
    .from(pipelineStages)
    .innerJoin(pipelines, eq(pipelines.id, pipelineStages.pipelineId))
    .where(
      and(
        eq(pipelines.companyId, p.companyId),
        or(
          eq(pipelines.businessFunctionId, fn),
          scope.pipelineId ? eq(pipelines.id, scope.pipelineId) : undefined,
          inArray(
            pipelines.id,
            tx.select({ id: deliverableTypes.pipelineId }).from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, fn)),
          ),
        ),
      ),
    );
  return { task, fn, team: scope.teamId, stageIds: stages.map((s) => s.id) };
}

async function requireMemoryAssignment(db: Executor, p: Lead) {
  const scope = await assignment(db, p);
  const { task, fn, team } = scope;
  const [bound] = await db
    .select({ id: bindings.id })
    .from(bindings)
    .where(and(eq(bindings.companyId, p.companyId), eq(bindings.taskId, task.id), eq(bindings.functionId, fn), eq(bindings.teamId, team)))
    .limit(1);
  if (bound || task.noteSourceId) return scope;
  const [review] = await db
    .select({ id: workProductLookbacks.workProductId })
    .from(workProductLookbacks)
    .where(
      and(
        eq(workProductLookbacks.companyId, p.companyId),
        eq(workProductLookbacks.leadTaskId, task.id),
        eq(workProductLookbacks.businessFunctionId, fn),
        eq(workProductLookbacks.teamId, team),
        isNull(workProductLookbacks.retiredReason),
      ),
    );
  if (!review) throw denied();
  return scope;
}

async function allowedDocument(tx: Executor, b: Binding, doc: typeof documents.$inferSelect) {
  if (doc.companyId !== b.companyId || doc.sourceTrust) return false;
  const owner = doc.ownerId;
  switch (doc.ownerKind) {
    case "task": {
      const [task] = await tx
        .select({ id: tasks.id })
        .from(tasks)
        .where(
          and(eq(tasks.id, owner), eq(tasks.businessFunctionId, b.functionId), isNull(tasks.conversationAgentId), isNull(mailRecipient)),
        );
      return !!task;
    }
    case "work_product":
      return !!(
        await tx
          .select({ id: workProducts.id })
          .from(workProducts)
          .where(and(eq(workProducts.id, owner), eq(workProducts.businessFunctionId, b.functionId)))
      )[0];
    case "agent":
      return !!(
        await tx
          .select({ id: agents.id })
          .from(agents)
          .where(
            and(
              eq(agents.id, owner),
              eq(agents.teamId, b.teamId),
              or(eq(agents.businessFunctionId, b.functionId), isNull(agents.businessFunctionId)),
            ),
          )
      )[0];
    case "routine":
      return !!(
        await tx
          .select({ id: routines.id })
          .from(routines)
          .where(and(eq(routines.id, owner), eq(routines.businessFunctionId, b.functionId)))
      )[0];
    case "pipeline":
      return !!(
        await tx
          .select({ id: pipelines.id })
          .from(pipelines)
          .where(
            and(
              eq(pipelines.id, owner),
              or(
                eq(pipelines.businessFunctionId, b.functionId),
                inArray(
                  pipelines.id,
                  tx.select({ id: businessFunctions.pipelineId }).from(businessFunctions).where(eq(businessFunctions.id, b.functionId)),
                ),
                inArray(
                  pipelines.id,
                  tx
                    .select({ id: deliverableTypes.pipelineId })
                    .from(deliverableTypes)
                    .where(eq(deliverableTypes.businessFunctionId, b.functionId)),
                ),
              ),
            ),
          )
      )[0];
    default:
      return false;
  }
}

export async function shareableNote(tx: Executor, note: ReadNote) {
  if (note.taskId) {
    const [task] = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.companyId, note.companyId), eq(tasks.id, note.taskId), isNull(tasks.conversationAgentId), isNull(mailRecipient)));
    if (!task) return false;
  }
  if (note.sourceId.startsWith("inbox:")) {
    const [thread] = await tx
      .select({ id: requestThreads.id })
      .from(requestThreads)
      .innerJoin(requestThreadMessages, eq(requestThreads.id, requestThreadMessages.threadId))
      .where(
        and(
          eq(requestThreads.companyId, note.companyId),
          eq(requestThreadMessages.id, note.sourceId.slice(6)),
          eq(requestThreads.teamId, note.teamId),
          isNull(requestThreads.recipientUserId),
          inArray(requestThreads.readCapability, ["company:read", "decisions:answer", "approvals:decide", "tasks:write"]),
        ),
      );
    return !!thread;
  }
  return !!note.taskId;
}

export async function appliedEffect(
  tx: Executor,
  b: Binding,
  change: RecordFeedbackDecision["changes"][number],
  at: Date,
): Promise<Pick<Entry, "status" | "appliedBy" | "evidence">> {
  const ref = change.effect;
  if (ref.kind === "held_skill") {
    const [ask] = await tx
      .select()
      .from(taskInteractions)
      .where(and(eq(taskInteractions.id, ref.id), eq(taskInteractions.companyId, b.companyId)));
    const held = ApprovePayload.safeParse(ask?.payload).data?.effect;
    if (
      !ask ||
      ask.createdAt < at ||
      held?.kind !== "write_skill" ||
      held.taskId !== b.taskId ||
      held.teamId !== b.teamId ||
      !held.files.some((f) => f.body.includes(change.change))
    )
      throw invalid();
    const version = Id.safeParse(ask.result?.skillVersionId);
    if (ask.result?.effectState === "done" && version.success)
      return appliedEffect(tx, b, { ...change, effect: { kind: "skill_version", id: version.data } }, at);
    const waiting = ask.status === "pending" || ask.status === "change_requested";
    return { status: waiting ? ("pending" as const) : ("refused" as const), appliedBy: null, evidence: "interaction:" + ref.id };
  }
  if (ref.kind === "rule") {
    const [rule] = await tx
      .select()
      .from(rules)
      .where(
        and(
          eq(rules.companyId, b.companyId),
          eq(rules.id, ref.id),
          eq(rules.businessFunctionId, b.functionId),
          eq(rules.proposedOnTaskId, b.taskId),
        ),
      );
    if (!rule || rule.createdAt < at || rule.text !== change.change) throw invalid();
    const [next] = await tx
      .select()
      .from(rules)
      .where(and(eq(rules.companyId, b.companyId), eq(rules.replacesRuleId, rule.id)));
    const applied = next?.status === "active" && next.text === change.change;
    return {
      status: applied ? ("applied" as const) : next ? ("refused" as const) : ("pending" as const),
      appliedBy: applied ? next.createdById : null,
      evidence: "rule:" + (next?.id ?? rule.id),
    };
  }
  if (ref.kind === "skill_version") {
    const [row] = await tx
      .select({ v: skillVersions })
      .from(skillVersions)
      .innerJoin(skills, eq(skills.id, skillVersions.skillId))
      .where(
        and(
          eq(skillVersions.id, ref.id),
          eq(skillVersions.companyId, b.companyId),
          eq(skillVersions.taskId, b.taskId),
          eq(skills.teamId, b.teamId),
        ),
      );
    const files = row && (await tx.select({ body: skillFiles.body }).from(skillFiles).where(eq(skillFiles.versionId, ref.id)));
    if (!row || row.v.createdAt < at || !files?.some((f) => f.body.includes(change.change))) throw invalid();
    return { status: "applied" as const, appliedBy: row.v.authorId, evidence: "skill_version:" + ref.id };
  }
  const [row] = await tx
    .select({ v: documentRevisions, doc: documents })
    .from(documentRevisions)
    .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
    .where(
      and(
        eq(documentRevisions.companyId, b.companyId),
        eq(documentRevisions.id, ref.id),
        or(
          eq(documentRevisions.taskId, b.taskId),
          inArray(documentRevisions.runId, tx.select({ id: runs.id }).from(runs).where(eq(runs.taskId, b.taskId))),
        ),
        isNull(documents.sourceTrust),
      ),
    );
  if (!row || row.v.createdAt < at || !row.v.body.includes(change.change) || !(await allowedDocument(tx, b, row.doc))) throw invalid();
  return { status: "applied" as const, appliedBy: row.v.authorId, evidence: "revision:" + ref.id };
}

export async function latestReport(tx: Executor, b: Binding, number = b.revision) {
  const [revision] = await tx
    .select()
    .from(revisions)
    .where(and(eq(revisions.decisionId, b.id), eq(revisions.number, number)));
  return revision?.content;
}
export async function appendReport(tx: Executor, b: Binding, report: FeedbackDecisionReport) {
  const number = b.revision + 1;
  await tx.insert(revisions).values({ decisionId: b.id, number, content: report });
  const queued = report.entries.some((e) => e.scope === "ongoing" && e.status !== "refused");
  await tx
    .update(bindings)
    .set({ revision: number, nextDelivery: queued || b.delivered > 0 ? new Date() : null })
    .where(eq(bindings.id, b.id));
  return number;
}

export function createFeedbackDecisionStore(db: Database, notes: PersonNotes, banks: TeamBanks) {
  async function record(p: Lead, input: RecordFeedbackDecision) {
    return db.transaction(async (tx) => {
      const { task, fn, team, stageIds } = await assignment(tx, p);
      const note = await notes.readNoteWithin(tx, { companyId: p.companyId, sourceId: input.sourceId });
      if (!note || fn !== note.businessFunctionId || team !== note.teamId) throw denied();
      if (
        task.noteSourceId === note.sourceId ||
        (note.taskId === task.id && (note.sourceId.startsWith("comment:") || note.sentBackTo === p.agentId))
      )
        await bindFeedback(tx, note, task.id);
      const [b] = await tx
        .select()
        .from(bindings)
        .where(
          and(
            eq(bindings.companyId, p.companyId),
            eq(bindings.taskId, task.id),
            eq(bindings.sourceId, input.sourceId),
            eq(bindings.functionId, fn),
            eq(bindings.teamId, team),
          ),
        )
        .for("update");
      if (!b) throw denied();
      const before = await latestReport(tx, b);
      if (new Set(input.changes.map((c) => c.entryId)).size !== input.changes.length)
        throw new ValidationError("Give each change its own entry ID.");
      const entries: Entry[] = [];
      for (const c of input.changes) {
        if (c.stageIds.some((s) => !stageIds.includes(s))) throw invalid();
        if (c.decidedBy === "boss" && !note.text.includes(c.decisionQuote))
          throw new ValidationError("Quote the original feedback for a Boss decision.");
        if (c.supersedes) {
          const [other] = await tx
            .select()
            .from(bindings)
            .where(
              and(
                eq(bindings.id, c.supersedes.decisionId),
                eq(bindings.companyId, b.companyId),
                eq(bindings.functionId, fn),
                eq(bindings.teamId, team),
              ),
            );
          if (
            !other ||
            other.id === b.id ||
            !(await latestReport(tx, other))?.entries.some((e) => e.entryId === c.supersedes!.entryId && e.status === "applied")
          )
            throw invalid();
        }
        entries.push({ ...c, decidingId: c.decidedBy === "boss" ? note.personId : p.agentId, ...(await appliedEffect(tx, b, c, note.at)) });
      }
      if (before && isDeepStrictEqual(before.entries, entries)) return { decisionId: b.id, revision: b.revision };
      if (b.revision !== input.expectedRevision) throw new ConflictError("Read the current feedback decision before updating it.");
      if (before?.entries.some((e) => !entries.some((n) => n.entryId === e.entryId)))
        throw new ValidationError("Preserve the existing change entries.");
      if (!before && !entries.some((e) => e.scope === "ongoing" && e.status !== "refused")) return { decisionId: b.id, revision: 0 };
      const [sourceTask] = note.taskId
        ? await tx.select({ workProductId: tasks.workProductId }).from(tasks).where(eq(tasks.id, note.taskId))
        : [];
      const report = {
        sourceId: note.sourceId,
        taskId: note.taskId,
        workProductId: sourceTask?.workProductId ?? null,
        reviewedRevision: note.version?.revisionNumber ?? null,
        speaker: note.speaker,
        personId: note.personId,
        quote: note.text,
        at: note.at.toISOString(),
        entries,
      };
      return { decisionId: b.id, revision: await appendReport(tx, b, report) };
    });
  }
  async function context(p: Lead) {
    const { task, fn, team, stageIds } = await assignment(db, p);
    const sources = await db
      .select({ sourceId: bindings.sourceId, decisionId: bindings.id, revision: bindings.revision })
      .from(bindings)
      .where(
        and(eq(bindings.companyId, p.companyId), eq(bindings.taskId, task.id), eq(bindings.functionId, fn), eq(bindings.teamId, team)),
      );
    const versionIds = await db
      .select({ id: skillVersions.id, summary: skillVersions.summary })
      .from(skillVersions)
      .where(and(eq(skillVersions.taskId, task.id), eq(skillVersions.companyId, p.companyId)));
    const revisionIds = await db
      .select({ id: documentRevisions.id, summary: documentRevisions.summary })
      .from(documentRevisions)
      .where(
        and(
          or(
            eq(documentRevisions.taskId, task.id),
            inArray(documentRevisions.runId, db.select({ id: runs.id }).from(runs).where(eq(runs.taskId, task.id))),
          ),
          eq(documentRevisions.companyId, p.companyId),
        ),
      );
    const pendingSkills = await db
      .select({ id: taskInteractions.id })
      .from(taskInteractions)
      .where(
        and(
          eq(taskInteractions.companyId, p.companyId),
          sql`${taskInteractions.payload}->'effect'->>'kind' = 'write_skill' and ${taskInteractions.payload}->'effect'->>'taskId' = ${task.id}`,
        ),
      );
    return { sources, stageIds, skillVersions: versionIds, documentRevisions: revisionIds, heldSkills: pendingSkills };
  }
  async function source(p: Lead, id: string, revision: number) {
    const { fn, team, task } = await requireMemoryAssignment(db, p);
    const [b] = await db
      .select()
      .from(bindings)
      .where(and(eq(bindings.id, id), eq(bindings.companyId, p.companyId), eq(bindings.teamId, team), eq(bindings.functionId, fn)));
    if (b) {
      const note = await notes.readNote({ companyId: b.companyId, sourceId: b.sourceId });
      if (note && (b.taskId === task.id || (await shareableNote(db, note)))) {
        const r = await latestReport(db, b, revision);
        if (r) return r;
      }
    }
    throw new NotFoundError("Decision revision unavailable.");
  }
  async function reflect(p: Lead, input: ReflectOnLookbacksInput) {
    const { fn, team, stageIds } = await requireMemoryAssignment(db, p);
    if (input.stageIds.some((s) => !stageIds.includes(s))) throw invalid();
    const company = await findCompanyById(db, p.companyId);
    const target = company && (await banks.existing(company, team));
    const empty = { answer: "No earlier decisions with accessible evidence were found.", references: [] };
    if (!target) return empty;
    const result = await target.hindsight.reflect({
      bankId: target.bankId,
      question: input.question,
      tags: feedbackTags(team, fn, input.stageIds),
    });
    const ids = result.sources
      .map((s) => s.documentId)
      .filter((s) => s.startsWith("feedback_decision:"))
      .map((s) => s.slice(18))
      .filter((id) => Id.safeParse(id).success);
    const references: Array<{
      decisionId: string;
      revision: number;
      sourceId: string;
      entries: Array<{ entryId: string; evidence: string }>;
    }> = [];
    for (const id of new Set(ids)) {
      const [b] = await db
        .select()
        .from(bindings)
        .where(and(eq(bindings.id, id), eq(bindings.companyId, p.companyId), eq(bindings.functionId, fn), eq(bindings.teamId, team)));
      if (!b?.delivered) continue;
      const note = await notes.readNote({ companyId: p.companyId, sourceId: b.sourceId });
      if (!note || !(await shareableNote(db, note))) continue;
      const report = await latestReport(db, b, b.delivered);
      if (report)
        references.push({
          decisionId: id,
          revision: b.delivered,
          sourceId: b.sourceId,
          entries: report.entries.map((e) => ({ entryId: e.entryId, evidence: e.evidence })),
        });
    }
    if (!references.length || result.sources.some((s) => !references.some((r) => s.documentId === "feedback_decision:" + r.decisionId)))
      return empty;
    return { answer: result.text.slice(0, 4000), references };
  }
  async function evidence(p: Lead, id: string, revision: number, entryId: string) {
    const report = await source(p, id, revision);
    const entry = report.entries.find((e) => e.entryId === entryId);
    if (!entry) throw new NotFoundError("Change unavailable.");
    const [kind, ref] = entry.evidence.split(":");
    const missing = () => new NotFoundError("Original change evidence is unavailable.");
    const [b] = await db
      .select()
      .from(bindings)
      .where(and(eq(bindings.companyId, p.companyId), eq(bindings.id, id)));
    if (!b || !ref) throw missing();
    if (kind === "revision") {
      const [row] = await db
        .select({ v: documentRevisions, doc: documents })
        .from(documentRevisions)
        .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
        .where(and(eq(documentRevisions.companyId, p.companyId), eq(documentRevisions.id, ref)));
      if (!row || !(await allowedDocument(db, b, row.doc))) throw missing();
      return { reference: entry.evidence, title: row.doc.title, text: row.v.body, at: row.v.createdAt };
    }
    if (kind === "skill_version") {
      const [row] = await db
        .select({ skill: skills, v: skillVersions })
        .from(skillVersions)
        .innerJoin(skills, eq(skills.id, skillVersions.skillId))
        .where(and(eq(skillVersions.companyId, p.companyId), eq(skillVersions.id, ref), eq(skills.teamId, b.teamId)));
      if (!row) throw missing();
      const files = await db.select({ path: skillFiles.path, body: skillFiles.body }).from(skillFiles).where(eq(skillFiles.versionId, ref));
      return { reference: entry.evidence, title: row.skill.name, files, at: row.v.createdAt };
    }
    if (kind === "rule") {
      const [rule] = await db
        .select()
        .from(rules)
        .where(and(eq(rules.companyId, p.companyId), eq(rules.id, ref), eq(rules.businessFunctionId, b.functionId)));
      if (!rule) throw missing();
      return { reference: entry.evidence, text: rule.text, status: rule.status, at: rule.createdAt };
    }
    return { reference: entry.evidence, text: entry.change, status: entry.status };
  }
  return { record, context, source, reflect, evidence };
}
