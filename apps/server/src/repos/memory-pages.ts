import { and, eq, inArray, isNull } from "drizzle-orm";
import { memoryPages, newId, type Executor } from "@hindsight-os/db";

export type MemoryPageRow = typeof memoryPages.$inferSelect;
export type MemoryPageKind = MemoryPageRow["kind"];

/** The page of a function with this slug, or null. */
export async function findMemoryPage(db: Executor, businessFunctionId: string, slug: string): Promise<MemoryPageRow | null> {
  const [row] = await db.select().from(memoryPages).where(and(eq(memoryPages.businessFunctionId, businessFunctionId), eq(memoryPages.slug, slug))).limit(1);
  return row ?? null;
}

/** Writes the row of a page that Hindsight made. A second row with the same slug changes nothing. */
export async function insertMemoryPage(
  db: Executor,
  row: Pick<MemoryPageRow, "companyId" | "teamId" | "businessFunctionId" | "kind" | "ownerId" | "slug" | "pageId" | "modelId" | "name" | "sourceQuery" | "tags">,
): Promise<void> {
  await db
    .insert(memoryPages)
    .values({ id: newId(), ...row })
    .onConflictDoNothing({ target: [memoryPages.businessFunctionId, memoryPages.slug] });
}

/** Changes the recipe of a page after Hindsight took the change. */
export async function updateMemoryPage(db: Executor, id: string, change: Partial<Pick<MemoryPageRow, "name" | "sourceQuery" | "tags" | "frozenAt">>): Promise<void> {
  await db.update(memoryPages).set({ ...change, updatedAt: new Date() }).where(eq(memoryPages.id, id));
}

/** The pages of a function of these kinds that still refresh. */
export async function refreshingMemoryPages(db: Executor, businessFunctionId: string, kinds: readonly MemoryPageKind[]): Promise<MemoryPageRow[]> {
  return db
    .select()
    .from(memoryPages)
    .where(and(eq(memoryPages.businessFunctionId, businessFunctionId), inArray(memoryPages.kind, [...kinds]), isNull(memoryPages.frozenAt), isNull(memoryPages.retiredAt)));
}
