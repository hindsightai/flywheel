import { newId, type Database } from "@hindsight-os/db";
import type { HindsightBanks } from "@hindsight-os/hindsight-client";
import { deriveTaskKey, type Company, type CompanyCreate, type CompanyMemory, type CompanyPatch, type User } from "@hindsight-os/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import * as repo from "../repos/companies";
import type { EnvironmentService } from "./environments";

export interface CompanyServiceDeps {
  db: Database;
  hindsight: HindsightBanks;
  log: Logger;
  hindsightUiUrl: string | undefined;
  /**
   * Every company gets somewhere for its agents to run, in the same transaction that makes it. No field, no name
   * to invent, no decision: a company that never opens the Environments page behaves exactly as it does today.
   */
  environments: Pick<EnvironmentService, "ensureLocal">;
  /**
   * Every company gets a Chief of Staff the moment it exists.
   *
   * She is the company's one way in: the home page is her conversation, she sets the objective with the Boss, and
   * she is how he learns anything. A company without her opens on a redirect to the dashboard and can never be
   * given an objective. The wizard used to be the only path that hired her, so a company made any other way — the
   * API, a script, an abandoned wizard — was born broken, and the Boss found three of them.
   *
   * A holder rather than a reference because the onboarding service is built long after this one, and it depends
   * on half the container. Hiring costs nothing: no run happens until the Boss speaks to her.
   */
  onboarding: { current: { apply(companyId: string, input: Record<string, never>, operatorId: string): Promise<unknown> } | null };
}

/** Spec §7: one bank per company, id fixed at creation and stored on the row. */
export const bankIdFor = (slug: string): string => `hos-${slug}`;

/** The "open in Hindsight" link. The control-plane UI's bank path is confirmed in phase 6; this is the assumed shape. */
export function bankUrl(uiUrl: string | undefined, bankId: string): string | undefined {
  return uiUrl ? `${uiUrl.replace(/\/$/, "")}/banks/${encodeURIComponent(bankId)}` : undefined;
}

export function createCompanyService(deps: CompanyServiceDeps) {
  const { db, hindsight, log } = deps;

  async function load(id: string): Promise<repo.CompanyRow> {
    const row = await repo.findCompanyById(db, id);
    if (!row) throw new NotFoundError("Company not found", { companyId: id });
    return row;
  }

  const slugTaken = (slug: string) => new ConflictError(`Company slug "${slug}" is already in use`, { field: "slug" });

  return {
    async list(user: User): Promise<Company[]> {
      return (await repo.listCompaniesForUser(db, user.id)).map(repo.toCompany);
    },

    async create(input: CompanyCreate, user: User): Promise<Company> {
      if (await repo.findCompanyBySlug(db, input.slug)) throw slugTaken(input.slug);
      const bankId = bankIdFor(input.slug);
      // Spec §7 order: ensure the bank, then insert in a transaction. If Hindsight is unreachable the
      // HindsightError becomes 502 and no row exists. If the insert fails after the bank was created,
      // the bank stays and the next attempt with the same slug is idempotent.
      await hindsight.ensureBank({ bankId, reflectMission: input.mission, disposition: input.settings.disposition });
      const row = await db.transaction(async (tx) => {
        const id = newId();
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
        await repo.addMember(tx, id, user.id, "owner");
        await deps.environments.ensureLocal(id, tx);
        return inserted;
      });
      log.info("company created", { companyId: row.id, slug: row.slug, bankId });
      // After the commit, not inside it: hiring her is its own transaction, and a company that exists with no
      // Chief of Staff for a few milliseconds is recoverable, while a half-written company is not.
      const onboarding = deps.onboarding.current;
      if (!onboarding) {
        log.warn("company created with no Chief of Staff: the onboarding service was not wired", { companyId: row.id });
        return repo.toCompany(row);
      }
      await onboarding.apply(row.id, {}, user.id);
      // Re-read: hiring her opens her conversation, which is a task, so the row's next task number moved. The 201
      // must answer with the company as it now is, not as it was a transaction ago.
      const after = await repo.findCompanyById(db, row.id);
      return repo.toCompany(after ?? row);
    },

    async get(id: string): Promise<Company> {
      return repo.toCompany(await load(id));
    },

    async getBySlug(slug: string): Promise<Company> {
      const row = await repo.findCompanyBySlug(db, slug);
      if (!row) throw new NotFoundError("Company not found", { slug });
      return repo.toCompany(row);
    },

    async patch(id: string, patch: CompanyPatch): Promise<Company> {
      const current = await load(id);
      const changes: repo.CompanyChanges = {};
      if (patch.name !== undefined) changes.name = patch.name;
      if (patch.description !== undefined) changes.description = patch.description;
      if (patch.mission !== undefined) changes.mission = patch.mission;
      if (patch.settings !== undefined) changes.settings = patch.settings;
      // Spec §7: a mission or disposition edit resyncs the bank. Hindsight first, so a failure changes nothing.
      // The browser cap lives in the same JSON and means nothing to the bank, so a change to it alone stays here.
      const dispositionChanged = changes.settings !== undefined && JSON.stringify(changes.settings.disposition) !== JSON.stringify(current.settings.disposition);
      if (changes.mission !== undefined || dispositionChanged) {
        await hindsight.ensureBank({
          bankId: current.hindsightBankId ?? bankIdFor(current.slug),
          reflectMission: changes.mission ?? current.mission,
          disposition: (changes.settings ?? current.settings).disposition,
        });
      }
      const row = await repo.updateCompany(db, id, changes);
      if (!row) throw new NotFoundError("Company not found", { companyId: id });
      return repo.toCompany(row);
    },

    async remove(id: string, options: { deleteBank: boolean }): Promise<void> {
      const current = await load(id);
      // Spec §5: the bank goes only on explicit confirmation, and before the row, so a Hindsight
      // failure leaves the company intact for a retry.
      const bankId = options.deleteBank ? current.hindsightBankId : null;
      if (bankId !== null) await hindsight.deleteBank(bankId);
      // ON DELETE CASCADE removes members, agents, and every company-scoped row. A concurrent delete
      // may have won the race since load(); report that as 404 rather than a silent success.
      if (!(await repo.deleteCompany(db, id))) throw new NotFoundError("Company not found", { companyId: id });
      log.info("company deleted", { companyId: id, bankDeleted: bankId !== null });
    },

    async memory(id: string): Promise<CompanyMemory> {
      const current = await load(id);
      const bankId = current.hindsightBankId ?? bankIdFor(current.slug);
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
