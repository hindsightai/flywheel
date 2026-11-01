import { newId, type Database, type Executor } from "@hindsight-os/db";
import type { OrganizationBanks } from "../slots/banks";
import { BANK_MEMORY_DEFENSE, BANK_RETAIN_MISSION, BudgetPolicyUpsert, CompanyCreate, deriveTaskKey, MANAGER_MONTHLY_BUDGET_CENTS, ORGANIZATION_MISSION_DOCUMENT, ORGANIZATION_MISSION_TEMPLATE, type Company, type CompanyMemory, type CompanyPatch, type DocumentCreate, type TenancySlot, type User } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import * as repo from "../repos/companies";
import { findOperator } from "../repos/users";
import type { EnvironmentService } from "./environments";

export interface CompanyServiceDeps {
  db: Database;
  /** Task 7.1: the MEMORY slot. Every bank id and every Hindsight client for an organization comes from here. */
  banks: OrganizationBanks;
  /** Task 7.1: the TENANCY slot. It says which organizations a person sees, and whether the person may create one. */
  tenancy: TenancySlot;
  log: Logger;
  hindsightUiUrl: string | undefined;
  /**
   * Every company gets somewhere for its agents to run, in the same transaction that makes it. No field, no name
   * to invent, no decision: a company that never opens the Environments page behaves exactly as it does today.
   */
  environments: Pick<EnvironmentService, "ensureLocal">;
  /**
   * Every company gets a month budget with a hard stop, in the same transaction that makes it. A company with no
   * policy spends without a ceiling and nothing tells the Boss until the bill arrives.
   */
  budgets: { createWithin(tx: Executor, companyId: string, input: BudgetPolicyUpsert): Promise<unknown> };
  /** Every organization gets its mission as a document, in the same transaction that makes it. */
  documents: {
    createWithin(tx: Executor, companyId: string, input: DocumentCreate, actor: RequestActor): Promise<unknown>;
    reviseOrganizationMissionWithin(tx: Executor, companyId: string, body: string, summary: string, actor: RequestActor): Promise<boolean>;
    /** Part 5: after the commit, the new revision goes to memory with its reason. */
    rememberOrganizationMissionChange?(companyId: string): Promise<void>;
  };
}

/** The reason on a revision of the organization's mission that the person wrote in the settings. */
export const MISSION_CHANGED_IN_SETTINGS = "The person changed the mission in the organization's settings.";

/** Spec §7: one bank per company, id fixed at creation and stored on the row. Only the default MEMORY slot reads it. */
export const bankIdFor = (slug: string): string => `hos-${slug}`;

/** The "open in Hindsight" link. The control-plane UI's bank path is confirmed in phase 6; this is the assumed shape. */
export function bankUrl(uiUrl: string | undefined, bankId: string): string | undefined {
  return uiUrl ? `${uiUrl.replace(/\/$/, "")}/banks/${encodeURIComponent(bankId)}` : undefined;
}

/**
 * The organization every install starts with. The Boss renames it; the slug is what the first URLs carry.
 */
export const FIRST_ORGANIZATION_NAME = "My organization";
export const FIRST_ORGANIZATION_SLUG = "my-organization";

export function createCompanyService(deps: CompanyServiceDeps) {
  const { db, banks, log } = deps;

  async function load(id: string): Promise<repo.CompanyRow> {
    const row = await repo.findCompanyById(db, id);
    if (!row) throw new NotFoundError("Company not found", { companyId: id });
    return row;
  }

  /**
   * The bank's reflect mission follows the mission column.
   *
   * The document service calls this after a change of the organization's mission document.
   */
  async function syncBankMission(id: string): Promise<void> {
    const current = await load(id);
    const { hindsight, bankId } = await banks.for(current);
    await hindsight.ensureBank({ bankId, reflectMission: current.mission, disposition: current.settings.disposition });
  }

  const slugTaken = (slug: string) => new ConflictError(`Company slug "${slug}" is already in use`, { field: "slug" });

  return {
    async list(user: User): Promise<Company[]> {
      const every = await repo.listCompanies(db);
      const visible = new Set((await deps.tenancy.organizations(user, every)).map((organization) => organization.id));
      return every.filter((row) => visible.has(row.id)).map(repo.toCompany);
    },

    /**
     * The organization an install opens on.
     *
     * The Boss installs Hindsight OS and there is an organization waiting. Nothing made one before, so a fresh
     * install had no screen to open and the product sent the person to a sign-in form.
     *
     * It goes through `create`, so the organization gets everything a real one gets, including the month budget
     * policy. Idempotent: an organization the Boss can see already counts.
     */
    async ensureFirst(): Promise<Company | null> {
      const operator = await findOperator(db);
      if (!operator) return null;
      const every = await repo.listCompanies(db);
      const visible = await deps.tenancy.organizations(operator, every);
      const first = every.find((row) => visible.some((organization) => organization.id === row.id));
      if (first) return repo.toCompany(first);
      const input = CompanyCreate.parse({ name: FIRST_ORGANIZATION_NAME, slug: FIRST_ORGANIZATION_SLUG });
      try {
        return await this.create(input, operator);
      } catch (err) {
        // Two boots at once, or a slug somebody already took by hand. Either way one exists now.
        if (err instanceof ConflictError) return repo.findCompanyBySlug(db, FIRST_ORGANIZATION_SLUG).then((row) => (row ? repo.toCompany(row) : null));
        throw err;
      }
    },

    async create(input: CompanyCreate, user: User): Promise<Company> {
      if (!(await deps.tenancy.mayCreate(user))) throw new ForbiddenError("You may not create an organization", { reason: "tenancy" });
      if (await repo.findCompanyBySlug(db, input.slug)) throw slugTaken(input.slug);
      // The id is made here, so that the MEMORY slot sees the organization it gives a bank to.
      const id = newId();
      const { hindsight, bankId } = await banks.for({ id, slug: input.slug, hindsightBankId: null });
      // Spec §7 order: ensure the bank, then insert in a transaction. If Hindsight is unreachable the
      // HindsightError becomes 502 and no row exists. If the insert fails after the bank was created,
      // the bank stays and the next attempt with the same slug is idempotent.
      await hindsight.ensureBank({ bankId, reflectMission: input.mission, disposition: input.settings.disposition });
      // Part 5, Task 5.4: the organization's bank keeps what a team learns from, and redacts secrets. Same order as above.
      await hindsight.updateBankConfig(bankId, { retainMission: BANK_RETAIN_MISSION, memoryDefense: BANK_MEMORY_DEFENSE });
      const row = await db.transaction(async (tx) => {
        let inserted: repo.CompanyRow;
        try {
          inserted = await repo.insertCompany(tx, {
            id,
            slug: input.slug,
            name: input.name,
            description: input.description,
            mission: input.mission,
            settings: input.settings,
            taskKey: input.taskKey ?? deriveTaskKey(input.slug),
            hindsightBankId: bankId,
          });
        } catch (err) {
          // Lost a race with a concurrent create of the same slug; the pre-check above handles the common case.
          if (isUniqueViolation(err)) throw slugTaken(input.slug);
          throw err;
        }
        await deps.environments.ensureLocal(id, tx);
        await deps.budgets.createWithin(tx, id, BudgetPolicyUpsert.parse({ scopeKind: "company", scopeId: id, windowKind: "month", amountCents: MANAGER_MONTHLY_BUDGET_CENTS, hardStopEnabled: true }));
        // The mission text becomes revision 1. With no text, a short template gives a team lead a place to start.
        const body = input.mission.trim().length > 0 ? input.mission : ORGANIZATION_MISSION_TEMPLATE;
        await deps.documents.createWithin(tx, id, { ownerKind: "company", ownerId: id, key: ORGANIZATION_MISSION_DOCUMENT.key, title: ORGANIZATION_MISSION_DOCUMENT.title, body, summary: "Started with the organization." }, { kind: "user", id: user.id });
        return inserted;
      });
      log.info("company created", { companyId: row.id, slug: row.slug, bankId });
      return repo.toCompany(row);
    },

    async get(id: string): Promise<Company> {
      return repo.toCompany(await load(id));
    },

    async getBySlug(slug: string): Promise<Company> {
      const row = await repo.findCompanyBySlug(db, slug);
      if (!row) throw new NotFoundError("Company not found", { slug });
      return repo.toCompany(row);
    },

    async patch(id: string, patch: CompanyPatch, actor: RequestActor): Promise<Company> {
      const current = await load(id);
      const changes: repo.CompanyChanges = {};
      if (patch.name !== undefined) changes.name = patch.name;
      if (patch.description !== undefined) changes.description = patch.description;
      if (patch.settings !== undefined) changes.settings = patch.settings;
      // Every prompt reads the mission document. So a mission change is a revision by the person, and the column follows it.
      const mission = patch.mission !== undefined && patch.mission !== current.mission ? patch.mission : undefined;
      // Spec §7: a disposition edit resyncs the bank. Hindsight first, so a failure changes nothing.
      // The browser cap lives in the same JSON and means nothing to the bank, so a change to it alone stays here.
      const dispositionChanged = changes.settings !== undefined && JSON.stringify(changes.settings.disposition) !== JSON.stringify(current.settings.disposition);
      if (dispositionChanged) {
        const { hindsight, bankId } = await banks.for(current);
        await hindsight.ensureBank({
          bankId,
          reflectMission: mission ?? current.mission,
          disposition: (changes.settings ?? current.settings).disposition,
        });
      }
      const row = await db.transaction(async (tx) => {
        const written = mission !== undefined && (await deps.documents.reviseOrganizationMissionWithin(tx, id, mission, MISSION_CHANGED_IN_SETTINGS, actor));
        const updated = Object.keys(changes).length > 0 ? await repo.updateCompany(tx, id, changes) : await repo.findCompanyById(tx, id);
        if (!updated) throw new NotFoundError("Company not found", { companyId: id });
        return { updated, written };
      });
      if (row.written) await deps.documents.rememberOrganizationMissionChange?.(id);
      // The bank follows the document after the commit. A Hindsight failure keeps the document. The next change tries again.
      if (row.written && !dispositionChanged) {
        try {
          await syncBankMission(id);
        } catch (err) {
          log.warn("the bank's reflect mission did not follow the organization's mission", { companyId: id, error: err instanceof Error ? err.message : String(err) });
        }
      }
      return repo.toCompany(row.updated);
    },

    syncBankMission,

    async remove(id: string, options: { deleteBank: boolean }): Promise<void> {
      const current = await load(id);
      // Spec §5: the bank goes only on explicit confirmation, and before the row, so a Hindsight
      // failure leaves the company intact for a retry.
      // A row with no stored bank never had one made for it, so there is nothing to delete.
      const bank = options.deleteBank && current.hindsightBankId !== null ? await banks.for(current) : null;
      const bankId = bank?.bankId ?? null;
      if (bank) await bank.hindsight.deleteBank(bank.bankId);
      // ON DELETE CASCADE removes members, agents, and every company-scoped row. A concurrent delete
      // may have won the race since load(); report that as 404 rather than a silent success.
      if (!(await repo.deleteCompany(db, id))) throw new NotFoundError("Company not found", { companyId: id });
      log.info("company deleted", { companyId: id, bankDeleted: bankId !== null });
    },

    async memory(id: string): Promise<CompanyMemory> {
      const current = await load(id);
      const { hindsight, bankId } = await banks.for(current);
      const [stats, mentalModels] = await Promise.all([hindsight.getBankStats(bankId), hindsight.countMentalModels(bankId)]);
      const url = bankUrl(deps.hindsightUiUrl, bankId);
      return {
        bankId,
        memories: stats.totalNodes,
        documents: stats.totalDocuments,
        observations: stats.totalObservations,
        mentalModels,
        lastMemoryWriteAt: stats.lastMemoryWriteAt,
        lastConsolidatedAt: stats.lastConsolidatedAt,
        pendingOperations: stats.pendingOperations,
        failedOperations: stats.failedOperations,
        ...(url ? { hindsightUrl: url } : {}),
      };
    },
  };
}

export type CompanyService = ReturnType<typeof createCompanyService>;
