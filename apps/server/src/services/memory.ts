import { teams, type Database } from "@hindsight-os/db";
import { isNotNull } from "drizzle-orm";
import type { Logger } from "../log";
import { findFunction } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import { teamOfFunctionId } from "../repos/function-of-task";
import { findTeam } from "../repos/teams";
import type { OrganizationBanks } from "../slots/banks";
import { OBSERVATIONS_MISSION } from "./bank-template";
import { createTeamBanks } from "./team-banks";

export interface MemoryServiceDeps {
  db: Database;
  /** Task 7.1: the MEMORY slot gives each team its client and bank. */
  banks: OrganizationBanks;
  log: Logger;
}

/** What the server writes into a team bank after a commit. A Hindsight failure is logged and never fails the caller. */
export function createMemoryService(deps: MemoryServiceDeps) {
  const { db, banks, log } = deps;
  const teamBanks = createTeamBanks({ db, banks, log });
  const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

  return {
    /**
     * Task I1: a function made outside an install gets what `afterPick` gives an install. The team's bank takes the
     * template. The function's scopes get the observation strategy
     * of the template. A Hindsight failure is logged and never fails the create.
     */
    async prepareFunctionBank(companyId: string, functionId: string): Promise<void> {
      try {
        const [company, fn] = await Promise.all([findCompanyById(db, companyId), findFunction(db, companyId, functionId)]);
        const team = company && fn ? await findTeam(db, companyId, fn.teamId) : null;
        if (!company || !fn || !team) return;
        const { hindsight, bankId } = await teamBanks.ensure(company, team);
        await hindsight.setObservationStrategy(bankId, { tags: [`fn:${fn.slug}`], mission: OBSERVATIONS_MISSION });
      } catch (err) {
        log.warn("the bank of a new function did not reach Hindsight", { companyId, functionId, error: errorOf(err) });
      }
    },

    /** Task I1, at boot: every team bank gets the template. This never throws. */
    syncAllTemplates: () => teamBanks.syncAllTemplates(),

    /**
     * PRD 4.15.2: the label groups of the team, written again after a hypothesis, a measure or a test is added or
     * decided. The caller calls it after its commit. A failure is logged and does not fail the caller.
     */
    async syncLabels(companyId: string, teamId: string): Promise<void> {
      try {
        const company = await findCompanyById(db, companyId);
        if (company) await teamBanks.syncLabels(company, teamId);
      } catch (err) {
        log.warn("the label groups did not reach Hindsight", { companyId, teamId, error: errorOf(err) });
      }
    },

    /** `syncLabels` for the team of a function. A function the organization no longer has writes nothing. */
    async syncLabelsOf(companyId: string, businessFunctionId: string): Promise<void> {
      try {
        const [company, teamId] = await Promise.all([findCompanyById(db, companyId), teamOfFunctionId(db, companyId, businessFunctionId)]);
        if (company && teamId) await teamBanks.syncLabels(company, teamId);
      } catch (err) {
        log.warn("the label groups did not reach Hindsight", { companyId, businessFunctionId, error: errorOf(err) });
      }
    },

    /**
     * At server start: every team bank gets its label groups, so a bank made before the labels has them too. A team
     * that fails is logged, and the others go on. Answers how many banks took the groups.
     */
    async syncAllLabels(): Promise<number> {
      const rows = await db.select({ id: teams.id, companyId: teams.companyId }).from(teams).where(isNotNull(teams.hindsightBankId));
      let written = 0;
      for (const row of rows) {
        try {
          const company = await findCompanyById(db, row.companyId);
          if (!company) continue;
          await teamBanks.syncLabels(company, row.id);
          written += 1;
        } catch (err) {
          log.warn("the label groups of a team bank did not reach Hindsight", { companyId: row.companyId, teamId: row.id, error: errorOf(err) });
        }
      }
      return written;
    },
  };
}
export type MemoryService = ReturnType<typeof createMemoryService>;
