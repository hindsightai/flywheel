import { and, asc, eq, inArray, or } from "drizzle-orm";
import { agents, businessFunctions, newId, skillAmendments, skillFiles, skills, teams, type Executor } from "@hindsight-os/db";
import type { SkillFile } from "@hindsight-os/shared";
import { ValidationError } from "../errors";
import { findCurrentOfKey, findReplacement, findRule } from "../repos/rules";

/**
 * Plan Part D, Task D1: an amendment changes one line of a skill for one organization. The server changes the line
 * when it reads SKILL.md for an agent. The skill's versions stay as they are, so an amendment is not an edit, and a
 * catalog update still installs.
 */
export type AmendmentRow = typeof skillAmendments.$inferSelect;

/** An active amendment whose rule is active, with the current text of the rule. */
export interface LiveAmendment {
  id: string;
  quote: string;
  replacement: string;
  ruleText: string;
  /** The function of the rule. Null: an organization rule. */
  businessFunctionId: string | null;
}

/**
 * The functions each agent works for. An agent of a function works for that function. An agent with no function
 * works for each function of its team, each function it leads, and each function of a team it leads. A team's lead
 * can have no team of its own, as `teamOfAgent` in the memory reads it. The sweep and the reads use this one scope.
 */
export async function functionsOfAgents(exec: Executor, companyId: string, agentIds: readonly string[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  if (agentIds.length === 0) return out;
  const ids = [...new Set(agentIds)];
  const rows = await exec.select({ id: agents.id, teamId: agents.teamId, businessFunctionId: agents.businessFunctionId }).from(agents).where(and(eq(agents.companyId, companyId), inArray(agents.id, ids)));
  const led = await exec.select({ id: teams.id, leadAgentId: teams.leadAgentId }).from(teams).where(and(eq(teams.companyId, companyId), inArray(teams.leadAgentId, ids)));
  const teamIds = [...new Set([...rows.map((row) => row.teamId), ...led.map((team) => team.id)].filter((id): id is string => !!id))];
  const fns = await exec
    .select({ id: businessFunctions.id, teamId: businessFunctions.teamId, leadAgentId: businessFunctions.leadAgentId })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), teamIds.length > 0 ? or(inArray(businessFunctions.teamId, teamIds), inArray(businessFunctions.leadAgentId, ids)) : inArray(businessFunctions.leadAgentId, ids)));
  for (const row of rows) {
    const teamsOf = new Set([row.teamId, ...led.filter((team) => team.leadAgentId === row.id).map((team) => team.id)]);
    const own = row.businessFunctionId ? [row.businessFunctionId] : fns.filter((fn) => teamsOf.has(fn.teamId) || fn.leadAgentId === row.id).map((fn) => fn.id);
    out.set(row.id, new Set(own));
  }
  return out;
}

/** True when an agent that works for these functions reads the amendment: an organization rule, or a rule of one of them. */
export const reaches = (amendment: { businessFunctionId: string | null }, functionIds: ReadonlySet<string>): boolean => amendment.businessFunctionId === null || functionIds.has(amendment.businessFunctionId);

/** True when two scopes share an agent: one is an organization rule, or both name the same function. */
export const scopesOverlap = (a: string | null, b: string | null): boolean => a === null || b === null || a === b;

/**
 * The markers around each note. They are HTML comments, so a rendered SKILL.md shows only the note. An agent reads
 * the raw text, so the note is inside the markers, where the agent sees it.
 */
const OPEN = (id: string) => `<!--hos-amendment:${id}-->`;
const CLOSE = "<!--/hos-amendment-->";
/** The text with each `<!--` and `-->` removed, again and again until none is left. */
function withoutMarkers(text: string): string {
  let out = text;
  for (let next = out.replace(/<!--|-->/g, ""); next !== out; next = out.replace(/<!--|-->/g, "")) out = next;
  return out;
}

/** The note the agent reads after the replacement, inside the markers. A rule text cannot open or close a marker. */
export const amendmentNote = (id: string, ruleText: string): string => `${OPEN(id)} (Amended to follow the person's rule: "${withoutMarkers(ruleText)}".)${CLOSE}`;

/**
 * The body with each exact span removed. A span is a note as `amendmentNote` renders it. Every other text stays as
 * the person or the agent wrote it, also text that looks like a marker.
 */
export function stripNotes(body: string, spans: readonly string[]): string {
  let out = body;
  for (const span of spans) if (span.length > 0) out = out.split(span).join("");
  return out;
}

/**
 * The SKILL.md with the notes of every amendment of the skill removed, whatever its status. An agent can save a body
 * that it read before its amendment became removed, stale or applied, such as on the yes to a held change. The note
 * of an amendment is rendered for each text that the rule's chain has had, so a note from before a rule edit goes too.
 */
export async function stripNotesWithin(exec: Executor, companyId: string, skillId: string, files: readonly SkillFile[]): Promise<SkillFile[]> {
  const rows = await exec.select({ id: skillAmendments.id, ruleKey: skillAmendments.ruleKey }).from(skillAmendments).where(and(eq(skillAmendments.companyId, companyId), eq(skillAmendments.skillId, skillId)));
  if (rows.length === 0) return [...files];
  const texts = new Map<string, string[]>();
  for (const row of rows) if (!texts.has(row.ruleKey)) texts.set(row.ruleKey, await textsOfKey(exec, companyId, row.ruleKey));
  const spans = rows.flatMap((row) => (texts.get(row.ruleKey) ?? []).map((text) => amendmentNote(row.id, text)));
  return files.map((file) => (file.path === "SKILL.md" ? { ...file, body: stripNotes(file.body, spans) } : file));
}

/** Each text the chain of the rule has had, oldest first, with no repeats. */
async function textsOfKey(exec: Executor, companyId: string, key: string): Promise<string[]> {
  const out: string[] = [];
  for (let row = await findRule(exec, companyId, key); row; row = await findReplacement(exec, companyId, row.id)) if (!out.includes(row.text)) out.push(row.text);
  return out;
}

/** A quote or a replacement must not hold a marker or a part of one. */
const MARKER_PARTS = ["<!--", "-->", "hos-amendment"];

/**
 * The one way to make an amendment. It refuses a quote or a replacement that holds a marker or a part of one, so a
 * model's answer cannot add or close a marker. Answers the new id.
 */
export async function createAmendmentWithin(exec: Executor, input: { companyId: string; skillId: string; ruleKey: string; quote: string; replacement: string; businessFunctionId?: string | null }): Promise<string> {
  for (const field of ["quote", "replacement"] as const) {
    if (input[field].trim().length === 0) throw new ValidationError(`The ${field} of an amendment must not be empty.`, { field });
    const part = MARKER_PARTS.find((marker) => input[field].includes(marker));
    if (part) throw new ValidationError(`The ${field} of an amendment must not hold "${part}".`, { field });
  }
  const id = newId();
  await exec.insert(skillAmendments).values({ id, companyId: input.companyId, skillId: input.skillId, ruleKey: input.ruleKey, businessFunctionId: input.businessFunctionId ?? null, quote: input.quote, replacement: input.replacement });
  return id;
}

export const occurrences = (text: string, part: string): number => (part.length === 0 ? 0 : text.split(part).length - 1);

/** The amendments that `withAmendments` puts in the body, with the span of each match, in the order of the body. */
export function keptIn<T extends { quote: string; replacement: string }>(body: string, amendments: readonly T[]): { start: number; end: number; amendment: T }[] {
  const kept: { start: number; end: number; amendment: T }[] = [];
  for (const amendment of amendments) {
    if (occurrences(body, amendment.quote) !== 1 || body.includes(amendment.replacement)) continue;
    const start = body.indexOf(amendment.quote);
    const end = start + amendment.quote.length;
    if (kept.some((match) => start < match.end && match.start < end)) continue;
    kept.push({ start, end, amendment });
  }
  return kept.sort((x, y) => x.start - y.start);
}

/**
 * The body as an agent reads it. Each quote is found in the saved body, before any amendment applies. An amendment
 * counts only when its quote occurs exactly once there, the body does not hold its replacement yet, and its match does
 * not overlap the match of an older amendment. The kept replacements go in, each with its note, in one pass. So a
 * note is never matched.
 */
export function withAmendments(body: string, amendments: readonly Omit<LiveAmendment, "businessFunctionId">[]): string {
  const kept = keptIn(body, amendments);
  let out = "";
  let at = 0;
  for (const { start, end, amendment } of kept) {
    out += body.slice(at, start) + amendment.replacement + amendmentNote(amendment.id, amendment.ruleText);
    at = end;
  }
  return out + body.slice(at);
}

/** The files with the amendments in SKILL.md. The other files stay as they are. */
export function amendFiles(files: SkillFile[], amendments: readonly Omit<LiveAmendment, "businessFunctionId">[]): SkillFile[] {
  if (amendments.length === 0) return files;
  return files.map((file) => (file.path === "SKILL.md" ? { ...file, body: withAmendments(file.body, amendments) } : file));
}

/**
 * The active amendments of each skill, oldest first. The order decides which of two overlapping amendments applies:
 * the older one. A known limit: two functions can amend one quote in different ways. An agent that works for both,
 * such as the lead, then reads only the older amendment. An amendment counts only while the current row of its rule is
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
    out.set(row.skillId, [...(out.get(row.skillId) ?? []), { id: row.id, quote: row.quote, replacement: row.replacement, ruleText: text, businessFunctionId: row.businessFunctionId }]);
  }
  return out;
}

/**
 * What a save does to the amendments of the skill, from the saved SKILL.md with no notes:
 * - an active amendment whose replacement is in the body becomes `applied`;
 * - an active amendment whose quote and replacement are both gone is `gone`: the line changed under the rule;
 * - an applied amendment becomes `active` again when the body holds its quote once and not its replacement, as after
 *   a reset to the catalog body.
 * Every other amendment keeps its status. Nothing is written here. With `only`, an amendment that `only` refuses keeps
 * its status, as for an agent's save, which settles only the amendments that the agent's read applied.
 */
export async function settlePlanOf(exec: Executor, companyId: string, skillId: string, saved: string, only: (row: AmendmentRow) => boolean = () => true): Promise<{ applied: string[]; gone: AmendmentRow[]; back: string[] }> {
  const rows = (await exec.select().from(skillAmendments).where(and(eq(skillAmendments.companyId, companyId), eq(skillAmendments.skillId, skillId), inArray(skillAmendments.status, ["active", "applied"])))).filter(only);
  const active = rows.filter((row) => row.status === "active");
  return {
    applied: active.filter((row) => saved.includes(row.replacement)).map((row) => row.id),
    gone: active.filter((row) => !saved.includes(row.replacement) && occurrences(saved, row.quote) === 0),
    back: rows.filter((row) => row.status === "applied" && occurrences(saved, row.quote) === 1 && !saved.includes(row.replacement)).map((row) => row.id),
  };
}

/** Each amendment named gets the status. */
export async function markWithin(tx: Executor, ids: readonly string[], status: "active" | "applied" | "stale"): Promise<void> {
  if (ids.length > 0) await tx.update(skillAmendments).set({ status }).where(inArray(skillAmendments.id, [...ids]));
}

/** What changed the line that a rule had changed. */
export type StaleCause = { kind: "catalog" } | { kind: "source"; name: string | null } | { kind: "agent"; name: string | null } | { kind: "person" };

/** What the task to check stale amendments says. It names the cause. */
export function staleCheckDescription(input: { slug: string; cause: StaleCause; organizationWide: boolean; lines: { rule: string | null; quote: string; replacement: string }[] }): string {
  const { cause, slug } = input;
  const first =
    cause.kind === "catalog"
      ? `The catalog has a new version of the skill ${slug}.`
      : cause.kind === "source"
        ? `The source ${cause.name ?? "of the skill"} has a new version of the skill ${slug}.`
        : cause.kind === "agent"
          ? `The agent ${cause.name ?? "of the team"} changed the skill ${slug}.`
          : `The person changed the skill ${slug}.`;
  const next = input.organizationWide
    ? "Read the new version of the skill. Check it against each rule below. The skill belongs to the organization, so you cannot change it. Ask the person to change each line that conflicts with a rule."
    : "Read the new version with get_skill. Check it against each rule below. When a line conflicts with a rule, change the skill with write_skill.";
  return [
    `${first} A person rule changed a line of the skill. The new version does not have that line, so the rule no longer changes the skill.`,
    next,
    ...input.lines.map((line) => [`The rule: ${line.rule ?? "The rule is gone."}`, `The old line: ${line.quote}`, `The change the rule made: ${line.replacement}`].join("\n")),
  ].join("\n\n");
}

/**
 * Only an amendment of an organization rule may stay in the file. A save puts the quote back where the replacement of
 * each live function amendment stands, when the read applied it: the previous SKILL.md held the quote once and not the
 * replacement, and the saved SKILL.md holds the replacement once and not the quote. Then an agent of another function
 * reads the line as it was. The amendment stays `active`, and the save does not settle it. A replacement the agent
 * changed is not the exact replacement, so it stays as the agent wrote it, and the settle marks the amendment `stale`.
 */
export async function revertScopedWithin(exec: Executor, companyId: string, skillId: string, previous: string, files: readonly SkillFile[]): Promise<SkillFile[]> {
  const scoped = ((await liveAmendmentsOf(exec, companyId, [skillId])).get(skillId) ?? []).filter((amendment) => amendment.businessFunctionId !== null);
  if (scoped.length === 0) return [...files];
  const applied = keptIn(previous, scoped).map((match) => match.amendment);
  return files.map((file) => {
    if (file.path !== "SKILL.md") return file;
    let body = file.body;
    for (const amendment of applied) {
      if (occurrences(body, amendment.replacement) === 1 && occurrences(body, amendment.quote) === 0) body = body.replace(amendment.replacement, () => amendment.quote);
    }
    return { ...file, body };
  });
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
