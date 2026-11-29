import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { agents, decisions, deliverableTypes, documentRevisions, documents, pipelineStages, rules, skillFiles, skillVersions, skills, stageChanges, tasks, users, type Database, type StageChangeField } from "@hindsight-os/db";
import { STAGE_HISTORY_PAGE, type ChangeReason, type ChangeWriter, type PartCounts, type ReasonChanges, type ReasonChangesQuery, type StageHistory, type StageHistoryItem, type StageHistoryQuery, type StageOfSkill, type TeamChange } from "@hindsight-os/shared";
import { NotFoundError, ValidationError } from "../errors";
import { functionOfPipeline } from "../repos/function-of-task";
import { listActiveRules } from "../repos/rules";
import { stagesInFullOf } from "../repos/stage-definitions";
import { noteReasonInWords, reasonInWords, reasonTaskOf, tasksUnderReason } from "./change-reasons";
import type { PersonNotes } from "./person-notes";
import { TOOL_SET_TO_ALLOW, TOOL_SET_TO_ALLOW_EARLIER } from "./rules";
import { countPartChanges } from "./skill-parts";
import { COPIED_FROM_THE_ORGANIZATION, UPSTREAM_SUMMARIES } from "./skills";

export interface TeamChangeDeps {
  db: Database;
  notes: Pick<PersonNotes, "readNote">;
}

/** What a stage change shows for an owner or a skill that is gone. */
const REMOVED_AGENT = "An agent that was removed";
const REMOVED_SKILL = "A skill that was removed";

/** The columns of a skill version that a change shows, with the skill. */
const versionColumns = {
  id: skillVersions.id,
  versionNumber: skillVersions.versionNumber,
  summary: skillVersions.summary,
  authorKind: skillVersions.authorKind,
  authorId: skillVersions.authorId,
  taskId: skillVersions.taskId,
  createdAt: skillVersions.createdAt,
  skillId: skills.id,
  slug: skills.slug,
  name: skills.name,
};
type VersionRow = { id: string; versionNumber: number; summary: string | null; authorKind: "user" | "agent" | "system" | null; authorId: string | null; taskId: string | null; createdAt: Date; skillId: string; slug: string; name: string };
type SkillVersionChange = Extract<TeamChange, { kind: "skill_version" }>;
type StageChangeRow = typeof stageChanges.$inferSelect;
type RuleRow = typeof rules.$inferSelect;
/** An event of a rule on 1 stage: the row that made the rule active there, or the row that removed it. */
type RuleEvent = { event: "made" | "removed"; row: RuleRow; proposal: RuleRow | null };

/**
 * The events of the rules of 1 stage. Each change to a rule writes a new row that replaces the row before. A row
 * makes the rule active on the stage when it is active there and the row before was not. A row removes the rule when
 * it is a dropped row and the row before was active there. `proposal` is the proposal that an active row accepts.
 */
function ruleEventsOf(rows: readonly RuleRow[], stageKey: string): RuleEvent[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return rows.flatMap((row): RuleEvent[] => {
    if (row.stageKey !== stageKey) return [];
    const before = row.replacesRuleId ? (byId.get(row.replacesRuleId) ?? null) : null;
    const wasActiveHere = before?.status === "active" && before.stageKey === stageKey;
    if (row.status === "active" && !wasActiveHere) return [{ event: "made", row, proposal: row.source === "proposed" && before?.status === "proposed" ? before : null }];
    return row.status === "dropped" && wasActiveHere ? [{ event: "removed", row, proposal: null }] : [];
  });
}

/** The changes that a team made to how it works: for 1 reason, each change that belongs to it, and for 1 stage, its history. */
export function createTeamChangeService(deps: TeamChangeDeps) {
  const { db } = deps;

  /** Reads each name 1 time for 1 answer. A name is null when its row is gone. */
  function namesOf(companyId: string) {
    const read = new Map<string, Promise<string | null>>();
    const once = (key: string, load: () => Promise<string | null>) => read.get(key) ?? read.set(key, load()).get(key)!;
    return {
      person: (id: string) => once(`person:${id}`, async () => (await db.select({ name: users.displayName }).from(users).where(eq(users.id, id)).limit(1))[0]?.name ?? null),
      agent: (id: string) => once(`agent:${id}`, async () => (await db.select({ name: agents.name }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, id))).limit(1))[0]?.name ?? null),
      skill: (id: string) => once(`skill:${id}`, async () => (await db.select({ name: skills.name }).from(skills).where(and(eq(skills.companyId, companyId), eq(skills.id, id))).limit(1))[0]?.name ?? null),
    };
  }
  type Names = ReturnType<typeof namesOf>;

  /** Who made a change. The product makes a change that has no person and no agent as its actor. */
  async function writerOf(names: Names, actor: { kind: "user" | "agent" | "system" | null; id: string | null }): Promise<ChangeWriter> {
    if (actor.kind === "user" && actor.id) return { kind: "person", id: actor.id, name: await names.person(actor.id) };
    if (actor.kind === "agent" && actor.id) return { kind: "agent", id: actor.id, name: await names.agent(actor.id) };
    return { kind: "product", id: null, name: null };
  }

  /** The agent or the person that has a task, with the name. Null for a task that nobody has. */
  async function assigneeOf(names: Names, task: { assigneeKind: "user" | "agent" | "system" | null; assigneeId: string | null }): Promise<{ id: string; name: string | null } | null> {
    if (!task.assigneeId || task.assigneeKind === "system") return null;
    return { id: task.assigneeId, name: await (task.assigneeKind === "user" ? names.person(task.assigneeId) : names.agent(task.assigneeId)) };
  }

  /** The `SKILL.md` of each version given, and of the version before it, by skill and version number. */
  async function skillTexts(rows: readonly VersionRow[]): Promise<Map<string, string>> {
    const numbers = new Map<string, Set<number>>();
    for (const row of rows) {
      const ofSkill = numbers.get(row.skillId) ?? numbers.set(row.skillId, new Set()).get(row.skillId)!;
      ofSkill.add(row.versionNumber);
      if (row.versionNumber > 1) ofSkill.add(row.versionNumber - 1);
    }
    const texts = new Map<string, string>();
    for (const [skillId, ofSkill] of numbers) {
      const found = await db
        .select({ versionNumber: skillVersions.versionNumber, body: skillFiles.body })
        .from(skillVersions)
        .innerJoin(skillFiles, eq(skillFiles.versionId, skillVersions.id))
        .where(and(eq(skillVersions.skillId, skillId), inArray(skillVersions.versionNumber, [...ofSkill]), eq(skillFiles.path, "SKILL.md")));
      for (const row of found) texts.set(`${skillId}:${row.versionNumber}`, row.body);
    }
    return texts;
  }

  /**
   * Each version as a change shows it: the writer, the reason that the writer gave, and the count of the parts that
   * the version changes against the version before. Version 1 adds each of its parts. An install, an update and
   * the copy of the organization's text are changes of the product, also when a person started them.
   */
  async function versionsInWords(names: Names, rows: readonly VersionRow[]): Promise<Array<Omit<SkillVersionChange, "kind" | "stages">>> {
    const texts = await skillTexts(rows);
    return Promise.all(
      rows.map(async (row) => {
        const byProduct = row.summary !== null && (UPSTREAM_SUMMARIES.includes(row.summary) || row.summary === COPIED_FROM_THE_ORGANIZATION);
        const parts: PartCounts = countPartChanges(texts.get(`${row.skillId}:${row.versionNumber - 1}`) ?? "", texts.get(`${row.skillId}:${row.versionNumber}`) ?? "");
        return {
          at: row.createdAt.toISOString(),
          skill: { id: row.skillId, slug: row.slug, name: row.name },
          versionNumber: row.versionNumber,
          versionBefore: row.versionNumber > 1 ? row.versionNumber - 1 : null,
          writer: await writerOf(names, byProduct ? { kind: null, id: null } : { kind: row.authorKind, id: row.authorId }),
          reasonText: row.summary,
          parts,
        };
      }),
    );
  }

  /** Each stage that uses the skill now, in the order of the work, with the function of the stage. */
  async function stagesOfSkill(companyId: string, skillId: string): Promise<StageOfSkill[]> {
    const rows = await db
      .select({ id: pipelineStages.id, key: pipelineStages.key, name: pipelineStages.name, pipelineId: pipelineStages.pipelineId })
      .from(pipelineStages)
      .where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.skillId, skillId)))
      .orderBy(asc(pipelineStages.pipelineId), asc(pipelineStages.position));
    return Promise.all(
      rows.map(async (stage) => {
        const fn = await functionOfPipeline(db, companyId, stage.pipelineId);
        return { ...stage, businessFunction: fn ? { id: fn.id, name: fn.name } : null };
      }),
    );
  }

  /** A value of a stage change in words: the text of a description, or the name of the owner or the skill. */
  async function valueInWords(names: Names, field: StageChangeField, value: string | null): Promise<string | null> {
    if (!value) return null;
    if (field === "description") return value;
    return field === "owner" ? ((await names.agent(value)) ?? REMOVED_AGENT) : ((await names.skill(value)) ?? REMOVED_SKILL);
  }

  /** A row of `stage_changes` as a change shows it. */
  async function stageChangeInWords(names: Names, row: StageChangeRow) {
    return {
      at: row.createdAt.toISOString(),
      field: row.field,
      earlier: await valueInWords(names, row.field, row.earlierValue),
      now: await valueInWords(names, row.field, row.newValue),
      writer: await writerOf(names, { kind: row.actorKind, id: row.actorId }),
    };
  }

  /**
   * The status of a rule that an agent proposed. The yes or the no of the person writes a new row that replaces the
   * proposal. An accepted allow proposal sets a tool and keeps no rule, so its new row is a dropped row with a set reason.
   */
  async function proposalStatus(companyId: string, row: { id: string; status: string; retiredAt: Date | null }): Promise<"proposed" | "accepted" | "dropped"> {
    const [next] = row.retiredAt ? await db.select({ status: rules.status, reason: rules.reason }).from(rules).where(and(eq(rules.companyId, companyId), eq(rules.replacesRuleId, row.id))).limit(1) : [];
    const decided = next ?? { status: row.status, reason: null };
    if (decided.status === "proposed") return "proposed";
    return decided.status === "active" || decided.reason === TOOL_SET_TO_ALLOW || decided.reason === TOOL_SET_TO_ALLOW_EARLIER ? "accepted" : "dropped";
  }

  /** Gives the reason of the task of a change in words. It reads each task and each reason 1 time for 1 answer. */
  function reasonsOf(companyId: string) {
    const read = new Map<string, Promise<ChangeReason | null>>();
    const ofTask = async (taskId: string) => {
      const reasonTaskId = await reasonTaskOf(db, companyId, taskId);
      return reasonTaskId ? (read.get(`reason:${reasonTaskId}`) ?? read.set(`reason:${reasonTaskId}`, reasonInWords(deps, companyId, reasonTaskId)).get(`reason:${reasonTaskId}`)!) : null;
    };
    return (taskId: string | null): Promise<ChangeReason | null> => (taskId ? (read.get(taskId) ?? read.set(taskId, ofTask(taskId)).get(taskId)!) : Promise.resolve(null));
  }

  /** Each change made on the reason task or on a task under it, oldest first. */
  async function changesOf(companyId: string, leadTask: { id: string; assigneeId: string | null }): Promise<TeamChange[]> {
    const under = await tasksUnderReason(db, companyId, leadTask.id);
    const taskIds = [leadTask.id, ...under.map((task) => task.id)];
    const names = namesOf(companyId);
    const [versionRows, stageRows, revisionRows, ruleRows] = await Promise.all([
      db.select(versionColumns).from(skillVersions).innerJoin(skills, eq(skills.id, skillVersions.skillId)).where(and(eq(skillVersions.companyId, companyId), inArray(skillVersions.taskId, taskIds))),
      db
        .select({ change: stageChanges, pipelineId: pipelineStages.pipelineId, key: pipelineStages.key, name: pipelineStages.name })
        .from(stageChanges)
        .innerJoin(pipelineStages, eq(pipelineStages.id, stageChanges.stageId))
        .where(and(eq(stageChanges.companyId, companyId), inArray(stageChanges.taskId, taskIds))),
      db
        .select({ at: documentRevisions.createdAt, revisionNumber: documentRevisions.revisionNumber, note: documentRevisions.summary, id: documents.id, title: documents.title, key: documents.key, ownerKind: documents.ownerKind, ownerId: documents.ownerId })
        .from(documentRevisions)
        .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
        .where(and(eq(documentRevisions.companyId, companyId), inArray(documentRevisions.taskId, taskIds))),
      db.select({ id: rules.id, text: rules.text, status: rules.status, retiredAt: rules.retiredAt, createdAt: rules.createdAt }).from(rules).where(and(eq(rules.companyId, companyId), inArray(rules.proposedOnTaskId, taskIds))),
    ]);
    const versions = await versionsInWords(names, versionRows);
    const stagesBySkill = new Map<string, Promise<StageOfSkill[]>>();
    const stagesOnce = (skillId: string) => stagesBySkill.get(skillId) ?? stagesBySkill.set(skillId, stagesOfSkill(companyId, skillId)).get(skillId)!;
    const changes: TeamChange[] = [
      ...(await Promise.all(versions.map(async (version) => ({ kind: "skill_version" as const, ...version, stages: await stagesOnce(version.skill.id) })))),
      ...(await Promise.all(stageRows.map(async (row) => ({ kind: "stage_change" as const, ...(await stageChangeInWords(names, row.change)), stage: { id: row.change.stageId, pipelineId: row.pipelineId, key: row.key, name: row.name } })))),
      ...revisionRows.map(({ at, revisionNumber, note, ...document }) => ({ kind: "document_revision" as const, at: at.toISOString(), document, revisionNumber, note })),
      ...(await Promise.all(ruleRows.map(async (row) => ({ kind: "proposed_rule" as const, at: row.createdAt.toISOString(), ruleId: row.id, text: row.text, status: await proposalStatus(companyId, row) })))),
      // A task that the lead keeps is the lead's own work. A task that another agent or a person has is work that the lead gave away.
      ...(await Promise.all(
        under
          .filter((task) => task.assigneeId !== leadTask.assigneeId)
          .map(async (task) => ({
            kind: "subtask" as const,
            at: task.createdAt.toISOString(),
            task: { id: task.id, identifier: task.identifier, title: task.title, status: task.status },
            assignee: await assigneeOf(names, task),
          })),
      )),
    ];
    return changes.sort((a, b) => a.at.localeCompare(b.at));
  }

  return {
    /**
     * The history of 1 stage, newest first: each version of the skill that the stage uses now, each change to the
     * description, the owner or the skill of the stage, and each rule that became active on the stage or was removed
     * from it. The answer also has the stage in full and the current text of its skill, so a page needs 1 read. One
     * page has 50 items.
     */
    async stageHistory(companyId: string, pipelineId: string, stageId: string, query: StageHistoryQuery): Promise<StageHistory> {
      const [stage] = await db.select({ skillId: pipelineStages.skillId, key: pipelineStages.key }).from(pipelineStages).where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.pipelineId, pipelineId), eq(pipelineStages.id, stageId))).limit(1);
      if (!stage) throw new NotFoundError("Stage not found", { stageId });
      const fn = await functionOfPipeline(db, companyId, pipelineId);
      const [types, activeRules, versionRows, changeRows, ruleRows, [current]] = await Promise.all([
        db.select({ key: deliverableTypes.key }).from(deliverableTypes).where(and(eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.pipelineId, pipelineId))),
        listActiveRules(db, companyId, fn ? [fn.id] : []),
        stage.skillId ? db.select(versionColumns).from(skillVersions).innerJoin(skills, eq(skills.id, skillVersions.skillId)).where(and(eq(skillVersions.companyId, companyId), eq(skillVersions.skillId, stage.skillId))) : [],
        db.select().from(stageChanges).where(and(eq(stageChanges.companyId, companyId), eq(stageChanges.stageId, stageId))),
        // The rules that a stage shows: the rules of its function and the rules for every team. Each row of a rule is read, so an event can read the row before it.
        db.select().from(rules).where(and(eq(rules.companyId, companyId), fn ? or(isNull(rules.businessFunctionId), eq(rules.businessFunctionId, fn.id)) : isNull(rules.businessFunctionId))),
        stage.skillId
          ? db.select({ body: skillFiles.body }).from(skills).innerJoin(skillFiles, eq(skillFiles.versionId, skills.currentVersionId)).where(and(eq(skills.companyId, companyId), eq(skills.id, stage.skillId), eq(skillFiles.path, "SKILL.md"))).limit(1)
          : [],
      ]);
      const inFull = (await stagesInFullOf(db, pipelineId, activeRules)).find((entry) => entry.stageId === stageId)!.stage;

      // The key of an item is the cursor of the page that ends with it.
      const all = [
        ...versionRows.map((version) => ({ key: `version:${version.id}`, at: version.createdAt, version })),
        ...changeRows.map((change) => ({ key: `change:${change.id}`, at: change.createdAt, change })),
        ...ruleEventsOf(ruleRows, stage.key).map((rule) => ({ key: `rule:${rule.row.id}`, at: rule.row.createdAt, rule })),
      ].sort((a, b) => b.at.getTime() - a.at.getTime() || b.key.localeCompare(a.key));
      const start = query.before ? all.findIndex((entry) => entry.key === query.before) + 1 : 0;
      if (query.before && start === 0) throw new ValidationError("No item of this stage has that cursor. Give the nextBefore of the answer before, or leave before out.", { field: "before" });
      const page = all.slice(start, start + STAGE_HISTORY_PAGE);

      const names = namesOf(companyId);
      const reasonOf = reasonsOf(companyId);
      const pageVersions = page.flatMap((entry) => ("version" in entry ? [entry.version] : []));
      const versions = new Map((await versionsInWords(names, pageVersions)).map((version, at) => [pageVersions[at]!.id, version]));
      const items: StageHistoryItem[] = await Promise.all(
        page.map(async (entry) => {
          if ("version" in entry) return { kind: "skill_version" as const, ...versions.get(entry.version.id)!, reason: await reasonOf(entry.version.taskId) };
          if ("change" in entry) return { kind: "stage_change" as const, ...(await stageChangeInWords(names, entry.change)), reason: await reasonOf(entry.change.taskId) };
          const { event, row, proposal } = entry.rule;
          const by = proposal ?? row;
          return { kind: "rule" as const, at: row.createdAt.toISOString(), event, ruleId: row.id, text: row.text, writer: await writerOf(names, { kind: by.createdByKind, id: by.createdById }), reason: await reasonOf(proposal?.proposedOnTaskId ?? null) };
        }),
      );
      return {
        businessFunctionId: fn?.id ?? null,
        stage: { ...inFull, typeKeys: types.map((type) => type.key).sort() },
        skillText: current?.body ?? null,
        items,
        nextBefore: start + STAGE_HISTORY_PAGE < all.length ? page.at(-1)!.key : null,
      };
    },

    /**
     * What the team did for 1 reason: the reason in words, the lead's task, and each change that belongs to the reason.
     * A task id gives the reason of that task, so a subtask gives the reason of the lead's task above it. A note
     * that opened no task for the lead gives the note with no change.
     */
    async forReason(companyId: string, query: ReasonChangesQuery): Promise<ReasonChanges> {
      const sourceId = query.noteSourceId;
      const [opened] = sourceId ? await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.noteSourceId, sourceId))).limit(1) : [];
      const reasonTaskId = query.taskId ? await reasonTaskOf(db, companyId, query.taskId) : (opened?.id ?? null);
      const reason = reasonTaskId ? await reasonInWords(deps, companyId, reasonTaskId) : sourceId ? await noteReasonInWords(deps, companyId, sourceId) : null;
      if (!reason) throw new NotFoundError(query.taskId ? "This task has no reason of a change" : "Note not found", query.taskId ? { taskId: query.taskId } : { noteSourceId: sourceId });
      // A note that the server sorts 2 times has 2 rows. The newest row is the answer.
      const [sorted] = reason.noteSourceId
        ? await db
            .select({ answer: decisions.answer, confidence: decisions.confidence })
            .from(decisions)
            .where(and(eq(decisions.companyId, companyId), eq(decisions.decision, "d1"), eq(decisions.subjectRef, reason.noteSourceId)))
            .orderBy(desc(decisions.createdAt), desc(decisions.id))
            .limit(1)
        : [];
      const [leadTask] = reasonTaskId
        ? await db.select({ id: tasks.id, identifier: tasks.identifier, title: tasks.title, status: tasks.status, resolution: tasks.resolution, businessFunctionId: tasks.businessFunctionId, assigneeKind: tasks.assigneeKind, assigneeId: tasks.assigneeId }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, reasonTaskId))).limit(1)
        : [];
      return {
        reason,
        sorting: sorted ?? null,
        stayedOnItsTask: reason.kind === "note" && !leadTask,
        leadTask: leadTask
          ? {
              id: leadTask.id,
              identifier: leadTask.identifier,
              title: leadTask.title,
              status: leadTask.status,
              resolution: leadTask.status === "done" ? leadTask.resolution : null,
              businessFunctionId: leadTask.businessFunctionId,
              assignee: await assigneeOf(namesOf(companyId), leadTask),
            }
          : null,
        changes: leadTask ? await changesOf(companyId, leadTask) : [],
      };
    },
  };
}

export type TeamChangeService = ReturnType<typeof createTeamChangeService>;
