import { eq } from "drizzle-orm";
import { agents, newId, type Database, type Executor } from "@hindsight-os/db";
import { parseHeartbeatPolicy } from "../runtime/policy";
import {
  AGENT_ROLE_CHARTERS,
  explainHoldInstruction,
  type AgentRole,
  AGENT_ROLE_HEARTBEATS,
  DEFAULT_HIRE_HEARTBEAT,
  CODING_HARNESS_KINDS,
  DEFAULT_AGENT_PERMISSIONS,
  harnessConfigForRole,
  AGENT_ROLE_NAMES,
  AGENT_ROLE_TITLES,
  deriveAgentScope,
  HeartbeatPolicy,
  pickDefaultManager,
  Slug,
  slugify,
  SYSTEM_ACTOR,
  type Actor,
  type Agent,
  type AgentHarness,
  type AgentHire,
  type AgentHireByAgent,
  type AgentHired,
  type AgentHireRequested,
  type AgentMemory,
  type AgentPatch,
  type EnvironmentTest,
  type OrgChart,
  type OrgChartNode,
  type TaskInteraction,
  type WakeupCreate,
  type WakeupResult,
} from "@hindsight-os/shared";
import type { AdapterRegistry } from "../adapters/registry";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, DomainError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { revokeAllAgentApiKeys } from "../repos/agent-api-keys";
import * as repo from "../repos/agents";
import { findCompanyById, lockCompany as lockCompanyRow, type CompanyRow } from "../repos/companies";
import { findEnvironment } from "../repos/environments";
import { findProject } from "../repos/projects";
import { listCheckoutsForAgents } from "../repos/checkouts";
import { countRunningForAgent } from "../repos/runs";
import { findTask, listOpenTasksForAgent } from "../repos/tasks";
import { refusePendingWakesForAgent } from "../repos/wakes";
import type { AgentKeyService } from "./agent-keys";
import { functionOfAgent } from "../repos/function-of-task";
import { assertMayHire } from "./plans";
import type { CatalogRoleSeam } from "./solutions";
import type { HireHold } from "./rule-holds";
import type { BlockerService } from "./blockers";
import { charterDocumentWithin, reviseCharterWithin } from "./charter";
import type { MemoryService } from "./memory";
import { bankUrl } from "./companies";
import type { OrganizationBanks } from "../slots/banks";
import { findFunction, listFunctions } from "../repos/business-functions";
import { findTeam } from "../repos/teams";
import { createTeamBanks } from "./team-banks";
import { sentences } from "./sentences";
import type { WakeService } from "./wakes";
import { linkOf, NO_REASON_LINK, reasonColumnsOf } from "./reason-links";

export interface AgentServiceDeps {
  db: Database;
  /** Task 7.1: the MEMORY slot gives each organization its client and bank. */
  banks: OrganizationBanks;
  log: Logger;
  hindsightUiUrl: string | undefined;
  keys: AgentKeyService;
  blockers: BlockerService;
  wakes: WakeService;
  /** The run service (Task 5); until then `{ cancelActiveForAgent: async () => 0 }`. */
  runs: { cancelActiveForAgent(companyId: string, agentId: string, reason: string): Promise<number> };
  /** Validates a harness kind on hire and patch, and runs the setup checks behind test-environment. */
  registry: Pick<AdapterRegistry, "get">;
  /** What a hire without `harness` gets: the registry's recommendation (the test harness pins the fake). */
  defaultHarness: () => AgentHarness | Promise<AgentHarness>;
  /**
   * P7: what happens after a hire commits, late-bound (the skills service is built after this one):
   * a supervisor hire is given the supervising skill. Failures are logged, never thrown — a hire without its skill beats no hire.
   */
  afterHire?: { current: ((companyId: string, agent: { id: string; role: AgentRole }, actor: Actor) => Promise<void>) | null } | undefined;
  /**
   * Task 3.16: a hire waits only when a rule holds it. The rule service and the request store are built after this
   * one, so `app.ts` fills the holder in late. Empty, no rule holds a hire.
   */
  hireHolds?: { current: HireHoldSeam | null } | undefined;
  /**
   * Part 9, Task 9.4: a hire by role key takes the role from the catalog entry. The solution service is built after
   * this one, so `app.ts` fills the holder in late. Empty, a hire with a role key is refused.
   */
  catalogRoles?: { current: CatalogRoleSeam | null } | undefined;
  /** Part 5: a person's charter edit goes to memory after the commit, with its revision. */
  memory?: Pick<MemoryService, "retainChange"> | undefined;
}

/** What a hire by an agent asks before it starts, and where a held hire waits. */
export interface HireHoldSeam {
  /** The rule that holds a hire by this agent, or null when none does. */
  ruleFor(tx: Executor, companyId: string, requester: { agentId: string; taskId: string | null }): Promise<HireHold | null>;
  /** The task "<hirer> wants to hire <name> as <title>", with the `approve` request whose yes starts the hire. */
  openWithin(tx: Executor, companyId: string, input: { agent: Agent; rule: HireHold; rationale: string; requesterId: string }): Promise<TaskInteraction>;
  /** A person decided the hire on the agent's page. The request records the same answer. */
  settleHireWithin(tx: Executor, companyId: string, agentId: string, outcome: "approved" | "rejected", by: Actor): Promise<void>;
}

/** True when walking up from `managerId` reaches `agentId`. Pure over the loaded rows; the org chart is small. */
export function wouldCreateCycle(agentId: string, managerId: string, rows: readonly Pick<repo.AgentRow, "id" | "reportsToAgentId">[]): boolean {
  const byId = new Map(rows.map((row) => [row.id, row.reportsToAgentId]));
  const seen = new Set<string>();
  let cursor: string | null = managerId;
  while (cursor) {
    if (cursor === agentId) return true;
    if (seen.has(cursor)) return false; // pre-existing loop elsewhere; not ours to fix here
    seen.add(cursor);
    cursor = byId.get(cursor) ?? null;
  }
  return false;
}

/**
 * The name as typed (or the role's name), numbered " 2", " 3", … until no working agent of the company has it. A
 * retired agent gives its name up, so a new team's Editor is "Editor" again. The slug stays unique over every agent,
 * retired ones too, so it takes the next free number: "editor-6". Pure; the caller holds the company lock. An
 * unslugifiable name comes back with slug "" for the caller to reject.
 */
export function uniqueAgentName(base: string, takenNames: ReadonlySet<string>, takenSlugs: ReadonlySet<string>): { name: string; slug: string } {
  const trimmed = base.trim();
  let name = trimmed;
  for (let n = 2; slugify(name) !== "" && takenNames.has(slugify(name)); n++) name = `${trimmed} ${n}`;
  const root = slugify(trimmed);
  let slug = slugify(name);
  for (let n = 2; slug !== "" && takenSlugs.has(slug); n++) slug = `${root}-${n}`;
  return { name, slug };
}

/**
 * Nests non-retired agents under their managers. Rows arrive sorted by name, so roots and
 * reports keep that order. A manager missing from the active set makes the agent a root
 * rather than dropping it. Members of a reporting loop have no path from any root, so after the
 * normal pass every unvisited row is promoted to a root and the visited-set breaks the loop below it.
 */
export function buildOrgChart(rows: readonly repo.AgentRow[]): OrgChartNode[] {
  const ids = new Set(rows.map((row) => row.id));
  const childrenOf = new Map<string | null, repo.AgentRow[]>();
  for (const row of rows) {
    const parent = row.reportsToAgentId && ids.has(row.reportsToAgentId) ? row.reportsToAgentId : null;
    const siblings = childrenOf.get(parent) ?? [];
    siblings.push(row);
    childrenOf.set(parent, siblings);
  }
  const visited = new Set<string>();
  const build = (row: repo.AgentRow): OrgChartNode => {
    visited.add(row.id);
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      title: row.title,
      status: repo.toApiStatus(row.status),
      reports: (childrenOf.get(row.id) ?? []).filter((child) => !visited.has(child.id)).map(build),
    };
  };
  const roots = (childrenOf.get(null) ?? []).map(build);
  for (const row of rows) if (!visited.has(row.id)) roots.push(build(row));
  return roots;
}

export function createAgentService(deps: AgentServiceDeps) {
  const { db, log } = deps;

  async function requireCompany(companyId: string): Promise<CompanyRow> {
    const company = await findCompanyById(db, companyId);
    if (!company) throw new NotFoundError("Company not found", { companyId });
    return company;
  }

  async function load(companyId: string, id: string): Promise<repo.AgentRow> {
    await requireCompany(companyId);
    const row = await repo.findAgent(db, companyId, id);
    if (!row) throw new NotFoundError("Agent not found", { companyId, agentId: id });
    return row;
  }

  const slugTaken = (slug: string) => new ConflictError(`Agent slug "${slug}" is already in use in this company`, { field: "slug" });

  /** 400 on a kind the registry does not know, so an agent never lands on a harness nothing can run. */
  function validateHarness(harness: AgentHarness, codingKinds: readonly string[] = CODING_HARNESS_KINDS): AgentHarness {
    if (!deps.registry.get(harness.kind)) {
      throw new ValidationError("Request validation failed", { fields: [{ path: "harness.kind", message: `Unknown harness "${harness.kind}"` }] });
    }
    if (harness.config.codeAccess === true) {
      // Only a kind that passes the coding contract may claim it. The fake harness is a test harness and is not one.
      if (!codingKinds.includes(harness.kind)) {
        throw new ValidationError("Request validation failed", { fields: [{ path: "harness.config.codeAccess", message: `Harness "${harness.kind}" cannot change code` }] });
      }
      // The code lives in a clone the run makes. A fixed directory would let the agent change any folder on the machine.
      if (typeof harness.config.cwd === "string" && harness.config.cwd !== "") {
        throw new ValidationError("Request validation failed", { fields: [{ path: "harness.config.cwd", message: "An agent with codeAccess names no directory" }] });
      }
    }
    return harness;
  }

  /**
   * The harness an agent's hire starts with: the hiring agent's kind and config. A hirer with web access gives it
   * to the hire. A hirer without it gives nothing, so the hire's role decides in `harnessConfigForRole`.
   * `codeAccess` never passes down. A person grants it to one agent at a time.
   */
  function inheritedHarness(hirer: AgentHarness): AgentHarness {
    const { webAccess, codeAccess: _codeAccess, ...config } = hirer.config;
    return { kind: hirer.kind, config: webAccess === true ? { ...config, webAccess } : config };
  }

  /** The API shape with the live run count filled in, and what the agent is holding when a caller knows it. */
  async function present(executor: Executor, row: repo.AgentRow, working: Agent["working"] = null): Promise<Agent> {
    const agent = repo.toAgent(row);
    return { ...agent, working, runtime: { ...agent.runtime, runningRuns: await countRunningForAgent(executor, row.id) } };
  }

  /**
   * Serializes org-chart writes per company: `SELECT ... FOR UPDATE` on the company row makes a
   * concurrent hire/patch/retire wait, so the manager, cycle, and retired checks that follow see
   * committed state rather than racing each other. Doubles as the company existence check.
   */
  async function lockCompany(tx: Executor, companyId: string): Promise<void> {
    if (!(await lockCompanyRow(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  /**
   * P4a: an agent may be pointed at an environment of its own company, and only at one its harness can actually
   * run under. Both doors check it — a hire can name an environment up front — so the refusal lands at the point
   * of choosing rather than being discovered by a run that cannot start.
   *
   * The matrix has one home, `AdapterModule.drivers`, which is also what `GET …/environments/capabilities`
   * reports and what the agent page's selector filters on. This reads the registry rather than a copy, so P4b
   * widens one array per adapter instead of finding a second list.
   *
   * A null `environmentId` is not checked, and that is not a hole: null means the company's default environment,
   * which is the `local` row every company is created with, and every adapter declares `local`.
   */
  async function requireEnvironment(tx: Executor, companyId: string, environmentId: string, harness: AgentHarness | null): Promise<void> {
    const environment = await findEnvironment(tx, companyId, environmentId);
    if (!environment) throw new NotFoundError("Environment not found in this company", { field: "environmentId", environmentId });
    const adapter = harness ? deps.registry.get(harness.kind) : null;
    // The label is what the operator recognises ("Claude Code", "Command"); the kind is ours.
    if (adapter && !(adapter.drivers as readonly string[]).includes(environment.driver)) {
      throw new DomainError("environment_unsupported_driver", 422, sentences.harnessCannotUseDriver(adapter.label, environment.driver), {
        field: "environmentId",
        environmentId,
        driver: environment.driver,
      });
    }
  }

  /** Spec §5: a manager must be an agent in the same company; retired agents lead nobody; no cycles. Call under lockCompany. */
  async function validateManager(tx: Executor, companyId: string, agentId: string | null, managerId: string): Promise<void> {
    if (managerId === agentId) throw new ConflictError("An agent cannot report to itself", { field: "reportsToAgentId" });
    const manager = await repo.findAgent(tx, companyId, managerId);
    if (!manager) throw new NotFoundError("Manager not found in this company", { reportsToAgentId: managerId });
    if (manager.status === "retired") throw new ConflictError("Cannot report to a retired agent", { reportsToAgentId: managerId });
    if (agentId && wouldCreateCycle(agentId, managerId, await repo.listAgents(tx, companyId))) {
      throw new ConflictError("This reporting line would create a cycle in the org chart", { reportsToAgentId: managerId });
    }
  }

  /**
   * Everything a hire does inside its transaction: the company lock (which doubles as the existence check), the
   * name numbering and slug check against committed state, the manager default and validation, the insert, and
   * the standing API key. P1's onboarding seed calls this inside its own transaction.
   *
   * Task 3.16: an agent's hire waits only when a rule holds it. Then it lands `pending_approval`, records who
   * asked, and takes no wakes and appears in no org chart until the person says yes. Every other hire is `active`.
   */
  async function hireWithin(tx: Executor, companyId: string, input: AgentHire & { solutionRoleKey?: string; teamId?: string; businessFunctionId?: string }, actor: Actor, options: { waits?: boolean; codingKinds?: readonly string[]; nameTeamId?: string | null } = {}): Promise<AgentHired> {
    await lockCompany(tx, companyId);
    const existing = await repo.listAgents(tx, companyId);
    const taken = new Set(existing.map((agent) => agent.slug));
    const base = input.name ?? AGENT_ROLE_NAMES[input.role];
    /*
     * Two working agents of one team never share a name. Two teams may each have an "Editor": the slug, which a
     * mention and a URL use, stays unique over the organization. An agent's team is its own, else its function's.
     * A retired agent holds no name. A renamed agent keeps its old slug, so only the names count here.
     */
    const teamOfFunction = new Map((await listFunctions(tx, companyId)).map((fn) => [fn.id, fn.teamId ?? null]));
    const teamOf = (agent: { teamId: string | null; businessFunctionId: string | null }) => agent.teamId ?? (agent.businessFunctionId ? (teamOfFunction.get(agent.businessFunctionId) ?? null) : null);
    const hireTeam = options.nameTeamId !== undefined ? options.nameTeamId : (input.teamId ?? (input.businessFunctionId ? (teamOfFunction.get(input.businessFunctionId) ?? null) : null));
    const namesTaken = new Set(existing.filter((agent) => agent.status !== "retired" && teamOf(agent) === hireTeam).map((agent) => slugify(agent.name)));
    const identity = input.slug ? { name: base, slug: input.slug } : uniqueAgentName(base, namesTaken, taken);
    if (!Slug.safeParse(identity.slug).success) {
      throw new ValidationError("Request validation failed", {
        fields: [{ path: "name", message: "Provide a name with at least two letters or digits" }],
      });
    }
    if (taken.has(identity.slug)) throw slugTaken(identity.slug);
    // An agent that hires somebody is the one who will read their work, so by default they report to it.
    const managerId = input.reportsToAgentId === undefined ? pickDefaultManager(input.role, existing, actor.kind === "agent" ? actor.id : null) : input.reportsToAgentId;
    if (managerId) await validateManager(tx, companyId, null, managerId);
    // Resolved before the environment check, because what runs decides where it may run.
    // A hire's harness, with whatever its role needs filled in where the request said nothing. The role is the
    // thing that knows a researcher reads the web; the agent doing the hiring should not have to.
    /**
     * P10c R20: a temp is an agent hired for one project, and the project has to be this company's own — another
     * company's id is not a project here and is not a hint that the id exists.
     */
    if (input.hiredForProjectId) {
      if (!(await findProject(tx, companyId, input.hiredForProjectId))) {
        throw new NotFoundError("Project not found in this company", { field: "hiredForProjectId", projectId: input.hiredForProjectId });
      }
    }
    /*
     * Audit row 5: a caller that does not say whether the hire waits gets the answer of the hire_agent rule. No fixed
     * default holds it. A hire this rule holds opens its own request below, so a pending agent always has one.
     */
    const seam = deps.hireHolds?.current ?? null;
    const ownHold = actor.kind === "agent" && options.waits === undefined && seam ? await seam.ruleFor(tx, companyId, { agentId: actor.id, taskId: null }) : null;
    const waits = actor.kind === "agent" && (options.waits ?? ownHold !== null);
    const requested = input.harness ? validateHarness(input.harness, options.codingKinds) : await deps.defaultHarness();
    // Only the keys this harness advertises: a capability written into an adapter that has no such option is a
    // stray key, and a stray key is indistinguishable from an agent having configured something.
    const supported = (deps.registry.get(requested.kind)?.getConfigSchema() ?? []).map((field) => field.key);
    const harness = { ...requested, config: harnessConfigForRole(input.role, requested.config, supported) };
    if (input.environmentId) await requireEnvironment(tx, companyId, input.environmentId, harness);
    const id = newId();
    let row: repo.AgentRow;
    try {
      row = await repo.insertAgent(tx, {
        id,
        companyId,
        slug: identity.slug,
        name: identity.name,
        role: input.role,
        title: input.title ?? AGENT_ROLE_TITLES[input.role],
        charter: input.charter ?? AGENT_ROLE_CHARTERS[input.role],
        // Task 3.16: an agent's hire waits only when a rule holds it.
        status: waits ? "pending_approval" : input.status,
        reportsToAgentId: managerId,
        hiredByAgentId: actor.kind === "agent" ? actor.id : null,
        harness,
        // P7: a role may start with its own heartbeat and trust. The supervisor looks every fifteen minutes whether
        // or not it has a task, and holds the preset that lets it see the company and act on it.
        heartbeat: { ...parseHeartbeatPolicy(null), ...(AGENT_ROLE_HEARTBEATS[input.role] ?? DEFAULT_HIRE_HEARTBEAT) },
        ...(input.role === "supervisor" ? { permissions: { ...DEFAULT_AGENT_PERMISSIONS, preset: input.role } } : {}),
        // Conditional, because `exactOptionalPropertyTypes` is on and an absent key is not the same as a null one.
        ...(input.environmentId !== undefined ? { environmentId: input.environmentId } : {}),
        ...(input.hiredForProjectId !== undefined ? { hiredForProjectId: input.hiredForProjectId } : {}),
        // Only a pick writes it. The public hire route has no such field, so a hand hire stays null.
        ...(input.solutionRoleKey !== undefined ? { solutionRoleKey: input.solutionRoleKey } : {}),
        // Only an agent's hire writes it: the hire joins the hiring agent's team.
        ...(input.teamId !== undefined ? { teamId: input.teamId } : {}),
        // Functional teams, Task 10: an agent's hire belongs to the hirer's function.
        ...(input.businessFunctionId !== undefined ? { businessFunctionId: input.businessFunctionId } : {}),
        avatarSeed: id,
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw slugTaken(identity.slug);
      throw err;
    }
    // Task 2.8: the charter is a document with history. Revision 1 is the text the hire starts with.
    await charterDocumentWithin(tx, companyId, row.id, row.charter, actor, null);
    // Issued silently and shown once in the 201 (standing rule 2: hire asks for nothing new).
    const apiKey = await deps.keys.issue(tx, companyId, id, "default");
    log.info("agent hired", { companyId, agentId: row.id, slug: row.slug, role: row.role, by: actor });
    const presented = await present(tx, row);
    if (ownHold && seam) {
      const request = await seam.openWithin(tx, companyId, { agent: presented, rule: ownHold, rationale: "", requesterId: actor.id });
      log.info("an agent's hire waits on a rule", { companyId, agentId: row.id, requesterId: actor.id, ruleId: ownHold.ruleId, requestId: request.id });
    }
    return { ...presented, apiKey };
  }

  /**
   * Everything a pause writes, on the caller's transaction. The reason is stored because the sentence the operator
   * reads depends on it: a budget hard stop offers Keep paused / Raise the budget, the operator's own pause offers
   * Resume.
   */
  async function pauseWithin(tx: Executor, companyId: string, id: string, reason: "manual" | "budget" | "supervisor"): Promise<repo.AgentRow> {
    const current = await repo.findAgent(tx, companyId, id);
    if (!current) throw new NotFoundError("Agent not found", { companyId, agentId: id });
    if (current.status === "retired") throw new ConflictError("Retired agents cannot be paused", { status: "retired" });
    /**
     * P10c R1, R3, R4: the Chief of Staff is never paused.
     *
     * She is how the Boss learns that anything else stopped. A pause also saves no money: an agent that does not
     * run has no cost, the run is the unit of cost, and her runs are already bounded by `maxDailyRuns` and
     * `maxDailyCostCents`. A budget stop still pauses every other agent, still writes its blockers, and still
     * refuses her runs at her own caps. The work stops. She stays able to say so.
     *
     * This returns the row rather than throwing, because three internal callers reach this function:
     * `budgets.ts` for a hard stop, `supervision.ts`, and `portability.ts` on import. A throw here would abort a
     * company-wide budget stop part way through and leave the hires running. The HTTP route tests the role
     * itself and answers 409, so a person who asks for this gets a sentence.
     */
    // Already paused: the status does not change, but the reason does, and `pausedForBudget` is what stops the
    // cascade of finishes from re-pausing forever. The column only — the agent is already blocked and its pending
    // wakes are already refused.
    if (current.status === "paused") {
      if (current.pauseReason === reason) return current;
      return (await repo.updateAgent(tx, companyId, id, { pauseReason: reason }))!;
    }
    // The wakes go first and the agent row second. The scheduler's claim locks a wake and then writes the agent's
    // last_run_at. When the pause locked the agent first, each waited on the other and Postgres ended one as a deadlock.
    await refusePendingWakesForAgent(tx, companyId, id, "agent_paused");
    const updated = await repo.updateAgent(tx, companyId, id, { status: "paused", pausedAt: new Date(), pauseReason: reason });
    // A budget stop says so on the agent and on its tasks; the operator's own pause keeps P2's sentence.
    if (reason === "budget") await deps.blockers.blockAgent(tx, { companyId, agentId: id, cause: "budget_hard_stop", params: { agent: current.name, scope: current.name, window: "month" }, mirrorToTasks: true });
    else await deps.blockers.blockAgent(tx, { companyId, agentId: id, cause: "agent_paused", params: { agent: current.name }, mirrorToTasks: true });
    return updated!;
  }

  /** Everything a retirement writes, on the caller's transaction. Idempotent: an agent that has already gone is returned as it is. */
  async function retireWithin(tx: Executor, companyId: string, id: string): Promise<repo.AgentRow> {
    const current = await repo.findAgent(tx, companyId, id);
    if (!current) throw new NotFoundError("Agent not found", { companyId, agentId: id });
    if (current.status === "retired") return current;
    const moved = await repo.reparentReports(tx, companyId, id, current.reportsToAgentId);
    const updated = await repo.updateAgent(tx, companyId, id, { status: "retired", reportsToAgentId: null });
    if (!updated) throw new NotFoundError("Agent not found", { companyId, agentId: id });
    await revokeAllAgentApiKeys(tx, companyId, id);
    log.info("agent retired", { companyId, agentId: id, reportsMoved: moved, newManagerId: current.reportsToAgentId });
    return updated;
  }

  /** The resume half. `onlyPauseReason` leaves an agent paused for any other reason exactly as it was. */
  /**
   * The agent's limits changed, so whatever they stopped gets another chance now.
   *
   * A daily cap refuses the wake and parks it until the end of the UTC day, and blocks the agent. Raising the cap
   * used to change a number and leave both in place, so the agent stayed stopped until midnight under a limit it
   * was no longer over, and the sentence on its tasks still named the old one. The Boss is told "work resumes
   * when you raise the limit", so raising it has to be what resumes the work.
   *
   * It does not decide whether the agent may run: admission does, on the next tick, and refuses again at no cost
   * if the new limits still stop it. This only clears the stale sentence and gives admission something to decide.
   */
  async function askAdmissionAgain(tx: Executor, companyId: string, agent: repo.AgentRow): Promise<void> {
    await deps.blockers.clearAgent(tx, { companyId, agentId: agent.id, resolvedBy: "operator" });
    for (const task of await listOpenTasksForAgent(tx, companyId, agent.id)) {
      if (task.status === "todo" || task.status === "in_progress") {
        await deps.wakes.enqueue(tx, { companyId, agentId: agent.id, taskId: task.id, reason: "manual", detail: `limits-changed:${agent.updatedAt.toISOString()}`, requestedBy: null });
      }
    }
  }

  async function resumeWithin(tx: Executor, companyId: string, id: string, options: { onlyPauseReason?: "manual" | "budget" | "supervisor" | undefined }): Promise<repo.AgentRow> {
    const current = await repo.findAgent(tx, companyId, id);
    if (!current) throw new NotFoundError("Agent not found", { companyId, agentId: id });
    if (current.status !== "paused") return current;
    if (options.onlyPauseReason && current.pauseReason !== options.onlyPauseReason) return current;
    const updated = await repo.updateAgent(tx, companyId, id, { status: "active", pausedAt: null, pauseReason: null });
    await deps.blockers.clearAgent(tx, { companyId, agentId: id, resolvedBy: "operator" });
    for (const task of await listOpenTasksForAgent(tx, companyId, id)) {
      if (task.status === "todo" || task.status === "in_progress") {
        await deps.wakes.enqueue(tx, { companyId, agentId: id, taskId: task.id, reason: "manual", detail: `resume:${updated!.updatedAt.toISOString()}`, requestedBy: null });
      }
    }
    return updated!;
  }

  /**
   * The one way out of `pending_approval`, both ways. Declining retires rather than deletes, so the hire stays in the
   * record of what was asked for, and it gives up its reporting line and its key the way a retirement does.
   */
  async function transition(companyId: string, id: string, to: "active" | "retired", actor: Actor): Promise<Agent> {
    const row = await db.transaction((tx) => transitionWithin(tx, companyId, id, to, actor));
    return present(db, row);
  }

  /**
   * The same, on the caller's transaction. `fromRequest` is the request's own yes or no: the request records the
   * decision itself, so this does not settle it a second time.
   */
  async function transitionWithin(tx: Executor, companyId: string, id: string, to: "active" | "retired", actor: Actor, options: { fromRequest?: boolean } = {}): Promise<repo.AgentRow> {
    await lockCompany(tx, companyId);
    const current = await repo.findAgent(tx, companyId, id);
    if (!current) throw new NotFoundError("Agent not found", { companyId, agentId: id });
    if (current.status !== "pending_approval") {
      throw new ConflictError("Only an agent waiting for approval can be approved or declined", { status: repo.toApiStatus(current.status) });
    }
    const updated = await repo.updateAgent(tx, companyId, id, to === "active" ? { status: "active" } : { status: "retired", reportsToAgentId: null });
    if (!updated) throw new NotFoundError("Agent not found", { companyId, agentId: id });
    if (to === "retired") {
      await repo.reparentReports(tx, companyId, id, current.reportsToAgentId);
      await revokeAllAgentApiKeys(tx, companyId, id);
    }
    // Task 3.16: a held hire waits on a request. A decision on the agent's page answers it as well.
    if (!options.fromRequest && deps.hireHolds?.current) await deps.hireHolds.current.settleHireWithin(tx, companyId, id, to === "active" ? "approved" : "rejected", actor);
    /*
     * An approved hire starts working, now.
     *
     * The approval woke whoever asked for the hire, and left the hire itself where it was: its tasks kept the
     * sentence "Scope Researcher is waiting for your approval before it can start" and nothing woke it. On
     * Fernwood three tasks sat that way for seven minutes after the Boss approved all three hires, and the only
     * way out was its own timer. The Boss answered the question the product asked him; the work has to move.
     */
    if (to === "active") await askAdmissionAgain(tx, companyId, updated);
    log.info(to === "active" ? "agent hire approved" : "agent hire declined", { companyId, agentId: id, hiredByAgentId: current.hiredByAgentId });
    return updated;
  }

  return {
    hireWithin,

    /** Task 3.16: the yes or no of a held hire's request, on the request's transaction. */
    async decideHireWithin(tx: Executor, companyId: string, agentId: string, outcome: "approved" | "rejected", by: Actor): Promise<void> {
      await transitionWithin(tx, companyId, agentId, outcome === "approved" ? "active" : "retired", by, { fromRequest: true });
    },

    async list(companyId: string): Promise<Agent[]> {
      await requireCompany(companyId);
      const rows = await repo.listAgents(db, companyId);
      // One query for the whole list: the checkout table is keyed by task, so a per-row read would be one each.
      const held = await listCheckoutsForAgents(db, companyId, rows.map((row) => row.id));
      const byAgent = new Map(held.map((row) => [row.agentId, { taskId: row.taskId, identifier: row.identifier, title: row.title }]));
      return Promise.all(rows.map((row) => present(db, row, byAgent.get(row.id) ?? null)));
    },

    /** Roadmap P0: the role fills whatever the request leaves out. The 201 carries the standing key's plaintext, this once. */
    async hire(companyId: string, input: AgentHire, actor: Actor): Promise<AgentHired> {
      const hired = await db.transaction((tx) => hireWithin(tx, companyId, input, actor));
      if (deps.afterHire?.current) {
        try {
          await deps.afterHire.current(companyId, { id: hired.id, role: hired.role }, actor);
        } catch (err) {
          log.warn("after-hire step failed", { companyId, agentId: hired.id, role: hired.role, message: err instanceof Error ? err.message : String(err) });
        }
      }
      return hired;
    },

    async get(companyId: string, id: string): Promise<Agent> {
      return present(db, await load(companyId, id));
    },

    /** `actor` is the author of a charter revision. Callers that do not change the charter leave it out. */
    async patch(companyId: string, id: string, patch: AgentPatch, actor: Actor & { runId?: string | undefined } = SYSTEM_ACTOR): Promise<Agent> {
      let charterChange: Awaited<ReturnType<typeof reviseCharterWithin>> = null;
      const row = await db.transaction(async (tx) => {
        await lockCompany(tx, companyId);
        const current = await repo.findAgent(tx, companyId, id);
        if (!current) throw new NotFoundError("Agent not found", { companyId, agentId: id });
        if (current.status === "retired") throw new ConflictError("Retired agents cannot be edited", { status: "retired" });
        const changes: repo.AgentChanges = {};
        if (patch.name !== undefined) changes.name = patch.name;
        if (patch.title !== undefined) changes.title = patch.title;
        // The charter changes through its document, so the change is a revision. The column follows it.
        if (patch.charter !== undefined) charterChange = await reviseCharterWithin(tx, companyId, id, patch.charter, actor, null);
        if (patch.status !== undefined) changes.status = patch.status;
        if (patch.reportsToAgentId !== undefined) {
          if (patch.reportsToAgentId !== null) await validateManager(tx, companyId, id, patch.reportsToAgentId);
          changes.reportsToAgentId = patch.reportsToAgentId;
        }
        if (patch.heartbeat !== undefined) {
          // Merge over the stored policy, dropping undefined keys so a partial patch never resets a field to its default.
          const incoming = Object.fromEntries(Object.entries(patch.heartbeat).filter(([, value]) => value !== undefined));
          const parsed = HeartbeatPolicy.safeParse({ ...current.heartbeat, ...incoming });
          if (!parsed.success) {
            throw new ValidationError("Request validation failed", { fields: parsed.error.issues.map((i) => ({ path: `heartbeat.${i.path.join(".")}`, message: i.message })) });
          }
          changes.heartbeat = parsed.data;
        }
        if (patch.harness !== undefined) changes.harness = validateHarness(patch.harness);
        if (patch.environmentId !== undefined) changes.environmentId = patch.environmentId;
        // Where it runs and what runs there are checked as a pair, because either one of them can be what moved:
        // pointing an agent at a place its harness cannot use and giving it a harness that cannot use the place it
        // is already in are the same mistake, and both are refused here rather than at the first run.
        const environmentId = patch.environmentId !== undefined ? patch.environmentId : current.environmentId;
        if (environmentId !== null && (patch.environmentId !== undefined || patch.harness !== undefined)) {
          await requireEnvironment(tx, companyId, environmentId, changes.harness ?? current.harness);
        }
        const updated = await repo.updateAgent(tx, companyId, id, changes);
        if (!updated) throw new NotFoundError("Agent not found", { companyId, agentId: id });
        /*
         * Raising a cap is what the sentence told the Boss to do, so it has to be what starts the work.
         *
         * A daily cap refuses the wake and parks it until tomorrow (`notBefore` is the end of the UTC day), and
         * blocks the agent. Raising the cap used to change a number and leave both in place: the agent stayed
         * stopped until midnight under a limit it was no longer over, and the blocked sentence still named the
         * old one. The stop is re-decided here instead, against the new policy.
         */
        if (changes.heartbeat) await askAdmissionAgain(tx, companyId, updated);
        return updated;
      });
      // Part 5: after the commit, the charter change goes to memory. `retainChange` never throws.
      const change = charterChange as Awaited<ReturnType<typeof reviseCharterWithin>>;
      if (change && deps.memory) void deps.memory.retainChange(change.doc, change.revision);
      return present(db, row);
    },

    /** `reason` distinguishes the operator's pause from a budget hard stop, which answers a different sentence and offers different buttons. */
    async pause(companyId: string, id: string, reason: "manual" | "budget" | "supervisor" = "manual"): Promise<Agent> {
      const row = await db.transaction((tx) => pauseWithin(tx, companyId, id, reason));
      await deps.runs.cancelActiveForAgent(companyId, id, reason === "budget" ? "Paused by a budget hard stop" : reason === "supervisor" ? "Paused by the supervisor" : "Paused by the operator");
      return present(db, row);
    },

    /** `onlyPauseReason` makes a budget resume a no-op on an agent the operator paused by hand. */
    async resume(companyId: string, id: string, options: { onlyPauseReason?: "manual" | "budget" | "supervisor" | undefined } = {}): Promise<Agent> {
      return present(db, await db.transaction((tx) => resumeWithin(tx, companyId, id, options)));
    },

    /** The runtime records a failure that needs the operator (auth, configuration); the agent stops taking wakes until cleared. */
    async recordError(companyId: string, id: string, message: string, cause: "auth_required" | "agent_error"): Promise<void> {
      await db.transaction(async (tx) => {
        const current = await repo.findAgent(tx, companyId, id);
        if (!current) return;
        await repo.updateAgent(tx, companyId, id, { lastError: message });
        await deps.blockers.blockAgent(tx, { companyId, agentId: id, cause, params: { agent: current.name, detail: message, command: current.harness?.kind === "codex_local" ? "codex login" : "claude login" }, mirrorToTasks: true });
      });
    },

    async clearError(companyId: string, id: string): Promise<Agent> {
      const row = await db.transaction(async (tx) => {
        const current = await repo.findAgent(tx, companyId, id);
        if (!current) throw new NotFoundError("Agent not found", { companyId, agentId: id });
        const updated = await repo.updateAgent(tx, companyId, id, { lastError: null });
        await deps.blockers.clearAgent(tx, { companyId, agentId: id, resolvedBy: "operator" });
        for (const task of await listOpenTasksForAgent(tx, companyId, id)) {
          if (task.status === "todo" || task.status === "in_progress") {
            await deps.wakes.enqueue(tx, { companyId, agentId: id, taskId: task.id, reason: "manual", detail: `clear-error:${updated!.updatedAt.toISOString()}`, requestedBy: null });
          }
        }
        return updated!;
      });
      return present(db, row);
    },

    /** The adapter's own setup checks for this agent's harness and config, as sentences for the agent page's "Test setup" button. */
    async testEnvironment(companyId: string, id: string): Promise<EnvironmentTest> {
      const agent = await load(companyId, id);
      if (!agent.harness) throw new NotFoundError("Agent has no harness", { companyId, agentId: id });
      const adapter = deps.registry.get(agent.harness.kind);
      if (!adapter) throw new NotFoundError(`No adapter for harness "${agent.harness.kind}"`, { companyId, agentId: id, kind: agent.harness.kind });
      return adapter.testEnvironment({ config: agent.harness.config, timeoutMs: 45_000 });
    },

    async wakeup(companyId: string, id: string, input: WakeupCreate, requestedBy: Actor): Promise<WakeupResult> {
      const agent = await load(companyId, id);
      if (input.taskId && !(await findTask(db, companyId, input.taskId))) throw new NotFoundError("Task not found", { taskId: input.taskId });
      let taskId = input.taskId;
      // A wake the queue will refuse infers no task. The refusal then stays at organization scope, as it was before.
      // Inferred, it would write a refusal and a blocker on a task the person did not name.
      if (!taskId && input.reason === "manual" && !deps.wakes.refusalFor(agent, input.reason)) {
        // The agent page's Wake names no task. A run with no task gets no function and no documents.
        // A Watcher once asked for a competitor list that was already written down.
        // The newest open task the agent holds is what a person pressing Wake means. The statuses match `clearError`.
        // `listOpenTasksForAgent` orders by id. An id is a uuid v7, so the last one is the newest.
        // Two tasks made in the same millisecond still order, which a `createdAt` sort would not.
        const open = (await listOpenTasksForAgent(db, companyId, id)).filter((task) => task.status === "todo" || task.status === "in_progress");
        taskId = open.at(-1)?.id ?? null;
      }
      const outcome = await deps.wakes.enqueue(null, {
        companyId,
        agentId: id,
        taskId,
        reason: input.reason,
        detail: input.idempotencyKey ?? newId(),
        requestedBy,
        payload: input.payload,
        forceFreshSession: input.forceFreshSession,
      });
      // A refusal answers the reason the task now carries; the refused receipt is in the wake list, not here.
      if (outcome.kind === "refused") return { wake: null, run: null, refused: outcome.reason };
      if (outcome.kind === "duplicate" || outcome.kind === "ignored") return { wake: null, run: null, refused: null };
      return { wake: outcome.kind === "coalesced" ? outcome.into : outcome.wake, run: null, refused: null };
    },

    async wakes(companyId: string, id: string) {
      await load(companyId, id);
      return deps.wakes.list(companyId, id);
    },

    /**
     * P10c R22: the in-transaction retirement, for a caller that already holds the company and is closing something
     * this agent was hired for. Call it **after** the agent's open tasks have been handed on: `decideAdmission`
     * drops wakes for a retired agent, so a temp retired while it still holds work abandons that work silently.
     */
    retireWithin,

    /** The in-transaction pause, for a caller that holds the company. Call `runs.cancelActiveForAgent` after the commit. */
    pauseWithin,

    /** Spec §5: re-parents direct reports to the retiree's manager (or to nobody) in the same transaction. Idempotent. */
    async retire(companyId: string, id: string): Promise<Agent> {
      const row = await db.transaction(async (tx) => {
        await lockCompany(tx, companyId);
        return retireWithin(tx, companyId, id);
      });
      return present(db, row);
    },

    /** The operator's answer to a hire an agent asked for: it starts working, or it never does. */
    async approve(companyId: string, id: string, actor: Actor): Promise<Agent> {
      return transition(companyId, id, "active", actor);
    },

    async decline(companyId: string, id: string, actor: Actor): Promise<Agent> {
      return transition(companyId, id, "retired", actor);
    },

    /**
     * An agent hires.
     *
     * Task 3.16: agents may hire unless a rule forbids it. With no active rule of act `hire_agent` in the hiring
     * agent's scope, the hire is active at once. With one, the agent waits as `pending_approval`, and the task
     * "Approve hiring <name>" carries the request whose yes starts it. The key is stripped either way, because the
     * requester never sees another agent's credential.
     */
    async hireByAgent(companyId: string, requester: { kind: "agent"; id: string }, input: AgentHireByAgent): Promise<AgentHireRequested> {
      // Task 9.4: a role the plan suggests is read before the transaction. Reading the harness's models holds no lock.
      const seam = deps.catalogRoles?.current ?? null;
      if (input.roleKey && !seam) throw new ValidationError("This server cannot hire by role key.", { field: "roleKey" });
      const fromPlan = input.roleKey && seam ? await seam.prepare(companyId, requester.id, input.roleKey) : null;
      return db.transaction(async (tx) => {
        // PRD 4.11: the hire can name the hypothesis, goal or test of its reason.
        const reason = await reasonColumnsOf(tx, companyId, linkOf(input));
        const rule = deps.hireHolds?.current ? await deps.hireHolds.current.ruleFor(tx, companyId, { agentId: requester.id, taskId: input.taskId }) : null;
        // Part 6: the hire joins the hiring agent's team, so the lead can give the new agent a routine of the team's function.
        const hirer = await repo.findAgent(tx, companyId, requester.id);
        // Part 9, Task 9.3: the plan decides who the work needs. Part C4: a hire waits for the plan only while a rule holds the plan.
        await assertMayHire(tx, companyId, hirer ? { id: hirer.id, teamId: hirer.teamId, businessFunctionId: hirer.businessFunctionId } : null);
        // Functional teams, Task 10: the hire belongs to the function of the plan role, else to the hirer's function.
        const businessFunctionId = fromPlan?.businessFunctionId ?? (hirer ? await functionOfAgent(tx, companyId, hirer) : null);
        // Part 9 pass test, M1: a hire runs where the hiring agent runs, on its model and effort. The hirer's web
        // access goes with it when it has web access. Otherwise the hire's role decides.
        const inherited = !fromPlan && hirer?.harness ? inheritedHarness(hirer.harness) : null;
        // P10c R20: an agent that needs a pair of hands for one project says which project, and the hire is a temp.
        const hired = await hireWithin(
          tx,
          companyId,
          {
            role: fromPlan?.role ?? input.role,
            ...(input.name ? { name: input.name } : fromPlan ? { name: fromPlan.name } : {}),
            ...(fromPlan ? { title: fromPlan.title, harness: fromPlan.harness, solutionRoleKey: fromPlan.roleKey } : {}),
            ...(inherited ? { harness: inherited } : {}),
            // The lead writes the charter for this job. The plan's suggestion, then the role's fixed charter, is the fallback.
            ...(input.charter ? { charter: input.charter } : fromPlan ? { charter: fromPlan.charter } : {}),
            status: "active",
            ...(input.hiredForProjectId ? { hiredForProjectId: input.hiredForProjectId } : {}),
            ...(hirer?.teamId ? { teamId: hirer.teamId } : {}),
            ...(businessFunctionId ? { businessFunctionId } : {}),
          },
          requester,
          { waits: rule !== null },
        );
        if (fromPlan && seam) await seam.applyWithin(tx, companyId, hired.id, fromPlan);
        if (reason !== NO_REASON_LINK) await tx.update(agents).set(reason).where(eq(agents.id, hired.id));
        const { apiKey: _apiKey, ...agent } = hired;
        if (!rule || !deps.hireHolds?.current) {
          log.info("agent hired by an agent", { companyId, agentId: agent.id, requesterId: requester.id });
          return { agent, request: null, message: null };
        }
        const request = await deps.hireHolds.current.openWithin(tx, companyId, { agent, rule, rationale: input.rationale, requesterId: requester.id });
        log.info("an agent's hire waits on a rule", { companyId, agentId: agent.id, requesterId: requester.id, ruleId: rule.ruleId, requestId: request.id });
        // The hiring agent alone knows why it hires. It explains on the request's task before the person decides.
        const held = await findTask(tx, companyId, request.taskId);
        const message = held ? `The hire waits for a person. The rule says: ${rule.text} ${explainHoldInstruction(held, "hire")}` : null;
        return { agent, request, message };
      });
    },

    /** A hire the operator has not answered is nobody's manager and nobody's report: the chart shows the company as it works today. */
    async orgChart(companyId: string): Promise<OrgChart> {
      await requireCompany(companyId);
      const active = (await repo.listAgents(db, companyId)).filter((row) => row.status !== "retired" && row.status !== "pending_approval");
      return { roots: buildOrgChart(active) };
    },

    /** Spec §7: scope from §7a, documents = countDocuments(bankId, [agent:<slug>]). No Hindsight call is made for the scope itself. */
    async memory(companyId: string, id: string): Promise<AgentMemory> {
      const company = await requireCompany(companyId);
      const agent = await repo.findAgent(db, companyId, id);
      if (!agent) throw new NotFoundError("Agent not found", { companyId, agentId: id });
      const chart = (await repo.listAgents(db, companyId)).map((row) => ({
        id: row.id,
        slug: row.slug,
        reportsToAgentId: row.reportsToAgentId,
        status: repo.toApiStatus(row.status),
      }));
      const scope = deriveAgentScope(agent.id, chart);
      // Part A: the agent's memories are in the bank of its team. An agent on no team has no bank, and no memory.
      const teamId = agent.teamId ?? (agent.businessFunctionId ? ((await findFunction(db, companyId, agent.businessFunctionId))?.teamId ?? null) : null);
      const team = teamId ? await findTeam(db, companyId, teamId) : null;
      if (!team) return { bankId: "", scope, documents: 0 };
      const { hindsight, bankId } = await createTeamBanks({ db, banks: deps.banks, log: deps.log }).of(company, team);
      const documents = await hindsight.countDocuments(bankId, [scope.defaultWriteTag]);
      const url = bankUrl(deps.hindsightUiUrl, bankId);
      return { bankId, scope, documents, ...(url ? { hindsightUrl: url } : {}) };
    },
  };
}

export type AgentService = ReturnType<typeof createAgentService>;
