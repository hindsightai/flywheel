import { and, asc, eq, inArray } from "drizzle-orm";
import { skillAmendments, skillFiles, skills, type Executor } from "@hindsight-os/db";
import type { SkillFile } from "@hindsight-os/shared";
import { findCurrentOfKey } from "../repos/rules";

/**
 * Plan Part D, Task D1: an amendment changes one line of a skill for one organization. The server changes the line
 * when it reads SKILL.md for an agent. The skill's versions stay as they are, so an amendment is not an edit, and a
 * catalog update still installs.
 */
export type AmendmentRow = typeof skillAmendments.$inferSelect;

/** An active amendment whose rule is active, with the current text of the rule. */
export interface LiveAmendment {
  quote: string;
  replacement: string;
  ruleText: string;
}

/** The words after the replacement. They name the rule, so the agent knows why the line is as it is. */
export const amendmentNote = (ruleText: string): string => ` (Amended to follow the person's rule: "${ruleText}".)`;

/** Each quote in the body becomes its replacement plus the note. A quote that is not in the body changes nothing. */
export function withAmendments(body: string, amendments: readonly LiveAmendment[]): string {
  let out = body;
  for (const amendment of amendments) {
    if (amendment.quote.length === 0) continue;
    out = out.split(amendment.quote).join(`${amendment.replacement}${amendmentNote(amendment.ruleText)}`);
  }
  return out;
}

/** The files with the amendments in SKILL.md. The other files stay as they are. */
export function amendFiles(files: SkillFile[], amendments: readonly LiveAmendment[]): SkillFile[] {
  if (amendments.length === 0) return files;
  return files.map((file) => (file.path === "SKILL.md" ? { ...file, body: withAmendments(file.body, amendments) } : file));
}

/**
 * The active amendments of each skill, oldest first. An amendment counts only while the current row of its rule is
 * active. The note names the text of that current row, so an edit of the rule changes the note.
 */
export async function liveAmendmentsOf(exec: Executor, companyId: string, skillIds: readonly string[]): Promise<Map<string, LiveAmendment[]>> {
  const out = new Map<string, LiveAmendment[]>();
  if (skillIds.length === 0) return out;
  const rows = await exec
    .select()
    .from(skillAmendments)
    .where(and(eq(skillAmendments.companyId, companyId), inArray(skillAmendments.skillId, [...new Set(skillIds)]), eq(skillAmendments.status, "active")))
    .orderBy(asc(skillAmendments.createdAt), asc(skillAmendments.id));
  const ruleText = new Map<string, string | null>();
  for (const row of rows) {
    if (!ruleText.has(row.ruleKey)) {
      const current = await findCurrentOfKey(exec, companyId, row.ruleKey);
      ruleText.set(row.ruleKey, current && current.row.status === "active" ? current.row.text : null);
    }
    const text = ruleText.get(row.ruleKey);
    if (!text) continue;
    out.set(row.skillId, [...(out.get(row.skillId) ?? []), { quote: row.quote, replacement: row.replacement, ruleText: text }]);
  }
  return out;
}

/**
 * After a new version of a skill: each active amendment whose quote is not in the new SKILL.md gets `status`. An
 * agent's edit gives `applied`, and a catalog update gives `stale`. Answers the amendments that changed.
 */
export async function settleWithin(tx: Executor, companyId: string, skillId: string, files: readonly SkillFile[], status: "applied" | "stale"): Promise<AmendmentRow[]> {
  const body = files.find((file) => file.path === "SKILL.md")?.body ?? "";
  const active = await tx.select().from(skillAmendments).where(and(eq(skillAmendments.companyId, companyId), eq(skillAmendments.skillId, skillId), eq(skillAmendments.status, "active")));
  const gone = active.filter((row) => !body.includes(row.quote));
  if (gone.length === 0) return [];
  await tx.update(skillAmendments).set({ status }).where(inArray(skillAmendments.id, gone.map((row) => row.id)));
  return gone;
}

/** A person removed the rule: each active amendment of the rule becomes `removed`. Answers how many changed. */
export async function removeForRule(exec: Executor, companyId: string, ruleKey: string): Promise<number> {
  const changed = await exec
    .update(skillAmendments)
    .set({ status: "removed" })
    .where(and(eq(skillAmendments.companyId, companyId), eq(skillAmendments.ruleKey, ruleKey), eq(skillAmendments.status, "active")))
    .returning({ id: skillAmendments.id });
  return changed.length;
}

/**
 * A person restored the rule: each `removed` amendment of the rule becomes `active` again when its quote is still in
 * the current SKILL.md. An amendment whose quote is gone stays `removed`. Answers how many changed.
 */
export async function restoreForRule(exec: Executor, companyId: string, ruleKey: string): Promise<number> {
  const removed = await exec
    .select({ id: skillAmendments.id, quote: skillAmendments.quote, body: skillFiles.body })
    .from(skillAmendments)
    .innerJoin(skills, eq(skills.id, skillAmendments.skillId))
    .innerJoin(skillFiles, and(eq(skillFiles.versionId, skills.currentVersionId), eq(skillFiles.path, "SKILL.md")))
    .where(and(eq(skillAmendments.companyId, companyId), eq(skillAmendments.ruleKey, ruleKey), eq(skillAmendments.status, "removed")));
  const back = removed.filter((row) => row.body.includes(row.quote)).map((row) => row.id);
  if (back.length === 0) return 0;
  await exec.update(skillAmendments).set({ status: "active" }).where(inArray(skillAmendments.id, back));
  return back.length;
}
