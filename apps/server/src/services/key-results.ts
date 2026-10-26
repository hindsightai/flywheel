import { newId, type Database, type Executor } from "@hindsight-os/db";
import type { Actor, KeyResult, KeyResultCreate, KeyResultPatch, KeyResultProgressCreate } from "@hindsight-os/shared";
import { actorPair } from "../db/actors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { findAssumption } from "../repos/assumptions";
import { findCompanyById, lockCompany } from "../repos/companies";
import { findFinding } from "../repos/findings";
import { findGoal, listSubtreeGoals } from "../repos/goals";
import * as repo from "../repos/key-results";
import { insertActivity } from "../repos/task-activity";
import { findConnection } from "../repos/tool-connections";
import { validateActor } from "./actors";
import type { EvidenceService } from "./evidence";
import type { OrientationService } from "./orientation";

export interface KeyResultServiceDeps {
  db: Database;
  /**
   * P10b D9: *stale* is the evidence's answer — the finding this number rests on has been superseded — and it is
   * joined on at read time rather than stored, so there is nothing to keep in step. One call per list.
   */
  evidence: Pick<EvidenceService, "staleKeyResultIds">;
  /**
   * P10a Task 9: a Boss's edit to a key result on the draft board is written to the conversation task as a
   * `key_result_edited` activity, so the Chief's brief lists it. The orientation service depends on this one, so the
   * dep is a late-bound holder app.ts fills in; `current` stays null in the services that never see an orientation.
   */
  orientation?: { current: Pick<OrientationService, "find"> | null } | undefined;
}

/** Who reported a reading, and the run it was read in when the reporter was bound to one — as a finding carries its run. */
export interface ProgressReporter {
  actor: Actor | null;
  runId?: string | null;
}

/** P10a: an objective reads as an objective with three numbers under it, not thirty. */
export const MAX_KEY_RESULTS_PER_GOAL = 3;

/** Postgres `numeric` takes and returns strings; `String()` of a finite number is exact enough for the four decimals the column keeps. */
const numeric = (value: number): string => String(value);

export function createKeyResultService(deps: KeyResultServiceDeps) {
  const { db } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  async function requireGoal(executor: Executor, companyId: string, goalId: string): Promise<void> {
    if (!(await findGoal(executor, companyId, goalId))) throw new NotFoundError("Goal not found", { companyId, goalId });
  }

  const notFound = (companyId: string, id: string) => new NotFoundError("Key result not found", { companyId, keyResultId: id });

  /** The owner is the one field a patch sets through the actor pair; shared by `patch` and `setOwner`. */
  async function ownerChanges(executor: Executor, companyId: string, owner: Actor | null): Promise<Pick<repo.KeyResultChanges, "ownerKind" | "ownerId">> {
    await validateActor(executor, companyId, owner, "owner");
    const pair = actorPair(owner);
    return { ownerKind: pair.kind, ownerId: pair.id };
  }

  /**
   * The basis columns, with the one check the shape cannot make: the row the number rests on is this company's.
   *
   * `basis_id` carries no foreign key (it points at `findings` or at `assumptions`, by kind), so this is the whole
   * of what keeps it sound. A `boss` basis keeps its words and loses any id a previous kind left behind, because a
   * row that said `boss` with a finding id would be claiming a source it does not have.
   */
  async function basisChanges(executor: Executor, companyId: string, basis: KeyResultCreate["basis"]): Promise<Pick<repo.KeyResultChanges, "basisKind" | "basisId" | "basisNote">> {
    if (basis.kind === "boss") return { basisKind: "boss", basisId: null, basisNote: basis.note };
    const id = basis.id;
    // The shape's refine already answers this one; it stands here so the service is sound on its own terms.
    if (!id) throw new ValidationError(`A basis of '${basis.kind}' names its row`, { companyId, field: "basis.id" });
    if (basis.kind === "finding" && !(await findFinding(executor, companyId, id))) {
      throw new NotFoundError("Finding not found", { companyId, findingId: id, field: "basis.id" });
    }
    if (basis.kind === "assumption" && !(await findAssumption(executor, companyId, id))) {
      throw new NotFoundError("Assumption not found", { companyId, assumptionId: id, field: "basis.id" });
    }
    return { basisKind: basis.kind, basisId: id, basisNote: basis.note };
  }

  /** The measurement columns; a `platform` reading's connection has to be one of this company's (the column's FK says nothing about the company). */
  async function measurementChanges(executor: Executor, companyId: string, measurement: KeyResultCreate["measurement"]): Promise<Pick<repo.KeyResultChanges, "measurementKind" | "measurementCadence" | "connectionId">> {
    if (measurement.connectionId && !(await findConnection(executor, companyId, measurement.connectionId))) {
      throw new NotFoundError("Tool connection not found", { companyId, connectionId: measurement.connectionId, field: "measurement.connectionId" });
    }
    return { measurementKind: measurement.kind, measurementCadence: measurement.cadence, connectionId: measurement.connectionId };
  }

  /** The *stale* ids once per call: the mark belongs to the company's evidence, not to one row, so it is one query however many rows there are. */
  async function staleIds(companyId: string): Promise<Set<string>> {
    return new Set(await deps.evidence.staleKeyResultIds(companyId));
  }

  /** One key result as the API hands it out: the row with its newest reading joined on, and the evidence's mark. */
  async function present(executor: Executor, companyId: string, id: string): Promise<KeyResult> {
    const row = await repo.findKeyResult(executor, companyId, id);
    if (!row) throw notFound(companyId, id);
    return repo.toKeyResult(row, (await staleIds(companyId)).has(id));
  }

  async function update(companyId: string, id: string, changes: repo.KeyResultChanges): Promise<KeyResult> {
    if (!(await repo.updateKeyResult(db, companyId, id, changes))) throw notFound(companyId, id);
    return present(db, companyId, id);
  }

  return {
    async list(companyId: string, goalId: string): Promise<KeyResult[]> {
      await requireCompany(companyId);
      await requireGoal(db, companyId, goalId);
      const [rows, stale] = await Promise.all([repo.listKeyResults(db, companyId, goalId), staleIds(companyId)]);
      return rows.map((row) => repo.toKeyResult(row, stale.has(row.id)));
    },

    /** One key result, with its marks — the ownership check behind the agent's progress door reads it. */
    async get(companyId: string, id: string): Promise<KeyResult> {
      return present(db, companyId, id);
    },

    /** Position is the count at insert time; the cap is checked under the company lock so two concurrent adds cannot make four. */
    async create(companyId: string, goalId: string, input: KeyResultCreate): Promise<KeyResult> {
      await requireCompany(companyId);
      return db.transaction(async (tx) => {
        if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
        await requireGoal(tx, companyId, goalId);
        const existing = await repo.listKeyResults(tx, companyId, goalId);
        if (existing.length >= MAX_KEY_RESULTS_PER_GOAL) {
          throw new ConflictError("A goal carries at most three key results", { goalId, limit: MAX_KEY_RESULTS_PER_GOAL });
        }
        const row = await repo.insertKeyResult(tx, {
          id: newId(),
          companyId,
          goalId,
          position: existing.length,
          metric: input.metric,
          unit: input.unit,
          current: numeric(input.current),
          target: numeric(input.target),
          dueDate: input.dueDate,
          kind: input.kind,
          direction: input.direction,
          ...(await basisChanges(tx, companyId, input.basis)),
          ...(await measurementChanges(tx, companyId, input.measurement)),
          ownerKind: null,
          ownerId: null,
        });
        // A row written a moment ago carries no reading, and *stale* is a read-time join this transaction's own
        // row is not visible to yet: the first read of the board carries the mark if its basis is already out of date.
        return repo.toKeyResult(row);
      });
    },

    /**
     * P10a `draft_okr`: the board is rewritten whole. Inside the caller's transaction (which holds the company lock):
     * every key result of the goal goes, and the new ones are inserted in the order given, so a redraft never shows a
     * mix of old and new rows. The cap is the same three as `create`.
     */
    async replaceWithin(executor: Executor, companyId: string, goalId: string, inputs: readonly KeyResultCreate[]): Promise<KeyResult[]> {
      await requireGoal(executor, companyId, goalId);
      if (inputs.length > MAX_KEY_RESULTS_PER_GOAL) throw new ConflictError("A goal carries at most three key results", { goalId, limit: MAX_KEY_RESULTS_PER_GOAL });
      await repo.deleteKeyResultsForGoal(executor, companyId, goalId);
      const rows: KeyResult[] = [];
      for (const [position, input] of inputs.entries()) {
        const row = await repo.insertKeyResult(executor, {
          id: newId(),
          companyId,
          goalId,
          position,
          metric: input.metric,
          unit: input.unit,
          current: numeric(input.current),
          target: numeric(input.target),
          dueDate: input.dueDate,
          kind: input.kind,
          direction: input.direction,
          ...(await basisChanges(executor, companyId, input.basis)),
          ...(await measurementChanges(executor, companyId, input.measurement)),
          ownerKind: null,
          ownerId: null,
        });
        rows.push(repo.toKeyResult(row));
      }
      return rows;
    },

    /**
     * `actor` is who edited; when the key result sits on the orientation's draft goal, the edit is also recorded on the
     * conversation task (`key_result_edited`, `data: { keyResultId, metric, target }`), which is what `forPrompt` reads
     * back as "Subscribers target now 2,000". An edit is not a message: the stage does not move.
     */
    async patch(companyId: string, id: string, patch: KeyResultPatch, actor: Actor | null = null): Promise<KeyResult> {
      const existing = await repo.findKeyResult(db, companyId, id);
      if (!existing) throw notFound(companyId, id);
      const changes: repo.KeyResultChanges = {};
      if (patch.metric !== undefined) changes.metric = patch.metric;
      if (patch.unit !== undefined) changes.unit = patch.unit;
      if (patch.current !== undefined) changes.current = numeric(patch.current);
      if (patch.target !== undefined) changes.target = numeric(patch.target);
      if (patch.dueDate !== undefined) changes.dueDate = patch.dueDate;
      if (patch.kind !== undefined) changes.kind = patch.kind;
      if (patch.direction !== undefined) changes.direction = patch.direction;
      if (patch.basis !== undefined) Object.assign(changes, await basisChanges(db, companyId, patch.basis));
      if (patch.measurement !== undefined) Object.assign(changes, await measurementChanges(db, companyId, patch.measurement));
      if (patch.owner !== undefined) Object.assign(changes, await ownerChanges(db, companyId, patch.owner));
      const orientation = await deps.orientation?.current?.find(companyId);
      // P10b: "on the draft board" means anywhere on the draft *tree* — the numbers live on its leaves, not on the
      // root objective — so the Boss's edit to a leaf is still an edit the Chief's brief has to hear about.
      const onDraftBoard = orientation?.draftGoalId ? (await listSubtreeGoals(db, companyId, orientation.draftGoalId)).some((goal) => goal.id === existing.goalId) : false;
      if (!orientation || !onDraftBoard) return update(companyId, id, changes);
      await db.transaction(async (tx) => {
        const row = await repo.updateKeyResult(tx, companyId, id, changes);
        if (!row) throw notFound(companyId, id);
        await insertActivity(tx, {
          id: newId(),
          companyId,
          taskId: orientation.conversationTaskId,
          actorKind: actor?.kind ?? null,
          actorId: actor?.id ?? null,
          kind: "key_result_edited",
          data: { keyResultId: row.id, metric: row.metric, target: Number(row.target) },
        });
      });
      // The marks are read after the write, not inside it: one connection at a time, and the answer is the board's.
      return present(db, companyId, id);
    },

    /** The orientation's ownership step (P10a): hand one key result to an agent or a person, or take it back with `null`. */
    async setOwner(companyId: string, id: string, owner: Actor | null): Promise<KeyResult> {
      return db.transaction((tx) => this.setOwnerWithin(tx, companyId, id, owner));
    },

    /** `setOwner` inside the caller's transaction: Task 10 hands each key result to its hire in the approval's own transaction (D10). */
    async setOwnerWithin(tx: Executor, companyId: string, id: string, owner: Actor | null): Promise<KeyResult> {
      if (!(await repo.findKeyResult(tx, companyId, id))) throw notFound(companyId, id);
      const row = await repo.updateKeyResult(tx, companyId, id, await ownerChanges(tx, companyId, owner));
      if (!row) throw notFound(companyId, id);
      return repo.toKeyResult(row);
    },

    /**
     * One reading of the number, appended, and `current` moved to it.
     *
     * The history is the point: `current` alone says nothing about whether a figure moved or was moved, so every
     * reading keeps its value, where it came from, who reported it and the run they read it in. A value may fall —
     * a number that only ever rises is not a measurement — and a reading is never edited, only followed by the next.
     */
    async recordProgress(companyId: string, id: string, input: KeyResultProgressCreate, reporter: ProgressReporter = { actor: null }): Promise<KeyResult> {
      if (!(await repo.findKeyResult(db, companyId, id))) throw notFound(companyId, id);
      const pair = actorPair(reporter.actor);
      await db.transaction(async (tx) => {
        await repo.insertKeyResultProgress(tx, {
          id: newId(),
          companyId,
          keyResultId: id,
          value: numeric(input.value),
          source: input.source,
          note: input.note,
          recordedByKind: pair.kind,
          recordedById: pair.id,
          runId: reporter.runId ?? null,
        });
        if (!(await repo.updateKeyResult(tx, companyId, id, { current: numeric(input.value) }))) throw notFound(companyId, id);
      });
      return present(db, companyId, id);
    },

    async remove(companyId: string, id: string): Promise<void> {
      if (!(await repo.deleteKeyResult(db, companyId, id))) throw notFound(companyId, id);
    },
  };
}

export type KeyResultService = ReturnType<typeof createKeyResultService>;
