import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import {
  decisionModelSettings,
  decisionQueueItems,
  decisionQueues,
  decisionRetention,
  decisionTrainingExamples,
  decisionTriage,
  decisions,
  newId,
  tasks,
  type Database,
} from "@hindsight-os/db";
import type {
  Actor,
  BundleDecideRequest,
  DecideRequest,
  Decision,
  DecisionArchiveProposal,
  DecisionCreate,
  DecisionModel,
  DecisionModelAvailability,
  DecisionModelPut,
  DecisionModelTest,
  DecisionQueue,
  DecisionQueueCreate,
  DecisionQueuePatch,
  DecisionRetention,
  DecisionRetentionPatch,
  DecisionStats,
  DecisionTrainingExample,
  DecisionTrainingExampleCreate,
  DecisionTrainingExamplePatch,
  DecisionTrainingPreview,
  TriageDecision,
} from "@hindsight-os/shared";
import { YES_NO_OPTION_IDS } from "@hindsight-os/shared";
import type { AdapterRegistry } from "../adapters/registry";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { findCompanyById } from "../repos/companies";

/**
 * Decisions, and why P5 left them here.
 *
 * P5 found three approval mechanisms and keeps one on an act: a stop opens an approval, and the approval
 * carries the act. A decision is not that. It is a question a person answers, raised by `raise_decision`,
 * which the tool itself says does not stop the run. It gates no act, carries no effect, and refuses nothing.
 *
 * Six tables hang off it that a stop has no answer for: the queues a question is filed into, per-person
 * snoozing, the retention window, the harness that writes the summary, and the examples it learns from. So
 * the decisions table stays, and the thing it is not is a gate.
 */
export interface DecisionServiceDeps {
  db: Database;
  /** For the summary model: which harnesses this instance has, and whether they are ready. */
  registry: AdapterRegistry;
  now?: () => Date;
}

export function createDecisionService(deps: DecisionServiceDeps) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  const toDecision = (row: typeof decisions.$inferSelect, taskIdentifier: string | null, snoozedUntil: Date | null, queueKeys: string[] = []): Decision => ({
    id: row.id,
    title: row.title,
    detail: row.detail,
    options: row.options,
    status: row.status,
    urgency: row.urgency,
    taskId: row.taskId,
    taskIdentifier,
    raisedBy: row.raisedByKind && row.raisedById ? ({ kind: row.raisedByKind, id: row.raisedById } as Actor) : null,
    chosenOptionId: row.chosenOptionId,
    reason: row.reason,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    snoozedUntil: snoozedUntil?.toISOString() ?? null,
    queueKeys,
    createdAt: row.createdAt.toISOString(),
  });

  /**
   * Which queues each of these decisions is in, in one query rather than one per card.
   *
   * The card needs it — the chip and the verbs come from the queue — so a list of forty decisions must not
   * be forty-one round trips.
   */
  async function queueKeysFor(decisionIds: string[]): Promise<Map<string, string[]>> {
    const byDecision = new Map<string, string[]>();
    if (decisionIds.length === 0) return byDecision;
    const rows = await db
      .select({ decisionId: decisionQueueItems.decisionId, key: decisionQueues.key })
      .from(decisionQueueItems)
      .innerJoin(decisionQueues, eq(decisionQueues.id, decisionQueueItems.queueId))
      .where(inArray(decisionQueueItems.decisionId, decisionIds))
      .orderBy(asc(decisionQueues.position), asc(decisionQueues.key));
    for (const row of rows) byDecision.set(row.decisionId, [...(byDecision.get(row.decisionId) ?? []), row.key]);
    return byDecision;
  }

  async function load(companyId: string, decisionId: string, userId: string | null): Promise<Decision> {
    const [row] = await db
      .select({ decision: decisions, taskIdentifier: tasks.identifier, snoozedUntil: decisionTriage.snoozedUntil })
      .from(decisions)
      .leftJoin(tasks, eq(tasks.id, decisions.taskId))
      .leftJoin(decisionTriage, and(eq(decisionTriage.decisionId, decisions.id), userId ? eq(decisionTriage.userId, userId) : sql`false`))
      .where(and(eq(decisions.companyId, companyId), eq(decisions.id, decisionId)))
      .limit(1);
    if (!row) throw new NotFoundError("Decision not found", { decisionId });
    const keys = await queueKeysFor([decisionId]);
    return toDecision(row.decision, row.taskIdentifier, row.snoozedUntil, keys.get(decisionId) ?? []);
  }

  /**
   * Named, so the methods can call each other without `this`.
   *
   * A method that reaches its neighbour through `this` breaks the moment somebody destructures the service —
   * `const { create } = decisions` — and the agent door already takes a narrowed `Pick<>` of it, which is
   * exactly the shape that invites destructuring. Every call goes through this binding instead, so no call
   * depends on how it was reached.
   */
  const service = {
    /**
     * The open ones, soonest-needed first, with anything this person has snoozed held back until it is due.
     *
     * Snoozing is per person, so the filter is too: one operator putting a question off must not hide it
     * from the colleague who was going to answer it.
     */
    async list(companyId: string, userId: string, options: { status?: Decision["status"] | "all"; includeArchived?: boolean } = {}): Promise<Decision[]> {
      await requireCompany(companyId);
      const status = options.status ?? "open";
      const conditions = [eq(decisions.companyId, companyId)];
      if (status !== "all") conditions.push(eq(decisions.status, status));
      if (!options.includeArchived) conditions.push(isNull(decisions.archivedAt));
      const rows = await db
        .select({ decision: decisions, taskIdentifier: tasks.identifier, snoozedUntil: decisionTriage.snoozedUntil })
        .from(decisions)
        .leftJoin(tasks, eq(tasks.id, decisions.taskId))
        .leftJoin(decisionTriage, and(eq(decisionTriage.decisionId, decisions.id), eq(decisionTriage.userId, userId)))
        .where(and(...conditions, or(isNull(decisionTriage.snoozedUntil), lt(decisionTriage.snoozedUntil, now()))))
        .orderBy(asc(decisions.createdAt));
      const order: Record<Decision["urgency"], number> = { now: 0, soon: 1, whenever: 2 };
      const keys = await queueKeysFor(rows.map((row) => row.decision.id));
      return rows
        .map((row) => toDecision(row.decision, row.taskIdentifier, row.snoozedUntil, keys.get(row.decision.id) ?? []))
        .sort((a, b) => order[a.urgency] - order[b.urgency] || a.createdAt.localeCompare(b.createdAt));
    },

    async get(companyId: string, decisionId: string, userId: string): Promise<Decision> {
      return load(companyId, decisionId, userId);
    },

    async stats(companyId: string): Promise<DecisionStats> {
      await requireCompany(companyId);
      const open = await db.select({ createdAt: decisions.createdAt }).from(decisions).where(and(eq(decisions.companyId, companyId), eq(decisions.status, "open"), isNull(decisions.archivedAt)));
      /**
       * "Today" is the last twenty-four hours, not since midnight.
       *
       * Midnight needs a timezone, and the server has no business guessing which one the reader is in: a
       * count that resets at 01:00 for somebody working at 23:00 their time is a count that lies to them.
       * A rolling day is the same number wherever they are.
       */
      const since = new Date(now().getTime() - 24 * 60 * 60 * 1000);
      const decided = await db.select({ id: decisions.id }).from(decisions).where(and(eq(decisions.companyId, companyId), eq(decisions.status, "decided"), gt(decisions.decidedAt, since)));
      const oldest = open.map((row) => row.createdAt).sort((a, b) => a.getTime() - b.getTime())[0];
      return { open: open.length, decidedToday: decided.length, oldestOpenAt: oldest?.toISOString() ?? null };
    },

    /** Raising one puts it in every queue whose seed rule claims it, so a queue is never stale by a tick. */
    async create(companyId: string, input: DecisionCreate, by: Actor | null): Promise<Decision> {
      await requireCompany(companyId);
      const id = newId();
      await db.insert(decisions).values({
        id,
        companyId,
        title: input.title.trim(),
        detail: input.detail,
        options: input.options,
        urgency: input.urgency,
        taskId: input.taskId,
        raisedByKind: by?.kind ?? null,
        raisedById: by?.id ?? null,
      });
      await service.seedQueues(companyId, id);
      return load(companyId, id, null);
    },

    /**
     * Answering one, and remembering how.
     *
     * The training example is written in the same transaction as the answer. Writing it afterwards would
     * mean a decision could be answered and the memory of it lost to a crash — and the memory is the half
     * that makes the next identical question cheap.
     */
    async decide(companyId: string, decisionId: string, input: DecideRequest, userId: string): Promise<Decision> {
      const [row] = await db.select().from(decisions).where(and(eq(decisions.companyId, companyId), eq(decisions.id, decisionId))).limit(1);
      if (!row) throw new NotFoundError("Decision not found", { decisionId });
      if (row.status !== "open") throw new ConflictError("That decision has already been answered", { status: row.status });
      // An option id nobody offered is a record of something that did not happen. The same check the bundle
      // uses, called from both, so one answer and several cannot come to different conclusions about it.
      if (!offersOption(row, input.optionId)) {
        throw new ValidationError(row.options.length === 0 ? "This one offers yes or no" : "That is not one of the options", { field: "optionId" });
      }
      const chosenLabel = labelOf(row, input.optionId);
      await db.transaction(async (tx) => {
        await tx
          .update(decisions)
          .set({ status: "decided", chosenOptionId: input.optionId, reason: input.reason, decidedByUserId: userId, decidedAt: now(), updatedAt: now() })
          .where(eq(decisions.id, decisionId));
        await tx.insert(decisionTrainingExamples).values({
          id: newId(),
          companyId,
          decisionId,
          question: row.title,
          detail: row.detail,
          chosenLabel,
          reason: input.reason,
        });
      });
      return load(companyId, decisionId, userId);
    },

    /**
     * One answer for several questions.
     *
     * Every member must offer the chosen option, and the check runs over the whole set before anything is
     * written: a bundle that answered four and refused the fifth would leave somebody to work out which
     * four, which is worse than refusing all five and saying why.
     */
    async bundleDecide(companyId: string, input: BundleDecideRequest, userId: string): Promise<Decision[]> {
      const rows = await db.select().from(decisions).where(and(eq(decisions.companyId, companyId), inArray(decisions.id, input.decisionIds)));
      const found = new Set(rows.map((row) => row.id));
      const missing = input.decisionIds.filter((id) => !found.has(id));
      if (missing.length > 0) throw new NotFoundError("Some of those decisions do not exist here", { decisionIds: missing });
      const closed = rows.filter((row) => row.status !== "open").map((row) => row.id);
      if (closed.length > 0) throw new ConflictError("Some of those have already been answered", { decisionIds: closed });
      const wrong = rows.filter((row) => !offersOption(row, input.optionId)).map((row) => row.id);
      if (wrong.length > 0) throw new ValidationError("Not every one of those offers that option", { field: "optionId", decisionIds: wrong });
      await db.transaction(async (tx) => {
        await tx
          .update(decisions)
          .set({ status: "decided", chosenOptionId: input.optionId, reason: input.reason, decidedByUserId: userId, decidedAt: now(), updatedAt: now() })
          .where(and(eq(decisions.companyId, companyId), inArray(decisions.id, input.decisionIds)));
        await tx.insert(decisionTrainingExamples).values(
          rows.map((row) => ({
            id: newId(),
            companyId,
            decisionId: row.id,
            question: row.title,
            detail: row.detail,
            chosenLabel: labelOf(row, input.optionId),
            reason: input.reason,
          })),
        );
      });
      return Promise.all(input.decisionIds.map((id) => load(companyId, id, userId)));
    },

    /** Dismissed is "not a decision after all"; cancelled is "the thing it was about went away". */
    async close(companyId: string, decisionId: string, status: "dismissed" | "cancelled"): Promise<Decision> {
      const updated = await db
        .update(decisions)
        .set({ status, updatedAt: now() })
        .where(and(eq(decisions.companyId, companyId), eq(decisions.id, decisionId), eq(decisions.status, "open")))
        .returning({ id: decisions.id });
      if (updated.length === 0) throw new NotFoundError("Decision not found, or already closed", { decisionId });
      return load(companyId, decisionId, null);
    },

    async archive(companyId: string, decisionId: string, archived: boolean): Promise<Decision> {
      const updated = await db
        .update(decisions)
        .set({ archivedAt: archived ? now() : null, updatedAt: now() })
        .where(and(eq(decisions.companyId, companyId), eq(decisions.id, decisionId)))
        .returning({ id: decisions.id });
      if (updated.length === 0) throw new NotFoundError("Decision not found", { decisionId });
      return load(companyId, decisionId, null);
    },

    /** Per person, because two people can each have their own view of the same question. */
    async triage(companyId: string, decisionId: string, userId: string, input: TriageDecision): Promise<Decision> {
      await load(companyId, decisionId, userId);
      const snoozedUntil = input.snoozedUntil ? new Date(input.snoozedUntil) : null;
      await db
        .insert(decisionTriage)
        .values({ decisionId, userId, snoozedUntil, note: input.note })
        .onConflictDoUpdate({ target: [decisionTriage.decisionId, decisionTriage.userId], set: { snoozedUntil, note: input.note, updatedAt: now() } });
      return load(companyId, decisionId, userId);
    },

    // ---- queues ----

    async queues(companyId: string): Promise<DecisionQueue[]> {
      await requireCompany(companyId);
      const rows = await db.select().from(decisionQueues).where(eq(decisionQueues.companyId, companyId)).orderBy(asc(decisionQueues.position), asc(decisionQueues.name));
      return Promise.all(
        rows.map(async (row) => {
          const open = await db
            .select({ id: decisions.id })
            .from(decisionQueueItems)
            .innerJoin(decisions, eq(decisions.id, decisionQueueItems.decisionId))
            .where(and(eq(decisionQueueItems.queueId, row.id), eq(decisions.status, "open"), isNull(decisions.archivedAt)));
          return {
            key: row.key,
            name: row.name,
            description: row.description,
            seedRule: (row.seedRule as DecisionQueue["seedRule"]) ?? null,
            position: row.position,
            openCount: open.length,
          };
        }),
      );
    },

    async createQueue(companyId: string, input: DecisionQueueCreate): Promise<DecisionQueue> {
      await requireCompany(companyId);
      try {
        await db.insert(decisionQueues).values({ id: newId(), companyId, key: input.key, name: input.name.trim(), description: input.description, seedRule: input.seedRule });
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictError("A queue with that key already exists", { field: "key" });
        throw err;
      }
      // Fill it from what is already open, so a new queue is useful the moment it exists.
      await service.reseedQueue(companyId, input.key);
      const queue = (await service.queues(companyId)).find((candidate) => candidate.key === input.key);
      if (!queue) throw new Error("the queue vanished after insert");
      return queue;
    },

    async patchQueue(companyId: string, key: string, input: DecisionQueuePatch): Promise<DecisionQueue> {
      const [existing] = await db.select().from(decisionQueues).where(and(eq(decisionQueues.companyId, companyId), eq(decisionQueues.key, key))).limit(1);
      if (!existing) throw new NotFoundError("Queue not found", { key });
      const changes: Record<string, unknown> = { updatedAt: now() };
      if (input.name !== undefined) changes.name = input.name.trim();
      if (input.description !== undefined) changes.description = input.description;
      if (input.position !== undefined) changes.position = input.position;
      if (input.seedRule !== undefined) changes.seedRule = input.seedRule;
      await db.update(decisionQueues).set(changes).where(eq(decisionQueues.id, existing.id));
      if (input.seedRule !== undefined) await service.reseedQueue(companyId, key);
      const queue = (await service.queues(companyId)).find((candidate) => candidate.key === key);
      if (!queue) throw new Error("the queue vanished after update");
      return queue;
    },

    async deleteQueue(companyId: string, key: string): Promise<void> {
      const deleted = await db.delete(decisionQueues).where(and(eq(decisionQueues.companyId, companyId), eq(decisionQueues.key, key))).returning({ id: decisionQueues.id });
      if (deleted.length === 0) throw new NotFoundError("Queue not found", { key });
    },

    async queueItems(companyId: string, key: string, userId: string): Promise<Decision[]> {
      const [queue] = await db.select().from(decisionQueues).where(and(eq(decisionQueues.companyId, companyId), eq(decisionQueues.key, key))).limit(1);
      if (!queue) throw new NotFoundError("Queue not found", { key });
      const rows = await db
        .select({ decision: decisions, taskIdentifier: tasks.identifier, snoozedUntil: decisionTriage.snoozedUntil })
        .from(decisionQueueItems)
        .innerJoin(decisions, eq(decisions.id, decisionQueueItems.decisionId))
        .leftJoin(tasks, eq(tasks.id, decisions.taskId))
        .leftJoin(decisionTriage, and(eq(decisionTriage.decisionId, decisions.id), eq(decisionTriage.userId, userId)))
        .where(and(eq(decisionQueueItems.queueId, queue.id), isNull(decisions.archivedAt)))
        .orderBy(asc(decisionQueueItems.position), asc(decisions.createdAt));
      const keys = await queueKeysFor(rows.map((row) => row.decision.id));
      return rows.map((row) => toDecision(row.decision, row.taskIdentifier, row.snoozedUntil, keys.get(row.decision.id) ?? []));
    },

    async addToQueue(companyId: string, key: string, decisionId: string): Promise<void> {
      const [queue] = await db.select().from(decisionQueues).where(and(eq(decisionQueues.companyId, companyId), eq(decisionQueues.key, key))).limit(1);
      if (!queue) throw new NotFoundError("Queue not found", { key });
      await load(companyId, decisionId, null);
      await db.insert(decisionQueueItems).values({ queueId: queue.id, decisionId }).onConflictDoNothing();
    },

    async removeFromQueue(companyId: string, key: string, decisionId: string): Promise<void> {
      const [queue] = await db.select().from(decisionQueues).where(and(eq(decisionQueues.companyId, companyId), eq(decisionQueues.key, key))).limit(1);
      if (!queue) throw new NotFoundError("Queue not found", { key });
      await db.delete(decisionQueueItems).where(and(eq(decisionQueueItems.queueId, queue.id), eq(decisionQueueItems.decisionId, decisionId)));
    },

    /** Every queue whose rule claims this decision gets it, now rather than on some later sweep. */
    async seedQueues(companyId: string, decisionId: string): Promise<void> {
      const [decision] = await db.select().from(decisions).where(eq(decisions.id, decisionId)).limit(1);
      if (!decision) return;
      const queues = await db.select().from(decisionQueues).where(eq(decisionQueues.companyId, companyId));
      const claiming = queues.filter((queue) => matchesRule(queue.seedRule, decision));
      if (claiming.length === 0) return;
      await db.insert(decisionQueueItems).values(claiming.map((queue) => ({ queueId: queue.id, decisionId }))).onConflictDoNothing();
    },

    /**
     * Re-run a queue's rule over everything open.
     *
     * Adds, never removes. A decision somebody put in a queue by hand is their filing, and a rule change
     * must not quietly undo it — which is also why removal is its own explicit act.
     */
    async reseedQueue(companyId: string, key: string): Promise<DecisionQueue> {
      const [queue] = await db.select().from(decisionQueues).where(and(eq(decisionQueues.companyId, companyId), eq(decisionQueues.key, key))).limit(1);
      if (!queue) throw new NotFoundError("Queue not found", { key });
      if (queue.seedRule) {
        const open = await db.select().from(decisions).where(and(eq(decisions.companyId, companyId), eq(decisions.status, "open"), isNull(decisions.archivedAt)));
        const claimed = open.filter((decision) => matchesRule(queue.seedRule, decision));
        if (claimed.length > 0) {
          await db.insert(decisionQueueItems).values(claimed.map((decision) => ({ queueId: queue.id, decisionId: decision.id }))).onConflictDoNothing();
        }
      }
      const refreshed = (await service.queues(companyId)).find((candidate) => candidate.key === key);
      if (!refreshed) throw new NotFoundError("Queue not found", { key });
      return refreshed;
    },

    // ---- what was learned ----

    async trainingExamples(companyId: string): Promise<DecisionTrainingExample[]> {
      await requireCompany(companyId);
      const rows = await db.select().from(decisionTrainingExamples).where(eq(decisionTrainingExamples.companyId, companyId)).orderBy(desc(decisionTrainingExamples.createdAt));
      return rows.map(toExample);
    },

    /**
     * The same question, answered before.
     *
     * Matched on the question's exact text, which is deliberately literal: this is the honest version of
     * "decided the same way as last time" without a model to judge similarity. When there is one it can do
     * better; until then an exact repeat is a real and common case, and claiming more would be a guess
     * presented as a memory.
     */
    async priorAnswer(companyId: string, question: string): Promise<DecisionTrainingExample | null> {
      const [row] = await db
        .select()
        .from(decisionTrainingExamples)
        .where(and(eq(decisionTrainingExamples.companyId, companyId), eq(decisionTrainingExamples.question, question.trim())))
        .orderBy(desc(decisionTrainingExamples.createdAt))
        .limit(1);
      return row ? toExample(row) : null;
    },

    async createTrainingExample(companyId: string, input: DecisionTrainingExampleCreate): Promise<DecisionTrainingExample> {
      await requireCompany(companyId);
      const id = newId();
      await db.insert(decisionTrainingExamples).values({ id, companyId, decisionId: null, question: input.question.trim(), detail: input.detail, chosenLabel: input.chosenLabel, reason: input.reason });
      return service.getTrainingExample(companyId, id);
    },

    async getTrainingExample(companyId: string, exampleId: string): Promise<DecisionTrainingExample> {
      const [row] = await db
        .select()
        .from(decisionTrainingExamples)
        .where(and(eq(decisionTrainingExamples.companyId, companyId), eq(decisionTrainingExamples.id, exampleId)))
        .limit(1);
      if (!row) throw new NotFoundError("Example not found", { exampleId });
      return toExample(row);
    },

    async patchTrainingExample(companyId: string, exampleId: string, input: DecisionTrainingExamplePatch): Promise<DecisionTrainingExample> {
      await service.getTrainingExample(companyId, exampleId);
      const changes: Record<string, unknown> = {};
      if (input.question !== undefined) changes.question = input.question.trim();
      if (input.detail !== undefined) changes.detail = input.detail;
      if (input.chosenLabel !== undefined) changes.chosenLabel = input.chosenLabel;
      if (input.reason !== undefined) changes.reason = input.reason;
      if (Object.keys(changes).length > 0) await db.update(decisionTrainingExamples).set(changes).where(eq(decisionTrainingExamples.id, exampleId));
      return service.getTrainingExample(companyId, exampleId);
    },

    /**
     * The export, as JSON Lines.
     *
     * One object per line, oldest first, so appending later examples to a file somebody has already
     * downloaded produces the same file plus lines rather than a different file.
     */
    async exportJsonl(companyId: string): Promise<string> {
      await requireCompany(companyId);
      const rows = await db.select().from(decisionTrainingExamples).where(eq(decisionTrainingExamples.companyId, companyId)).orderBy(asc(decisionTrainingExamples.createdAt));
      return rows.map((row) => JSON.stringify(exportLine(row))).join("\n") + (rows.length > 0 ? "\n" : "");
    },

    /** The first few lines of that file, so somebody can see the shape before downloading all of it. */
    async previewExport(companyId: string, limit = 5): Promise<DecisionTrainingPreview> {
      await requireCompany(companyId);
      const all = await db.select({ id: decisionTrainingExamples.id }).from(decisionTrainingExamples).where(eq(decisionTrainingExamples.companyId, companyId));
      const rows = await db
        .select()
        .from(decisionTrainingExamples)
        .where(eq(decisionTrainingExamples.companyId, companyId))
        .orderBy(asc(decisionTrainingExamples.createdAt))
        .limit(limit);
      return { total: all.length, lines: rows.map((row) => JSON.stringify(exportLine(row))) };
    },

    // ---- retention ----

    /** Every company has a policy whether or not a row exists; the defaults are the policy until somebody changes it. */
    async retention(companyId: string): Promise<DecisionRetention> {
      await requireCompany(companyId);
      const [row] = await db.select().from(decisionRetention).where(eq(decisionRetention.companyId, companyId)).limit(1);
      if (!row) return { keepDecidedDays: DEFAULT_KEEP_DECIDED_DAYS, autoArchive: false, updatedAt: null };
      return { keepDecidedDays: row.keepDecidedDays, autoArchive: row.autoArchive, updatedAt: row.updatedAt.toISOString() };
    },

    async patchRetention(companyId: string, input: DecisionRetentionPatch): Promise<DecisionRetention> {
      const current = await service.retention(companyId);
      const next = { keepDecidedDays: input.keepDecidedDays ?? current.keepDecidedDays, autoArchive: input.autoArchive ?? current.autoArchive };
      await db
        .insert(decisionRetention)
        .values({ companyId, ...next })
        .onConflictDoUpdate({ target: decisionRetention.companyId, set: { ...next, updatedAt: now() } });
      return service.retention(companyId);
    },

    /**
     * What archiving by the policy would do.
     *
     * Paperclip stores these as `decision_archive_proposals` rows. We compute them, for the same reason the
     * inbox computes its decisions: a stored proposal is a second copy of a fact the decisions table already
     * holds, and it is wrong the moment somebody answers one more question.
     */
    async archiveProposal(companyId: string): Promise<DecisionArchiveProposal> {
      const policy = await service.retention(companyId);
      const horizon = new Date(now().getTime() - policy.keepDecidedDays * 24 * 60 * 60 * 1000);
      const rows = await db
        .select({ decision: decisions, taskIdentifier: tasks.identifier })
        .from(decisions)
        .leftJoin(tasks, eq(tasks.id, decisions.taskId))
        .where(and(eq(decisions.companyId, companyId), isNull(decisions.archivedAt), lte(decisions.decidedAt, horizon)))
        .orderBy(asc(decisions.decidedAt));
      const keys = await queueKeysFor(rows.map((row) => row.decision.id));
      return { horizon: horizon.toISOString(), keepDecidedDays: policy.keepDecidedDays, items: rows.map((row) => toDecision(row.decision, row.taskIdentifier, null, keys.get(row.decision.id) ?? [])) };
    },

    /** Archives exactly what the proposal named. Returns a count, because the list was already shown. */
    async archivePastHorizon(companyId: string): Promise<number> {
      const policy = await service.retention(companyId);
      const horizon = new Date(now().getTime() - policy.keepDecidedDays * 24 * 60 * 60 * 1000);
      const archived = await db
        .update(decisions)
        .set({ archivedAt: now(), updatedAt: now() })
        .where(and(eq(decisions.companyId, companyId), isNull(decisions.archivedAt), lte(decisions.decidedAt, horizon)))
        .returning({ id: decisions.id });
      return archived.length;
    },

    // ---- the summary model, which is allowed to be absent ----

    async model(companyId: string): Promise<DecisionModel | null> {
      await requireCompany(companyId);
      const [row] = await db.select().from(decisionModelSettings).where(eq(decisionModelSettings.companyId, companyId)).orderBy(desc(decisionModelSettings.createdAt)).limit(1);
      return row ? toModel(row) : null;
    },

    /** Inserts rather than updates: the newest row is the setting and the table is the history. */
    async putModel(companyId: string, input: DecisionModelPut, userId: string | null): Promise<DecisionModel> {
      await requireCompany(companyId);
      if (!deps.registry.get(input.harnessKind)) throw new ValidationError("This instance has no such harness", { field: "harnessKind" });
      await db.insert(decisionModelSettings).values({ id: newId(), companyId, harnessKind: input.harnessKind, model: input.model, note: input.note, chosenByUserId: userId });
      const current = await service.model(companyId);
      if (!current) throw new Error("the model setting vanished after insert");
      return current;
    },

    async modelHistory(companyId: string): Promise<DecisionModel[]> {
      await requireCompany(companyId);
      const rows = await db.select().from(decisionModelSettings).where(eq(decisionModelSettings.companyId, companyId)).orderBy(desc(decisionModelSettings.createdAt));
      return rows.map(toModel);
    },

    /** What could be chosen, and which of those are ready — read from the harnesses the instance already has. */
    async modelAvailability(): Promise<DecisionModelAvailability> {
      return { items: deps.registry.list().map((module) => ({ harnessKind: module.kind, label: module.label, configured: module.isConfigured({}) })) };
    },

    /**
     * Whether the chosen harness could summarise anything right now.
     *
     * It asks the adapter and reports what it said. It does not run a prompt: a decision summary is not
     * worth a billable call on a settings page, and the thing that actually goes wrong — no harness chosen,
     * or one whose binary is not there — is exactly what `isConfigured` answers.
     */
    async testModel(companyId: string): Promise<DecisionModelTest> {
      const current = await service.model(companyId);
      if (!current) return { ok: false, harnessKind: null, reason: "no_model_chosen" };
      const module = deps.registry.get(current.harnessKind);
      if (!module) return { ok: false, harnessKind: current.harnessKind, reason: "unknown_harness" };
      const configured = module.isConfigured(current.model === null ? {} : { model: current.model });
      return { ok: configured, harnessKind: current.harnessKind, reason: configured ? "ok" : "not_configured" };
    },

    async deleteTrainingExample(companyId: string, exampleId: string): Promise<void> {
      const deleted = await db
        .delete(decisionTrainingExamples)
        .where(and(eq(decisionTrainingExamples.companyId, companyId), eq(decisionTrainingExamples.id, exampleId)))
        .returning({ id: decisionTrainingExamples.id });
      if (deleted.length === 0) throw new NotFoundError("Example not found", { exampleId });
    },
  };
  return service;
}

/** A decision with no options of its own offers yes and no, and nothing else. */
function offersOption(row: { options: { id: string; label: string }[] }, optionId: string): boolean {
  if (row.options.length === 0) return (YES_NO_OPTION_IDS as readonly string[]).includes(optionId);
  return row.options.some((option) => option.id === optionId);
}

/** What the answer is called, for the record: the option's label, or the word itself on a yes/no. */
function labelOf(row: { options: { id: string; label: string }[] }, optionId: string): string {
  return row.options.find((option) => option.id === optionId)?.label ?? optionId;
}

const DEFAULT_KEEP_DECIDED_DAYS = 90;

const toExample = (row: { id: string; decisionId: string | null; question: string; detail: string; chosenLabel: string; reason: string; createdAt: Date }): DecisionTrainingExample => ({
  id: row.id,
  decisionId: row.decisionId,
  question: row.question,
  detail: row.detail,
  chosenLabel: row.chosenLabel,
  reason: row.reason,
  createdAt: row.createdAt.toISOString(),
});

/**
 * One line of the export.
 *
 * Deliberately not the row: no ids, no company, no decision reference. What is useful next time is the
 * question, the answer and the sentence behind it, and an export full of uuids from an instance somebody no
 * longer runs is a file nothing can read.
 */
const exportLine = (row: { question: string; detail: string; chosenLabel: string; reason: string; createdAt: Date }) => ({
  question: row.question,
  detail: row.detail,
  answer: row.chosenLabel,
  reason: row.reason,
  decidedAt: row.createdAt.toISOString(),
});

const toModel = (row: { harnessKind: string; model: string | null; note: string; createdAt: Date }): DecisionModel => ({
  harnessKind: row.harnessKind,
  model: row.model,
  note: row.note,
  chosenAt: row.createdAt.toISOString(),
});

/** A seed rule claims a decision when every field it names matches. An empty rule claims everything. */
function matchesRule(rule: unknown, decision: { urgency: string; raisedByKind: string | null }): boolean {
  if (!rule || typeof rule !== "object") return false;
  const { urgency, raisedByKind } = rule as { urgency?: string | null; raisedByKind?: string | null };
  if (urgency && decision.urgency !== urgency) return false;
  if (raisedByKind && decision.raisedByKind !== raisedByKind) return false;
  return true;
}

export type DecisionService = ReturnType<typeof createDecisionService>;
