import { and, asc, eq } from "drizzle-orm";
import { toolStdioTemplates, type Executor } from "@hindsight-os/db";

export type ToolStdioTemplateRow = typeof toolStdioTemplates.$inferSelect;
export type NewToolStdioTemplateRow = typeof toolStdioTemplates.$inferInsert;

export async function insertTemplate(tx: Executor, row: NewToolStdioTemplateRow): Promise<ToolStdioTemplateRow> {
  const [inserted] = await tx.insert(toolStdioTemplates).values(row).returning();
  if (!inserted) throw new Error("insert into tool_stdio_templates returned no row");
  return inserted;
}

export async function listTemplates(db: Executor, companyId: string): Promise<ToolStdioTemplateRow[]> {
  return db.select().from(toolStdioTemplates).where(eq(toolStdioTemplates.companyId, companyId)).orderBy(asc(toolStdioTemplates.key));
}

export async function findTemplate(db: Executor, companyId: string, id: string): Promise<ToolStdioTemplateRow | null> {
  const [row] = await db
    .select()
    .from(toolStdioTemplates)
    .where(and(eq(toolStdioTemplates.companyId, companyId), eq(toolStdioTemplates.id, id)))
    .limit(1);
  return row ?? null;
}

/** How a connection finds its command: `tool_connections.stdio_template_key` names a key, not an id. */
export async function findTemplateByKey(db: Executor, companyId: string, key: string): Promise<ToolStdioTemplateRow | null> {
  const [row] = await db
    .select()
    .from(toolStdioTemplates)
    .where(and(eq(toolStdioTemplates.companyId, companyId), eq(toolStdioTemplates.key, key)))
    .limit(1);
  return row ?? null;
}

export async function updateTemplate(tx: Executor, companyId: string, id: string, patch: Partial<NewToolStdioTemplateRow>): Promise<ToolStdioTemplateRow | null> {
  const [row] = await tx
    .update(toolStdioTemplates)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(toolStdioTemplates.companyId, companyId), eq(toolStdioTemplates.id, id)))
    .returning();
  return row ?? null;
}

export async function deleteTemplate(tx: Executor, companyId: string, id: string): Promise<boolean> {
  const rows = await tx
    .delete(toolStdioTemplates)
    .where(and(eq(toolStdioTemplates.companyId, companyId), eq(toolStdioTemplates.id, id)))
    .returning({ id: toolStdioTemplates.id });
  return rows.length > 0;
}
