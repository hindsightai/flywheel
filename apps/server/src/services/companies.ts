import { sql } from "drizzle-orm";
import { newId, type Database, type Executor } from "@hindsightai/db";
import type { OrganizationBanks } from "../slots/banks";
import { can, BudgetPolicyUpsert, CompanyCreate, mergePacing, OrganizationPacingChange, deriveTaskKey, MANAGER_MONTHLY_BUDGET_CENTS, type Company, type CompanyPatch, type TenancySlot, type User } from "@hindsightai/shared";
import { isUniqueViolation, retryOnLockConflict } from "../db/errors";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import * as repo from "../repos/companies";
import { findOperator } from "../repos/users";
import type { EnvironmentService } from "./environments";
import { createTeamBanks } from "./team-banks";

export interface CompanyServiceDeps {
  db: Database;
  /** Task 7.1: the MEMORY slot. Every bank id and every Hindsight client for a team comes from here. */
  banks: OrganizationBanks;
  /** Task 7.1: the TENANCY slot. It says which organizations a person sees, and whether the person may create one. */
  tenancy: TenancySlot;
  log: Logger;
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
  /** Every organization gets the built-in skills, in the same transaction that makes it. Every agent reads them. */
  skills: { writeBuiltInWithin(tx: Executor, companyId: string): Promise<void> };
}

/**
 * The organization every install starts with. The Boss renames it; the slug is what the first URLs carry.
 */
export const FIRST_ORGANIZATION_NAME = "My organization";
export const FIRST_ORGANIZATION_SLUG = "my-organization";

export function createCompanyService(deps: CompanyServiceDeps) {
  const { db, banks, log } = deps;
  const teamBanks = createTeamBanks({ db, banks, log });

  async function load(id: string): Promise<repo.CompanyRow> {
    const row = await repo.findCompanyById(db, id);
    if (!row) throw new NotFoundError("Organization not found", { companyId: id });
    return row;
  }

  const slugTaken = (slug: string) => new ConflictError(`Organization slug "${slug}" is already in use`, { field: "slug" });

  async function createWithin(tx: Executor, input: CompanyCreate, id: string) {
    let inserted: repo.CompanyRow;
    try {
      inserted = await repo.insertCompany(tx, {
        id,
        slug: input.slug,
        name: input.name,
        description: input.description,
        settings: input.settings,
        taskKey: input.taskKey ?? deriveTaskKey(input.slug),
        hindsightBankId: null,
      });
    } catch (err) {
      // Lost a race with a concurrent create of the same slug; the pre-check above handles the common case.
      if (isUniqueViolation(err)) throw slugTaken(input.slug);
      throw err;
    }
    await deps.environments.ensureLocal(id, tx);
    await deps.budgets.createWithin(tx, id, BudgetPolicyUpsert.parse({ scopeKind: "company", scopeId: id, windowKind: "month", amountCents: MANAGER_MONTHLY_BUDGET_CENTS, hardStopEnabled: true }));
    await deps.skills.writeBuiltInWithin(tx, id);
    return inserted;
  }

  return {
    async firstWithin(tx: Executor, user: User) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('flywheel.first_organization'))`);
      const rows = await repo.listCompanies(tx);
      const visible = await deps.tenancy.organizations(user, rows);
      const existing = rows.find(row => visible.some(org => org.id === row.id));
      if (existing) {
        const role = await deps.tenancy.role(user, existing);
        if (!role || !can(role, "agents:hire")) throw new ForbiddenError("Your role cannot install a team");
        return {id:existing.id,created:false};
      }
      if (!await deps.tenancy.mayCreate(user)) throw new ForbiddenError("You may not create an organization");
      const input = CompanyCreate.parse({ name: FIRST_ORGANIZATION_NAME, slug: FIRST_ORGANIZATION_SLUG });
      return {id:(await createWithin(tx,input,newId())).id,created:true};
    },
    async list(user: User): Promise<Company[]> {
      const every = await repo.listCompanies(db);
      const visible = new Set((await deps.tenancy.organizations(user, every)).map((organization) => organization.id));
      return every.filter((row) => visible.has(row.id)).map(repo.toCompany);
    },

    /**
     * The organization an install opens on.
     *
     * The Boss installs Flywheel and there is an organization waiting. Nothing made one before, so a fresh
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
      // Part A: the organization keeps no bank. Each team gets its own bank when the team is made.
      const id = newId();
      const row = await db.transaction(async (tx) => {
        return createWithin(tx, input, id);
      });
      log.info("company created", { companyId: row.id, slug: row.slug });
      return repo.toCompany(row);
    },

    async get(id: string): Promise<Company> {
      return repo.toCompany(await load(id));
    },

    async getBySlug(slug: string): Promise<Company> {
      const row = await repo.findCompanyBySlug(db, slug);
      if (!row) throw new NotFoundError("Organization not found", { slug });
      return repo.toCompany(row);
    },

    async patch(id: string, patch: CompanyPatch): Promise<Company> {
      const current = await load(id);
      const changes: repo.CompanyChanges = {};
      if (patch.name !== undefined) changes.name = patch.name;
      if (patch.description !== undefined) changes.description = patch.description;
      if (patch.settings !== undefined) changes.settings = patch.settings;
      // Spec §7: a disposition edit resyncs every team bank. Hindsight first, so a failure changes nothing.
      // The browser cap lives in the same JSON and means nothing to the bank, so a change to it alone stays here.
      const dispositionChanged = changes.settings !== undefined && JSON.stringify(changes.settings.disposition) !== JSON.stringify(current.settings.disposition);
      if (dispositionChanged && changes.settings) await teamBanks.syncDisposition(current, changes.settings.disposition);
      const row = await db.transaction(async (tx) => {
        // The change goes over the stored values. The schema refuses a setting that belongs only to a function.
        // The row lock keeps a second change at the same time from being lost.
        if (patch.pacing !== undefined) changes.pacing = mergePacing(OrganizationPacingChange, (await repo.lockCompany(tx, id))?.pacing, patch.pacing);
        const updated = Object.keys(changes).length > 0 ? await repo.updateCompany(tx, id, changes) : await repo.findCompanyById(tx, id);
        if (!updated) throw new NotFoundError("Organization not found", { companyId: id });
        return updated;
      });
      return repo.toCompany(row);
    },

    async remove(id: string, options: { deleteBank: boolean }): Promise<void> {
      const current = await load(id);
      // Spec §5: the banks go only on explicit confirmation, and before the row, so a Hindsight
      // failure leaves the company intact for a retry. Part A: each team has a bank. A team with no stored
      // bank never had one made for it, so there is nothing to delete.
      const deleted: string[] = [];
      if (options.deleteBank) {
        for (const team of await teamBanks.teamsOf(current)) {
          const bankId = await teamBanks.remove(current, team);
          if (bankId) deleted.push(bankId);
        }
      }
      // ON DELETE CASCADE removes members, agents, and every company-scoped row. A concurrent delete
      // may have won the race since load(); report that as 404 rather than a silent success.
      if (!(await retryOnLockConflict(() => db.transaction(tx => repo.deleteCompany(tx, id))))) throw new NotFoundError("Organization not found", { companyId: id });
      log.info("company deleted", { companyId: id, banksDeleted: deleted.length });
    },

  };
}

export type CompanyService = ReturnType<typeof createCompanyService>;
