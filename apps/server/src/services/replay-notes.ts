import { rules, ruleHits, type Database } from "@hindsight-os/db";
import type { ReplayNotesCount, ReplayNotesItem, ReplayNotesResult } from "@hindsight-os/shared";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findCompanyById } from "../repos/companies";
import { findFunction } from "../repos/business-functions";
import type { OrganizationBanks } from "../slots/banks";
import { distill, type DistillAnswer } from "./distill";
import { planOf, type PersonRules, type ReadNote } from "./person-rules";
import { createTeamBanks } from "./team-banks";

/**
 * Plan Part L, Task L4: a person replays the notes of an existing team. Each note of the function with no outcome
 * hit goes through `fromNote`, oldest first: the distiller, `apply`, then the sweep. Each note calls the distiller
 * once. The notes go one after the other, so a later note reads the rules that an earlier note made.
 *
 * A dry run calls no write path. It reads each note, calls the distiller, and computes with `planOf` what `apply`
 * would do. It never calls `fromNote`, `apply` or the sweep. So it writes no hit and no rule, retains nothing in
 * Hindsight, and syncs no directive. A rollback would not undo a Hindsight call, so the dry run uses no transaction.
 */

export interface ReplayNotesDeps {
  db: Database;
  log: Logger;
  banks: OrganizationBanks;
  personRules: Pick<PersonRules, "notesOf" | "readNote" | "hasOutcomeOf" | "fromNote">;
}

/** The key that a dry run gives to the rule that note number `n` would make. The distiller of a later note reads it. */
export const dryRunKey = (n: number) => `dry-run-${n}`;

/** The outcome kinds of a note, strongest first. The item shows the first one the note has. */
const OUTCOME_ORDER = ["replaces", "repeat", "new", "none", "failed"] as const;

export function createReplayNotes(deps: ReplayNotesDeps) {
  const { db, log } = deps;
  const teamBanks = createTeamBanks({ db, banks: deps.banks, log });

  /** The notes of the function with no outcome hit, oldest first. Each one is read, so its function is known. */
  async function pending(companyId: string, functionId: string): Promise<ReadNote[]> {
    if (!(await findFunction(db, companyId, functionId))) throw new NotFoundError("This organization has no business function with that id", { businessFunctionId: functionId });
    const notes: ReadNote[] = [];
    for (const source of await deps.personRules.notesOf(companyId, functionId)) {
      if (await deps.personRules.hasOutcomeOf(source)) continue;
      const note = await deps.personRules.readNote(source);
      if (note && note.businessFunctionId === functionId) notes.push(note);
    }
    return notes;
  }

  /** How many notes a replay of the function sends to the distiller. */
  async function count(companyId: string, functionId: string): Promise<ReplayNotesCount> {
    return { notes: (await pending(companyId, functionId)).length };
  }

  const itemOf = (note: ReadNote, outcome: ReplayNotesItem["outcome"], rule: { text: string; stage: string | null; role: string | null; check: string | null } | null): ReplayNotesItem => ({
    sourceId: note.sourceId,
    at: note.at.toISOString(),
    note: note.sent.note,
    outcome,
    rule: rule?.text ?? null,
    stage: rule?.stage ?? null,
    role: rule?.role ?? null,
    check: rule?.check ?? null,
  });

  /** After `fromNote`: the outcome hit of the note, and the current rule that quotes the note. */
  async function itemAfter(note: ReadNote): Promise<ReplayNotesItem> {
    const hits = await db.select({ kind: ruleHits.kind }).from(ruleHits).where(and(eq(ruleHits.companyId, note.companyId), eq(ruleHits.sourceId, note.sourceId)));
    const kinds = new Set(hits.map((hit) => hit.kind));
    const outcome = OUTCOME_ORDER.find((kind) => kinds.has(kind)) ?? "failed";
    const [row] = await db
      .select()
      .from(rules)
      .where(and(eq(rules.companyId, note.companyId), isNull(rules.retiredAt), eq(rules.status, "active"), sql`${rules.quotes} @> ${JSON.stringify([{ sourceId: note.sourceId }])}::jsonb`))
      .orderBy(asc(rules.createdAt))
      .limit(1);
    const rule = row && outcome !== "none" && outcome !== "failed" ? { text: row.text, stage: row.stageKey, role: row.roleKey, check: row.checkQuestion } : null;
    return itemOf(note, outcome, rule);
  }

  /** The rules a dry run would have made so far, and the keys it would have dropped. */
  interface Planned {
    made: Array<{ key: string; text: string }>;
    dropped: Set<string>;
  }

  /**
   * One note of a dry run. The distiller reads the rules of the team as the earlier notes of the run would leave
   * them. Then `planOf` checks the answer as `apply` does. Nothing is written.
   */
  async function dryOne(note: ReadNote, planned: Planned, n: number): Promise<ReplayNotesItem> {
    const company = await findCompanyById(db, note.companyId);
    // `existing` never creates a bank. A team with no bank fails the note.
    const bank = company ? await teamBanks.existing(company, note.teamId) : null;
    if (!bank) return itemOf(note, "failed", null);
    const active = [...note.sent.active, ...planned.made].filter((rule) => !planned.dropped.has(rule.key));
    const sent = { ...note.sent, active };
    let answer: DistillAnswer;
    try {
      answer = await distill(bank.hindsight, bank.bankId, sent);
    } catch (err) {
      log.warn("a dry run did not distil a note of the person", { companyId: note.companyId, sourceId: note.sourceId, error: err instanceof Error ? err.message : String(err) });
      return itemOf(note, "failed", null);
    }
    if (!answer.isRule) return itemOf(note, "none", null);
    const { replaces, repeats, stageKey, roleKey } = planOf(sent, answer);
    if (repeats.length > 0 && replaces.length === 0) {
      const repeated = active.find((rule) => rule.key === repeats[0]);
      return itemOf(note, "repeat", repeated ? { text: repeated.text, stage: null, role: null, check: null } : null);
    }
    for (const key of replaces) planned.dropped.add(key);
    planned.made.push({ key: dryRunKey(n), text: answer.rule });
    return itemOf(note, replaces.length > 0 ? "replaces" : "new", { text: answer.rule, stage: stageKey, role: roleKey, check: answer.check });
  }

  /** Replays the notes of one function, one after the other. A dry run writes nothing. */
  async function replay(companyId: string, functionId: string, options: { dryRun: boolean }): Promise<ReplayNotesResult> {
    const notes = await pending(companyId, functionId);
    log.info("a replay of the person's notes starts", { companyId, businessFunctionId: functionId, notes: notes.length, dryRun: options.dryRun });
    const items: ReplayNotesItem[] = [];
    const planned: Planned = { made: [], dropped: new Set() };
    for (const [index, note] of notes.entries()) {
      if (options.dryRun) {
        items.push(await dryOne(note, planned, index + 1));
        continue;
      }
      // `fromNote` reads the note again, so the distiller reads the rules that the earlier notes made.
      await deps.personRules.fromNote(note);
      items.push(await itemAfter(note));
    }
    log.info("a replay of the person's notes ended", { companyId, businessFunctionId: functionId, notes: notes.length, dryRun: options.dryRun });
    return { dryRun: options.dryRun, notes: notes.length, items };
  }

  return { count, replay };
}

export type ReplayNotes = ReturnType<typeof createReplayNotes>;
