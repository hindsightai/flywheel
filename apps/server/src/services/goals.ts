import { newId, type Database, type Executor } from "@hindsight-os/db";
import { Slug, slugify, TaskStatus, type Goal, type GoalCreate, type GoalDetail, type GoalPatch, type GoalTree, type GoalTreeNode, type KeyResultSummary, type TasksByStatus } from "@hindsight-os/shared";
import { actorPair } from "../db/actors";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { listAgents } from "../repos/agents";
import { findCompanyById, lockCompany } from "../repos/companies";
import * as repo from "../repos/goals";
import { listKeyResults, listKeyResultsForGoals, toKeyResult, toKeyResultSummary } from "../repos/key-results";
import { listTasksByGoal, toTaskSummary, type TaskRow } from "../repos/tasks";
import { listUserNames } from "../repos/users";
import { validateActor } from "./actors";
import type { EvidenceService } from "./evidence";
import type { MemoryService } from "./memory";
import { nest, wouldCreateCycle } from "./tree";

export interface GoalServiceDeps {
  db: Database;
  log: Logger;
  /**
   * P10b D9: a tree node's key results carry the *stale* mark, which is the evidence's answer and not the row's —
   * the finding a target rests on has been superseded. Asked once per tree, as the key-results service asks it
   * once per list; evidence depends on nothing but the db, so there is no cycle here.
   */
  evidence: Pick<EvidenceService, "staleKeyResultIds">;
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
    // D9: the goal page's numbers carry *stale* for the same reason the tree's do. Without this the one read that
    // shows a key result in full would be the one that says every number is fine — the mark is a read-time join, so
    // a caller that does not ask for it gets `false`, not the truth.
    const [tasks, keyResults, stale] = await Promise.all([listTasksByGoal(db, companyId, row.id), listKeyResults(db, companyId, row.id), deps.evidence.staleKeyResultIds(companyId)]);
    const staleIds = new Set(stale);
    return { ...repo.toGoal(row), tasks: groupTasksByStatus(tasks), keyResults: keyResults.map((keyResult) => toKeyResult(keyResult, staleIds.has(keyResult.id))) };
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

  /**
   * The names of the owners of these goals, keyed `"<kind>:<id>"`. P10b: a tree is read whole and a client cannot
   * look up four actors a node, so the service resolves them — one query for the company's agents and, only when a
   * person owns something, one for those users. An owner whose row has gone simply has no name, and the node then
   * carries none rather than a dangling id.
   */
  async function ownerNamesOf(companyId: string, rows: readonly repo.GoalRow[]): Promise<Map<string, string>> {
    const owned = rows.filter((row) => row.ownerKind !== null && row.ownerId !== null);
    if (owned.length === 0) return new Map();
    const names = new Map<string, string>();
    if (owned.some((row) => row.ownerKind === "agent")) {
      for (const agent of await listAgents(db, companyId)) names.set(`agent:${agent.id}`, agent.name);
    }
    const userIds = [...new Set(owned.flatMap((row) => (row.ownerKind === "user" && row.ownerId ? [row.ownerId] : [])))];
    for (const [id, name] of await listUserNames(db, userIds)) names.set(`user:${id}`, name);
    return names;
  }

  /**
   * Rows → nested tree nodes, with every node's key results and its owner's name. Three reads for the whole tree
   * however many nodes it has: the key results of all of them, the *stale* ids of the company, and the owners'
   * names. Siblings read in the order they were written, not alphabetically: a tree of objectives is a road, and
   * the Chief writes it in the order it has to be travelled (the gate, then what gets you through it, then what
   * pays before it). Ids are time-ordered, so creation order costs nothing to recover. The flat goals list stays
   * alphabetical, because a list is browsed and a tree is read.
   */
  async function treeNodes(companyId: string, rows: readonly repo.GoalRow[]): Promise<GoalTreeNode[]> {
    const [keyResultRows, stale, names] = await Promise.all([
      listKeyResultsForGoals(db, companyId, rows.map((row) => row.id)),
      deps.evidence.staleKeyResultIds(companyId),
      ownerNamesOf(companyId, rows),
    ]);
    const staleIds = new Set(stale);
    const byGoal = new Map<string, KeyResultSummary[]>();
    for (const row of keyResultRows) {
      const summaries = byGoal.get(row.goalId) ?? [];
      summaries.push(toKeyResultSummary(row, staleIds.has(row.id)));
      byGoal.set(row.goalId, summaries);
    }
    const linked = [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((row) => ({ ...row, parentId: row.parentGoalId }));
    return nest(linked, (row, children) => repo.toGoalTreeNode(row, children, byGoal.get(row.id) ?? [], row.ownerKind && row.ownerId ? names.get(`${row.ownerKind}:${row.ownerId}`) : undefined));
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
      return { roots: await treeNodes(companyId, await repo.listGoals(db, companyId)) };
    },

    /**
     * One objective's tree from the given root down — what the Chief's board is, after P10b. The root's own node is
     * the answer; a 404 for a root this company does not have. Everything a node shows comes from the same reader
     * the whole-company tree uses, so the board and the goals page can never disagree about a leaf's numbers.
     */
    async subtree(companyId: string, rootId: string): Promise<GoalTreeNode> {
      await requireCompany(companyId);
      const rows = await repo.listSubtreeGoals(db, companyId, rootId);
      const root = (await treeNodes(companyId, rows)).find((node) => node.id === rootId);
      if (!root) throw new NotFoundError("Goal not found", { companyId, goalId: rootId });
      return root;
    },
  };
}

export type GoalService = ReturnType<typeof createGoalService>;
