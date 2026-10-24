import { newId, type Database, type Executor } from "@hindsight-os/db";
import { Slug, slugify, TaskStatus, type Goal, type GoalCreate, type GoalDetail, type GoalPatch, type GoalTree, type TasksByStatus } from "@hindsight-os/shared";
import { actorPair } from "../db/actors";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findCompanyById, lockCompany } from "../repos/companies";
import * as repo from "../repos/goals";
import { listKeyResults, toKeyResult } from "../repos/key-results";
import { listTasksByGoal, toTaskSummary, type TaskRow } from "../repos/tasks";
import { validateActor } from "./actors";
import type { MemoryService } from "./memory";
import { nest, wouldCreateCycle } from "./tree";

export interface GoalServiceDeps {
  db: Database;
  log: Logger;
  /** Spec §7a: a goal closed (achieved or abandoned) has its documents retained after the commit (Task 11). */
  memory?: MemoryService | undefined;
}

/** Every status key present, empty arrays included; rows arrive in creation order. */
export function groupTasksByStatus(rows: readonly TaskRow[]): TasksByStatus {
  const groups = {} as TasksByStatus;
  for (const status of TaskStatus.options) groups[status] = [];
  for (const row of rows) groups[row.status].push(toTaskSummary(row));
  return groups;
}

/** A goal referenced from a project or task must exist in the company; the 404 names the field. */
export async function requireGoal(db: Executor, companyId: string, goalId: string, field = "goalId"): Promise<repo.GoalRow> {
  const row = await repo.findGoal(db, companyId, goalId);
  if (!row) throw new NotFoundError("Goal not found in this company", { field, goalId });
  return row;
}

export function createGoalService(deps: GoalServiceDeps) {
  const { db, log } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  /** Serializes goal-tree writes per company so two concurrent re-parents cannot form a cycle. */
  async function requireLockedCompany(tx: Executor, companyId: string): Promise<void> {
    if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  const slugTaken = (slug: string) => new ConflictError(`Goal slug "${slug}" is already in use in this company`, { field: "slug" });

  /** Spec §5: the parent is a goal of the same company and must not close a cycle. Call under the company lock. */
  async function validateParent(tx: Executor, companyId: string, goalId: string | null, parentId: string): Promise<void> {
    if (parentId === goalId) throw new ConflictError("A goal cannot be its own parent", { field: "parentGoalId" });
    if (!(await repo.findGoal(tx, companyId, parentId))) {
      throw new NotFoundError("Parent goal not found in this company", { field: "parentGoalId", parentGoalId: parentId });
    }
    if (goalId) {
      const rows = (await repo.listGoals(tx, companyId)).map((row) => ({ id: row.id, parentId: row.parentGoalId }));
      if (wouldCreateCycle(goalId, parentId, rows)) {
        throw new ConflictError("This parent would create a cycle in the goal tree", { field: "parentGoalId", parentGoalId: parentId });
      }
    }
  }

  async function detail(companyId: string, row: repo.GoalRow): Promise<GoalDetail> {
    const [tasks, keyResults] = await Promise.all([listTasksByGoal(db, companyId, row.id), listKeyResults(db, companyId, row.id)]);
    return { ...repo.toGoal(row), tasks: groupTasksByStatus(tasks), keyResults: keyResults.map((keyResult) => toKeyResult(keyResult)) };
  }

  /**
   * Everything a goal create does inside its transaction: the slug, the owner and parent checks, the insert.
   * Call it under the company lock. P1's onboarding calls it inside its own transaction.
   */
  async function createWithin(tx: Executor, companyId: string, input: GoalCreate): Promise<Goal> {
    const slug = input.slug ?? slugify(input.title);
    const parsedSlug = Slug.safeParse(slug);
    if (!parsedSlug.success) {
      // Only a derived slug can land here: an explicit one is validated by the request schema.
      const why = parsedSlug.error.issues.map((issue) => issue.message).join("; ");
      throw new ValidationError("Request validation failed", {
        fields: [{ path: "slug", message: `Provide a slug; "${slug}" derived from the title is not valid: ${why}` }],
      });
    }
    if (await repo.findGoalBySlug(tx, companyId, slug)) throw slugTaken(slug);
    await validateActor(tx, companyId, input.owner, "owner");
    if (input.parentGoalId) await validateParent(tx, companyId, null, input.parentGoalId);
    const owner = actorPair(input.owner);
    let row: repo.GoalRow;
    try {
      row = await repo.insertGoal(tx, {
        id: newId(),
        companyId,
        slug,
        title: input.title,
        description: input.description,
        status: input.status,
        parentGoalId: input.parentGoalId,
        ownerKind: owner.kind,
        ownerId: owner.id,
        targetDate: input.targetDate,
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw slugTaken(slug);
      throw err;
    }
    log.info("goal created", { companyId, goalId: row.id, slug });
    return repo.toGoal(row);
  }

  /** The body of a patch: the checks, the changes, the update. `closed` says whether this patch achieved or abandoned the goal. */
  async function applyPatch(tx: Executor, companyId: string, id: string, patch: GoalPatch): Promise<{ row: repo.GoalRow; closed: boolean }> {
    const current = await repo.findGoal(tx, companyId, id);
    if (!current) throw new NotFoundError("Goal not found", { companyId, goalId: id });
    const closed = patch.status !== undefined && patch.status !== current.status && (patch.status === "achieved" || patch.status === "abandoned");
    const changes: repo.GoalChanges = {};
    if (patch.title !== undefined) changes.title = patch.title;
    if (patch.description !== undefined) changes.description = patch.description;
    if (patch.status !== undefined) changes.status = patch.status;
    if (patch.targetDate !== undefined) changes.targetDate = patch.targetDate;
    if (patch.owner !== undefined) {
      await validateActor(tx, companyId, patch.owner, "owner");
      const owner = actorPair(patch.owner);
      changes.ownerKind = owner.kind;
      changes.ownerId = owner.id;
    }
    if (patch.parentGoalId !== undefined) {
      if (patch.parentGoalId !== null) await validateParent(tx, companyId, id, patch.parentGoalId);
      changes.parentGoalId = patch.parentGoalId;
    }
    const updated = await repo.updateGoal(tx, companyId, id, changes);
    if (!updated) throw new NotFoundError("Goal not found", { companyId, goalId: id });
    return { row: updated, closed };
  }

  return {
    createWithin,

    async list(companyId: string): Promise<Goal[]> {
      await requireCompany(companyId);
      return (await repo.listGoals(db, companyId)).map(repo.toGoal);
    },

    async create(companyId: string, input: GoalCreate): Promise<Goal> {
      await requireCompany(companyId);
      return db.transaction(async (tx) => {
        await requireLockedCompany(tx, companyId);
        return createWithin(tx, companyId, input);
      });
    },

    async get(companyId: string, id: string): Promise<GoalDetail> {
      await requireCompany(companyId);
      const row = await repo.findGoal(db, companyId, id);
      if (!row) throw new NotFoundError("Goal not found", { companyId, goalId: id });
      return detail(companyId, row);
    },

    async getBySlug(companyId: string, slug: string): Promise<GoalDetail> {
      await requireCompany(companyId);
      const row = await repo.findGoalBySlug(db, companyId, slug);
      if (!row) throw new NotFoundError("Goal not found", { companyId, slug });
      return detail(companyId, row);
    },

    /** The patch inside the caller's transaction, which holds the company lock. No retention side effect: that is `patch`'s, after its commit. */
    async patchWithin(tx: Executor, companyId: string, id: string, patch: GoalPatch): Promise<Goal> {
      return repo.toGoal((await applyPatch(tx, companyId, id, patch)).row);
    },

    async patch(companyId: string, id: string, patch: GoalPatch): Promise<Goal> {
      let closed = false;
      const row = await db.transaction(async (tx) => {
        await requireLockedCompany(tx, companyId);
        const applied = await applyPatch(tx, companyId, id, patch);
        closed = applied.closed;
        return applied.row;
      });
      if (closed && deps.memory) {
        const memory = deps.memory;
        void findCompanyById(db, companyId)
          .then((company) => (company ? memory.retainGoalDocuments({ company, goal: row }) : 0))
          .catch((err: unknown) => log.warn("retain goal documents skipped", { companyId, goalId: id, error: err instanceof Error ? err.message : String(err) }));
      }
      return repo.toGoal(row);
    },

    async tree(companyId: string): Promise<GoalTree> {
      await requireCompany(companyId);
      const rows = (await repo.listGoals(db, companyId)).map((row) => ({ ...row, parentId: row.parentGoalId }));
      return { roots: nest(rows, (row, children) => repo.toGoalTreeNode(row, children)) };
    },
  };
}

export type GoalService = ReturnType<typeof createGoalService>;
