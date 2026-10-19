import { newId, type Database, type Executor } from "@hindsight-os/db";
import type { HindsightBanks } from "@hindsight-os/hindsight-client";
import {
  AGENT_ROLE_CHARTERS,
  AGENT_ROLE_NAMES,
  AGENT_ROLE_TITLES,
  deriveAgentScope,
  pickDefaultManager,
  Slug,
  slugify,
  type Actor,
  type Agent,
  type AgentHire,
  type AgentHired,
  type AgentMemory,
  type AgentPatch,
  type OrgChart,
  type OrgChartNode,
} from "@hindsight-os/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { revokeAllAgentApiKeys } from "../repos/agent-api-keys";
import * as repo from "../repos/agents";
import { findCompanyById, lockCompany as lockCompanyRow, type CompanyRow } from "../repos/companies";
import type { AgentKeyService } from "./agent-keys";
import { bankIdFor, bankUrl } from "./companies";

export interface AgentServiceDeps {
  db: Database;
  hindsight: HindsightBanks;
  log: Logger;
  hindsightUiUrl: string | undefined;
  keys: AgentKeyService;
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

/** The name as typed (or the role's name), numbered " 2", " 3", … until its slug is free in the company. Pure; the caller holds the company lock. An unslugifiable name comes back with slug "" for the caller to reject. */
export function uniqueAgentName(base: string, takenSlugs: ReadonlySet<string>): { name: string; slug: string } {
  const trimmed = base.trim();
  let name = trimmed;
  let slug = slugify(name);
  for (let n = 2; slug !== "" && takenSlugs.has(slug); n++) {
    name = `${trimmed} ${n}`;
    slug = slugify(name);
  }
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

  /**
   * Serializes org-chart writes per company: `SELECT ... FOR UPDATE` on the company row makes a
   * concurrent hire/patch/retire wait, so the manager, cycle, and retired checks that follow see
   * committed state rather than racing each other. Doubles as the company existence check.
   */
  async function lockCompany(tx: Executor, companyId: string): Promise<void> {
    if (!(await lockCompanyRow(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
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
   */
  async function hireWithin(tx: Executor, companyId: string, input: AgentHire, actor: Actor): Promise<AgentHired> {
    await lockCompany(tx, companyId);
    const existing = await repo.listAgents(tx, companyId);
    const taken = new Set(existing.map((agent) => agent.slug));
    const base = input.name ?? AGENT_ROLE_NAMES[input.role];
    const identity = input.slug ? { name: base, slug: input.slug } : uniqueAgentName(base, taken);
    if (!Slug.safeParse(identity.slug).success) {
      throw new ValidationError("Request validation failed", {
        fields: [{ path: "name", message: "Provide a name with at least two letters or digits" }],
      });
    }
    if (taken.has(identity.slug)) throw slugTaken(identity.slug);
    const managerId = input.reportsToAgentId === undefined ? pickDefaultManager(input.role, existing) : input.reportsToAgentId;
    if (managerId) await validateManager(tx, companyId, null, managerId);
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
        status: input.status,
        reportsToAgentId: managerId,
        avatarSeed: id,
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw slugTaken(identity.slug);
      throw err;
    }
    // Issued silently and shown once in the 201 (standing rule 2: hire asks for nothing new).
    const apiKey = await deps.keys.issue(tx, companyId, id, "default");
    log.info("agent hired", { companyId, agentId: row.id, slug: row.slug, role: row.role, by: actor });
    return { ...repo.toAgent(row), apiKey };
  }

  return {
    hireWithin,

    async list(companyId: string): Promise<Agent[]> {
      await requireCompany(companyId);
      return (await repo.listAgents(db, companyId)).map(repo.toAgent);
    },

    /** Roadmap P0: the role fills whatever the request leaves out. The 201 carries the standing key's plaintext, this once. */
    async hire(companyId: string, input: AgentHire, actor: Actor): Promise<AgentHired> {
      return db.transaction((tx) => hireWithin(tx, companyId, input, actor));
    },

    async get(companyId: string, id: string): Promise<Agent> {
      return repo.toAgent(await load(companyId, id));
    },

    async patch(companyId: string, id: string, patch: AgentPatch): Promise<Agent> {
      const row = await db.transaction(async (tx) => {
        await lockCompany(tx, companyId);
        const current = await repo.findAgent(tx, companyId, id);
        if (!current) throw new NotFoundError("Agent not found", { companyId, agentId: id });
        if (current.status === "retired") throw new ConflictError("Retired agents cannot be edited", { status: "retired" });
        const changes: repo.AgentChanges = {};
        if (patch.name !== undefined) changes.name = patch.name;
        if (patch.title !== undefined) changes.title = patch.title;
        if (patch.charter !== undefined) changes.charter = patch.charter;
        if (patch.status !== undefined) changes.status = patch.status;
        if (patch.reportsToAgentId !== undefined) {
          if (patch.reportsToAgentId !== null) await validateManager(tx, companyId, id, patch.reportsToAgentId);
          changes.reportsToAgentId = patch.reportsToAgentId;
        }
        const updated = await repo.updateAgent(tx, companyId, id, changes);
        if (!updated) throw new NotFoundError("Agent not found", { companyId, agentId: id });
        return updated;
      });
      return repo.toAgent(row);
    },

    /** Spec §5: re-parents direct reports to the retiree's manager (or to nobody) in the same transaction. Idempotent. */
    async retire(companyId: string, id: string): Promise<Agent> {
      const row = await db.transaction(async (tx) => {
        await lockCompany(tx, companyId);
        const current = await repo.findAgent(tx, companyId, id);
        if (!current) throw new NotFoundError("Agent not found", { companyId, agentId: id });
        if (current.status === "retired") return current;
        const moved = await repo.reparentReports(tx, companyId, id, current.reportsToAgentId);
        const updated = await repo.updateAgent(tx, companyId, id, { status: "retired", reportsToAgentId: null });
        if (!updated) throw new NotFoundError("Agent not found", { companyId, agentId: id });
        await revokeAllAgentApiKeys(tx, companyId, id);
        log.info("agent retired", { companyId, agentId: id, reportsMoved: moved, newManagerId: current.reportsToAgentId });
        return updated;
      });
      return repo.toAgent(row);
    },

    async orgChart(companyId: string): Promise<OrgChart> {
      await requireCompany(companyId);
      const active = (await repo.listAgents(db, companyId)).filter((row) => row.status !== "retired");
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
      const bankId = company.hindsightBankId ?? bankIdFor(company.slug);
      const documents = await deps.hindsight.countDocuments(bankId, [scope.defaultWriteTag]);
      const url = bankUrl(deps.hindsightUiUrl, bankId);
      return { bankId, scope, documents, ...(url ? { hindsightUrl: url } : {}) };
    },
  };
}

export type AgentService = ReturnType<typeof createAgentService>;
