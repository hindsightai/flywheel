import { newId, type Database, type Executor } from "@hindsight-os/db";
import type { Actor, KeyResult, KeyResultCreate, KeyResultPatch } from "@hindsight-os/shared";
import { actorPair } from "../db/actors";
import { ConflictError, NotFoundError } from "../errors";
import { findCompanyById, lockCompany } from "../repos/companies";
import { findGoal } from "../repos/goals";
import * as repo from "../repos/key-results";
import { insertActivity } from "../repos/task-activity";
import { validateActor } from "./actors";
import type { OrientationService } from "./orientation";

export interface KeyResultServiceDeps {
  db: Database;
  /**
   * P10a Task 9: a Boss's edit to a key result on the draft board is written to the conversation task as a
   * `key_result_edited` activity, so the Chief's brief lists it. The orientation service depends on this one, so the
   * dep is a late-bound holder app.ts fills in; `current` stays null in the services that never see an orientation.
   */
  orientation?: { current: Pick<OrientationService, "find"> | null } | undefined;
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

  async function update(companyId: string, id: string, changes: repo.KeyResultChanges): Promise<KeyResult> {
    const row = await repo.updateKeyResult(db, companyId, id, changes);
    if (!row) throw notFound(companyId, id);
    return repo.toKeyResult(row);
  }

  return {
    async list(companyId: string, goalId: string): Promise<KeyResult[]> {
      await requireCompany(companyId);
      await requireGoal(db, companyId, goalId);
      return (await repo.listKeyResults(db, companyId, goalId)).map(repo.toKeyResult);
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
          ownerKind: null,
          ownerId: null,
        });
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
      if (patch.owner !== undefined) Object.assign(changes, await ownerChanges(db, companyId, patch.owner));
      const orientation = await deps.orientation?.current?.find(companyId);
      if (!orientation || orientation.draftGoalId !== existing.goalId) return update(companyId, id, changes);
      return db.transaction(async (tx) => {
        const row = await repo.updateKeyResult(tx, companyId, id, changes);
        if (!row) throw notFound(companyId, id);
        const updated = repo.toKeyResult(row);
        await insertActivity(tx, {
          id: newId(),
          companyId,
          taskId: orientation.conversationTaskId,
          actorKind: actor?.kind ?? null,
          actorId: actor?.id ?? null,
          kind: "key_result_edited",
          data: { keyResultId: updated.id, metric: updated.metric, target: updated.target },
        });
        return updated;
      });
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

    async remove(companyId: string, id: string): Promise<void> {
      if (!(await repo.deleteKeyResult(db, companyId, id))) throw notFound(companyId, id);
    },
  };
}

export type KeyResultService = ReturnType<typeof createKeyResultService>;
