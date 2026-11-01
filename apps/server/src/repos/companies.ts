import { asc, eq, sql } from "drizzle-orm";
import { companies, companyMembers, type Executor } from "@hindsight-os/db";
import { CompanySettings, type Company, type MemberRole } from "@hindsight-os/shared";

export type CompanyRow = typeof companies.$inferSelect;
export type NewCompanyRow = typeof companies.$inferInsert;

/** The mutable fields; built with conditional assignment so no key is ever explicitly undefined. */
export interface CompanyChanges {
  name?: string;
  description?: string;
  mission?: string;
  settings?: CompanySettings;
}

/**
 * The row's JSON as the current shape. A company made before a settings key existed holds JSON without it, and
 * the column's type says otherwise; parsing on the way out is what makes the defaults true of every row rather
 * than only of rows written after the key was added. Nothing is migrated: the next write stores the filled shape.
 */
export const settingsOf = (row: Pick<CompanyRow, "settings">): CompanySettings => CompanySettings.parse(row.settings);

export function toCompany(row: CompanyRow): Company {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    mission: row.mission,
    settings: settingsOf(row),
    taskKey: row.taskKey,
    nextTaskNumber: row.nextTaskNumber,
    pauseReason: row.pauseReason,
    hindsightBankId: row.hindsightBankId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function findCompanyById(db: Executor, id: string): Promise<CompanyRow | null> {
  const [row] = await db.select().from(companies).where(eq(companies.id, id)).limit(1);
  return row ?? null;
}

export async function findCompanyBySlug(db: Executor, slug: string): Promise<CompanyRow | null> {
  const [row] = await db.select().from(companies).where(eq(companies.slug, slug)).limit(1);
  return row ?? null;
}

export async function listCompaniesForUser(db: Executor, userId: string): Promise<CompanyRow[]> {
  const rows = await db
    .select({ company: companies })
    .from(companyMembers)
    .innerJoin(companies, eq(companies.id, companyMembers.companyId))
    .where(eq(companyMembers.userId, userId))
    .orderBy(asc(companies.name));
  return rows.map((r) => r.company);
}

/** Every company on the instance, by name. The TENANCY slot says which of them a person sees. */
export async function listCompanies(db: Executor): Promise<CompanyRow[]> {
  return db.select().from(companies).orderBy(asc(companies.name));
}

/** Every company on the instance, ids only: what a one-off boot sweep over existing rows iterates. */
export async function listCompanyIds(db: Executor): Promise<string[]> {
  return (await db.select({ id: companies.id }).from(companies).orderBy(asc(companies.id))).map((r) => r.id);
}

export async function insertCompany(db: Executor, row: NewCompanyRow): Promise<CompanyRow> {
  const [inserted] = await db.insert(companies).values(row).returning();
  if (!inserted) throw new Error("insert into companies returned no row");
  return inserted;
}

export async function addMember(db: Executor, companyId: string, userId: string, role: MemberRole): Promise<void> {
  await db.insert(companyMembers).values({ companyId, userId, role });
}

export async function updateCompany(db: Executor, id: string, changes: CompanyChanges): Promise<CompanyRow | null> {
  const [row] = await db
    .update(companies)
    .set({ ...changes, updatedAt: sql`now()` })
    .where(eq(companies.id, id))
    .returning();
  return row ?? null;
}

/** A budget is the only thing that pauses a company; `CompanyChanges` deliberately has no key for it. */
export async function setCompanyPauseReason(db: Executor, id: string, reason: CompanyRow["pauseReason"]): Promise<CompanyRow | null> {
  const [row] = await db.update(companies).set({ pauseReason: reason }).where(eq(companies.id, id)).returning();
  return row ?? null;
}

export async function deleteCompany(db: Executor, id: string): Promise<boolean> {
  const rows = await db.delete(companies).where(eq(companies.id, id)).returning({ id: companies.id });
  return rows.length > 0;
}

/**
 * `SELECT ... FOR UPDATE` on the company row. Serializes per-company writes that must see committed
 * state (org-chart edits, task re-parenting) and guards `next_task_number` for project-less tasks.
 * Null when there is no such company, so callers double it as the existence check.
 */
export async function lockCompany(tx: Executor, id: string): Promise<CompanyRow | null> {
  const [row] = await tx.select().from(companies).where(eq(companies.id, id)).for("update");
  return row ?? null;
}

/** Call under `lockCompany`: the counter is read and written in one transaction (spec §5). */
export async function setCompanyNextTaskNumber(tx: Executor, id: string, next: number): Promise<void> {
  await tx.update(companies).set({ nextTaskNumber: next }).where(eq(companies.id, id));
}
