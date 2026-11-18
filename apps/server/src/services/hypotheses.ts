import { and, eq, inArray, like } from "drizzle-orm";
import { hypotheses, newId, type Database, type Executor } from "@hindsight-os/db";
import { EVIDENCE_MAX, PACING_LABELS, pacingOf, Slug, slugify, type Hypothesis, type HypothesisCreate, type HypothesisEvidence, type HypothesisExpected, type HypothesisStatus } from "@hindsight-os/shared";
import { toActor } from "../db/actors";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findFunction, findFunctionForUpdate, type BusinessFunctionRow } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import type { MemoryService } from "./memory";
import { requireDeclaredMeasure } from "./north-stars";
import { requireOnTeam } from "./team-lead";

/**
 * The hypotheses of a function (PRD 4.9). Any agent of the team proposes one and changes its status. The skill
 * `keeping-hypotheses` gives the decision to the lead. A change of status is the act `decide_hypothesis`, which
 * `held-acts.ts` runs through the rules.
 */

type HypothesisRow = typeof hypotheses.$inferSelect;

/** What a decision writes: the new status, the decision with its numbers, and the links it adds. */
export interface HypothesisChange {
  status: HypothesisStatus;
  decision: string | null;
  evidence: HypothesisEvidence[];
}

const OPEN_STATUSES: readonly HypothesisStatus[] = ["proposed", "testing"];
const DECIDED_STATUSES: readonly HypothesisStatus[] = ["held", "failed", "dropped"];
const NOT_YOUR_TEAM = "This function is not the work of your team.";
const SLUG_TAKEN = "The team has a hypothesis with this slug. Give another slug.";
const TOO_MUCH_EVIDENCE = `A hypothesis keeps at most ${EVIDENCE_MAX} links of evidence. Give fewer links.`;

export const isOpen = (status: HypothesisStatus) => OPEN_STATUSES.includes(status);
export const isDecided = (status: HypothesisStatus) => DECIDED_STATUSES.includes(status);

export function toHypothesis(row: HypothesisRow): Hypothesis {
  return {
    id: row.id,
    companyId: row.companyId,
    teamId: row.teamId,
    businessFunctionId: row.businessFunctionId,
    slug: row.slug,
    title: row.title,
    statement: row.statement,
    measureKey: row.measureKey,
    expected: row.expected as HypothesisExpected,
    scope: row.scope,
    status: row.status,
    evidence: row.evidence as HypothesisEvidence[],
    decision: row.decision,
    decidedOn: row.decidedOn,
    createdBy: toActor(row.createdByKind, row.createdById),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function findHypothesis(db: Executor, companyId: string, id: string, lock = false): Promise<HypothesisRow | null> {
  const query = db.select().from(hypotheses).where(and(eq(hypotheses.companyId, companyId), eq(hypotheses.id, id))).limit(1);
  const [row] = lock ? await query.for("update") : await query;
  return row ?? null;
}

/**
 * The 409 when one more open hypothesis passes `maxOpenHypotheses` of the function. The caller holds the lock on the
 * function row, so two writes count one after the other.
 */
async function requireRoomForOpen(tx: Executor, companyId: string, fn: BusinessFunctionRow): Promise<void> {
  const { maxOpenHypotheses } = pacingOf(fn.pacing, (await findCompanyById(tx, companyId))?.pacing);
  const open = await tx
    .select({ id: hypotheses.id })
    .from(hypotheses)
    .where(and(eq(hypotheses.companyId, companyId), eq(hypotheses.businessFunctionId, fn.id), inArray(hypotheses.status, [...OPEN_STATUSES])));
  if (open.length >= maxOpenHypotheses) {
    throw new ConflictError(
      `The function has ${open.length} open hypotheses. The setting "${PACING_LABELS.maxOpenHypotheses}" is ${maxOpenHypotheses}. Decide or drop an open hypothesis first, or ask the person to change the setting.`,
      { code: "conflict", setting: "maxOpenHypotheses", limit: maxOpenHypotheses },
    );
  }
}

/** The links of `existing` with the links of `added`. A link with the kind and the ref of an existing link replaces it. */
export function evidenceWith(existing: readonly HypothesisEvidence[], added: readonly HypothesisEvidence[]): HypothesisEvidence[] {
  const key = (link: HypothesisEvidence) => `${link.kind}:${link.ref}`;
  const byKey = new Map(existing.map((link) => [key(link), link]));
  for (const link of added) byKey.set(key(link), { kind: link.kind, ref: link.ref, note: link.note ?? "" });
  return [...byKey.values()];
}

/** A 400 when the decision would give the hypothesis more links than it keeps. */
export function requireEvidenceRoom(existing: readonly HypothesisEvidence[], added: readonly HypothesisEvidence[]): void {
  if (evidenceWith(existing, added).length > EVIDENCE_MAX) throw new ValidationError(TOO_MUCH_EVIDENCE, { field: "evidence", limit: EVIDENCE_MAX });
}

/** True when the change writes nothing new on the hypothesis. */
export function sameDecision(row: HypothesisRow, change: HypothesisChange): boolean {
  if (row.status !== change.status) return false;
  if (isDecided(change.status) && row.decision !== change.decision) return false;
  const existing = row.evidence as HypothesisEvidence[];
  return JSON.stringify(evidenceWith(existing, change.evidence)) === JSON.stringify(existing);
}

/**
 * The checks of a decision before a rule reads it, on the caller's transaction with the function row locked. A
 * decided hypothesis that opens again must fit under `maxOpenHypotheses`.
 */
export async function requireDecisionFits(tx: Executor, companyId: string, fn: BusinessFunctionRow, row: HypothesisRow, change: HypothesisChange): Promise<void> {
  requireEvidenceRoom(row.evidence as HypothesisEvidence[], change.evidence);
  if (isOpen(change.status) && !isOpen(row.status)) await requireRoomForOpen(tx, companyId, fn);
}

/**
 * The write of a decision, for an agent with no rule that holds it and for the yes to a held decision. It locks the
 * function row and then the hypothesis row. A decided status sets `decidedOn` to `today` and keeps the decision. An
 * open status clears both. `changed` is false when the hypothesis has these values already. Null when the hypothesis
 * or its function no longer exists.
 */
export async function decideHypothesisWithin(tx: Executor, companyId: string, hypothesisId: string, change: HypothesisChange, today: string): Promise<{ hypothesis: Hypothesis; changed: boolean } | null> {
  const seen = await findHypothesis(tx, companyId, hypothesisId);
  if (!seen) return null;
  const fn = await findFunctionForUpdate(tx, companyId, seen.businessFunctionId);
  if (!fn) return null;
  const row = await findHypothesis(tx, companyId, hypothesisId, true);
  if (!row) return null;
  if (sameDecision(row, change)) return { hypothesis: toHypothesis(row), changed: false };
  await requireDecisionFits(tx, companyId, fn, row, change);
  const decided = isDecided(change.status);
  const [updated] = await tx
    .update(hypotheses)
    .set({
      status: change.status,
      decision: decided ? change.decision : null,
      decidedOn: decided ? today : null,
      evidence: evidenceWith(row.evidence as HypothesisEvidence[], change.evidence),
      updatedAt: new Date(),
    })
    .where(eq(hypotheses.id, row.id))
    .returning();
  return { hypothesis: toHypothesis(updated!), changed: true };
}

/**
 * A link from a decided test to the hypothesis it tests, on the caller's transaction. A link the hypothesis has
 * already gets the new note. False when the hypothesis is gone or keeps the most links already.
 */
export async function addEvidenceWithin(tx: Executor, companyId: string, hypothesisId: string, link: HypothesisEvidence): Promise<boolean> {
  const row = await findHypothesis(tx, companyId, hypothesisId, true);
  if (!row) return false;
  const evidence = evidenceWith(row.evidence as HypothesisEvidence[], [link]);
  if (evidence.length > EVIDENCE_MAX) return false;
  await tx.update(hypotheses).set({ evidence, updatedAt: new Date() }).where(eq(hypotheses.id, row.id));
  return true;
}

/** The UTC day, as the tests of a function use. */
export const dayOf = (at: Date) => at.toISOString().slice(0, 10);

/** The most characters of the title that a derived slug keeps, so a number still fits after it. */
const SLUG_BASE_MAX = 60;

/** How many times a proposal derives its slug again after another function of the team took it at the same moment. */
const DERIVED_SLUG_ATTEMPTS = 3;

/** A slug from the title that the team does not use. A used slug gets the first free number, such as `-2`. */
async function freeSlugFrom(tx: Executor, teamId: string, title: string): Promise<string> {
  const derived = slugify(title);
  const base = Slug.safeParse(derived).success ? derived.slice(0, SLUG_BASE_MAX).replace(/-+$/, "") : "hypothesis";
  const taken = new Set((await tx.select({ slug: hypotheses.slug }).from(hypotheses).where(and(eq(hypotheses.teamId, teamId), like(hypotheses.slug, `${base}%`)))).map((row) => row.slug));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

export interface HypothesisServiceDeps {
  db: Database;
  log: Logger;
  memory?: Pick<MemoryService, "retainHypothesis" | "syncLabels">;
}

export function createHypothesisService(deps: HypothesisServiceDeps) {
  const { db, log } = deps;

  async function requireFunctionOfTeam(companyId: string, agentId: string, businessFunctionId: string): Promise<BusinessFunctionRow> {
    const fn = await findFunction(db, companyId, businessFunctionId);
    if (!fn) throw new NotFoundError("Business function not found", { companyId, businessFunctionId });
    await requireOnTeam(db, companyId, fn.id, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId: fn.id, agentId }));
    return fn;
  }

  return {
    /** The hypotheses of a function, the oldest first, for an agent of the team. `status` keeps only that status. */
    async listForAgent(companyId: string, agentId: string, businessFunctionId: string, status?: HypothesisStatus): Promise<Hypothesis[]> {
      const fn = await requireFunctionOfTeam(companyId, agentId, businessFunctionId);
      const rows = await db
        .select()
        .from(hypotheses)
        .where(and(eq(hypotheses.companyId, companyId), eq(hypotheses.businessFunctionId, fn.id), ...(status ? [eq(hypotheses.status, status)] : [])))
        .orderBy(hypotheses.createdAt, hypotheses.id);
      return rows.map(toHypothesis);
    },

    /**
     * An agent of the team proposes a hypothesis. No rule holds it. The status is `proposed`. A slug the team uses
     * gets 409. With no slug, the server takes one from the title. One more open hypothesis than
     * `maxOpenHypotheses` gets 409.
     */
    async propose(companyId: string, agentId: string, input: HypothesisCreate): Promise<Hypothesis> {
      const found = await requireFunctionOfTeam(companyId, agentId, input.businessFunctionId);
      await requireDeclaredMeasure(db, companyId, found.id, input.measureKey);
      requireEvidenceRoom([], input.evidence);
      let row: HypothesisRow | undefined;
      // The slug is unique for the team, and the lock is on one function. Two functions of the team can take the
      // same derived slug at once. A derived slug that lost that race is derived again.
      for (let attempt = 1; row === undefined; attempt++) try {
        row = await db.transaction(async (tx) => {
          const fn = await findFunctionForUpdate(tx, companyId, found.id);
          if (!fn) throw new NotFoundError("Business function not found", { companyId, businessFunctionId: found.id });
          await requireRoomForOpen(tx, companyId, fn);
          const slug = input.slug ?? (await freeSlugFrom(tx, fn.teamId, input.title));
          const now = new Date();
          const [inserted] = await tx
            .insert(hypotheses)
            .values({
              id: newId(),
              companyId,
              teamId: fn.teamId,
              businessFunctionId: fn.id,
              slug,
              title: input.title,
              statement: input.statement,
              measureKey: input.measureKey,
              expected: input.expected,
              scope: input.scope,
              status: "proposed",
              evidence: evidenceWith([], input.evidence),
              createdByKind: "agent",
              createdById: agentId,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          return inserted!;
        });
      } catch (err) {
        if (isUniqueViolation(err) && input.slug === undefined && attempt < DERIVED_SLUG_ATTEMPTS) continue;
        if (isUniqueViolation(err)) throw new ConflictError(SLUG_TAKEN, { code: "conflict", field: "slug", slug: input.slug ?? null });
        throw err;
      }
      const hypothesis = toHypothesis(row);
      log.info("an agent proposed a hypothesis", { companyId, businessFunctionId: found.id, agentId, hypothesisId: hypothesis.id, slug: hypothesis.slug });
      void deps.memory?.retainHypothesis({ companyId, agentId, hypothesis, reason: hypothesis.statement });
      // PRD 4.15.2: the new slug goes into the label groups of the team bank.
      void deps.memory?.syncLabels(companyId, hypothesis.teamId);
      return hypothesis;
    },
  };
}

export type HypothesisService = ReturnType<typeof createHypothesisService>;
