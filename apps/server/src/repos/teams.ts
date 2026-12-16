import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { agents, newId, taskNamespaces, teamPreviousSlugs, teams, type Executor } from "@hindsight-os/db";

import { ConflictError } from "../errors";
import { isUniqueViolation } from "../db/errors";
import { lockCompany } from "./companies";

export type TeamRow = typeof teams.$inferSelect;
export type NewTeamRow = typeof teams.$inferInsert;

/** Built with conditional assignment so no key is ever explicitly undefined. */
export interface TeamChanges {
  name?: string;
  slug?: string;
  slugSetByHand?: boolean;
  leadAgentId?: string | null;
  updatedAt?: Date;
}

export async function listTeams(db: Executor, companyId: string): Promise<TeamRow[]> {
  return db.select().from(teams).where(eq(teams.companyId, companyId)).orderBy(asc(teams.name));
}

/** Always scoped by company: an id from another company is simply not found. */
export async function findTeam(db: Executor, companyId: string, id: string): Promise<TeamRow | null> {
  const [row] = await db.select().from(teams).where(and(eq(teams.companyId, companyId), eq(teams.id, id))).limit(1);
  return row ?? null;
}

/** The team with this slug in the company, or null. */
export async function findTeamBySlug(db: Executor, companyId: string, slug: string): Promise<TeamRow | null> {
  const [row] = await db.select().from(teams).where(and(eq(teams.companyId, companyId), eq(teams.slug, slug))).limit(1);
  return row ?? null;
}

/** The team whose old slug this is, or null. A team's current slug is never in this list. */
export async function findTeamByPreviousSlug(db: Executor, companyId: string, slug: string): Promise<TeamRow | null> {
  const [row] = await db
    .select({ team: teams })
    .from(teamPreviousSlugs)
    .innerJoin(teams, eq(teams.id, teamPreviousSlugs.teamId))
    .where(and(eq(teamPreviousSlugs.companyId, companyId), eq(teamPreviousSlugs.slug, slug)))
    .limit(1);
  return row?.team ?? null;
}

/** Every slug of the organization's teams, current and old, so a new slug can be checked against all of them at once. */
export async function teamSlugsTaken(db: Executor, companyId: string, exceptTeamId?: string): Promise<Set<string>> {
  const [current, previous] = await Promise.all([
    db.select({ slug: teams.slug, teamId: teams.id }).from(teams).where(eq(teams.companyId, companyId)),
    db.select({ slug: teamPreviousSlugs.slug, teamId: teamPreviousSlugs.teamId }).from(teamPreviousSlugs).where(eq(teamPreviousSlugs.companyId, companyId)),
  ]);
  return new Set([...current, ...previous].filter((row) => row.teamId !== exceptTeamId).map((row) => row.slug));
}

/** The old slugs of each of these teams, oldest first, by team id. */
export async function previousSlugsOfTeams(db: Executor, companyId: string, teamIds: string[]): Promise<Map<string, string[]>> {
  const byTeam = new Map<string, string[]>();
  if (teamIds.length === 0) return byTeam;
  const rows = await db
    .select({ teamId: teamPreviousSlugs.teamId, slug: teamPreviousSlugs.slug })
    .from(teamPreviousSlugs)
    .where(and(eq(teamPreviousSlugs.companyId, companyId), inArray(teamPreviousSlugs.teamId, teamIds)))
    .orderBy(asc(teamPreviousSlugs.createdAt), asc(teamPreviousSlugs.id));
  for (const row of rows) byTeam.set(row.teamId, [...(byTeam.get(row.teamId) ?? []), row.slug]);
  return byTeam;
}

/**
 * The team moves from `from` to `to`, on the caller's transaction. `from` is kept as an old slug, so its links still
 * open the team. When `to` is one of the team's own old slugs, that row goes, because it is the current slug again.
 */
export async function moveTeamSlug(db: Executor, companyId: string, teamId: string, from: string, to: string): Promise<void> {
  if (from === to) return;
  await db.delete(teamPreviousSlugs).where(and(eq(teamPreviousSlugs.companyId, companyId), eq(teamPreviousSlugs.teamId, teamId), eq(teamPreviousSlugs.slug, to)));
  await db.insert(teamPreviousSlugs).values({ id: newId(), companyId, teamId, slug: from }).onConflictDoNothing();
}

export async function insertTeam(db: Executor, row: NewTeamRow, requestedKey?: string): Promise<TeamRow> {
  await lockCompany(db, row.companyId);
  const [inserted] = await db.insert(teams).values(row).returning();
  if (!inserted) throw new Error("insert into teams returned no row");
  try {
    await db.execute(sql`select hindsight_os.reserve_team_task_key(${row.companyId}, ${inserted.id}, ${requestedKey ?? null})`);
  } catch (err) {
    if (requestedKey && isUniqueViolation(err)) throw new ConflictError("That task abbreviation is already in use.", { field: "taskKey" });
    throw err;
  }
  return inserted;
}

export async function teamTaskKeys(db: Executor, companyId: string, teamIds: string[]) {
  const rows = await db.select({ id: taskNamespaces.teamId, key: taskNamespaces.key }).from(taskNamespaces)
    .where(and(eq(taskNamespaces.companyId, companyId), inArray(taskNamespaces.teamId, teamIds)));
  return new Map(rows.map(row => [row.id, row.key]));
}

export async function updateTeam(db: Executor, companyId: string, id: string, changes: TeamChanges): Promise<TeamRow | null> {
  const [row] = await db
    .update(teams)
    .set(changes)
    .where(and(eq(teams.companyId, companyId), eq(teams.id, id)))
    .returning();
  return row ?? null;
}

/** Who is in each of these teams, by team id. One query for a whole list of teams. */
export async function membersOfTeams(db: Executor, companyId: string, teamIds: string[]): Promise<Map<string, string[]>> {
  const byTeam = new Map<string, string[]>();
  if (teamIds.length === 0) return byTeam;
  const rows = await db
    .select({ id: agents.id, teamId: agents.teamId })
    .from(agents)
    .where(and(eq(agents.companyId, companyId), inArray(agents.teamId, teamIds)))
    .orderBy(asc(agents.slug));
  for (const row of rows) {
    if (!row.teamId) continue;
    byTeam.set(row.teamId, [...(byTeam.get(row.teamId) ?? []), row.id]);
  }
  return byTeam;
}

/** The membership, replaced: these agents join the team, and anybody the list leaves out leaves it. */
export async function setTeamMembers(db: Executor, companyId: string, teamId: string, agentIds: string[]): Promise<void> {
  const current = (await membersOfTeams(db, companyId, [teamId])).get(teamId) ?? [];
  const leaving = current.filter((id) => !agentIds.includes(id));
  if (leaving.length > 0) await db.update(agents).set({ teamId: null }).where(and(eq(agents.companyId, companyId), inArray(agents.id, leaving)));
  if (agentIds.length > 0) await db.update(agents).set({ teamId }).where(and(eq(agents.companyId, companyId), inArray(agents.id, agentIds)));
}

/** These agents join the team. Nobody leaves it. */
export async function addTeamMembers(db: Executor, companyId: string, teamId: string, agentIds: string[]): Promise<void> {
  if (agentIds.length > 0) await db.update(agents).set({ teamId }).where(and(eq(agents.companyId, companyId), inArray(agents.id, agentIds)));
}

/** The agents of this company among these ids, so a foreign id is refused rather than written. */
export async function agentsInCompany(db: Executor, companyId: string, agentIds: string[]): Promise<string[]> {
  if (agentIds.length === 0) return [];
  const rows = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.companyId, companyId), inArray(agents.id, agentIds)));
  return rows.map((row) => row.id);
}

/** The lead's name, for the team card. Null when the team has no lead or the lead is gone. */
export async function agentNames(db: Executor, companyId: string): Promise<Map<string, string>> {
  const rows = await db.select({ id: agents.id, name: agents.name }).from(agents).where(eq(agents.companyId, companyId));
  return new Map(rows.map((row) => [row.id, row.name]));
}
