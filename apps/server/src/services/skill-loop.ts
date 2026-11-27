import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import { agents, companies, lessonInputs, lessonSets, skills, taskComments, taskInteractions, tasks, teams, users, type Database, type Executor } from "@hindsight-os/db";
import { InteractionCreate, LESSON_AUTHORITY_ORDER, type LessonAuthority } from "@hindsight-os/shared";
import type { Logger } from "../log";
import { findCompanyById, settingsOf } from "../repos/companies";
import { skillOfTaskColumn } from "../repos/function-of-task";
import { findInteraction } from "../repos/interactions";
import type { OrganizationBanks } from "../slots/banks";
import type { DecideService } from "./decide";
import { REFLECT_MAX_TOKENS } from "./distill";
import type { InteractionService } from "./interactions";
import { keyOf, type LessonService, type LessonTarget, type NewLesson } from "./lessons";
import type { NoteSource } from "./person-rules";
import { PLAN_TASK_TITLE } from "./setup";
import type { TaskService } from "./tasks";
import { createTeamBanks } from "./team-banks";

/**
 * Spec §7 and plan Part D: the skill loop. It turns the new lesson inputs of one skill, or of one agent, into a new
 * lesson set.
 *
 * 1. Trigger. A target refreshes at 3 unused inputs that came after its last refresh attempt. It also refreshes with
 *    at least 1 unused input when its last attempt is more than a week old. So an input that no lesson uses stays
 *    unused, and a refresh reads it again at most once a week.
 * 2. Synthesis. Hindsight reflect on the team's bank, filtered to the target's tag, writes the full new list.
 * 3. Checks. The code puts back each lesson of a higher authority that the answer dropped or changed. D3 runs on each
 *    lesson that changed or went away. D4 runs on each new lesson.
 * 4. Apply. With every D3 answer "no", the set becomes active. Else it waits for the person on one card.
 * 5. Revert. After 5 work products on a new set, a set that made reviews fail more goes back.
 *
 * Task F3 puts an agent's own lessons in the run prompt. The loop still refreshes only the lessons of a skill. A
 * refresh of an agent's lessons would read the inputs that waited before the update, so it waits for its own task.
 *
 * A refresh calls reflect, can open a card and can wake the lead. So the organization setting `lessonRefresh` turns
 * the loop on. It is off by default.
 */

export const REFRESH_AT_INPUTS = 3;
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** The most inputs one refresh reads. The rest wait for the next refresh. */
export const MAX_INPUTS_PER_REFRESH = 20;
export const MAX_LESSONS = 12;
/** The most refreshes one hourly run of the weekly trigger starts. A switch turned on over a backlog starts no burst. */
export const MAX_REFRESHES_PER_RUN = 2;
export const BASELINE_WORK_PRODUCTS = 10;
export const TRIAL_WORK_PRODUCTS = 5;
export const REVERT_MARGIN = 2;

/** The card's two answers. */
export const USE_NEW = "Use the new lessons";
export const KEEP_OLD = "Keep the old ones";

/** Hindsight 1.2.1 refuses a union of types, so every field has one type, and an empty list means none. */
export const SYNTHESIS_SCHEMA: Record<string, unknown> = {
  type: "object",
  required: ["lessons"],
  properties: {
    lessons: {
      type: "array",
      items: {
        type: "object",
        required: ["text", "sources", "continues"],
        properties: {
          text: { type: "string", description: "one line that says how to do the work well" },
          sources: { type: "array", items: { type: "string" }, description: "the ids of the new inputs this lesson comes from" },
          continues: { type: "array", items: { type: "string" }, description: "the ids of the current lessons this lesson keeps, changes or merges" },
        },
      },
    },
  },
};

export const D3_INSTRUCTIONS =
  "The state gives the lessons that came from a person, and one change to the lessons of the work. Answer yes when the change removes a lesson that came from a person, or says the opposite of one. Answer no when every lesson that came from a person still holds after the change.";

export const D4_LESSON_INSTRUCTIONS =
  "The state gives the lessons in use for this work, and one new lesson. Choose the lesson in use that the new lesson says again, in the same or in other words. Choose none when the new lesson says a thing that no lesson in use says.";

const AUTHORITY_WORDS: Record<LessonAuthority, string> = { evidence: "from the results", person: "from a person", agent: "from a reviewer", self: "from the agent's own run" };
const KIND_WORDS: Record<string, string> = { note: "A person said", finding: "A reviewer found", reflection: "The agent saw", evidence: "The results showed" };
const KIND_COUNT: Record<string, [string, string]> = {
  note: ["note from a person", "notes from a person"],
  finding: ["finding from a reviewer", "findings from a reviewer"],
  reflection: ["note from an agent's own run", "notes from an agent's own run"],
  evidence: ["result", "results"],
};

const rank = (authority: LessonAuthority) => LESSON_AUTHORITY_ORDER.indexOf(authority);
const highest = (list: readonly LessonAuthority[]): LessonAuthority | null => [...list].sort((a, b) => rank(a) - rank(b))[0] ?? null;
const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err));
/** Spec §6.6: the tag of the target on its inputs in the memory bank. */
const tagOf = (target: LessonTarget) => ("skillId" in target ? `skill:${target.skillId}` : `agent:${target.agentId}`);
const targetKey = (companyId: string, target: LessonTarget) => `${companyId}:${"skillId" in target ? `skill:${target.skillId}` : `agent:${target.agentId}`}`;
const inputsOf = (companyId: string, target: LessonTarget) =>
  and(eq(lessonInputs.companyId, companyId), "skillId" in target ? eq(lessonInputs.skillId, target.skillId) : eq(lessonInputs.agentId, target.agentId));
const setsOf = (companyId: string, target: LessonTarget) =>
  and(eq(lessonSets.companyId, companyId), "skillId" in target ? eq(lessonSets.skillId, target.skillId) : eq(lessonSets.agentId, target.agentId));

/** The reason of a set the loop made, in the person's words: what the new lessons were made from. */
export function refreshReason(kinds: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const parts = [...counts].map(([kind, n]) => `${n} ${(KIND_COUNT[kind] ?? ["input", "inputs"])[n === 1 ? 0 : 1]}`);
  const list = parts.length <= 1 ? (parts[0] ?? "no input") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return `Made from ${list}.`;
}

/** Spec §7 step 5: the failures in the trial that make a set go back. */
export function revertsAt(baselineFailures: number, baselineCount: number): number {
  const rate = baselineCount > 0 ? baselineFailures / baselineCount : 0;
  return rate * TRIAL_WORK_PRODUCTS + REVERT_MARGIN;
}

/** One lesson in use, as the synthesis reads it. */
interface Current {
  key: string;
  text: string;
  authority: LessonAuthority;
  sourceInputIds: string[];
  timesRepeated: number;
  timesMissed: number;
  missedInARow: number;
  replacedKeys: string[] | null;
}

/** One unused input, as the synthesis reads it. */
interface Input {
  id: string;
  kind: string;
  authority: LessonAuthority;
  text: string;
  sourceRef: string;
  teamId: string;
}

/** One lesson of the reflect's answer, with its short ids read back to rows. */
interface Drafted {
  text: string;
  sources: string[];
  continues: string[];
}

/** All the context goes in the query, because Hindsight deprecated the `context` field. */
export function synthesisQuery(name: string, current: ReadonlyArray<Pick<Current, "text" | "authority">>, inputs: ReadonlyArray<Pick<Input, "kind" | "text">>): string {
  return [
    `You keep the lessons of one kind of work: ${name}. A lesson is one line that says how to do this work well.`,
    "Read the lessons in use and the new inputs below. Then write the full new list of lessons.",
    "Apply this order of authority, from the highest: the results, a person, a reviewer, the agent's own run.",
    "Merge the inputs and the lessons that serve one intent into one lesson. Keep its tactics in the line.",
    "For each lesson, give in sources the ids of the new inputs it comes from. Give in continues the ids of the lessons in use that it keeps, changes or merges.",
    "Keep a lesson in use as it is when no new input is about it.",
    "Never drop or weaken a lesson of a higher authority because of an input of a lower authority.",
    "Write each lesson so that it applies to the next piece of work too. Do not name one item of work.",
    `Write at most ${MAX_LESSONS} lessons.`,
    "The lessons in use:",
    ...(current.length === 0 ? ["(none)"] : current.map((lesson, i) => `[L${i + 1}] (${AUTHORITY_WORDS[lesson.authority]}) ${lesson.text}`)),
    "The new inputs:",
    ...inputs.map((input, i) => `[I${i + 1}] (${(KIND_WORDS[input.kind] ?? "An input").toLowerCase()}) ${input.text}`),
  ].join("\n");
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/** Reads the structured answer. Throws when it has no list. A lesson with no text is left out. */
export function readSynthesis(structured: unknown): Drafted[] {
  const list = structured && typeof structured === "object" ? (structured as { lessons?: unknown }).lessons : undefined;
  if (!Array.isArray(list)) throw new Error("The synthesis gave no list of lessons.");
  return list.flatMap((item) => {
    const raw = (item ?? {}) as Record<string, unknown>;
    const text = typeof raw.text === "string" ? raw.text.replace(/\s+/g, " ").trim() : "";
    return text ? [{ text, sources: strings(raw.sources), continues: strings(raw.continues) }] : [];
  });
}

/** One lesson of the new set, before it is written. `key` is the key of the lesson in use it continues. */
interface Planned {
  text: string;
  sourceInputIds: string[];
  /** The keys of the lessons in use it continues. One key: a copy or a change. More: a merge. */
  keys: string[];
}

/** What changed between the lessons in use and the new set. D3 reads each change. */
export interface Change {
  before: string[];
  after: string | null;
  /** True when a lesson the change touches came from a person. */
  fromPerson: boolean;
}

/**
 * Spec §7 steps 2 and 3, with no model: the answer read back to the lessons in use and the inputs, and each lesson of
 * a higher authority that the answer dropped or changed put back. "Higher" is higher than every input of the refresh.
 */
export function planSet(current: readonly Current[], inputs: readonly Input[], drafted: readonly Drafted[]): Planned[] {
  const byShortLesson = new Map(current.map((lesson, i) => [`L${i + 1}`, lesson.key]));
  const byShortInput = new Map(inputs.map((input, i) => [`I${i + 1}`, input.id]));
  const top = highest(inputs.map((input) => input.authority));
  const protectedKeys = new Set(current.filter((lesson) => top !== null && rank(lesson.authority) < rank(top)).map((lesson) => lesson.key));
  const claimed = new Set<string>();
  const out: Planned[] = [];
  for (const draft of drafted) {
    const keys = [...new Set(draft.continues.map((id) => byShortLesson.get(id.trim())).filter((key): key is string => key !== undefined))].filter((key) => !claimed.has(key));
    const sources = [...new Set(draft.sources.map((id) => byShortInput.get(id.trim())).filter((id): id is string => id !== undefined))];
    if (keys.length === 0 && sources.length === 0) continue;
    for (const key of keys) claimed.add(key);
    out.push({ text: draft.text, sourceInputIds: sources, keys });
  }
  return guard(current, inputs, out, protectedKeys);
}

/**
 * Spec §5: with no answer from D3, HOS cannot check a change against the person's lessons. So each lesson from a
 * person keeps its words and its place. A change of one becomes a new lesson next to it, with the change's sources,
 * so a note that corrects the lesson is not lost. The other changes go ahead.
 */
export function keepPersonLessons(current: readonly Current[], inputs: readonly Input[], planned: readonly Planned[]): Planned[] {
  const personKeys = new Set(current.filter((lesson) => lesson.authority === "person").map((lesson) => lesson.key));
  const textOf = new Map(current.map((lesson) => [lesson.key, lesson.text]));
  const out: Planned[] = [];
  for (const plan of planned) {
    const touched = plan.keys.filter((key) => personKeys.has(key));
    if (touched.length === 0 || (plan.keys.length === 1 && same(textOf.get(plan.keys[0]!) ?? "", plan.text))) {
      out.push(plan);
      continue;
    }
    for (const key of touched) out.push({ text: textOf.get(key)!, sourceInputIds: [], keys: [key] });
    out.push({ text: plan.text, sourceInputIds: plan.sourceInputIds, keys: plan.keys.filter((key) => !personKeys.has(key)) });
  }
  // A lesson from a person that the plan removed goes back at its old place.
  for (const [i, lesson] of current.entries()) {
    if (!personKeys.has(lesson.key) || out.some((plan) => plan.keys.includes(lesson.key))) continue;
    out.splice(Math.min(i, out.length), 0, { text: lesson.text, sourceInputIds: [], keys: [lesson.key] });
  }
  return guard(current, inputs, out, new Set());
}

/** The guarded lessons back in their words and places, then the cap. An empty guard applies only the cap. */
function guard(current: readonly Current[], inputs: readonly Input[], out: readonly Planned[], protectedKeys: ReadonlySet<string>): Planned[] {
  // A lesson of a higher authority keeps its words. A merge or a change of one gives the lesson back as it was.
  const kept: Planned[] = [];
  for (const plan of out) {
    const guarded = plan.keys.filter((key) => protectedKeys.has(key));
    if (guarded.length === 0 || (plan.keys.length === 1 && same(current.find((lesson) => lesson.key === plan.keys[0])!.text, plan.text))) {
      kept.push(plan);
      continue;
    }
    const rest = plan.keys.filter((key) => !protectedKeys.has(key));
    // With nothing else in it, the change was only to the guarded lessons. Its sources join them, and its words go.
    for (const key of guarded) kept.push({ text: current.find((lesson) => lesson.key === key)!.text, sourceInputIds: rest.length === 0 ? plan.sourceInputIds : [], keys: [key] });
    if (rest.length > 0) kept.push({ text: plan.text, sourceInputIds: plan.sourceInputIds, keys: rest });
  }
  // A dropped lesson of a higher authority goes back at its old place.
  for (const [i, lesson] of current.entries()) {
    if (!protectedKeys.has(lesson.key) || kept.some((plan) => plan.keys.includes(lesson.key))) continue;
    kept.splice(Math.min(i, kept.length), 0, { text: lesson.text, sourceInputIds: [], keys: [lesson.key] });
  }
  // The cap never drops a lesson that keeps a lesson of a person or of the results, or one of a higher authority. Next
  // come the new lessons from a person's note or a result, then the rest, each in the answer's order. A note whose
  // lesson the cap drops stays unused, so a later refresh reads it again.
  const authorityOf = new Map(current.map((lesson) => [lesson.key, lesson.authority]));
  const inputAuthority = new Map(inputs.map((input) => [input.id, input.authority]));
  const high = (authority: LessonAuthority | undefined) => authority === "person" || authority === "evidence";
  const rankOf = (plan: Planned) => (plan.keys.some((key) => protectedKeys.has(key) || high(authorityOf.get(key))) ? 0 : plan.sourceInputIds.some((id) => high(inputAuthority.get(id))) ? 1 : 2);
  const chosen = new Set<Planned>(kept.filter((plan) => rankOf(plan) === 0));
  for (const rank of [1, 2]) for (const plan of kept) if (rankOf(plan) === rank && chosen.size < MAX_LESSONS) chosen.add(plan);
  return kept.filter((plan) => chosen.has(plan));
}

/**
 * The inputs a refresh marks as used: each input that a lesson of the new set comes from, and each input of an agent
 * or a result that no lesson of the answer cites. An input whose lesson the cap dropped stays unused, and so does a
 * note of a person that no lesson cites. No note of a person is lost.
 */
export function usedInputIds(inputs: readonly Input[], drafted: readonly Drafted[], next: ReadonlyArray<Pick<NewLesson, "sourceInputIds">>): string[] {
  const inSet = new Set(next.flatMap((lesson) => lesson.sourceInputIds ?? []));
  const byShort = new Map(inputs.map((input, i) => [`I${i + 1}`, input.id]));
  const cited = new Set(drafted.flatMap((draft) => draft.sources.map((id) => byShort.get(id.trim())).filter((id): id is string => id !== undefined)));
  return inputs.filter((input) => inSet.has(input.id) || (!cited.has(input.id) && input.authority !== "person")).map((input) => input.id);
}

/** The changes of a planned set against the lessons in use: each change, merge and removal. A new lesson is none. */
export function changesOf(current: readonly Current[], planned: readonly Planned[]): Change[] {
  const changes: Change[] = [];
  const textOf = new Map(current.map((lesson) => [lesson.key, lesson.text]));
  const personKeys = new Set(current.filter((lesson) => lesson.authority === "person").map((lesson) => lesson.key));
  for (const plan of planned) {
    if (plan.keys.length === 0) continue;
    if (plan.keys.length === 1 && same(textOf.get(plan.keys[0]!) ?? "", plan.text)) continue;
    changes.push({ before: plan.keys.map((key) => textOf.get(key) ?? ""), after: plan.text, fromPerson: plan.keys.some((key) => personKeys.has(key)) });
  }
  for (const lesson of current) if (!planned.some((plan) => plan.keys.includes(lesson.key))) changes.push({ before: [lesson.text], after: null, fromPerson: personKeys.has(lesson.key) });
  return changes;
}

/** One change as a line of the card, in the lesson's own words. */
export function changeLine(change: Pick<Change, "before" | "after">): string {
  const quoted = change.before.map((text) => `"${cut(text, 400)}"`);
  if (change.after === null) return `- ${quoted.join(" and ")} goes.`;
  const after = `"${cut(change.after, 400)}"`;
  return quoted.length > 1 ? `- ${quoted.join(" and ")} become one lesson: ${after}` : `- ${quoted[0]} now says: ${after}`;
}

/**
 * Spec §7 step 4: the card of one skill. It names each lesson from a person that would change or go, in its own words,
 * then the other changes and the inputs that made them, with two answers.
 */
export function lessonsCard(name: string, changes: ReadonlyArray<Pick<Change, "before" | "after" | "fromPerson">>, fromPerson: readonly string[], inputs: ReadonlyArray<Pick<Input, "kind" | "text">>): InteractionCreate {
  const touched = changes.filter((change) => change.fromPerson);
  const others = changes.filter((change) => !change.fromPerson);
  const n = touched.reduce((total, change) => total + change.before.length, 0);
  const verb = touched.every((change) => change.after === null) ? "remove" : touched.every((change) => change.after !== null) ? "change" : "change or remove";
  const prompt =
    n > 0
      ? `The new lessons for ${name} ${verb} ${n} ${n === 1 ? "lesson" : "lessons"} that came from a person. Choose the lessons to keep for ${name}.`
      : `The new lessons for ${name} may go against a lesson that came from a person. Choose the lessons to keep for ${name}.`;
  const details = [
    ...(n > 0 ? ["Lessons from a person that change or go:", ...touched.map(changeLine)] : ["Lessons from a person in use:", ...fromPerson.map((text) => `- "${cut(text, 400)}"`)]),
    ...(others.length > 0 ? ["", n > 0 ? "Other changes:" : "The changes:", ...others.map(changeLine)] : []),
    "",
    "Where the changes came from:",
    ...inputs.map((input) => `- ${KIND_WORDS[input.kind] ?? "An input"}: ${cut(input.text.replace(/\s+/g, " "), 400)}`),
  ].join("\n");
  return InteractionCreate.parse({
    kind: "confirmation",
    title: cut(`New lessons for ${name}`, 200),
    payload: { prompt: cut(prompt, 4000), details: cut(details, 20000), acceptLabel: USE_NEW, rejectLabel: KEEP_OLD },
  });
}

export interface SkillLoopDeps {
  db: Database;
  log: Logger;
  banks: OrganizationBanks;
  decide: Pick<DecideService, "decide" | "canDecide">;
  lessons: Pick<LessonService, "activeFor" | "propose" | "activate" | "revertSet">;
  interactions: Pick<InteractionService, "askAboutLessonsWithin">;
  tasks: Pick<TaskService, "addCommentInTx">;
}

/** What one refresh did. */
export type RefreshOutcome = "off" | "no_reader" | "busy" | "waiting" | "no_inputs" | "failed" | "active" | "proposed" | "unchanged";

export function createSkillLoop(deps: SkillLoopDeps) {
  const { db, log } = deps;
  const teamBanks = createTeamBanks({ db, banks: deps.banks, log });
  /** Spec §7: one refresh at a time per target, in this process. */
  const running = new Set<string>();

  async function enabled(companyId: string): Promise<boolean> {
    const [row] = await db.select({ settings: companies.settings }).from(companies).where(eq(companies.id, companyId)).limit(1);
    return row ? settingsOf(row).lessonRefresh === true : false;
  }

  async function unusedInputs(exec: Executor, companyId: string, target: LessonTarget): Promise<Input[]> {
    return exec
      .select({ id: lessonInputs.id, kind: lessonInputs.kind, authority: lessonInputs.authority, text: lessonInputs.text, sourceRef: lessonInputs.sourceRef, teamId: lessonInputs.teamId })
      .from(lessonInputs)
      .where(and(inputsOf(companyId, target), isNull(lessonInputs.usedInSetId)))
      .orderBy(asc(lessonInputs.createdAt), asc(lessonInputs.id))
      .limit(MAX_INPUTS_PER_REFRESH);
  }

  /** When the target last had a refresh attempt. Null before the first. */
  async function triedAt(companyId: string, target: LessonTarget): Promise<Date | null> {
    const [row] =
      "skillId" in target
        ? await db.select({ at: skills.lessonsTriedAt }).from(skills).where(and(eq(skills.companyId, companyId), eq(skills.id, target.skillId))).limit(1)
        : await db.select({ at: agents.lessonsTriedAt }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, target.agentId))).limit(1);
    return row?.at ?? null;
  }

  async function markTried(companyId: string, target: LessonTarget, at: Date): Promise<void> {
    if ("skillId" in target) await db.update(skills).set({ lessonsTriedAt: at }).where(and(eq(skills.companyId, companyId), eq(skills.id, target.skillId)));
    else await db.update(agents).set({ lessonsTriedAt: at }).where(and(eq(agents.companyId, companyId), eq(agents.id, target.agentId)));
  }

  /** The proposed set of the target that still waits for the person's answer. */
  async function waitingCard(companyId: string, target: LessonTarget): Promise<boolean> {
    const proposed = await db.select({ id: lessonSets.id }).from(lessonSets).where(and(setsOf(companyId, target), eq(lessonSets.status, "proposed")));
    if (proposed.length === 0) return false;
    const [open] = await db
      .select({ id: taskInteractions.id })
      .from(taskInteractions)
      .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.status, "pending"), inArray(sql<string>`${taskInteractions.payload}->>'lessonSetId'`, proposed.map((row) => row.id))))
      .limit(1);
    return open !== undefined;
  }

  /** The name the person knows the target by: the skill's name, or the agent's. */
  async function nameOf(companyId: string, target: LessonTarget): Promise<string> {
    if ("skillId" in target) {
      const [row] = await db.select({ name: skills.name }).from(skills).where(and(eq(skills.companyId, companyId), eq(skills.id, target.skillId))).limit(1);
      return row?.name ?? "the skill";
    }
    const [row] = await db.select({ name: agents.name }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, target.agentId))).limit(1);
    return row?.name ?? "the agent";
  }

  /**
   * Spec §7 step 5: the review failures of the target's work products. A work product counts once it is sent out or
   * closed. It failed when an agent sent it back at least once. The baseline reads the last 10 before a time. The
   * trial reads the first 5 whose task of the target opened after a time.
   */
  async function tally(companyId: string, target: LessonTarget, window: { before: Date } | { after: Date }): Promise<{ failures: number; count: number }> {
    const taskOfTarget = "skillId" in target ? sql`${skillOfTaskColumn} = ${target.skillId}` : sql`tasks.assignee_kind = 'agent' and tasks.assignee_id = ${target.agentId}`;
    const settled = sql`coalesce(wp.sent_out_at, wp.closed_at)`;
    const rows = await db.execute<{ failed: boolean }>(
      "before" in window
        ? sql`select exists (select 1 from hindsight_os.work_product_activity a where a.work_product_id = wp.id and a.kind = 'sent_back' and a.actor_kind = 'agent') as failed
            from hindsight_os.work_products wp
            where wp.company_id = ${companyId} and ${settled} is not null and ${settled} < ${window.before.toISOString()}::timestamptz
              and exists (select 1 from hindsight_os.tasks where tasks.work_product_id = wp.id and ${taskOfTarget})
            order by ${settled} desc limit ${BASELINE_WORK_PRODUCTS}`
        : sql`select exists (select 1 from hindsight_os.work_product_activity a where a.work_product_id = wp.id and a.kind = 'sent_back' and a.actor_kind = 'agent') as failed
            from hindsight_os.work_products wp
            where wp.company_id = ${companyId} and ${settled} is not null
              and exists (select 1 from hindsight_os.tasks where tasks.work_product_id = wp.id and ${taskOfTarget} and tasks.created_at > ${window.after.toISOString()}::timestamptz)
            order by ${settled} asc limit ${TRIAL_WORK_PRODUCTS}`,
    );
    return { failures: rows.filter((row) => row.failed).length, count: rows.length };
  }

  /** The task an input came from, read from its `source_ref`. Null for an input with no task, such as a result. */
  async function taskOfInput(companyId: string, sourceRef: string): Promise<string | null> {
    const [kind, id] = sourceRef.split(":");
    if (!id || !/^[0-9a-f-]{36}$/.test(id)) return null;
    if (kind === "verdict" || kind === "review" || kind === "brief" || kind === "task") return id;
    if (kind === "comment") {
      const [row] = await db.select({ taskId: taskComments.taskId }).from(taskComments).where(and(eq(taskComments.companyId, companyId), eq(taskComments.id, id))).limit(1);
      return row?.taskId ?? null;
    }
    if (kind === "answer") return (await findInteraction(db, companyId, id))?.taskId ?? null;
    return null;
  }

  /** The task the card goes on: the task of the newest input that has one, else the newest task of the target. */
  async function taskForCard(companyId: string, target: LessonTarget, inputs: readonly Input[]): Promise<string | null> {
    for (const input of [...inputs].reverse()) {
      const id = await taskOfInput(companyId, input.sourceRef);
      if (id) {
        const [row] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, id))).limit(1);
        if (row) return row.id;
      }
    }
    const where = "skillId" in target ? eq(skillOfTaskColumn, target.skillId) : and(eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, target.agentId));
    const [row] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), where)).orderBy(desc(tasks.createdAt), desc(tasks.id)).limit(1);
    return row?.id ?? null;
  }

  /**
   * Spec §5, D3, for each change. `clear` only when every answer is a decided "no". No lesson from a person: no change
   * can remove one. `no_model` when no backend can decide D3 or none answers: then nothing waits on the
   * model, and the caller keeps the person's lessons as they are.
   */
  async function changesClear(companyId: string, setRef: string, current: readonly Current[], changes: readonly Change[]): Promise<"clear" | "flagged" | "no_model"> {
    const fromPerson = current.filter((lesson) => lesson.authority === "person");
    if (changes.length === 0 || fromPerson.length === 0) return "clear";
    if (!deps.decide.canDecide("d3")) return "no_model";
    let clear = true;
    for (const change of changes) {
      const state = [
        "The lessons that came from a person:",
        ...fromPerson.map((lesson) => `- ${lesson.text}`),
        "",
        change.before.length > 1 ? "The change merges these lessons:" : "The change is to this lesson:",
        ...change.before.map((text) => `- ${text}`),
        change.after === null ? "The change removes it." : `After the change, the lesson says: ${change.after}`,
      ].join("\n");
      const d3 = await deps.decide.decide({ companyId, decision: "d3", state, instructions: D3_INSTRUCTIONS, options: ["yes", "no"], subjectRef: setRef });
      if (d3.outcome === "unreachable") return "no_model";
      if (d3.outcome !== "decided" || d3.answer !== "no") clear = false;
    }
    return clear ? "clear" : "flagged";
  }

  /** Spec §5, D4, for each new lesson: a decided repeat of a lesson in use folds into that lesson. */
  async function foldRepeats(companyId: string, setRef: string, current: readonly Current[], planned: Planned[]): Promise<Planned[]> {
    if (current.length === 0) return planned;
    const options = [...current.map((_, i) => `L${i + 1}`), "none"];
    const out: Planned[] = [];
    for (const plan of planned) {
      if (plan.keys.length > 0) {
        out.push(plan);
        continue;
      }
      const state = ["The lessons in use:", ...current.map((lesson, i) => `${options[i]}: ${lesson.text}`), "", `The new lesson: ${plan.text}`].join("\n");
      const d4 = await deps.decide.decide({ companyId, decision: "d4", state, instructions: D4_LESSON_INSTRUCTIONS, options, subjectRef: setRef });
      const hit = d4.outcome === "decided" && d4.answer !== null && d4.answer !== "none" ? current[options.indexOf(d4.answer)] : undefined;
      if (!hit) {
        out.push(plan);
        continue;
      }
      const home = [...out, ...planned].find((other) => other.keys.includes(hit.key));
      if (home) home.sourceInputIds = [...new Set([...home.sourceInputIds, ...plan.sourceInputIds])];
      else out.push({ text: hit.text, sourceInputIds: plan.sourceInputIds, keys: [hit.key] });
    }
    return out;
  }

  /** The planned set as rows. A copy or a change keeps its key and counts. A merge carries the sums. */
  function toNewLessons(current: readonly Current[], planned: readonly Planned[], inputs: readonly Input[]): NewLesson[] {
    const byKey = new Map(current.map((lesson) => [lesson.key, lesson]));
    const authorityOf = new Map(inputs.map((input) => [input.id, input.authority]));
    return planned.map((plan) => {
      const continued = plan.keys.map((key) => byKey.get(key)!).filter(Boolean);
      const authority = highest([...plan.sourceInputIds.map((id) => authorityOf.get(id)!), ...continued.map((lesson) => lesson.authority)]) ?? "self";
      if (continued.length === 1) {
        const [only] = continued;
        return {
          text: plan.text,
          authority,
          sourceInputIds: [...new Set([...only!.sourceInputIds, ...plan.sourceInputIds])],
          timesRepeated: only!.timesRepeated,
          timesMissed: only!.timesMissed,
          missedInARow: only!.missedInARow,
          key: only!.key,
          ...(only!.replacedKeys ? { replacesKeys: only!.replacedKeys } : {}),
        };
      }
      if (continued.length > 1) return { text: plan.text, authority, sourceInputIds: plan.sourceInputIds, replacesKeys: continued.map((lesson) => lesson.key) };
      return { text: plan.text, authority, sourceInputIds: plan.sourceInputIds };
    });
  }

  async function markUsed(exec: Executor, companyId: string, inputIds: readonly string[], setId: string, options: { exceptPerson?: boolean } = {}): Promise<void> {
    if (inputIds.length === 0) return;
    const where = and(eq(lessonInputs.companyId, companyId), inArray(lessonInputs.id, [...inputIds]), ...(options.exceptPerson ? [ne(lessonInputs.authority, "person")] : []));
    await exec.update(lessonInputs).set({ usedInSetId: setId }).where(where);
  }

  /** Spec §7 steps 2 to 4 for one target. It never throws. */
  async function refresh(companyId: string, target: LessonTarget, now: Date = new Date()): Promise<RefreshOutcome> {
    // The inputs of an agent wait. A refresh of them would run over the inputs that waited before the update, so it
    // waits for its own task. The outcome keeps its name for the callers.
    if ("agentId" in target) return "no_reader";
    const key = targetKey(companyId, target);
    if (running.has(key)) return "busy";
    running.add(key);
    try {
      if (!(await enabled(companyId))) return "off";
      if (await waitingCard(companyId, target)) return "waiting";
      const inputs = await unusedInputs(db, companyId, target);
      if (inputs.length === 0) return "no_inputs";
      // Each attempt counts, whatever its result. The triggers count from it, so an input that no lesson uses does not
      // start a refresh each hour.
      await markTried(companyId, target, now);
      const company = await findCompanyById(db, companyId);
      const bank = company ? await teamBanks.ofTeamId(company, inputs.at(-1)!.teamId) : null;
      if (!bank) {
        log.warn("the lessons were not refreshed: the team has no bank", { companyId, target });
        return "failed";
      }
      const name = await nameOf(companyId, target);
      const rows = await deps.lessons.activeFor(companyId, target);
      const current: Current[] = rows.map((row) => ({ key: keyOf(row), text: row.text, authority: row.authority, sourceInputIds: row.sourceInputIds, timesRepeated: row.timesRepeated, timesMissed: row.timesMissed, missedInARow: row.missedInARow, replacedKeys: row.replacedKeys }));
      const tag = tagOf(target);
      let drafted: Drafted[];
      try {
        const result = await bank.hindsight.reflect(bank.bankId, { query: synthesisQuery(name, current, inputs), tagGroups: [{ tags: [tag], match: "any_strict" }], responseSchema: SYNTHESIS_SCHEMA, budget: "low", maxTokens: REFLECT_MAX_TOKENS });
        drafted = readSynthesis(result.structured);
      } catch (err) {
        // The inputs stay unused, so the next refresh reads them again.
        log.warn("the lessons were not refreshed: reflect failed", { companyId, target, error: errorOf(err) });
        return "failed";
      }
      const setRef = `lessons:${tag}`;
      let planned = await foldRepeats(companyId, setRef, current, planSet(current, inputs, drafted));
      let changes = changesOf(current, planned);
      const check = await changesClear(companyId, setRef, current, changes);
      if (check === "no_model") {
        planned = keepPersonLessons(current, inputs, planned);
        changes = changesOf(current, planned);
      }
      const next = toNewLessons(current, planned, inputs);
      const inputIds = inputs.map((input) => input.id);
      const usedIds = usedInputIds(inputs, drafted, next);
      const activeRow = await db.select({ id: lessonSets.id }).from(lessonSets).where(and(setsOf(companyId, target), eq(lessonSets.status, "active"))).limit(1);
      const baseSetId = activeRow[0]?.id ?? null;
      // Nothing new, nothing changed and no new source: the inputs are read, and the set in use stays.
      if (baseSetId && changes.length === 0 && planned.every((plan) => plan.keys.length === 1 && plan.sourceInputIds.length === 0)) {
        await markUsed(db, companyId, usedIds, baseSetId);
        return "unchanged";
      }
      const baseline = await tally(companyId, target, { before: new Date() });
      const reason = refreshReason(inputs.map((input) => input.kind));
      const { setId } = await deps.lessons.propose(companyId, target, next, reason, { baselineFailures: baseline.failures, baselineCount: baseline.count });
      if (check !== "flagged") {
        await deps.lessons.activate(companyId, setId);
        await markUsed(db, companyId, usedIds, setId);
        return "active";
      }
      const taskId = await taskForCard(companyId, target, inputs);
      if (!taskId) {
        log.warn("the new lessons wait with no card: no task to put the card on", { companyId, target, setId });
        return "proposed";
      }
      const card = lessonsCard(name, changes, current.filter((lesson) => lesson.authority === "person").map((lesson) => lesson.text), inputs);
      await db.transaction((tx) => deps.interactions.askAboutLessonsWithin(tx, companyId, taskId, card, { lessonSetId: setId, baseSetId, inputIds, usedInputIds: usedIds }));
      return "proposed";
    } catch (err) {
      log.warn("the lessons were not refreshed", { companyId, target, error: errorOf(err) });
      return "failed";
    } finally {
      running.delete(key);
    }
  }

  /**
   * The person answered the card. "Use the new lessons" makes the set active, unless the lessons in use changed since
   * the card opened. "Keep the old ones" leaves the set proposed. Either way the inputs it read are used. False for
   * an answer to any other request.
   */
  async function settleAnswer(source: NoteSource): Promise<boolean> {
    const [prefix, id] = source.sourceId.split(":");
    if (prefix !== "answer" || !id) return false;
    const row = await findInteraction(db, source.companyId, id);
    const payload = row?.payload as { lessonSetId?: unknown; baseSetId?: unknown; inputIds?: unknown; usedInputIds?: unknown } | undefined;
    if (!row || typeof payload?.lessonSetId !== "string") return false;
    const setId = payload.lessonSetId;
    const inputIds = strings(payload.inputIds);
    const companyId = source.companyId;
    try {
      const [set] = await db.select().from(lessonSets).where(and(eq(lessonSets.companyId, companyId), eq(lessonSets.id, setId))).limit(1);
      if (!set || set.status !== "proposed") return true;
      const target: LessonTarget = set.skillId ? { skillId: set.skillId } : { agentId: set.agentId! };
      const [person] = row.resolvedById ? await db.select({ name: users.displayName }).from(users).where(eq(users.id, row.resolvedById)).limit(1) : [];
      const who = person?.name || "The person";
      if (row.status === "accepted") {
        const [active] = await db.select({ id: lessonSets.id }).from(lessonSets).where(and(setsOf(companyId, target), eq(lessonSets.status, "active"))).limit(1);
        if ((active?.id ?? null) !== (typeof payload.baseSetId === "string" ? payload.baseSetId : null)) {
          // The lessons in use changed before the answer. The inputs stay unused, so the next refresh reads them with the new lessons.
          await db.update(lessonSets).set({ reason: `${set.reason ?? ""} The lessons in use changed before ${who} answered, so this version was not used.`.trim() }).where(eq(lessonSets.id, setId));
          return true;
        }
        await deps.lessons.activate(companyId, setId);
        await markUsed(db, companyId, strings(payload.usedInputIds), setId);
        return true;
      }
      if (row.status === "rejected") {
        await db.transaction(async (tx) => {
          await tx.update(lessonSets).set({ reason: `${set.reason ?? ""} ${who} kept the lessons in use.`.trim() }).where(eq(lessonSets.id, setId));
          // The person kept the lessons in use. The other inputs are read. The person's own notes stay unused, so a
          // later refresh reads them again with new inputs, and no note of the person is lost.
          await markUsed(tx, companyId, inputIds, setId, { exceptPerson: true });
        });
      }
    } catch (err) {
      log.warn("the answer about new lessons was not applied", { companyId, interactionId: id, error: errorOf(err) });
    }
    return true;
  }

  /** Spec §7 step 1: a new input. At 3 unused inputs that came after the last refresh attempt, the target refreshes. */
  async function inputAdded(companyId: string, target: LessonTarget): Promise<RefreshOutcome | "not_yet"> {
    try {
      if (!(await enabled(companyId))) return "off";
      const since = await triedAt(companyId, target);
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(lessonInputs)
        .where(and(inputsOf(companyId, target), isNull(lessonInputs.usedInSetId), ...(since ? [gt(lessonInputs.createdAt, since)] : [])));
      if ((row?.n ?? 0) < REFRESH_AT_INPUTS) return "not_yet";
      return await refresh(companyId, target);
    } catch (err) {
      log.warn("a new lesson input did not start a refresh", { companyId, target, error: errorOf(err) });
      return "failed";
    }
  }

  /**
   * Spec §7 step 1, once a week: each target with at least 1 unused input refreshes when its last refresh attempt and
   * its newest set are more than a week old. A target with neither refreshes when its oldest unused input is more than
   * a week old.
   */
  async function weekly(now: Date): Promise<number> {
    const on = (await db.select({ id: companies.id, settings: companies.settings }).from(companies)).filter((row) => settingsOf(row).lessonRefresh === true).map((row) => row.id);
    const due: { companyId: string; target: LessonTarget; oldest: Date }[] = [];
    for (const companyId of on) {
      // Only a skill refreshes, so the inputs of an agent are not due. See `refresh`.
      const pending = await db
        .select({ skillId: lessonInputs.skillId, oldest: sql<string>`min(${lessonInputs.createdAt})` })
        .from(lessonInputs)
        .where(and(eq(lessonInputs.companyId, companyId), isNull(lessonInputs.usedInSetId), isNotNull(lessonInputs.skillId)))
        .groupBy(lessonInputs.skillId);
      for (const row of pending) {
        const target: LessonTarget = { skillId: row.skillId! };
        const oldest = new Date(row.oldest);
        const [last] = await db.select({ at: lessonSets.createdAt }).from(lessonSets).where(setsOf(companyId, target)).orderBy(desc(lessonSets.createdAt)).limit(1);
        const tried = await triedAt(companyId, target);
        const since = Math.max(last?.at.getTime() ?? 0, tried?.getTime() ?? 0) || oldest.getTime();
        if (now.getTime() - since > WEEK_MS) due.push({ companyId, target, oldest });
      }
    }
    // The oldest inputs go first. The rest wait for the next hourly run.
    due.sort((a, b) => a.oldest.getTime() - b.oldest.getTime());
    let started = 0;
    let refreshed = 0;
    for (const { companyId, target } of due) {
      if (started >= MAX_REFRESHES_PER_RUN) break;
      const outcome = await refresh(companyId, target, now);
      if (outcome === "active" || outcome === "proposed" || outcome === "unchanged" || outcome === "failed") started += 1;
      if (outcome === "active" || outcome === "proposed" || outcome === "unchanged") refreshed += 1;
    }
    return refreshed;
  }

  /** The lead's open plan task in the team. Null when the lead has none open. */
  async function leadPlanTask(companyId: string, teamId: string): Promise<string | null> {
    const [team] = await db.select({ lead: teams.leadAgentId }).from(teams).where(and(eq(teams.companyId, companyId), eq(teams.id, teamId))).limit(1);
    if (!team?.lead) return null;
    const [row] = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, team.lead), eq(tasks.title, PLAN_TASK_TITLE), isNull(tasks.parentTaskId), eq(tasks.createdByKind, "system"), sql`${tasks.status} not in ('done', 'cancelled')`))
      .orderBy(desc(tasks.createdAt))
      .limit(1);
    return row?.id ?? null;
  }

  /**
   * Spec §7 step 5. Each active set the loop made gets 5 work products. With failures at least the baseline rate
   * times 5, plus 2, the set goes back, and the lead reads why on its open plan task. Each set is judged once.
   */
  async function checkReverts(now: Date): Promise<number> {
    const on = (await db.select({ id: companies.id, settings: companies.settings }).from(companies)).filter((row) => settingsOf(row).lessonRefresh === true).map((row) => row.id);
    let reverted = 0;
    for (const companyId of on) {
      const trials = await db
        .select()
        .from(lessonSets)
        .where(and(eq(lessonSets.companyId, companyId), eq(lessonSets.status, "active"), isNotNull(lessonSets.activatedAt), isNotNull(lessonSets.baselineCount), isNull(lessonSets.judgedAt), lte(lessonSets.activatedAt, now)));
      for (const set of trials) {
        try {
          if (await judge(companyId, set, now)) reverted += 1;
        } catch (err) {
          log.warn("a lesson set was not checked for a revert", { companyId, setId: set.id, error: errorOf(err) });
        }
      }
    }
    return reverted;
  }

  /** One set of the trial. True when it went back. */
  async function judge(companyId: string, set: typeof lessonSets.$inferSelect, now: Date): Promise<boolean> {
    const target: LessonTarget = set.skillId ? { skillId: set.skillId } : { agentId: set.agentId! };
    const trial = await tally(companyId, target, { after: set.activatedAt! });
    if (trial.count < TRIAL_WORK_PRODUCTS) return false;
    await db.update(lessonSets).set({ judgedAt: now }).where(eq(lessonSets.id, set.id));
    const limit = revertsAt(set.baselineFailures ?? 0, set.baselineCount ?? 0);
    if (trial.failures < limit) return false;
    const outcome = await deps.lessons.revertSet(companyId, target, set.id);
    if (outcome === "not_active") {
      // Another set came into use after the tally, such as a person's edit. That set stays, and the reason says why.
      await db.update(lessonSets).set({ reason: `${set.reason ?? ""} It did not go back, because a later version was in use.`.trim() }).where(eq(lessonSets.id, set.id));
      log.info("a lesson set that made reviews fail more did not go back: a later set is in use", { companyId, setId: set.id });
      return false;
    }
    // The person's own notes go back to unused, so a later refresh reads them again. No note of the person is lost.
    await db.update(lessonInputs).set({ usedInSetId: null }).where(and(eq(lessonInputs.companyId, companyId), eq(lessonInputs.usedInSetId, set.id), eq(lessonInputs.authority, "person")));
    const [team] = await db.select({ teamId: lessonInputs.teamId }).from(lessonInputs).where(and(eq(lessonInputs.companyId, companyId), inputsOf(companyId, target))).orderBy(desc(lessonInputs.createdAt)).limit(1);
    const taskId = team ? await leadPlanTask(companyId, team.teamId) : null;
    if (!taskId) return true;
    const name = await nameOf(companyId, target);
    const counts = `${trial.failures} of the ${trial.count} newest finished pieces of work failed review. Before them, ${set.baselineFailures ?? 0} of ${set.baselineCount ?? 0} failed.`;
    const body =
      outcome === "earlier"
        ? `The lessons for ${name} went back to the lessons in use before the last change. With the new lessons, ${counts}`
        : `${name} has no lessons in use now. With its first lessons, ${counts}`;
    await db.transaction((tx) => deps.tasks.addCommentInTx(tx, companyId, taskId, { body }, null)).catch((err: unknown) => log.warn("the lead was not told that the lessons went back", { companyId, setId: set.id, error: errorOf(err) }));
    return true;
  }

  return { refresh, inputAdded, weekly, checkReverts, settleAnswer, tally };
}

export type SkillLoop = ReturnType<typeof createSkillLoop>;

/** The seam each writer of a lesson input calls after its write. `app.ts` fills it once the loop is built. */
export interface LessonInputSeam {
  added(companyId: string, target: LessonTarget): void;
}
