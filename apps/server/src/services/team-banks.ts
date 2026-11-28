import { businessFunctions, teams, type Database, type Executor } from "@hindsight-os/db";
import { HindsightError } from "@hindsight-os/hindsight-client";
import { BANK_MEMORY_DEFENSE, BANK_RETAIN_MISSION, PLAN_DOCUMENT, type Disposition, type SlotOrganization } from "@hindsight-os/shared";
import { and, eq, isNotNull } from "drizzle-orm";
import type { Logger } from "../log";
import { findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import { findTeam, listTeams, type TeamRow } from "../repos/teams";
import type { OrganizationBank, OrganizationBanks } from "../slots/banks";
import { findCompanyById, type CompanyRow } from "../repos/companies";
import { PERSON_TOLD_US_MODEL_ID, bankTemplate } from "./bank-template";
import { labelsOfTeam } from "./memory-labels";
import { activeNorthStarOf } from "./north-stars";

export interface TeamBankDeps {
  db: Database;
  banks: OrganizationBanks;
  log: Logger;
}

/** The plan heading whose text is the purpose. An older plan and a catalog draft have it. */
const PURPOSE_HEADING = "What we are trying to achieve";

/** The text under "What we are trying to achieve" in a plan. Empty when the plan has no text there. */
function textUnderPurpose(body: string): string {
  const lines: string[] = [];
  let level: number | null = null;
  for (const line of body.replace(/\r\n?/g, "\n").split("\n")) {
    const match = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (match) {
      const depth = match[1]!.length;
      if (level !== null && depth <= level) break;
      if (level === null && match[2]!.trim().toLowerCase() === PURPOSE_HEADING.toLowerCase()) {
        level = depth;
        continue;
      }
    }
    if (level !== null) lines.push(line);
  }
  return lines.join("\n").trim();
}

/** The first paragraph of the plan that is not a heading. Empty when the plan has no text. */
function firstParagraph(body: string): string {
  const lines: string[] = [];
  for (const line of body.replace(/\r\n?/g, "\n").split("\n")) {
    const blank = line.trim().length === 0;
    const heading = /^ {0,3}#{1,6}(\s|$)/.test(line);
    if (lines.length > 0 && (blank || heading)) break;
    if (!blank && !heading) lines.push(line);
  }
  return lines.join("\n").trim();
}

/**
 * Part F: the purpose of a plan. The plan has no fixed headings, so three sources are read in order: the text under
 * "What we are trying to achieve", then the statement of the active north star, then the first paragraph.
 */
export function purposeOfPlan(body: string, northStar: string | null): string {
  return textUnderPurpose(body) || northStar?.trim() || firstParagraph(body);
}

/**
 * Part A: one Hindsight bank for each team.
 *
 * The bank's reflect mission is the purpose of the team's plans. The disposition is the organization's. The retain
 * mission and the memory defense are the same for every bank. The organization keeps no bank.
 */
export function createTeamBanks(deps: TeamBankDeps) {
  const { db, banks, log } = deps;

  const slotOf = (company: CompanyRow): SlotOrganization => ({ id: company.id, slug: company.slug, hindsightBankId: company.hindsightBankId });

  /** The purpose of each plan of the team's functions, in function order. Empty when no plan has one yet. */
  async function missionOf(executor: Executor, companyId: string, teamId: string): Promise<string> {
    const fns = await executor
      .select({ id: businessFunctions.id, pipelineId: businessFunctions.pipelineId })
      .from(businessFunctions)
      .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, teamId)))
      .orderBy(businessFunctions.createdAt);
    const purposes: string[] = [];
    for (const fn of fns) {
      if (!fn.pipelineId) continue;
      const doc = await findDocumentByOwnerKey(executor, companyId, "pipeline", fn.pipelineId, PLAN_DOCUMENT.key);
      const revision = doc?.currentRevisionId ? await findRevisionById(executor, companyId, doc.currentRevisionId) : null;
      const purpose = revision ? purposeOfPlan(revision.body, (await activeNorthStarOf(executor, companyId, fn.id))?.statement ?? null) : "";
      if (purpose) purposes.push(purpose);
    }
    return purposes.join("\n\n");
  }

  /** Writes the bank's reflect mission and disposition. Hindsight's create is an upsert. */
  async function writeBank(target: OrganizationBank, company: CompanyRow, teamId: string, disposition: Disposition = company.settings.disposition): Promise<void> {
    await target.hindsight.ensureBank({ bankId: target.bankId, reflectMission: await missionOf(db, company.id, teamId), disposition });
  }

  /**
   * Task I1: the bank template goes into the team's bank. The model is left out when the bank holds it, because
   * Hindsight refreshes each model that an import updates. So a held model is never updated, and a new source query
   * does not reach an old bank. Throws on a Hindsight failure.
   */
  async function applyTemplate(target: OrganizationBank): Promise<void> {
    let held = true;
    try {
      await target.hindsight.getMentalModel(target.bankId, PERSON_TOLD_US_MODEL_ID);
    } catch (err) {
      if (!(err instanceof HindsightError && err.status === 404)) throw err;
      held = false;
    }
    await target.hindsight.importTemplate(target.bankId, bankTemplate(held));
  }

  /**
   * Makes the team's bank and stores its id on the team. A second call finds the same id and changes nothing more.
   * Throws on a Hindsight failure, and the team keeps no bank id. A team that the caller has not inserted yet gets
   * its bank here, and the caller stores the id with the insert.
   */
  async function ensure(company: CompanyRow, team: Pick<TeamRow, "id" | "slug" | "hindsightBankId">): Promise<OrganizationBank> {
    const target = await banks.for(slotOf(company), { id: team.id, slug: team.slug, hindsightBankId: team.hindsightBankId });
    await writeBank(target, company, team.id);
    // PRD 4.15.2: the label groups go on the bank when it is made, and again on each resync.
    await target.hindsight.updateBankConfig(target.bankId, { retainMission: BANK_RETAIN_MISSION, memoryDefense: BANK_MEMORY_DEFENSE, entityLabels: await labelsOfTeam(db, company.id, team.id, new Date()) });
    // Task I1: a failed import does not fail the create. It is logged, and the next boot resync applies the template.
    try {
      await applyTemplate(target);
    } catch (err) {
      log.error("the bank template did not reach a team bank", { companyId: company.id, teamId: team.id, bankId: target.bankId, error: err instanceof Error ? err.message : String(err) });
    }
    if (team.hindsightBankId !== target.bankId) {
      const stored = await db.update(teams).set({ hindsightBankId: target.bankId }).where(and(eq(teams.companyId, company.id), eq(teams.id, team.id))).returning({ id: teams.id });
      log.info("team bank created", { companyId: company.id, teamId: team.id, bankId: target.bankId });
      // Plan Part C, Task C3: the new bank gets the directives of the person rules, after this call answers. A team
      // that the caller has not inserted yet has no row here. The caller fires `bankCreated` after its insert.
      if (stored.length > 0) banks.bankCreated?.(company.id, team.id);
    }
    return target;
  }

  /** The team's bank. A team with no bank yet gets one now. Throws on a Hindsight failure. */
  async function of(company: CompanyRow, team: TeamRow): Promise<OrganizationBank> {
    if (team.hindsightBankId === null) return ensure(company, team);
    return banks.for(slotOf(company), { id: team.id, slug: team.slug, hindsightBankId: team.hindsightBankId });
  }

  /** The bank of the team with this id, or null when the organization has no such team. */
  async function ofTeamId(company: CompanyRow, teamId: string): Promise<OrganizationBank | null> {
    const team = await findTeam(db, company.id, teamId);
    return team ? of(company, team) : null;
  }

  /** The bank of a team that has one, or null. It makes no bank. A reader of an empty team needs none. */
  async function existing(company: CompanyRow, teamId: string): Promise<OrganizationBank | null> {
    const team = await findTeam(db, company.id, teamId);
    if (!team?.hindsightBankId) return null;
    return banks.for(slotOf(company), { id: team.id, slug: team.slug, hindsightBankId: team.hindsightBankId });
  }

  /** Every team of the organization that has a bank, with its bank. */
  async function everyBank(company: CompanyRow): Promise<{ team: TeamRow; target: OrganizationBank }[]> {
    const rows = await db.select().from(teams).where(and(eq(teams.companyId, company.id), isNotNull(teams.hindsightBankId)));
    return Promise.all(rows.map(async (team) => ({ team, target: await banks.for(slotOf(company), { id: team.id, slug: team.slug, hindsightBankId: team.hindsightBankId }) })));
  }

  /** A plan changed: the team's bank takes the new purpose. A team with no bank yet gets one now. */
  async function syncMission(company: CompanyRow, teamId: string): Promise<void> {
    const team = await findTeam(db, company.id, teamId);
    if (!team) return;
    if (team.hindsightBankId === null) {
      await ensure(company, team);
      return;
    }
    await writeBank(await of(company, team), company, team.id);
  }

  return {
    ensure,
    of,
    ofTeamId,
    existing,
    everyBank,

    /** Every team of the organization. */
    teamsOf: (company: CompanyRow) => listTeams(db, company.id),

    /**
     * The plan of a pipeline changed: the bank of each team with a function on the pipeline takes the new purpose.
     * A team that fails is logged, and the next team goes on. This never throws.
     */
    async syncMissionOfPlan(companyId: string, pipelineId: string): Promise<void> {
      try {
        const company = await findCompanyById(db, companyId);
        if (!company) return;
        const fns = await db.select({ teamId: businessFunctions.teamId }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.pipelineId, pipelineId)));
        for (const teamId of new Set(fns.map((fn) => fn.teamId))) {
          try {
            await syncMission(company, teamId);
          } catch (err) {
            log.warn("the team bank did not take the plan's purpose", { companyId, teamId, error: err instanceof Error ? err.message : String(err) });
          }
        }
      } catch (err) {
        log.warn("the team banks did not take the plan's purpose", { companyId, pipelineId, error: err instanceof Error ? err.message : String(err) });
      }
    },

    /**
     * Task I1, at boot: each team bank, one after the other, gets the template. A bank that fails is logged, and the
     * next bank goes on. Answers the number of banks that took it. This never throws.
     */
    async syncAllTemplates(): Promise<number> {
      let synced = 0;
      try {
        const rows = await db.select().from(teams).where(isNotNull(teams.hindsightBankId));
        const companies = new Map<string, CompanyRow | null>();
        for (const team of rows) {
          try {
            if (!companies.has(team.companyId)) companies.set(team.companyId, await findCompanyById(db, team.companyId));
            const company = companies.get(team.companyId);
            if (!company) continue;
            const target = await banks.for(slotOf(company), { id: team.id, slug: team.slug, hindsightBankId: team.hindsightBankId });
            await applyTemplate(target);
            synced += 1;
          } catch (err) {
            log.error("the bank template did not reach a team bank", { companyId: team.companyId, teamId: team.id, bankId: team.hindsightBankId, error: err instanceof Error ? err.message : String(err) });
          }
        }
      } catch (err) {
        log.error("the bank templates did not reach Hindsight", { error: err instanceof Error ? err.message : String(err) });
      }
      return synced;
    },

    /** The organization's disposition changed: every team bank takes it. Throws on the first Hindsight failure. */
    async syncDisposition(company: CompanyRow, disposition: Disposition): Promise<void> {
      for (const { team, target } of await everyBank(company)) await writeBank(target, company, team.id, disposition);
    },

    /**
     * PRD 4.15.2: writes the label groups of the team again, from its hypotheses, measures and tests. A team with no
     * bank gets none: the bank takes the groups when it is made. Throws on a Hindsight failure.
     */
    async syncLabels(company: CompanyRow, teamId: string): Promise<void> {
      const target = await existing(company, teamId);
      if (!target) return;
      await target.hindsight.updateBankConfig(target.bankId, { entityLabels: await labelsOfTeam(db, company.id, teamId, new Date()) });
    },

    /** Deletes the team's bank. A bank that Hindsight does not hold is already gone. */
    async remove(company: CompanyRow, team: TeamRow): Promise<string | null> {
      if (team.hindsightBankId === null) return null;
      const target = await banks.for(slotOf(company), { id: team.id, slug: team.slug, hindsightBankId: team.hindsightBankId });
      try {
        await target.hindsight.deleteBank(target.bankId);
      } catch (err) {
        if (!(err instanceof HindsightError && err.status === 404)) throw err;
      }
      return target.bankId;
    },
  };
}
