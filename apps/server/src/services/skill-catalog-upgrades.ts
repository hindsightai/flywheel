import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import { agents, businessFunctions, skillCatalogReviews, skillFiles, skillVersions, skills, tasks, teams, type Executor, type SkillCatalogBase } from "@hindsight-os/db";
import { can, type Actor } from "@hindsight-os/shared";
import type { CatalogSkill } from "@hindsight-os/skills-catalog";
import { ConflictError, ValidationError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { findOpenSkillWrite } from "../repos/interactions";
import { listHoldingRules } from "../repos/rules";
import { listActiveUsers } from "../repos/users";
import { mergeSkillFiles } from "./merge-skill-files";
import previousCatalog from "./legacy-skill-catalog.lock.json" with { type: "json" };
import { NO_REASON_LINK } from "./reason-links";
import type { SkillServiceDeps } from "./skills";
import { CATALOG_SUMMARIES, checkFiles, fileDigest, snapshot, writeSkillVersionWithin } from "./skill-versions";

async function versionFiles(tx: Executor, versionId: string) {
  return tx.select({ path: skillFiles.path, body: skillFiles.body }).from(skillFiles).where(eq(skillFiles.versionId, versionId)).orderBy(asc(skillFiles.path));
}

/** The release preceding snapshot support also installed skills on behalf of a person. Its lock proves their bytes. */
const legacyCatalog: Record<string, { version: string | null; sha256: string }> = previousCatalog;

function isLegacyInstall(revision: typeof skillVersions.$inferSelect, bytes: SkillCatalogBase, slug: string) {
  if (!revision.summary || !CATALOG_SUMMARIES.includes(revision.summary)) return false;
  if (revision.authorKind === null) return true;
  const recorded = legacyCatalog[slug];
  return recorded?.sha256 === bytes.digest && recorded.version === bytes.version;
}

function legacySnapshot(files: SkillCatalogBase["files"]) {
  try {
    return snapshot(files);
  } catch (error) {
    if (error instanceof ValidationError) return null;
    throw error;
  }
}

export async function acceptedBase(tx: Executor, skillId: string) {
  const candidates = await tx.select({ revision: skillVersions, slug: skills.slug }).from(skillVersions)
    .innerJoin(skills, eq(skills.id, skillVersions.skillId)).where(and(eq(skillVersions.skillId, skillId),
      or(isNotNull(skillVersions.catalogBase), inArray(skillVersions.summary, CATALOG_SUMMARIES)))).orderBy(desc(skillVersions.versionNumber));
  for (const { revision, slug } of candidates) {
    if (revision.catalogBase) return revision.catalogBase;
    const files = await versionFiles(tx, revision.id);
    const base = legacySnapshot(files);
    if (base && isLegacyInstall(revision, base, slug)) {
      await tx.update(skillVersions).set({ catalogBase: base }).where(eq(skillVersions.id, revision.id));
      return base;
    }
  }
  return recoverInheritedBase(tx, skillId);
}

/** Older team overrides began with an exact copy of the organization's files, even when the organization had edited them. */
async function recoverInheritedBase(tx: Executor, skillId: string) {
  const [copy] = await tx.select({ first: skillVersions, companyId: skills.companyId, slug: skills.slug }).from(skillVersions)
    .innerJoin(skills, eq(skills.id, skillVersions.skillId)).where(and(eq(skills.id, skillId), isNotNull(skills.teamId),
      eq(skills.origin, "catalog"), eq(skillVersions.versionNumber, 1), isNull(skillVersions.authorKind),
      eq(skillVersions.summary, "Copied from the organization's skill")));
  if (!copy) return null;
  const initial = fileDigest(await versionFiles(tx, copy.first.id));
  const history = await tx.select({ revision: skillVersions }).from(skillVersions).innerJoin(skills, eq(skills.id, skillVersions.skillId))
    .where(and(eq(skills.companyId, copy.companyId), eq(skills.slug, copy.slug), eq(skills.origin, "catalog"), isNull(skills.teamId),
      lte(skillVersions.createdAt, copy.first.createdAt))).orderBy(asc(skillVersions.versionNumber));
  let upstream: SkillCatalogBase | null = null;
  const candidates = new Map<string, SkillCatalogBase>();
  for (const { revision } of history) {
    const bytes = legacySnapshot(await versionFiles(tx, revision.id));
    if (!bytes) continue;
    if (revision.catalogBase) upstream = revision.catalogBase;
    else if (isLegacyInstall(revision, bytes, copy.slug)) upstream = bytes;
    if (bytes.digest === initial) {
      if (!upstream) return null;
      candidates.set(upstream.digest, upstream);
    }
  }
  const [base] = candidates.values();
  if (!base || candidates.size !== 1) return null;
  await tx.update(skillVersions).set({ catalogBase: base }).where(eq(skillVersions.id, copy.first.id));
  return base;
}

export async function pendingReview(tx: Executor, skillId: string, actor: Actor) {
  const [review] = await tx.select({ taskId: tasks.id, incoming: skillCatalogReviews.incoming })
    .from(skillCatalogReviews).innerJoin(tasks, eq(tasks.id, skillCatalogReviews.taskId))
    .where(and(eq(skillCatalogReviews.skillId, skillId), eq(tasks.assigneeKind, actor.kind), eq(tasks.assigneeId, actor.id), notInArray(tasks.status, ["done", "cancelled"])));
  if (!review) return undefined;
  return { ...review, base: await acceptedBase(tx, skillId) };
}

async function reviewer(tx: Executor, deps: SkillServiceDeps, companyId: string, teamId: string | null): Promise<Actor> {
  if (teamId) {
    const [team] = await tx.select({ lead: agents.id }).from(teams).innerJoin(agents, and(eq(agents.id, teams.leadAgentId), eq(agents.teamId, teams.id))).where(eq(teams.id, teamId));
    if (team) return { kind: "agent", id: team.lead };
  }
  const company = await findCompanyById(tx, companyId);
  if (company) {
    for (const user of await listActiveUsers(tx)) {
      const role = await deps.tenancy.role(user, company);
      if (role && can(role, "agents:configure")) return { kind: "user", id: user.id };
    }
  }
  throw new Error("No organization member can reconcile this skill.");
}

/** Check again on approval. An intervening edit, closed review, or reassignment invalidates a full-file proposal. */
export async function checkAgentCatalogReview(tx: Executor, skillId: string | undefined, agentId: string, taskId: string | null, expected: number | undefined) {
  if (!taskId && expected === undefined) return;
  const [pending] = skillId && taskId ? await tx.select({ assignee: tasks.assigneeId, kind: tasks.assigneeKind, status: tasks.status, version: skillVersions.versionNumber })
    .from(skillCatalogReviews).innerJoin(tasks, eq(tasks.id, skillCatalogReviews.taskId)).innerJoin(skills, eq(skills.id, skillCatalogReviews.skillId))
    .innerJoin(skillVersions, eq(skillVersions.id, skills.currentVersionId)).where(and(eq(skillCatalogReviews.skillId, skillId), eq(tasks.id, taskId))) : [];
  if (!pending && expected === undefined) return;
  if (!pending || pending.status === "cancelled" || pending.status === "done" || pending.kind !== "agent" || pending.assignee !== agentId || expected !== pending.version) {
    throw new ConflictError("Read the current skill and review task again. Give its current versionNumber as reviewVersion when you submit the reconciled files.");
  }
}

/** A snapshot is attached to the resulting immutable revision, including a decision to retain every local word. */
export async function acceptCatalogReview(tx: Executor, deps: SkillServiceDeps, companyId: string, skillId: string, revisionId: string, actor: Actor | null, taskId: string | null, decision?: { taskId: string; currentVersion: number }) {
  const named = decision?.taskId;
  if (!named && (!taskId || actor?.kind !== "agent")) return;
  const [pending] = await tx.select({ taskId: tasks.id, assigneeId: tasks.assigneeId, assigneeKind: tasks.assigneeKind, incoming: skillCatalogReviews.incoming })
    .from(skillCatalogReviews).innerJoin(tasks, eq(tasks.id, skillCatalogReviews.taskId)).where(and(eq(skillCatalogReviews.skillId, skillId), eq(tasks.id, named ?? taskId!), notInArray(tasks.status, ["done", "cancelled"])));
  if (!pending || pending.assigneeKind !== actor?.kind || pending.assigneeId !== actor.id || (actor.kind === "agent" && pending.taskId !== taskId)) {
    if (named) throw new ConflictError("This catalog review is no longer assigned to you. Read the current skill and review task.");
    return;
  }
  const [result] = await tx.select({ n: skillVersions.versionNumber }).from(skillVersions).where(eq(skillVersions.id, revisionId));
  if (decision && result?.n !== decision.currentVersion + 1) throw new ConflictError("The skill changed while you reviewed it. Read the current files before accepting.");
  await tx.update(skillVersions).set({ catalogBase: pending.incoming }).where(eq(skillVersions.id, revisionId));
  await tx.delete(skillCatalogReviews).where(eq(skillCatalogReviews.skillId, skillId));
  await deps.tasks.doneWithin(tx, companyId, pending.taskId, `Reconciled catalog version ${pending.incoming.version}.`, actor);
  return true;
}

/** Shipped versions are numeric. Compare dotted numeric labels component by component without integer truncation. */
function precedes(incoming: string | null, accepted: string | null) {
  if (!incoming || !accepted || !/^\d+(?:\.\d+)*$/.test(incoming) || !/^\d+(?:\.\d+)*$/.test(accepted)) return false;
  const left = incoming.split(".").map(BigInt);
  const right = accepted.split(".").map(BigInt);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const a = left[i] ?? 0n, b = right[i] ?? 0n;
    if (a !== b) return a < b;
  }
  return false;
}

export function catalogUpdateAvailable(incoming: string | null, accepted: string | null) {
  return incoming !== accepted && !precedes(incoming, accepted);
}

export async function upgradeCatalogCopy(tx: Executor, deps: SkillServiceDeps, companyId: string, skillId: string, incoming: CatalogSkill) {
  const [row] = await tx.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.id, skillId))).for("update");
  if (!row?.currentVersionId || row.origin !== "catalog" || row.slug !== incoming.slug || row.originRef !== incoming.slug) return false;
  const base = await acceptedBase(tx, skillId);
  const next = snapshot(incoming.files);
  if (base && !catalogUpdateAvailable(next.version, base.version)) return false;
  if (base) {
    const [previous] = await tx.select({ id: skillVersions.id }).from(skillVersions).where(and(eq(skillVersions.skillId, skillId),
      sql`${skillVersions.catalogBase}->>'digest' = ${next.digest}`)).limit(1);
    if (previous) return false;
  }
  const [pending] = await tx.select({ status: tasks.status }).from(skillCatalogReviews).innerJoin(tasks, eq(tasks.id, skillCatalogReviews.taskId)).where(eq(skillCatalogReviews.skillId, skillId));
  if (pending && pending.status !== "cancelled" && pending.status !== "done") return false;
  if (pending) await tx.delete(skillCatalogReviews).where(eq(skillCatalogReviews.skillId, skillId));
  const [current] = await tx.select().from(skillVersions).where(eq(skillVersions.id, row.currentVersionId));
  if (!current) return false;
  const local = await versionFiles(tx, current.id);
  if (!base && fileDigest(local) === next.digest) {
    await tx.update(skillVersions).set({ catalogBase: next }).where(eq(skillVersions.id, current.id));
    return false;
  }
  const merge = base ? mergeSkillFiles(base.files, local, incoming.files) : { files: local, conflicts: ["No verified installed catalog base"] };
  if (current.summary?.startsWith("Reset to version ")) merge.conflicts.push("The active version was explicitly restored");
  if (row.teamId && await findOpenSkillWrite(tx, companyId, row.teamId, row.slug)) merge.conflicts.push("A skill write is awaiting approval");
  const functions = await tx.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), row.teamId ? eq(businessFunctions.teamId, row.teamId) : undefined));
  const holds = await listHoldingRules(tx, companyId, functions.map(fn => fn.id), "change_skill");
  for (const hold of holds) merge.conflicts.push(`Approval rule: ${hold.text}`);
  if (!merge.conflicts.length) {
    try {
      if (checkFiles(merge.files).slug !== row.slug) merge.conflicts.push("The merged skill names a different slug");
    } catch (error) {
      merge.conflicts.push(error instanceof Error ? error.message : "Invalid merged files");
    }
  }
  if (!merge.conflicts.length) {
    const exact = fileDigest(merge.files) === next.digest && CATALOG_SUMMARIES.includes(current.summary ?? "");
    await writeSkillVersionWithin(tx, companyId, skillId, merge.files, checkFiles(merge.files), exact ? "Updated from catalog" : `Merged catalog version ${next.version}`, null, NO_REASON_LINK, null, deps.now?.() ?? new Date(), next);
    return true;
  }
  const assignee = await reviewer(tx, deps, companyId, row.teamId);
  const scope = row.teamId ? "team" : "organization";
  const where = assignee.kind === "agent"
    ? "Use get_skill with catalogReview set to base or incoming to read the proposed changes by path. Read the active files with get_skill. Give the active versionNumber as reviewVersion when you reconcile the files with write_skill on this task, or submit the current files with the reason for retaining them. The task closes when the reconciled files are accepted."
    : "Open this skill in the Skills studio and compare the catalog files with the active files. Save any edits, then accept the current files to resolve the review.";
  const description = [
    `Review the ${scope} skill ${row.slug} (${row.id}), local revision ${current.versionNumber}.`,
    `Installed base: ${base ? `${base.version} (${base.digest})` : "unknown; no verified historical files"}. Incoming catalog: ${incoming.slug} version ${next.version} (${next.digest}).`,
    `Requires review: ${merge.conflicts.join("; ")}.`,
    where,
  ].join("\n\n");
  const task = await deps.tasks.createWithin(tx, companyId, { title: `Review catalog update to ${row.slug}`, description, status: "todo", assignee, priority: 0, parentTaskId: null, projectId: null, dueDate: null }, null);
  await tx.insert(skillCatalogReviews).values({ skillId, taskId: task.id, incoming: next });
  return false;
}
