import { newId, type Database, type Executor } from "@hindsightai/db";
import type { GettingStartedService } from "./getting-started";
import { leadFirst, type Team, type TeamCreate, type TeamPatch } from "@hindsightai/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findCompanyById, lockCompany } from "../repos/companies";
import { teamWorkCounts } from "./team-work-counts";
import * as repo from "../repos/teams";
import type { OrganizationBanks } from "../slots/banks";
import type { KeptRoutineHook } from "./kept-routines";
import { createTeamBanks } from "./team-banks";

/**
 * A company's teams: the group of agents a person reads the company by.
 *
 * The file is not `teams.ts` because `services/teams.ts` is the Microsoft Teams chat seam. Two different things
 * carry the same word, and the chat provider had the file first.
 */
export interface TeamServiceDeps {
  db: Database;
  log: Logger;
  /** Part A: each team gets its own Hindsight bank when it is made. With none, a team gets its bank when a note of the person needs it. */
  banks?: OrganizationBanks | undefined;
  /** Part C: a change of the team lead gives the kept routines of each function to the new lead. */
  keptRoutines?: KeptRoutineHook | undefined;
  /** Part 3: a team that gets a lead gives it the getting-started steps that waited for one. */
  gettingStarted?: Pick<GettingStartedService, "teamLeadSetWithin"> | undefined;
  now?: () => Date;
}

export function createTeamService(deps: TeamServiceDeps) {
  const { db, log } = deps;
  const now = deps.now ?? (() => new Date());

  const teamBanks = deps.banks ? createTeamBanks({ db, banks: deps.banks, log }) : null;

  async function requireCompany(companyId: string) {
    const company = await findCompanyById(db, companyId);
    if (!company) throw new NotFoundError("Organization not found", { companyId });
    return company;
  }

  const slugTaken = (slug: string) => new ConflictError(`A team called ${slug} already exists in this organization`, { field: "slug" });
  /** The refusal of a slug another team holds. An old slug is held too, because its links open that team. */
  const slugHeld = (slug: string, holder: { team: repo.TeamRow; before: boolean }) =>
    new ConflictError(
      holder.before ? `The team ${holder.team.name} used the address ${slug} before, and its old links still open it. Pick another.` : `The team ${holder.team.name} uses the address ${slug}. Pick another.`,
      { field: "slug", slug },
    );

  /** The other team of the organization that holds this slug now, or held it before, or null. */
  async function holderOf(tx: Executor, companyId: string, slug: string, teamId: string | null): Promise<{ team: repo.TeamRow; before: boolean } | null> {
    const current = await repo.findTeamBySlug(tx, companyId, slug);
    if (current && current.id !== teamId) return { team: current, before: false };
    const previous = await repo.findTeamByPreviousSlug(tx, companyId, slug);
    return previous && previous.id !== teamId ? { team: previous, before: true } : null;
  }

  /** Every agent named must work in this company, or the id names nothing and the write is refused. */
  async function requireAgents(tx: Executor, companyId: string, agentIds: string[]): Promise<void> {
    const found = await repo.agentsInCompany(tx, companyId, agentIds);
    const missing = agentIds.filter((id) => !found.includes(id));
    if (missing.length > 0) throw new NotFoundError("Agent not found in this organization", { field: "agentIds", agentId: missing[0] });
  }

  async function assemble(companyId: string, rows: repo.TeamRow[]): Promise<Team[]> {
    if (rows.length === 0) return [];
    const members = await repo.membersOfTeams(db, companyId, rows.map((row) => row.id));
    const previous = await repo.previousSlugsOfTeams(db, companyId, rows.map((row) => row.id));
    const keys = await repo.teamTaskKeys(db, companyId, rows.map(row => row.id));
    const names = await repo.agentNames(db, companyId);
    return rows.map((row) => ({
      id: row.id,
      companyId: row.companyId,
      name: row.name,
      slug: row.slug,
      taskKey: keys.get(row.id),
      previousSlugs: previous.get(row.id) ?? [],
      slugSetByHand: row.slugSetByHand,
      leadAgentId: row.leadAgentId,
      leadAgentName: row.leadAgentId ? (names.get(row.leadAgentId) ?? null) : null,
      agentIds: leadFirst(members.get(row.id) ?? [], row.leadAgentId, (id) => id),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async function one(companyId: string, id: string): Promise<Team> {
    const row = await repo.findTeam(db, companyId, id);
    if (!row) throw new NotFoundError("Team not found", { companyId, teamId: id });
    const [team] = await assemble(companyId, [row]);
    if (!team) throw new NotFoundError("Team not found", { companyId, teamId: id });
    return team;
  }

  /** The whole create inside one transaction: the lead check, the membership check, the insert and the members. */
  async function createWithin(tx: Executor, companyId: string, input: TeamCreate, made: { id: string; hindsightBankId: string | null } | null = null): Promise<string> {
    if (input.leadAgentId) await requireAgents(tx, companyId, [input.leadAgentId]);
    if (input.agentIds.length > 0) await requireAgents(tx, companyId, input.agentIds);
    const id = made?.id ?? newId();
    if (await repo.findTeamByPreviousSlug(tx, companyId, input.slug)) throw slugTaken(input.slug);
    try {
      await repo.insertTeam(tx, { id, companyId, name: input.name, slug: input.slug, leadAgentId: input.leadAgentId, hindsightBankId: made?.hindsightBankId ?? null }, input.taskKey);
    } catch (err) {
      if (isUniqueViolation(err)) throw slugTaken(input.slug);
      throw err;
    }
    await repo.setTeamMembers(tx, companyId, id, input.agentIds);
    log.info("team created", { companyId, teamId: id, slug: input.slug });
    return id;
  }

  /**
   * The team's lead and its membership, on the caller's transaction.
   *
   * P2: picking a solution makes the team before it hires anybody, because a function needs a team and a hire
   * needs no team. So the roster is written after the hires, on the same transaction, rather than passed to
   * `createWithin` with ids that do not exist yet.
   */
  async function setRosterWithin(tx: Executor, companyId: string, teamId: string, roster: { leadAgentId: string | null; agentIds: string[] }): Promise<void> {
    const current = await repo.findTeam(tx, companyId, teamId);
    if (!current) throw new NotFoundError("Team not found", { companyId, teamId });
    await requireAgents(tx, companyId, roster.leadAgentId ? [...roster.agentIds, roster.leadAgentId] : roster.agentIds);
    const before = deps.keptRoutines ? await deps.keptRoutines.leadsOfTeamWithin(tx, companyId, teamId) : null;
    await repo.updateTeam(tx, companyId, teamId, { leadAgentId: roster.leadAgentId, updatedAt: now() });
    await repo.setTeamMembers(tx, companyId, teamId, roster.agentIds);
    if (before) await deps.keptRoutines?.syncTeamWithin(tx, companyId, teamId, before);
    if (roster.leadAgentId) await deps.gettingStarted?.teamLeadSetWithin(tx, companyId, teamId);
  }

  /**
   * Functional teams: these agents join the team, on the caller's transaction.
   *
   * The team keeps its lead and every member it has. An install that joins an existing team calls this.
   */
  async function addMembersWithin(tx: Executor, companyId: string, teamId: string, agentIds: string[]): Promise<void> {
    const current = await repo.findTeam(tx, companyId, teamId);
    if (!current) throw new NotFoundError("Team not found", { companyId, teamId });
    await requireAgents(tx, companyId, agentIds);
    await repo.addTeamMembers(tx, companyId, teamId, agentIds);
    await repo.updateTeam(tx, companyId, teamId, { updatedAt: now() });
  }

  return {
    createWithin,
    setRosterWithin,
    addMembersWithin,

    async list(companyId: string): Promise<Team[]> {
      await requireCompany(companyId);
      return assemble(companyId, await repo.listTeams(db, companyId));
    },

    async workCounts(companyId: string) {
      await requireCompany(companyId);
      return teamWorkCounts(db, companyId, now());
    },

    async get(companyId: string, id: string): Promise<Team> {
      await requireCompany(companyId);
      return one(companyId, id);
    },

    /**
     * Part A: the bank first, then the row, as the organization did before. If Hindsight is unreachable, the
     * HindsightError becomes 502 and no team exists. If the insert fails after the bank was made, the bank stays,
     * and the next create with the same slug finds it.
     */
    async create(companyId: string, input: TeamCreate): Promise<Team> {
      const company = await requireCompany(companyId);
      if (await holderOf(db, companyId, input.slug, null)) throw slugTaken(input.slug);
      const teamId = newId();
      const bank = teamBanks ? await teamBanks.ensure(company, { id: teamId, slug: input.slug, hindsightBankId: null }) : null;
      const id = await db.transaction((tx) => createWithin(tx, companyId, input, { id: teamId, hindsightBankId: bank?.bankId ?? null }));
      return one(companyId, id);
    },

    /**
     * Part C5b: the bank of a team that `createWithin` made with no bank. It runs after the transaction commits. A
     * Hindsight failure is logged, and the team gets its bank the next time a reader needs one.
     */
    async ensureBankAfterCreate(companyId: string, teamId: string): Promise<void> {
      if (!teamBanks) return;
      try {
        const company = await requireCompany(companyId);
        const team = await repo.findTeam(db, companyId, teamId);
        if (!team || team.hindsightBankId) return;
        await teamBanks.ensure(company, team);
      } catch (err) {
        log.warn("a new team's bank did not reach Hindsight", { companyId, teamId, error: err instanceof Error ? err.message : String(err) });
      }
    },

    async patch(companyId: string, id: string, patch: TeamPatch): Promise<Team> {
      await requireCompany(companyId);
      await db.transaction(async (tx) => {
        // Completing a lead review takes the same lock before checking the current lead.
        if (patch.leadAgentId !== undefined) await lockCompany(tx, companyId);
        const current = await repo.findTeam(tx, companyId, id);
        if (!current) throw new NotFoundError("Team not found", { companyId, teamId: id });
        const changes: repo.TeamChanges = { updatedAt: now() };
        if (patch.name !== undefined) changes.name = patch.name;
        if (patch.slug !== undefined && patch.slug !== current.slug) {
          // The organization lock, as a pick takes it, so two teams cannot take the same slug at once.
          await lockCompany(tx, companyId);
          const holder = await holderOf(tx, companyId, patch.slug, id);
          if (holder) throw slugHeld(patch.slug, holder);
          await repo.moveTeamSlug(tx, companyId, id, current.slug, patch.slug);
          changes.slug = patch.slug;
        }
        // The boss chose this address, so the lead's plan does not move the team off it.
        if (patch.slug !== undefined) changes.slugSetByHand = true;
        // Part C: the lead of each function before the change, so the kept routines can go to the new lead.
        const before = patch.leadAgentId !== undefined && deps.keptRoutines ? await deps.keptRoutines.leadsOfTeamWithin(tx, companyId, id) : null;
        if (patch.leadAgentId !== undefined) {
          if (patch.leadAgentId) await requireAgents(tx, companyId, [patch.leadAgentId]);
          changes.leadAgentId = patch.leadAgentId;
        }
        try {
          await repo.updateTeam(tx, companyId, id, changes);
        } catch (err) {
          // Two saves of the same slug at once: the unique index refuses the second.
          if (changes.slug && isUniqueViolation(err)) throw slugTaken(changes.slug);
          throw err;
        }
        if (patch.agentIds !== undefined) {
          await requireAgents(tx, companyId, patch.agentIds);
          await repo.setTeamMembers(tx, companyId, id, patch.agentIds);
        }
        if (before) await deps.keptRoutines?.syncTeamWithin(tx, companyId, id, before);
        if (patch.leadAgentId) await deps.gettingStarted?.teamLeadSetWithin(tx, companyId, id);
      });
      return one(companyId, id);
    },
  };
}

export type TeamService = ReturnType<typeof createTeamService>;
