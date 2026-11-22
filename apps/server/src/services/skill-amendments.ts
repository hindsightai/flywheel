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
  /** Null in a test of the text alone. */
  id?: string;
  quote: string;
  replacement: string;
  ruleText: string;
}

/** The words after the replacement. They name the rule, so the agent knows why the line is as it is. */
export const amendmentNote = (ruleText: string): string => ` (Amended to follow the person's rule: "${ruleText}".)`;

/** Every amendment note in a text. A saved version never holds one: the server adds the notes when it reads. */
const NOTE = / ?\(Amended to follow the person's rule: "[\s\S]*?"\.\)/g;

/** The text with every amendment note removed. */
export const stripNotes = (body: string): string => body.replace(NOTE, "");

/** The files with every amendment note removed from SKILL.md. */
export const stripNotesFrom = (files: readonly SkillFile[]): SkillFile[] => files.map((file) => (file.path === "SKILL.md" ? { ...file, body: stripNotes(file.body) } : file));

const occurrences = (text: string, part: string): number => (part.length === 0 ? 0 : text.split(part).length - 1);

/**
 * The amendments in order, oldest first. Each one changes the body only when its quote occurs exactly once in the
 * body that the earlier amendments left, and the body does not hold its replacement yet. Answers the new body and
 * the amendments it applied. A skipped amendment keeps its status.
 */
export function applyAmendments(body: string, amendments: readonly LiveAmendment[]): { body: string; applied: LiveAmendment[] } {
  let out = body;
  const applied: LiveAmendment[] = [];
  for (const amendment of amendments) {
    if (occurrences(out, amendment.quote) !== 1 || out.includes(amendment.replacement)) continue;
    out = out.replace(amendment.quote, () => `${amendment.replacement}${amendmentNote(amendment.ruleText)}`);
    applied.push(amendment);
  }
  return { body: out, applied };
}

/** The body as an agent reads it. See `applyAmendments`. */
export const withAmendments = (body: string, amendments: readonly LiveAmendment[]): string => applyAmendments(body, amendments).body;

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
    out.set(row.skillId, [...(out.get(row.skillId) ?? []), { id: row.id, quote: row.quote, replacement: row.replacement, ruleText: text }]);
  }
  return out;
}

/**
 * After an edit by an agent or a person, on the edit's transaction. `before` is the SKILL.md of the version the edit
 * replaced, and `after` is the saved SKILL.md, with no notes.
 *
 * Only an amendment that the read of `before` applied can become `applied`. It does when `after` holds its
 * replacement, or when `after` holds neither its quote nor its replacement: the editor rewrote the line. An amendment
 * that is `applied` becomes `active` again when `after` holds its quote once and not its replacement, as after a
 * reset to the catalog body.
 */
export async function settleEditWithin(tx: Executor, companyId: string, skillId: string, before: string, after: string): Promise<void> {
  const live = (await liveAmendmentsOf(tx, companyId, [skillId])).get(skillId) ?? [];
  const read = applyAmendments(before, live).applied;
  const done = read.filter((a) => after.includes(a.replacement) || occurrences(after, a.quote) === 0).map((a) => a.id!);
  if (done.length > 0) await tx.update(skillAmendments).set({ status: "applied" }).where(inArray(skillAmendments.id, done));
  const applied = await tx.select().from(skillAmendments).where(and(eq(skillAmendments.companyId, companyId), eq(skillAmendments.skillId, skillId), eq(skillAmendments.status, "applied")));
  const back = applied.filter((row) => !done.includes(row.id) && occurrences(after, row.quote) === 1 && !after.includes(row.replacement)).map((row) => row.id);
  if (back.length > 0) await tx.update(skillAmendments).set({ status: "active" }).where(inArray(skillAmendments.id, back));
}

/** The active amendments whose quote an update removed. Nothing changes here. See `markStaleWithin`. */
export async function goneAfterUpdate(exec: Executor, companyId: string, skillId: string, files: readonly SkillFile[]): Promise<AmendmentRow[]> {
  const body = files.find((file) => file.path === "SKILL.md")?.body ?? "";
  const active = await exec.select().from(skillAmendments).where(and(eq(skillAmendments.companyId, companyId), eq(skillAmendments.skillId, skillId), eq(skillAmendments.status, "active")));
  return active.filter((row) => occurrences(body, row.quote) === 0);
}

/** The amendments become `stale`, on the transaction that opens the task to check them. */
export async function markStaleWithin(tx: Executor, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await tx.update(skillAmendments).set({ status: "stale" }).where(inArray(skillAmendments.id, [...ids]));
}

/** What the task to check stale amendments says. The cause is the update of the catalog or of the source. */
export function staleCheckDescription(input: { slug: string; origin: "catalog" | "source" | "authored"; sourceName: string | null; organizationWide: boolean; lines: { rule: string | null; quote: string; replacement: string }[] }): string {
  const from = input.origin === "source" ? `The source ${input.sourceName ?? "of the skill"}` : "The catalog";
  const next = input.organizationWide
    ? "Read the new version of the skill. Check it against each rule below. The skill belongs to the organization, so you cannot change it. Ask the person to change each line that conflicts with a rule."
    : "Read the new version with get_skill. Check it against each rule below. When a line conflicts with a rule, change the skill with write_skill.";
  return [
    `${from} has a new version of the skill ${input.slug}. A person rule changed a line of the skill. The new version does not have that line, so the rule no longer changes the skill.`,
    next,
    ...input.lines.map((line) => [`The rule: ${line.rule ?? "The rule is gone."}`, `The old line: ${line.quote}`, `The change the rule made: ${line.replacement}`].join("\n")),
  ].join("\n\n");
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
 * A person restored the rule: each `removed` amendment of the rule becomes `active` again when its quote occurs once in
 * the current SKILL.md. An amendment whose quote is gone stays `removed`. Answers how many changed.
 */
export async function restoreForRule(exec: Executor, companyId: string, ruleKey: string): Promise<number> {
  const removed = await exec
    .select({ id: skillAmendments.id, quote: skillAmendments.quote, body: skillFiles.body })
    .from(skillAmendments)
    .innerJoin(skills, eq(skills.id, skillAmendments.skillId))
    .innerJoin(skillFiles, and(eq(skillFiles.versionId, skills.currentVersionId), eq(skillFiles.path, "SKILL.md")))
    .where(and(eq(skillAmendments.companyId, companyId), eq(skillAmendments.ruleKey, ruleKey), eq(skillAmendments.status, "removed")));
  const back = removed.filter((row) => occurrences(row.body, row.quote) === 1).map((row) => row.id);
  if (back.length === 0) return 0;
  await exec.update(skillAmendments).set({ status: "active" }).where(inArray(skillAmendments.id, back));
  return back.length;
}
