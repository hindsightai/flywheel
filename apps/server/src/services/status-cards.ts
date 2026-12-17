import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { newId, statusCardUpdates, statusCards, summarySlotRevisions, summarySlots, taskLabels, tasks, type Database } from "@hindsightai/db";
import {
  StatusCardQuery,
  type Actor,
  type StatusCard,
  type StatusCardCreate,
  type StatusCardPatch,
  type StatusCardUpdate,
  type SummaryScopeKind,
  type SummarySlot,
  type SummarySlotRevision,
} from "@hindsightai/shared";
import { NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";

export interface StatusCardServiceDeps {
  db: Database;
  now?: () => Date;
}

/**
 * The fields a reader would notice, as one short string per task.
 *
 * A digest rather than a copy: a card that stored every watched task would grow with the board and would
 * have to be kept in step with it. What a card needs is only enough to answer "did this change", and a hash
 * of the four fields a person would see change is exactly that. The separator is a character no field can
 * contain, so "ab" + "c" and "a" + "bc" cannot collide.
 */
function digestOf(task: { status: string; title: string; assigneeId: string | null; blockedReasonCode: string | null }): string {
  const parts = [task.status, task.title, task.assigneeId ?? "", task.blockedReasonCode ?? ""];
  return createHash("sha256").update(parts.join(String.fromCharCode(31))).digest("hex").slice(0, 16);
}

/** Older cards stored an explicit null for an unused filter. */
function storedQuery(value: Record<string, unknown>): StatusCardQuery {
  const { projectId, ...query } = value;
  return StatusCardQuery.parse(projectId === null ? query : value);
}

export function createStatusCardService(deps: StatusCardServiceDeps) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  /** The tasks a card watches, right now. */
  async function matches(companyId: string, query: StatusCardQuery) {
    const conditions = [eq(tasks.companyId, companyId)];
    if (query.statuses.length > 0) conditions.push(inArray(tasks.status, query.statuses));
    if (query.assigneeId) conditions.push(eq(tasks.assigneeId, query.assigneeId));
    if (query.blockedOnly) conditions.push(isNotNull(tasks.blockedReasonCode));
    const rows = await db
      .select({ id: tasks.id, identifier: tasks.identifier, status: tasks.status, title: tasks.title, assigneeId: tasks.assigneeId, blockedReasonCode: tasks.blockedReasonCode })
      .from(tasks)
      .where(and(...conditions))
      .orderBy(asc(tasks.identifier));
    if (query.labelIds.length === 0) return rows;
    // Labels are a join rather than a column, so they filter afterwards over the bounded set above.
    const labelled = await db.select({ taskId: taskLabels.taskId }).from(taskLabels).where(inArray(taskLabels.labelId, query.labelIds));
    const allowed = new Set(labelled.map((row) => row.taskId));
    return rows.filter((row) => allowed.has(row.id));
  }

  async function toCard(row: typeof statusCards.$inferSelect): Promise<StatusCard> {
    const query = storedQuery(row.query);
    const watched = await matches(row.companyId, query);
    const updates = await db.select().from(statusCardUpdates).where(eq(statusCardUpdates.cardId, row.id)).orderBy(desc(statusCardUpdates.createdAt)).limit(50);
    return {
      id: row.id,
      title: row.title,
      interestPrompt: row.interestPrompt,
      query,
      state: row.state,
      matchCount: watched.length,
      updates: updates.map(
        (update): StatusCardUpdate => ({
          id: update.id,
          taskId: update.taskId,
          taskIdentifier: update.taskIdentifier,
          changeKind: update.changeKind as StatusCardUpdate["changeKind"],
          detail: update.detail,
          createdAt: update.createdAt.toISOString(),
        }),
      ),
      summary: row.summary,
      summaryAt: row.summaryAt?.toISOString() ?? null,
      createdBy: row.createdByKind && row.createdById ? ({ kind: row.createdByKind, id: row.createdById } as Actor) : null,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  return {
    async list(companyId: string, includeArchived = false): Promise<StatusCard[]> {
      await requireCompany(companyId);
      const rows = await db
        .select()
        .from(statusCards)
        .where(and(eq(statusCards.companyId, companyId), ...(includeArchived ? [] : [isNull(statusCards.archivedAt)])))
        .orderBy(desc(statusCards.createdAt));
      return Promise.all(rows.map(toCard));
    },

    async get(companyId: string, cardId: string): Promise<StatusCard> {
      const [row] = await db.select().from(statusCards).where(and(eq(statusCards.companyId, companyId), eq(statusCards.id, cardId))).limit(1);
      if (!row) throw new NotFoundError("Status card not found", { cardId });
      return toCard(row);
    },

    /**
     * A new card is refreshed immediately, and that first refresh records nothing.
     *
     * Otherwise every task the card already watches arrives as a change the moment it is made, and the first
     * thing a person sees is forty rows saying "joined" about work that was already there.
     */
    async create(companyId: string, input: StatusCardCreate, by: Actor | null): Promise<StatusCard> {
      await requireCompany(companyId);
      const id = newId();
      await db.insert(statusCards).values({
        id,
        companyId,
        title: input.title.trim(),
        interestPrompt: input.interestPrompt,
        query: input.query,
        createdByKind: by?.kind ?? null,
        createdById: by?.id ?? null,
      });
      await this.refresh(companyId, id, { record: false });
      return this.get(companyId, id);
    },

    async patch(companyId: string, cardId: string, input: StatusCardPatch): Promise<StatusCard> {
      const [existing] = await db.select().from(statusCards).where(and(eq(statusCards.companyId, companyId), eq(statusCards.id, cardId))).limit(1);
      if (!existing) throw new NotFoundError("Status card not found", { cardId });
      const changes: Record<string, unknown> = { updatedAt: now() };
      if (input.title !== undefined) changes.title = input.title.trim();
      if (input.interestPrompt !== undefined) changes.interestPrompt = input.interestPrompt;
      if (input.state !== undefined) changes.state = input.state;
      if (input.query !== undefined) changes.query = input.query;
      await db.update(statusCards).set(changes).where(eq(statusCards.id, cardId));
      // A changed query watches a different set, so the old fingerprint would report the difference between
      // two questions as a change in the answer. Re-baseline silently instead.
      if (input.query !== undefined) await this.refresh(companyId, cardId, { record: false });
      return this.get(companyId, cardId);
    },

    async archive(companyId: string, cardId: string): Promise<void> {
      const updated = await db
        .update(statusCards)
        .set({ archivedAt: now() })
        .where(and(eq(statusCards.companyId, companyId), eq(statusCards.id, cardId), isNull(statusCards.archivedAt)))
        .returning({ id: statusCards.id });
      if (updated.length === 0) throw new NotFoundError("Status card not found", { cardId });
    },

    /**
     * Compare the watched set with the fingerprint and record what moved.
     *
     * `record: false` re-baselines without writing updates, which a brand-new card and a changed query both
     * need: neither has anything to report, and reporting the whole set as "joined" buries the one real
     * change that comes next.
     */
    async refresh(companyId: string, cardId: string, options: { record?: boolean } = {}): Promise<{ changed: number }> {
      const record = options.record ?? true;
      const [row] = await db.select().from(statusCards).where(and(eq(statusCards.companyId, companyId), eq(statusCards.id, cardId))).limit(1);
      if (!row) throw new NotFoundError("Status card not found", { cardId });
      const query = storedQuery(row.query);
      const watched = await matches(companyId, query);
      const next: Record<string, string> = {};
      for (const task of watched) next[task.id] = digestOf(task);
      const previous = row.fingerprint ?? {};

      const changes: { taskId: string | null; taskIdentifier: string | null; changeKind: string; detail: string }[] = [];
      if (record) {
        for (const task of watched) {
          const before = previous[task.id];
          if (before === undefined) changes.push({ taskId: task.id, taskIdentifier: task.identifier, changeKind: "joined", detail: task.title });
          else if (before !== next[task.id]) changes.push({ taskId: task.id, taskIdentifier: task.identifier, changeKind: "changed", detail: task.title });
        }
        for (const id of Object.keys(previous)) {
          if (next[id] === undefined) changes.push({ taskId: id, taskIdentifier: null, changeKind: "left", detail: "" });
        }
      }
      await db.transaction(async (tx) => {
        if (changes.length > 0) await tx.insert(statusCardUpdates).values(changes.map((change) => ({ id: newId(), companyId, cardId, ...change })));
        await tx.update(statusCards).set({ fingerprint: next, fingerprintAt: now(), updatedAt: now() }).where(eq(statusCards.id, cardId));
      });
      return { changed: changes.length };
    },

    /**
     * Write the card's summary.
     *
     * Taken as text rather than generated here, because generating it needs a model and D5 says a surface
     * that needs one degrades to the part that does not. An agent with a model writes this through the same
     * endpoint; with no model nothing calls it, and the card still answers "what changed".
     */
    async writeSummary(companyId: string, cardId: string, body: string): Promise<StatusCard> {
      const updated = await db
        .update(statusCards)
        .set({ summary: body, summaryAt: now(), updatedAt: now() })
        .where(and(eq(statusCards.companyId, companyId), eq(statusCards.id, cardId)))
        .returning({ id: statusCards.id });
      if (updated.length === 0) throw new NotFoundError("Status card not found", { cardId });
      return this.get(companyId, cardId);
    },

    // ---- summary slots ----

    async slot(companyId: string, scopeKind: SummaryScopeKind, scopeId: string | null, slotKey: string): Promise<SummarySlot> {
      await requireCompany(companyId);
      const [row] = await db
        .select()
        .from(summarySlots)
        .where(
          and(
            eq(summarySlots.companyId, companyId),
            eq(summarySlots.scopeKind, scopeKind),
            scopeId ? eq(summarySlots.scopeId, scopeId) : isNull(summarySlots.scopeId),
            eq(summarySlots.slotKey, slotKey),
          ),
        )
        .limit(1);
      // An empty slot rather than a 404: "nothing has been written here yet" is the answer, not an error.
      if (!row) return { scopeKind, scopeId, slotKey, body: "", revision: 0, generatedAt: null, updatedAt: new Date(0).toISOString() };
      return {
        scopeKind: row.scopeKind,
        scopeId: row.scopeId,
        slotKey: row.slotKey,
        body: row.body,
        revision: row.revision,
        generatedAt: row.generatedAt?.toISOString() ?? null,
        updatedAt: row.updatedAt.toISOString(),
      };
    },

    /** Writing keeps the previous text as a revision: a summary that silently replaces itself hides what moved. */
    async writeSlot(companyId: string, scopeKind: SummaryScopeKind, scopeId: string | null, slotKey: string, body: string): Promise<SummarySlot> {
      await requireCompany(companyId);
      await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(summarySlots)
          .where(
            and(
              eq(summarySlots.companyId, companyId),
              eq(summarySlots.scopeKind, scopeKind),
              scopeId ? eq(summarySlots.scopeId, scopeId) : isNull(summarySlots.scopeId),
              eq(summarySlots.slotKey, slotKey),
            ),
          )
          .limit(1);
        if (!existing) {
          const id = newId();
          await tx.insert(summarySlots).values({ id, companyId, scopeKind, scopeId, slotKey, body, revision: 1, generatedAt: now() });
          await tx.insert(summarySlotRevisions).values({ id: newId(), slotId: id, revision: 1, body });
          return;
        }
        const revision = existing.revision + 1;
        await tx.update(summarySlots).set({ body, revision, generatedAt: now(), updatedAt: now() }).where(eq(summarySlots.id, existing.id));
        await tx.insert(summarySlotRevisions).values({ id: newId(), slotId: existing.id, revision, body });
      });
      return this.slot(companyId, scopeKind, scopeId, slotKey);
    },

    async slotRevisions(companyId: string, scopeKind: SummaryScopeKind, scopeId: string | null, slotKey: string): Promise<SummarySlotRevision[]> {
      const [row] = await db
        .select({ id: summarySlots.id })
        .from(summarySlots)
        .where(
          and(
            eq(summarySlots.companyId, companyId),
            eq(summarySlots.scopeKind, scopeKind),
            scopeId ? eq(summarySlots.scopeId, scopeId) : isNull(summarySlots.scopeId),
            eq(summarySlots.slotKey, slotKey),
          ),
        )
        .limit(1);
      if (!row) return [];
      const revisions = await db.select().from(summarySlotRevisions).where(eq(summarySlotRevisions.slotId, row.id)).orderBy(desc(summarySlotRevisions.revision));
      return revisions.map((revision) => ({ revision: revision.revision, body: revision.body, createdAt: revision.createdAt.toISOString() }));
    },
  };
}

export type StatusCardService = ReturnType<typeof createStatusCardService>;
