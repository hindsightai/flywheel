import { newId, type Database, type Executor } from "@hindsight-os/db";
import type { Project, ProjectCreate, ProjectPatch } from "@hindsight-os/shared";
import { actorPair } from "../db/actors";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findCompanyById, type CompanyRow } from "../repos/companies";
import * as repo from "../repos/projects";
import { validateActor } from "./actors";
import { requireGoal } from "./goals";

export interface ProjectServiceDeps {
  db: Database;
  log: Logger;
}

export function createProjectService(deps: ProjectServiceDeps) {
  const { db, log } = deps;

  async function requireCompany(companyId: string): Promise<CompanyRow> {
    const company = await findCompanyById(db, companyId);
    if (!company) throw new NotFoundError("Company not found", { companyId });
    return company;
  }

  const keyTaken = (key: string) => new ConflictError(`Project key "${key}" is already in use in this company`, { field: "key" });

  /**
   * Everything a project create does inside its transaction: the key checks, the lead and goal checks, the insert.
   * P1's onboarding calls it inside its own transaction.
   */
  async function createWithin(tx: Executor, companyId: string, input: ProjectCreate): Promise<Project> {
    const company = await findCompanyById(tx, companyId);
    if (!company) throw new NotFoundError("Company not found", { companyId });
    // Spec §5: a project key equal to the company task key would let the two counters mint the same identifier.
    if (input.key === company.taskKey) {
      throw new ConflictError(`Project key "${input.key}" is this company's task key`, { field: "key", taskKey: company.taskKey });
    }
    if (await repo.findProjectByKey(tx, companyId, input.key)) throw keyTaken(input.key);
    await validateActor(tx, companyId, input.lead, "lead");
    if (input.goalId) await requireGoal(tx, companyId, input.goalId);
    const lead = actorPair(input.lead);
    let row: repo.ProjectRow;
    try {
      row = await repo.insertProject(tx, {
        id: newId(),
        companyId,
        key: input.key,
        name: input.name,
        summary: input.summary,
        status: input.status,
        goalId: input.goalId,
        leadKind: lead.kind,
        leadId: lead.id,
        startDate: input.startDate,
        targetDate: input.targetDate,
      });
    } catch (err) {
      // Lost a race with a concurrent create of the same key; the pre-check above handles the common case.
      if (isUniqueViolation(err)) throw keyTaken(input.key);
      throw err;
    }
    log.info("project created", { companyId, projectId: row.id, key: row.key });
    return repo.toProject(row);
  }

  return {
    createWithin,

    async list(companyId: string): Promise<Project[]> {
      await requireCompany(companyId);
      return (await repo.listProjects(db, companyId)).map(repo.toProject);
    },

    async create(companyId: string, input: ProjectCreate): Promise<Project> {
      return db.transaction((tx) => createWithin(tx, companyId, input));
    },

    async get(companyId: string, id: string): Promise<Project> {
      await requireCompany(companyId);
      const row = await repo.findProject(db, companyId, id);
      if (!row) throw new NotFoundError("Project not found", { companyId, projectId: id });
      return repo.toProject(row);
    },

    async patch(companyId: string, id: string, patch: ProjectPatch): Promise<Project> {
      await requireCompany(companyId);
      const row = await db.transaction(async (tx) => {
        const current = await repo.findProject(tx, companyId, id);
        if (!current) throw new NotFoundError("Project not found", { companyId, projectId: id });
        const changes: repo.ProjectChanges = {};
        if (patch.name !== undefined) changes.name = patch.name;
        if (patch.summary !== undefined) changes.summary = patch.summary;
        if (patch.status !== undefined) changes.status = patch.status;
        if (patch.startDate !== undefined) changes.startDate = patch.startDate;
        if (patch.targetDate !== undefined) changes.targetDate = patch.targetDate;
        if (patch.lead !== undefined) {
          await validateActor(tx, companyId, patch.lead, "lead");
          const lead = actorPair(patch.lead);
          changes.leadKind = lead.kind;
          changes.leadId = lead.id;
        }
        if (patch.goalId !== undefined) {
          if (patch.goalId !== null) await requireGoal(tx, companyId, patch.goalId);
          changes.goalId = patch.goalId;
        }
        const updated = await repo.updateProject(tx, companyId, id, changes);
        if (!updated) throw new NotFoundError("Project not found", { companyId, projectId: id });
        return updated;
      });
      return repo.toProject(row);
    },
  };
}

export type ProjectService = ReturnType<typeof createProjectService>;
