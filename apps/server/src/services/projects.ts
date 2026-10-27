import { newId, type Database, type Executor } from "@hindsight-os/db";
import type { Actor, Project, ProjectCreate, ProjectPatch, ProjectScheduleKind, ProjectStatus } from "@hindsight-os/shared";
import { actorPair } from "../db/actors";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findCompanyById, lockCompany, type CompanyRow } from "../repos/companies";
import { findActiveAgentByRole, listAgentsHiredForProject } from "../repos/agents";
import { artifactExists } from "../repos/artifacts";
import { findKeyResult } from "../repos/key-results";
import * as repo from "../repos/projects";
import { listOpenTasksForAgent } from "../repos/tasks";
import { validateActor } from "./actors";
import { requireGoal } from "./goals";
import { sentences } from "./sentences";

export interface ProjectServiceDeps {
  db: Database;
  log: Logger;
  /**
   * P10c R21, R22: closing a project retires its temps, and the order is the point. `reassignWithin` hands their
   * open tasks on first; `retireWithin` is what makes a temp stop existing. Both take the caller's transaction, so
   * a project that closes and a temp that goes are one write or neither.
   */
  agents: { retireWithin(tx: Executor, companyId: string, id: string): Promise<unknown> };
  tasks: { reassignWithin(tx: Executor, companyId: string, taskId: string, assignee: Actor): Promise<void> };
}

/**
 * P10b D14: words that are not worth an initial. Dropped from a name's initials only when at least one word is left,
 * so "Thumbnail and Title Lead" is `TTL` while "The Fund" is still `FUND` and "Of Us" is still `OU`.
 */
const CONNECTIVES: ReadonlySet<string> = new Set(["A", "AN", "AND", "AT", "BY", "FOR", "IN", "OF", "ON", "OR", "THE", "TO", "WITH"]);

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** P10c R21: the two statuses that mean the work is over, and that a temp hired for it has nothing left to do. */
const CLOSED_STATUSES: readonly ProjectStatus[] = ["completed", "cancelled"];

/** The name's letters, accents folded and everything else dropped, as upper-case ASCII words. */
function keyWords(name: string): string[] {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter((word) => word.length > 0);
}

/**
 * The key a name suggests, before anything is checked against what is taken: the initials of its words when two or
 * more of them carry one, else the first four letters of the single word it has. `""` when the name has no ASCII
 * letter at all, which sends the derivation straight to its deterministic sequence.
 */
function projectKeyBase(name: string): string {
  const words = keyWords(name);
  const significant = words.filter((word) => !CONNECTIVES.has(word));
  const chosen = significant.length > 0 ? significant : words;
  if (chosen.length >= 2) return chosen.map((word) => word[0]).join("").slice(0, 6);
  return (chosen[0] ?? "").slice(0, 4);
}

/** Every key the derivation will try, in order: the name's own candidate, then its letter walk, then `AA`, `AB`, … */
function* keyCandidates(base: string): Generator<string> {
  if (base.length >= 2) {
    yield base;
    // The walk is letters, never digits, because `TaskKey` forbids them: a sixth letter where there is room for one,
    // and a substituted last letter where there is not.
    for (const letter of ALPHABET) yield base.length < 6 ? base + letter : base.slice(0, 5) + letter;
  }
  for (const first of ALPHABET) for (const second of ALPHABET) yield first + second;
}

/**
 * P10b D14: the key a project gets when nobody chose one — two to six upper-case letters, matching `TaskKey`.
 *
 * Derived from the name ("Thumbnail and Title Lead" → `TTL`, "Subscribers" → `SUBS`), then walked by letter while the
 * result is taken or is the company's own task key (`SUBS` → `SUBSA` → `SUBSB` → …; a six-letter base has its last
 * letter substituted instead), and finally `AA`, `AB`, … for a name that yields nothing usable or a walk that runs out.
 *
 * Task 7 calls it for a project an agent opens; Task 10 for the project each hire gets with their key result.
 */
export function deriveProjectKey(name: string, taken: Set<string>, companyTaskKey: string): string {
  for (const candidate of keyCandidates(projectKeyBase(name))) {
    if (!taken.has(candidate) && candidate !== companyTaskKey) return candidate;
  }
  throw new ConflictError("Every project key of two to six letters is taken in this company", { field: "key" });
}

/**
 * P10b Task 7: a project as an agent asks for one — the key optional, and everything the agent does not choose left
 * to the defaults.
 *
 * P10c R13: the deliverable and both dates are required here and optional on `ProjectCreate`, which is the whole
 * difference between the agent door and the person's. Named `AgentProjectInput` rather than `AgentProjectCreate`
 * because the shared shape of that name is the HTTP body, and this is what the route hands on after resolving the
 * lead from the principal.
 */
export interface AgentProjectInput {
  name: string;
  /** Absent: derived from the name under the company lock, so two creates at once cannot land on the same letters. */
  key?: string | undefined;
  /** P10c R11: what the work hands over, named as a thing. One to six hundred characters; the shape enforces it. */
  deliverable: string;
  startDate: string;
  /** P10c R15 reversed: null when nothing outside fixes the day. An invented month is worse than no date. */
  targetDate: string | null;
  /** D5: `asap` unless the caller said the world fixed the day. The shared shape defaults it and checks it. */
  scheduleKind: ProjectScheduleKind;
  goalId?: string | null | undefined;
  keyResultId?: string | null | undefined;
  parentProjectId?: string | null | undefined;
  lead: Actor | null;
}

export function createProjectService(deps: ProjectServiceDeps) {
  const { db, log } = deps;

  async function requireCompany(companyId: string): Promise<CompanyRow> {
    const company = await findCompanyById(db, companyId);
    if (!company) throw new NotFoundError("Company not found", { companyId });
    return company;
  }

  const keyTaken = (key: string) => new ConflictError(`Project key "${key}" is already in use in this company`, { field: "key" });

  const parentNotOneLevel = () =>
    new ValidationError("Request validation failed", { fields: [{ path: "parentProjectId", message: "Sub-projects are one level deep: a project that has a parent cannot be one" }] });

  /**
   * P10c R9, R10: the project a new or edited project may sit inside.
   *
   * R9: the parent is this company's or it is not found — another company's id is not a parent and is not a hint
   * that the id exists. R10: two levels is a hierarchy the Boss can read on one page; three is a filing cabinet,
   * which is the thing this phase is undoing. So a project that already has a parent cannot be given children.
   */
  /**
   * P10c R12: the artifact that satisfies the deliverable has to be this company's own.
   *
   * Checked here rather than left to the foreign key, because the key answers a stranger's id with a Postgres error
   * and the caller deserves the field name.
   */
  async function requireDeliverableArtifact(tx: Executor, companyId: string, artifactId: string): Promise<void> {
    if (!(await artifactExists(tx, companyId, artifactId))) {
      throw new NotFoundError("Artifact not found in this company", { field: "deliverableArtifactId", artifactId });
    }
  }

  async function requireParentProject(tx: Executor, companyId: string, parentProjectId: string): Promise<repo.ProjectRow> {
    const parent = await repo.findProject(tx, companyId, parentProjectId);
    if (!parent) throw new NotFoundError("Parent project not found in this company", { field: "parentProjectId", projectId: parentProjectId });
    if (parent.parentProjectId) throw parentNotOneLevel();
    return parent;
  }

  /**
   * P10c R21, R22: the project closed, so its temps go — and their open work goes back to somebody who stays.
   *
   * The order is the whole requirement. `decideAdmission` drops wakes for a retired agent, so a temp retired while
   * it still holds open tasks takes that work out of the company silently: the rows stay, nobody is woken for
   * them, and nobody is told. So every open task of every temp is handed on first, and the temps are retired after.
   *
   * The work goes to the project lead. When the project has no lead it goes to the Chief of Staff, because she is
   * the one who can tell the Boss that a closed project left something behind. With neither, the tasks are left
   * where they are and the temps are left alone — losing the work would be worse than keeping an agent.
   *
   * R23: only the temps go. An agent that merely worked in the project keeps its job and its tasks.
   */
  async function retireTempsOf(tx: Executor, companyId: string, project: repo.ProjectRow): Promise<void> {
    const temps = await listAgentsHiredForProject(tx, companyId, project.id);
    if (temps.length === 0) return;
    const lead = project.leadKind && project.leadId ? ({ kind: project.leadKind, id: project.leadId } as Actor) : null;
    const chief = lead ? null : await findActiveAgentByRole(tx, companyId, "chief_of_staff");
    const heir: Actor | null = lead ?? (chief ? { kind: "agent", id: chief.id } : null);
    if (!heir) {
      log.warn("project closed with temps and nobody to hand their work to; the temps stay", { companyId, projectId: project.id, temps: temps.map((temp) => temp.id) });
      return;
    }
    for (const temp of temps) {
      const open = await listOpenTasksForAgent(tx, companyId, temp.id);
      for (const task of open) await deps.tasks.reassignWithin(tx, companyId, task.id, heir);
      await deps.agents.retireWithin(tx, companyId, temp.id);
      log.info("temp retired with its project", { companyId, projectId: project.id, agentId: temp.id, handedOn: open.length, heir });
    }
  }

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
    if (input.parentProjectId) await requireParentProject(tx, companyId, input.parentProjectId);
    if (input.deliverableArtifactId) await requireDeliverableArtifact(tx, companyId, input.deliverableArtifactId);
    if (input.goalId) await requireGoal(tx, companyId, input.goalId);
    // P10b D11: the number this project exists to move. It must be the company's own, and when a goal is named too
    // the two must agree — a project on one objective moving another objective's number is a mistake, not a shape.
    if (input.keyResultId) {
      const keyResult = await findKeyResult(tx, companyId, input.keyResultId);
      if (!keyResult) throw new NotFoundError("Key result not found in this company", { field: "keyResultId", keyResultId: input.keyResultId });
      if (input.goalId && keyResult.goalId !== input.goalId) {
        throw new ValidationError("Request validation failed", { fields: [{ path: "keyResultId", message: "Not a key result of this goal" }] });
      }
    }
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
        keyResultId: input.keyResultId,
        leadKind: lead.kind,
        leadId: lead.id,
        startDate: input.startDate,
        targetDate: input.targetDate,
        scheduleKind: input.scheduleKind,
        parentProjectId: input.parentProjectId,
        deliverable: input.deliverable,
        deliverableArtifactId: input.deliverableArtifactId,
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

    /**
     * P10b Task 7: the create behind `create_project`. The key is the caller's when they chose one and derived when
     * they did not — and the derivation reads the taken keys inside the transaction, under the company lock, so two
     * agents naming the same project at the same moment get `TTL` and `TTLA` rather than one conflict.
     */
    async createDerivingKey(companyId: string, input: AgentProjectInput): Promise<Project> {
      return db.transaction(async (tx) => {
        const company = await lockCompany(tx, companyId);
        if (!company) throw new NotFoundError("Company not found", { companyId });
        const taken = new Set((await repo.listProjects(tx, companyId)).map((row) => row.key));
        return createWithin(tx, companyId, {
          key: input.key ?? deriveProjectKey(input.name, taken, company.taskKey),
          name: input.name,
          summary: "",
          status: "planned",
          goalId: input.goalId ?? null,
          keyResultId: input.keyResultId ?? null,
          lead: input.lead,
          // P10c R13: the agent door required all three, so none of them is null here.
          startDate: input.startDate,
          targetDate: input.targetDate,
          scheduleKind: input.scheduleKind,
          parentProjectId: input.parentProjectId ?? null,
          deliverable: input.deliverable,
          deliverableArtifactId: null,
        });
      });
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
        if (patch.scheduleKind !== undefined) changes.scheduleKind = patch.scheduleKind;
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
        if (patch.deliverable !== undefined) changes.deliverable = patch.deliverable;
        if (patch.deliverableArtifactId !== undefined) {
          if (patch.deliverableArtifactId !== null) await requireDeliverableArtifact(tx, companyId, patch.deliverableArtifactId);
          changes.deliverableArtifactId = patch.deliverableArtifactId;
        }
        if (patch.parentProjectId !== undefined) {
          if (patch.parentProjectId !== null) {
            // A project inside itself is a cycle of one, and the same page would draw it forever.
            if (patch.parentProjectId === id) throw parentNotOneLevel();
            await requireParentProject(tx, companyId, patch.parentProjectId);
            // R10 the other way round: this project already holds sub-projects, so it cannot become one.
            if ((await repo.countChildProjects(tx, companyId, id)) > 0) throw parentNotOneLevel();
          }
          changes.parentProjectId = patch.parentProjectId;
        }
        const updated = await repo.updateProject(tx, companyId, id, changes);
        if (!updated) throw new NotFoundError("Project not found", { companyId, projectId: id });
        // P10c R21, R22: the work is over, so the hands hired for it go — after their open tasks are handed back.
        if (CLOSED_STATUSES.includes(updated.status) && !CLOSED_STATUSES.includes(current.status)) await retireTempsOf(tx, companyId, updated);
        return updated;
      });
      return repo.toProject(row);
    },

    /**
     * P11d D4: the agent that leads a project says which artifact satisfies its promise.
     *
     * The first attach wins. A second attach of the same id answers the same way, because a run can retry and a
     * retry must not fail. A second attach of a different id is refused, and the refusal carries the id already
     * there, so the agent reports the clash on its task. The project page leads with the thing, so a swap on a
     * later run would show the Boss something he did not choose. Only the operator replaces or clears it.
     *
     * Two checks, and both are needed. The lead is who owns the project: `createDerivingKey` makes the opening
     * agent the lead unless it names another. The company scope is `requireDeliverableArtifact`, which already
     * answers a stranger's id with the field name. `findProject` is company-scoped, so another company's project
     * is simply not found.
     */
    async attachDeliverable(companyId: string, id: string, artifactId: string, by: { agentId: string }): Promise<Project> {
      await requireCompany(companyId);
      const row = await db.transaction(async (tx) => {
        const current = await repo.findProject(tx, companyId, id);
        if (!current) throw new NotFoundError("Project not found", { companyId, projectId: id });
        if (current.leadKind !== "agent" || current.leadId !== by.agentId) {
          throw new ForbiddenError(sentences.notProjectLead(), { code: "not_project_lead", projectId: id });
        }
        if (current.deliverableArtifactId === artifactId) return current;
        if (current.deliverableArtifactId !== null) {
          throw new ConflictError("This project already hands over a deliverable. Ask the operator to change it.", {
            field: "artifactId",
            projectId: id,
            deliverableArtifactId: current.deliverableArtifactId,
          });
        }
        await requireDeliverableArtifact(tx, companyId, artifactId);
        const updated = await repo.updateProject(tx, companyId, id, { deliverableArtifactId: artifactId });
        if (!updated) throw new NotFoundError("Project not found", { companyId, projectId: id });
        return updated;
      });
      return repo.toProject(row);
    },
  };
}

export type ProjectService = ReturnType<typeof createProjectService>;
