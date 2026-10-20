import { and, asc, eq, type SQL } from "drizzle-orm";
import { companySecretBindings, type Executor } from "@hindsight-os/db";

export type CompanySecretBindingRow = typeof companySecretBindings.$inferSelect;
export type NewCompanySecretBindingRow = typeof companySecretBindings.$inferInsert;

export async function insertBinding(tx: Executor, row: NewCompanySecretBindingRow): Promise<CompanySecretBindingRow> {
  const [inserted] = await tx.insert(companySecretBindings).values(row).returning();
  if (!inserted) throw new Error("insert into company_secret_bindings returned no row");
  return inserted;
}

/** The operator's listing, with every filter optional. Ordered so two runs of the same request read the same. */
export async function listBindings(
  db: Executor,
  companyId: string,
  filter: { targetType?: string | undefined; targetId?: string | undefined; key?: string | undefined } = {},
): Promise<CompanySecretBindingRow[]> {
  const where: SQL[] = [eq(companySecretBindings.companyId, companyId)];
  if (filter.targetType) where.push(eq(companySecretBindings.targetType, filter.targetType));
  if (filter.targetId) where.push(eq(companySecretBindings.targetId, filter.targetId));
  if (filter.key) where.push(eq(companySecretBindings.key, filter.key));
  return db
    .select()
    .from(companySecretBindings)
    .where(and(...where))
    .orderBy(asc(companySecretBindings.configPath));
}

/** Everything bound to one target: what the resolver reads at the moment of a call. */
export async function listBindingsFor(db: Executor, companyId: string, targetType: string, targetId: string): Promise<CompanySecretBindingRow[]> {
  return listBindings(db, companyId, { targetType, targetId });
}

/** Everything that depends on one key: what refuses a delete of the secret behind it. */
export async function listBindingsByKey(db: Executor, companyId: string, key: string): Promise<CompanySecretBindingRow[]> {
  return listBindings(db, companyId, { key });
}

/** The 409 guard: `company_secret_bindings_target_path_uq` would raise, but a named conflict reads better than a constraint. */
export async function findBindingAtPath(db: Executor, companyId: string, targetType: string, targetId: string, configPath: string): Promise<CompanySecretBindingRow | null> {
  const [row] = await db
    .select()
    .from(companySecretBindings)
    .where(
      and(
        eq(companySecretBindings.companyId, companyId),
        eq(companySecretBindings.targetType, targetType),
        eq(companySecretBindings.targetId, targetId),
        eq(companySecretBindings.configPath, configPath),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function findBinding(db: Executor, companyId: string, id: string): Promise<CompanySecretBindingRow | null> {
  const [row] = await db
    .select()
    .from(companySecretBindings)
    .where(and(eq(companySecretBindings.companyId, companyId), eq(companySecretBindings.id, id)))
    .limit(1);
  return row ?? null;
}

/** One binding by id. False when there was nothing to delete, which the route answers 404. */
export async function deleteBinding(tx: Executor, companyId: string, id: string): Promise<boolean> {
  const rows = await tx
    .delete(companySecretBindings)
    .where(and(eq(companySecretBindings.companyId, companyId), eq(companySecretBindings.id, id)))
    .returning({ id: companySecretBindings.id });
  return rows.length > 0;
}

/** Every binding on a target: what a connection delete and a re-bind pass. Deleting none is not an error. */
export async function deleteBindingsFor(tx: Executor, companyId: string, targetType: string, targetId: string): Promise<number> {
  const rows = await tx
    .delete(companySecretBindings)
    .where(and(eq(companySecretBindings.companyId, companyId), eq(companySecretBindings.targetType, targetType), eq(companySecretBindings.targetId, targetId)))
    .returning({ id: companySecretBindings.id });
  return rows.length;
}
