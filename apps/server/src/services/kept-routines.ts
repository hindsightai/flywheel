import { and, eq, isNotNull } from "drizzle-orm";
import { businessFunctions, routines, skills, type Database, type Executor } from "@hindsight-os/db";
import { SYSTEM_ACTOR } from "@hindsight-os/shared";
import { ConflictError } from "../errors";
import type { Logger } from "../log";
import { leadOfFunction } from "../repos/function-of-task";
import type { RoutineService } from "./routines";
import { zoneOf } from "./schedule";
import type { SkillService } from "./skills";

/**
 * Plan 2026-11-24, Part C: the routines that the server keeps for every business function with a lead.
 *
 * The server creates each one for the lead. Nobody deletes one. The Boss can change it and turn it off.
 */
export interface KeptRoutine {
  key: string;
  name: string;
  /** Five cron fields, read in the timezone of the function. */
  cron: string;
  /** The slugs of the catalog skills the routine gives to the run of its task. */
  skills: string[];
  instructions: string;
}

export const KEPT_ROUTINES: readonly KeptRoutine[] = [
  {
    key: "plan-the-schedule",
    name: "Plan the schedule",
    cron: "0 7 * * *",
    skills: ["planning-the-schedule-of-a-goal"],
    instructions: [
      "1. Call read_plan_needs with your business function's id.",
      "2. When it returns no reason, write \"Nothing to plan\" on this task and mark it done. Stop here.",
      "3. Read each reason. Read the readings of each result check it names.",
      "4. For each goal it names, put the work the goal needs on the schedule with schedule_work. Or call hold_plan with the goal id and the reason to add no work.",
      "5. Mark this task done. Give one sentence for each goal: what you scheduled, or why you held it.",
    ].join("\n"),
  },
];

/** The kept routine of the function with the key. Null when the function has none, as a function with no lead. */
export async function keptRoutineOf(tx: Executor, companyId: string, businessFunctionId: string, key: string): Promise<{ id: string } | null> {
  const [row] = await tx
    .select({ id: routines.id })
    .from(routines)
    .where(and(eq(routines.companyId, companyId), eq(routines.businessFunctionId, businessFunctionId), eq(routines.keptKey, key)))
    .limit(1);
  return row ?? null;
}

/**
 * What the team and the business function services call when a function gets a lead or its lead changes. A change of
 * the team lead, and a move of a function to another team, also give the lead of the team the skills of a lead.
 */
export interface KeptRoutineHook {
  /**
   * Creates each kept routine that the function does not have. Answers how many it created. A routine reads `timeZone`
   * when the caller gives one, else the zone of the function's commitment, else UTC.
   */
  ensureKeptRoutinesWithin(tx: Executor, companyId: string, businessFunctionId: string, timeZone?: string): Promise<number>;
  /** After a change of the lead: creates the missing routines, and moves the routines of the old lead to the new lead. */
  syncKeptRoutinesWithin(tx: Executor, companyId: string, businessFunctionId: string, oldLeadId: string | null): Promise<void>;
  /**
   * After a function moves to another team: syncs the lead as `syncKeptRoutinesWithin` does. Then each kept routine
   * reads its skills from the new team. The new lead gets each skill of the entry that the new team does not have.
   * The lead of the new team gets the skills of a lead.
   */
  teamChangedWithin(tx: Executor, companyId: string, businessFunctionId: string, oldLeadId: string | null): Promise<void>;
  /** The lead of each function of the team, before a change of the team lead. */
  leadsOfTeamWithin(tx: Executor, companyId: string, teamId: string): Promise<Map<string, string | null>>;
  /**
   * After a change of the team lead: syncs each function of the team whose lead is different from `before`. The lead
   * of the team gets the skills of a lead, for each function of the team.
   */
  syncTeamWithin(tx: Executor, companyId: string, teamId: string, before: Map<string, string | null>): Promise<void>;
}

export interface KeptRoutineDeps {
  db: Database;
  log: Logger;
  routines: Pick<RoutineService, "createWithin" | "reassignKeptWithin" | "resolveSkillsAgainWithin">;
  skills: Pick<SkillService, "entryFor" | "installForAgentsWithin" | "giveLeadSkillsWithin">;
}

export function createKeptRoutines(deps: KeptRoutineDeps) {
  const { db, log } = deps;

  /**
   * Installs each catalog skill of the entry that the function's team does not have, for the lead.
   *
   * Answers the slugs the routine can give. A slug with no catalog entry, or one the skill policy refuses, is left
   * out with a warning. The function still gets its routine.
   */
  async function installSkills(tx: Executor, companyId: string, teamId: string, leadId: string, entry: KeptRoutine): Promise<string[]> {
    const given: string[] = [];
    for (const slug of entry.skills) {
      const [had] = await tx.select({ id: skills.id }).from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, teamId), eq(skills.slug, slug))).limit(1);
      if (had) {
        given.push(slug);
        continue;
      }
      const catalog = deps.skills.entryFor(slug, null);
      if (!catalog) {
        log.warn("a kept routine names a skill that the catalog does not ship", { companyId, teamId, key: entry.key, slug });
        continue;
      }
      try {
        await deps.skills.installForAgentsWithin(tx, companyId, teamId, catalog, [leadId], null);
        given.push(slug);
      } catch (err) {
        // The policy check comes before any write, so the transaction is still good.
        if (!(err instanceof ConflictError)) throw err;
        log.warn("the skill policy refuses a skill of a kept routine", { companyId, teamId, key: entry.key, slug, message: err.message });
      }
    }
    return given;
  }

  async function ensureKeptRoutinesWithin(tx: Executor, companyId: string, businessFunctionId: string, timeZone?: string): Promise<number> {
    // The lock on the function row keeps two callers from creating the same routine twice.
    const [fn] = await tx
      .select({ name: businessFunctions.name, teamId: businessFunctions.teamId })
      .from(businessFunctions)
      .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, businessFunctionId)))
      .for("update");
    if (!fn) return 0;
    const leadId = await leadOfFunction(tx, companyId, businessFunctionId);
    if (!leadId) return 0;
    const had = await tx
      .select({ keptKey: routines.keptKey })
      .from(routines)
      .where(and(eq(routines.companyId, companyId), eq(routines.businessFunctionId, businessFunctionId), isNotNull(routines.keptKey)));
    const keys = new Set(had.map((row) => row.keptKey));
    let created = 0;
    for (const entry of KEPT_ROUTINES) {
      // A routine that exists stays as it is. The Boss may have given it to another agent.
      if (keys.has(entry.key)) continue;
      const slugs = await installSkills(tx, companyId, fn.teamId, leadId, entry);
      await deps.routines.createWithin(
        tx,
        companyId,
        {
          name: entry.name,
          description: `Runs every day for ${fn.name}.`,
          instructions: entry.instructions,
          taskTitle: `${entry.name}: {date}`,
          agentId: leadId,
          projectId: null,
          businessFunctionId,
          priority: 0,
          enabled: true,
          skipWhenOpen: true,
          // A run that the server missed does not run late. The next run is the next 07:00.
          onMissed: "skip",
          skipWhenQuiet: false,
          skills: slugs,
          trigger: { kind: "schedule", schedule: { kind: "cron", expression: entry.cron, timeZone: timeZone ?? (await zoneOf(tx, businessFunctionId)) }, enabled: true },
        },
        SYSTEM_ACTOR,
        { keptKey: entry.key, unknownSkills: "skip" },
      );
      created += 1;
    }
    return created;
  }

  async function syncKeptRoutinesWithin(tx: Executor, companyId: string, businessFunctionId: string, oldLeadId: string | null): Promise<void> {
    await ensureKeptRoutinesWithin(tx, companyId, businessFunctionId);
    const leadId = await leadOfFunction(tx, companyId, businessFunctionId);
    // With no lead after the change, the routines stay as they are.
    if (!leadId || !oldLeadId || leadId === oldLeadId) return;
    // A routine that the Boss gave to another agent stays with that agent.
    await deps.routines.reassignKeptWithin(tx, companyId, businessFunctionId, oldLeadId, leadId);
  }

  async function teamChangedWithin(tx: Executor, companyId: string, businessFunctionId: string, oldLeadId: string | null): Promise<void> {
    const leadId = await leadOfFunction(tx, companyId, businessFunctionId);
    if (leadId !== oldLeadId) await syncKeptRoutinesWithin(tx, companyId, businessFunctionId, oldLeadId);
    const [fn] = await tx.select({ teamId: businessFunctions.teamId }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, businessFunctionId)));
    if (!fn) return;
    await deps.skills.giveLeadSkillsWithin(tx, companyId, fn.teamId);
    const kept = await tx
      .select({ id: routines.id, keptKey: routines.keptKey })
      .from(routines)
      .where(and(eq(routines.companyId, companyId), eq(routines.businessFunctionId, businessFunctionId), isNotNull(routines.keptKey)));
    for (const routine of kept) {
      const entry = KEPT_ROUTINES.find((candidate) => candidate.key === routine.keptKey);
      // With no lead, the server installs nothing. The routine keeps only the skills that the new team reads.
      const add = entry && leadId ? await installSkills(tx, companyId, fn.teamId, leadId, entry) : [];
      await deps.routines.resolveSkillsAgainWithin(tx, companyId, routine.id, add, "The business function moved to another team.");
    }
  }

  async function leadsOfTeamWithin(tx: Executor, companyId: string, teamId: string): Promise<Map<string, string | null>> {
    const rows = await tx.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, teamId)));
    const leads = new Map<string, string | null>();
    for (const row of rows) leads.set(row.id, await leadOfFunction(tx, companyId, row.id));
    return leads;
  }

  async function syncTeamWithin(tx: Executor, companyId: string, teamId: string, before: Map<string, string | null>): Promise<void> {
    for (const [functionId, lead] of await leadsOfTeamWithin(tx, companyId, teamId)) {
      const old = before.get(functionId) ?? null;
      if (lead !== old) await syncKeptRoutinesWithin(tx, companyId, functionId, old);
    }
    await deps.skills.giveLeadSkillsWithin(tx, companyId, teamId);
  }

  return {
    ensureKeptRoutinesWithin,
    syncKeptRoutinesWithin,
    teamChangedWithin,
    leadsOfTeamWithin,
    syncTeamWithin,

    /**
     * The startup step: each business function that exists gets its kept routines. Each function has its own
     * transaction. A function that fails is logged, and the others go on. Answers how many routines it created.
     */
    async ensureAll(): Promise<number> {
      const rows = await db.select({ id: businessFunctions.id, companyId: businessFunctions.companyId }).from(businessFunctions);
      let created = 0;
      for (const row of rows) {
        try {
          created += await db.transaction((tx) => ensureKeptRoutinesWithin(tx, row.companyId, row.id));
        } catch (err) {
          log.error("could not create the kept routines of a business function", { companyId: row.companyId, businessFunctionId: row.id, message: err instanceof Error ? err.message : String(err) });
        }
      }
      log.info("kept routines created", { created, functions: rows.length });
      return created;
    },
  };
}

export type KeptRoutines = ReturnType<typeof createKeptRoutines>;

