import { authorizeMutation } from "../auth/run-authority";
import { isDeepStrictEqual } from "node:util";
import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import {
  agents,
  pipelineStages,
  documentRevisions,
  documents,
  feedbackDecisions as bindings,
  feedbackDecisionRevisions as revisions,
  routineRevisions,
  routines,
  rules,
  runs,
  skillFiles,
  skills,
  skillVersions,
  taskComments,
  taskInteractions,
  tasks,
  type Database,
  type Executor,
} from "@hindsightai/db";
import { Id, PLAN_DOCUMENT, type FeedbackCitationQuery, type FeedbackDecisionReport, type RecordFeedbackDecision, type ReflectOnLookbacksInput } from "@hindsightai/shared";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { bindFeedback } from "./feedback-bindings";
import { createPersonNotes, type PersonNotes, type ReadNote } from "./person-notes";
import type { TeamBanks } from "./team-banks";
import {
  allowedDocument,
  assignment,
  denied,
  requireMemoryAssignment,
  shareableNote,
  type Lead,
  type Binding,
} from "./feedback-decision-scope";
import { appliedEffect, listCitations, routineVersion, visibleReport } from "./feedback-decision-evidence";
type Entry = FeedbackDecisionReport["entries"][number];
export const feedbackTags = (team: string, fn: string, stages: string[]) => [
  "kind:feedback_decision",
  "team:" + team,
  "business_function:" + fn,
  ...[...new Set(stages)].sort().map((id) => "stage:" + id),
];

function submittedFields(e: Entry) {
  const { status: _status, decidingId: _decidingId, appliedBy: _appliedBy, evidence: _evidence, verifiedCitation: _citation, ...submitted } = e;
  return submitted;
}
function ownsFeedback(task: typeof tasks.$inferSelect, agentId: string, note: ReadNote) {
  return task.noteSourceId === note.sourceId || (note.taskId === task.id && (
    note.sourceId.startsWith("comment:") || note.inboxOwnerAgentId === agentId ||
    (note.sentBackTo === agentId && !task.workProductStageId && !task.workProductId)
  ));
}
export async function latestReport(tx: Executor, b: Binding, number = b.revision) {
  const [revision] = await tx
    .select()
    .from(revisions)
    .where(and(eq(revisions.decisionId, b.id), eq(revisions.number, number)));
  return revision?.content;
}
/** A stable citation that the assigned lead can use in a later work-product lookback. */
export async function feedbackCitation(
  tx: Executor,
  notes: PersonNotes,
  scope: { companyId: string; teamId: string; businessFunctionId: string },
  ref: string,
) {
  const [kind, id, number, extra] = ref.split(":");
  if (kind !== "feedback_decision" || !id || !Id.safeParse(id).success || !number || !/^[1-9]\d{0,8}$/.test(number) || extra !== undefined)
    return null;
  const [b] = await tx
    .select()
    .from(bindings)
    .where(
      and(
        eq(bindings.companyId, scope.companyId),
        eq(bindings.id, id),
        eq(bindings.teamId, scope.teamId),
        eq(bindings.functionId, scope.businessFunctionId),
      ),
    );
  if (!b) return null;
  const note = await notes.readNoteWithin(tx, { companyId: b.companyId, sourceId: b.sourceId });
  const report = await latestReport(tx, b, Number(number));
  if (!note || !report || !(await shareableNote(tx, note, b)) || !(await visibleReport(tx, b, report))) return null;
  return `/api/v1/agents/me/feedback-decisions/${id}/${number}`;
}
/** Keep the full source and sibling decisions in the audit trail only. */
export async function currentGuidance(tx: Executor, notes: PersonNotes, b: Binding, report: FeedbackDecisionReport) {
  const applied = report.entries.filter(e => e.scope === "ongoing" && e.status === "applied");
  if (!applied.length) return null;
  const note = await notes.readNoteWithin(tx, { companyId: b.companyId, sourceId: b.sourceId });
  if (!note || note.personId !== report.personId || !(await shareableNote(tx, note, b))) return null;
  const replaced = await tx.execute<{ id: string }>(sql`
    select entry->'supersedes'->>'entryId' as id
    from ${bindings} b join ${revisions} r on r.decision_id=b.id and r.number=b.revision
    cross join lateral jsonb_array_elements(r.content->'entries') entry
    where b.company_id=${b.companyId} and b.team_id=${b.teamId} and b.function_id=${b.functionId}
      and entry->>'scope'='ongoing' and entry->>'status'='applied'
      and entry->'supersedes'->>'decisionId'=${b.id}`);
  const entries = applied.filter(e => !replaced.some(r => r.id === e.entryId));
  const filtered = { ...report, quote: "", entries };
  return entries.length && await visibleReport(tx, b, filtered) ? filtered : null;
}

/** Link decisions to the actual product under review even before remote delivery. */
export async function productDecisionRefs(tx: Executor, scope: {
  companyId: string; teamId: string; businessFunctionId: string; workProductId: string;
}) {
  const rows = await tx.select({ binding: bindings, report: revisions.content }).from(bindings)
    .innerJoin(revisions, and(eq(revisions.decisionId, bindings.id), eq(revisions.number, bindings.revision)))
    .where(and(eq(bindings.companyId, scope.companyId), eq(bindings.teamId, scope.teamId),
      eq(bindings.functionId, scope.businessFunctionId), sql`${revisions.content}->>'workProductId' = ${scope.workProductId}`));
  const notes = createPersonNotes({ db: tx });
  const refs: string[] = [];
  for (const { binding, report } of rows) {
    const ref = `feedback_decision:${binding.id}:${binding.revision}`;
    if (report.entries.some(e => e.status === "applied") && await feedbackCitation(tx, notes, scope, ref)) refs.push(ref);
  }
  return refs;
}

/** Function document lines normally show only a title and a short edit note.
 * Supply the verified changes to current shared methods without forwarding the conversation. */
export async function methodChanges(tx: Executor, task: typeof tasks.$inferSelect, agentId: string, functionId: string) {
  if (task.assigneeKind !== "agent" || task.assigneeId !== agentId || task.status === "cancelled" || task.status === "done" ||
      (task.businessFunctionId && task.businessFunctionId !== functionId)) return [];
  const rows = await tx.select({ binding: bindings, report: revisions.content })
    .from(bindings)
    .innerJoin(revisions, and(eq(revisions.decisionId, bindings.id), eq(revisions.number, bindings.revision)))
    .innerJoin(agents, and(eq(agents.id, agentId), eq(agents.companyId, bindings.companyId), eq(agents.teamId, bindings.teamId)))
    .where(and(eq(bindings.companyId, task.companyId), eq(bindings.functionId, functionId),
      sql`exists (select 1 from jsonb_array_elements(${revisions.content}->'entries') e
        where e->>'scope'='ongoing' and e->>'status'='applied' and e->>'evidence' like 'revision:%')`))
    .orderBy(sql`${revisions.createdAt} desc`);
  if (!rows.length) return [];
  const ids = rows.flatMap(({report}) => report.entries.flatMap(e => e.effect.kind === "revision" ? [e.effect.id] : []));
  const docs = await tx.select({ revision: documents.currentRevisionId }).from(documents)
    .where(and(eq(documents.companyId, task.companyId), eq(documents.ownerKind, "pipeline"),
      ne(documents.key, PLAN_DOCUMENT.key), isNull(documents.sourceTrust), inArray(documents.currentRevisionId, ids)));
  const current = new Set(docs.map(d => "revision:" + d.revision));
  // A self-directed assignment can cover several stages. Preserve their scope in the prompt.
  const stages = task.workProductStageId ? [] : await tx.select({ id: pipelineStages.id, name: pipelineStages.name })
    .from(pipelineStages).where(and(eq(pipelineStages.companyId, task.companyId),
      inArray(pipelineStages.id, rows.flatMap(({report}) => report.entries.flatMap(e => e.stageIds)))));
  const names = new Map(stages.map(stage => [stage.id, stage.name]));
  const notes = createPersonNotes({ db: tx });
  const changes = new Set<string>();
  for (const { binding, report } of rows) {
    const matches = report.entries.filter(e => current.has(e.evidence) &&
      (!e.stageIds.length || (task.workProductStageId ? e.stageIds.includes(task.workProductStageId) : e.stageIds.some(id => names.has(id)))));
    if (!matches.length) continue;
    const guidance = await currentGuidance(tx, notes, binding, { ...report, entries: matches });
    for (const entry of guidance?.entries ?? []) {
      const labels = entry.stageIds.map(id => names.get(id)).filter(Boolean);
      const instruction = entry.operation === "remove" ? "Removed from the method: " + entry.change : entry.change;
      changes.add(labels.length ? labels.join(", ") + ": " + instruction : instruction);
    }
  }
  return [...changes];
}

export async function appendReport(tx: Executor, b: Binding, report: FeedbackDecisionReport) {
  const number = b.revision + 1;
  report.decidedAt = new Date().toISOString();
  await tx.insert(revisions).values({ decisionId: b.id, number, content: report });
  const queued = report.entries.some((e) => e.scope === "ongoing" && e.status !== "refused");
  await tx
    .update(bindings)
    .set({ revision: number, nextDelivery: queued || b.delivered > 0 ? new Date() : null })
    .where(eq(bindings.id, b.id));
  // An applied reversal changes the earlier document even though its audit revision stays immutable.
  const previous = new Set(report.entries.flatMap(e =>
    e.status === "applied" && e.scope === "ongoing" && e.supersedes ? [e.supersedes.decisionId] : []));
  if (previous.size) await tx.update(bindings).set({ delivered: 0, nextDelivery: new Date() })
    .where(and(eq(bindings.companyId, b.companyId), eq(bindings.teamId, b.teamId),
      eq(bindings.functionId, b.functionId), inArray(bindings.id, [...previous])));
  return number;
}

export function createFeedbackDecisionStore(db: Database, notes: PersonNotes, banks: TeamBanks) {
  async function record(p: Lead, input: RecordFeedbackDecision) {
    return db.transaction(async (tx) => {
      await authorizeMutation(tx, p, { companyId: p.companyId });
      const { task, fn, team, stageIds } = await assignment(tx, p);
      const note = await notes.readNoteWithin(tx, { companyId: p.companyId, sourceId: input.sourceId });
      if (!note || fn !== note.businessFunctionId || team !== note.teamId) throw denied();
      if (ownsFeedback(task, p.agentId, note))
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
      // Retrying an earlier submission returns its original receipt, including after approval reconciliation.
      if (input.expectedRevision < b.revision) {
        const prior = await latestReport(tx, b, input.expectedRevision + 1);
        if (prior && isDeepStrictEqual(prior.entries.map(submittedFields), input.changes))
          return { decisionId: b.id, revision: input.expectedRevision + 1 };
        throw new ConflictError("Read the current feedback decision before updating it.");
      }
      if (input.expectedRevision !== b.revision) throw new ConflictError("Read the current feedback decision before updating it.");
      if (new Set(input.changes.map((c) => c.entryId)).size !== input.changes.length)
        throw new ValidationError("Give each change its own entry ID.");
      if (before && !(await visibleReport(tx, b, before))) throw denied();
      const entries: Entry[] = [];
      for (const [index, c] of input.changes.entries()) {
        try {
          const previous = before?.entries.find(e => e.entryId === c.entryId);
          const unchanged = previous && isDeepStrictEqual(submittedFields(previous), c);
          // A settled entry records a historical result, even if its proposal has since changed.
          if (unchanged && previous.status !== "pending") {
            entries.push(previous);
            continue;
          }
          if (c.stageIds.some((s) => !stageIds.includes(s))) throw new ValidationError("Select a stage in this function.");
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
              throw new ValidationError("The earlier applied change is unavailable.");
          }
          const verified = await appliedEffect(tx, b, c, note.at, !!unchanged);
          entries.push({ ...c, decidingId: c.decidedBy === "boss" ? note.personId : p.agentId, ...verified });
        } catch (error) {
          if (!(error instanceof ValidationError)) throw error;
          throw new ValidationError(`Change ${index + 1}: ${error.message}`, { ...error.details, entryId: c.entryId, index: index + 1 });
        }
      }
      if (before && isDeepStrictEqual(before.entries, entries)) return { decisionId: b.id, revision: b.revision };
      if (
        before?.entries.some(
          (e) => !entries.some((n) => n.entryId === e.entryId && isDeepStrictEqual(submittedFields(n), submittedFields(e))),
        )
      )
        throw new ValidationError("Preserve the existing change entries.");
      if (!before && !entries.some((e) => e.scope === "ongoing" && e.status !== "refused")) return { decisionId: b.id, revision: 0 };
      const [sourceTask] = note.taskId
        ? await tx.select({ workProductId: tasks.workProductId }).from(tasks).where(eq(tasks.id, note.taskId))
        : [];
      const [reviewed] =
        note.reviewedRevisionId && Id.safeParse(note.reviewedRevisionId).success
          ? await tx
              .select({ id: documentRevisions.id, number: documentRevisions.revisionNumber })
              .from(documentRevisions)
              .where(and(eq(documentRevisions.id, note.reviewedRevisionId), eq(documentRevisions.companyId, b.companyId)))
          : [];
      const report = {
        sourceId: note.sourceId,
        taskId: note.taskId,
        workProductId: sourceTask?.workProductId ?? null,
        reviewedRevision: reviewed?.number ?? null,
        reviewedRevisionId: reviewed?.id ?? null,
        threadId: note.inboxThreadId ?? null,
        speaker: note.speaker,
        personId: note.personId,
        quote: note.text,
        at: note.at.toISOString(),
        entries,
      };
      return { decisionId: b.id, revision: await appendReport(tx, b, report) };
    });
  }
  function context(p: Lead): ReturnType<typeof summaryContext>;
  function context(p: Lead, query: FeedbackCitationQuery): ReturnType<typeof listCitations>;
  async function context(p: Lead, query?: FeedbackCitationQuery) {
    if (!query) return summaryContext(p);
    return db.transaction(async tx => {
      const { task, fn, team } = await assignment(tx, p);
      const note = await notes.readNoteWithin(tx, { companyId: p.companyId, sourceId: query.sourceId });
      if (!note || note.businessFunctionId !== fn || note.teamId !== team) throw denied();
      const [bound] = await tx.select({ taskId: bindings.taskId }).from(bindings).where(and(
        eq(bindings.companyId, p.companyId), eq(bindings.teamId, team), eq(bindings.functionId, fn), eq(bindings.sourceId, note.sourceId),
      ));
      if (bound ? bound.taskId !== task.id : !ownsFeedback(task, p.agentId, note)) throw denied();
      return listCitations(tx, { companyId: p.companyId, functionId: fn, teamId: team, taskId: task.id }, query.effect, note.at, query.cursor);
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  }
  async function summaryContext(p: Lead) {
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
      .innerJoin(skills, eq(skills.id, skillVersions.skillId))
      .where(and(eq(skills.teamId, team), eq(skillVersions.taskId, task.id), eq(skillVersions.companyId, p.companyId)));
    const candidatesForDocuments = await db
      .select({ id: documentRevisions.id, summary: documentRevisions.summary, doc: documents })
      .from(documentRevisions)
      .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
      .where(
        and(
          or(
            eq(documentRevisions.taskId, task.id),
            inArray(documentRevisions.runId, db.select({ id: runs.id }).from(runs).where(eq(runs.taskId, task.id))),
          ),
          eq(documentRevisions.companyId, p.companyId),
        ),
      );
    const scope = { companyId: p.companyId, functionId: fn, teamId: team };
    const revisionIds = (await Promise.all(candidatesForDocuments.map(async ({ id, summary, doc }) =>
      await allowedDocument(db, scope, doc) ? { id, summary } : null
    ))).filter(row => row !== null);
    const proposedRules = await db
      .select({ id: rules.id, text: rules.text, status: rules.status })
      .from(rules)
      .where(
        and(
          eq(rules.companyId, p.companyId),
          eq(rules.proposedOnTaskId, task.id),
          eq(rules.businessFunctionId, fn),
          eq(rules.status, "proposed"),
        ),
      );
    const pendingSkills = await db
      .select({ id: taskInteractions.id })
      .from(taskInteractions)
      .where(
        and(
          eq(taskInteractions.companyId, p.companyId),
          sql`${taskInteractions.payload}->'effect'->>'teamId' = ${team}`,
          sql`${taskInteractions.payload}->'effect'->>'kind' = 'write_skill' and ${taskInteractions.payload}->'effect'->>'taskId' = ${task.id}`,
        ),
      );
    const routineVersions = await db
      .select({ id: routineRevisions.id, summary: routineRevisions.summary })
      .from(routineRevisions)
      .innerJoin(routines, eq(routines.id, routineRevisions.routineId))
      .where(and(eq(routines.businessFunctionId, fn), eq(routineRevisions.taskId, task.id), eq(routineRevisions.companyId, p.companyId)));
    // Direct comments are available to the lead even before the feedback router runs.
    const comments = await db
      .select({ id: taskComments.id })
      .from(taskComments)
      .where(and(eq(taskComments.taskId, task.id), eq(taskComments.companyId, p.companyId), eq(taskComments.authorKind, "user")));
    const known = new Set(sources.map((s) => s.sourceId));
    const unbound = [task.noteSourceId, ...comments.map((c) => "comment:" + c.id)].filter((id): id is string => !!id && !known.has(id));
    const candidates = [...sources, ...[...new Set(unbound)].map((sourceId) => ({ sourceId, decisionId: null, revision: 0 }))];
    const attributed = await Promise.all(
      candidates.map(async (s) => {
        const n = await notes.readNote({ sourceId: s.sourceId, companyId: p.companyId });
        return n && n.teamId === team && n.businessFunctionId === fn ? { ...s, excerpt: n.text.slice(0, 400), at: n.at } : null;
      }),
    );
    return {
      sources: attributed.filter((s) => s !== null),
      routineVersions,
      stageIds,
      skillVersions: versionIds,
      documentRevisions: revisionIds,
      heldSkills: pendingSkills,
      proposedRules,
    };
  }
  async function source(p: Lead, id: string, revision: number) {
    const { fn, team, task } = await requireMemoryAssignment(db, p);
    const [b] = await db
      .select()
      .from(bindings)
      .where(and(eq(bindings.id, id), eq(bindings.companyId, p.companyId), eq(bindings.teamId, team), eq(bindings.functionId, fn)));
    if (b) {
      const note = await notes.readNote({ companyId: b.companyId, sourceId: b.sourceId });
      if (note && (b.taskId === task.id || (await shareableNote(db, note, b)))) {
        const r = await latestReport(db, b, revision);
        if (r && (await visibleReport(db, b, r))) return r;
      }
    }
    throw new NotFoundError("Decision revision unavailable.");
  }
  async function reflect(p: Lead, input: ReflectOnLookbacksInput) {
    const { fn, team, stageIds } = await requireMemoryAssignment(db, p);
    if (input.stageIds.some((s) => !stageIds.includes(s))) throw new ValidationError("Select stages in this function.");
    const company = await findCompanyById(db, p.companyId);
    const target = company && (await banks.existing(company, team));
    const empty = { answer: "No earlier decisions with accessible evidence were found.", references: [] };
    if (!target) return empty;
    // Reject a citation if the remote document was replaced while the question was being answered.
    // Snapshot local revision numbers as of the start of Reflect without scanning the team's history.
    const { result, ids, versions } = await db.transaction(
      async (tx) => {
        await tx.execute(sql`select pg_current_snapshot()`);
        const result = await target.hindsight.reflect({
          bankId: target.bankId,
          question: input.question,
          tags: feedbackTags(team, fn, input.stageIds),
        });
        const prefix = "feedback_decision:";
        const ids = [
          ...new Set(
            result.sources
              .filter((s) => s.documentId.startsWith(prefix))
              .map((s) => s.documentId.slice(prefix.length))
              .filter((id) => Id.safeParse(id).success),
          ),
        ];
        const stable = await tx
          .select({ id: bindings.id, number: bindings.delivered })
          .from(bindings)
          .where(
            and(
              eq(bindings.companyId, p.companyId),
              eq(bindings.functionId, fn),
              eq(bindings.teamId, team),
              inArray(bindings.id, ids),
              eq(bindings.revision, bindings.delivered),
            ),
          );
        return { result, ids, versions: new Map(stable.map((r) => [r.id, r.number])) };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
    const references: Array<{
      decisionId: string;
      revision: number;
      sourceId: string;
      sourceRef: string;
      entries: Array<{ entryId: string; evidence: string }>;
    }> = [];
    for (const id of new Set(ids)) {
      const [b] = await db
        .select()
        .from(bindings)
        .where(and(eq(bindings.id, id), eq(bindings.companyId, p.companyId), eq(bindings.functionId, fn), eq(bindings.teamId, team)));
      if (!b?.delivered || b.revision !== b.delivered || versions.get(id) !== b.delivered) continue;
      const latest = await latestReport(db, b);
      const report = latest && await currentGuidance(db, notes, b, latest);
      if (report)
        references.push({
          decisionId: id,
          revision: b.delivered,
          sourceId: b.sourceId,
          sourceRef: `feedback_decision:${b.id}:${b.delivered}`,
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
    const citation = entry.verifiedCitation ? { verifiedCitation: entry.verifiedCitation } : {};
    const missing = () => new NotFoundError("Original change evidence is unavailable.");
    const [b] = await db
      .select()
      .from(bindings)
      .where(and(eq(bindings.companyId, p.companyId), eq(bindings.id, id)));
    if (!b || !ref) throw missing();
    if (kind === "routine_revision") {
      const [row] = await routineVersion(db, b, ref);
      if (!row) throw missing();
      return { ...citation, reference: entry.evidence, title: row.name, definition: row.v.definition, at: row.v.createdAt };
    }
    if (kind === "revision") {
      const [row] = await db
        .select({ v: documentRevisions, doc: documents })
        .from(documentRevisions)
        .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
        .where(and(eq(documentRevisions.companyId, p.companyId), eq(documentRevisions.id, ref)));
      if (!row || !(await allowedDocument(db, b, row.doc))) throw missing();
      return { ...citation, reference: entry.evidence, title: row.doc.title, text: row.v.body, at: row.v.createdAt };
    }
    if (kind === "skill_version") {
      const [row] = await db
        .select({ skill: skills, v: skillVersions })
        .from(skillVersions)
        .innerJoin(skills, eq(skills.id, skillVersions.skillId))
        .where(and(eq(skillVersions.companyId, p.companyId), eq(skillVersions.id, ref), eq(skills.teamId, b.teamId)));
      if (!row) throw missing();
      const files = await db.select({ path: skillFiles.path, body: skillFiles.body }).from(skillFiles).where(eq(skillFiles.versionId, ref));
      return { ...citation, reference: entry.evidence, title: row.skill.name, files, at: row.v.createdAt };
    }
    if (kind === "rule") {
      const [rule] = await db
        .select()
        .from(rules)
        .where(and(eq(rules.companyId, p.companyId), eq(rules.id, ref), eq(rules.businessFunctionId, b.functionId)));
      if (!rule) throw missing();
      return { ...citation, reference: entry.evidence, text: rule.text, status: rule.status, at: rule.createdAt };
    }
    return { ...citation, reference: entry.evidence, text: entry.change, status: entry.status };
  }
  return { record, context, source, reflect, evidence };
}
