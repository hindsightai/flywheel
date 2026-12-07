import { createHash } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { newId, skillFiles, skillVersions, skills, type Executor, type SkillCatalogBase } from "@hindsight-os/db";
import type { SkillFile } from "@hindsight-os/shared";
import { FrontmatterError, parseSkillMarkdown } from "@hindsight-os/skills-catalog";
import type { RequestActor } from "../auth/current-actor";
import { ValidationError } from "../errors";
import { NO_REASON_LINK, type ReasonColumns } from "./reason-links";

/**
 * The files of a version, checked.
 *
 * `SKILL.md` must be there and must parse; every refusal names its field, because the person reading it is
 * the author of the file. Duplicate paths are refused here rather than by the unique index so the sentence
 * says which path.
 */
export function checkFiles(files: SkillFile[]): { slug: string; name: string; description: string; tags: string[]; license: string | null; declaredVersion: string | null; requires: string[] } {
  const seen = new Set<string>();
  for (const file of files) {
    if (seen.has(file.path)) throw new ValidationError(`${file.path} is listed twice`, { field: "files" });
    seen.add(file.path);
    if (file.path.startsWith("/") || file.path.split("/").includes("..")) throw new ValidationError(`${file.path} must be a relative path inside the skill`, { field: "files" });
  }
  const main = files.find((file) => file.path === "SKILL.md");
  if (!main) throw new ValidationError("A skill needs a SKILL.md at its root", { field: "files" });
  try {
    const parsed = parseSkillMarkdown(main.body);
    return {
      slug: parsed.frontmatter.name,
      name: parsed.frontmatter.name,
      description: parsed.frontmatter.description,
      tags: parsed.frontmatter.tags,
      license: parsed.frontmatter.license ?? null,
      declaredVersion: parsed.frontmatter.version ?? null,
      requires: parsed.frontmatter.requires,
    };
  } catch (err) {
    if (err instanceof FrontmatterError) throw new ValidationError(err.message, { field: `SKILL.md.${err.field}` });
    throw err;
  }
}

export const CATALOG_SUMMARIES = ["Installed from catalog", "Updated from catalog"];

export function fileDigest(files: SkillFile[]) {
  // This encoding also identifies immutable files recorded in the shipped catalog lock.
  const hash = createHash("sha256");
  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) hash.update(`${file.path}\0${file.body}\0`);
  return hash.digest("hex");
}

export function snapshot(files: SkillFile[]): SkillCatalogBase {
  return { version: checkFiles(files).declaredVersion, digest: fileDigest(files), files };
}

/** A version and its files, in one transaction, and the skill's row pointed at it. It answers the version's id and number. */
export async function writeSkillVersionWithin(tx: Executor, companyId: string, skillId: string, files: SkillFile[], meta: ReturnType<typeof checkFiles>, summary: string | null, actor: RequestActor | null, reason: ReasonColumns = NO_REASON_LINK, taskId: string | null = null, updatedAt = new Date(), catalogBase: SkillCatalogBase | null = null): Promise<{ versionId: string; versionNumber: number }> {
  await tx.select({ id: skills.id }).from(skills).where(eq(skills.id, skillId)).for("update");
  const [last] = await tx.select({ versionNumber: skillVersions.versionNumber }).from(skillVersions).where(eq(skillVersions.skillId, skillId)).orderBy(desc(skillVersions.versionNumber)).limit(1);
  const versionId = newId();
  const versionNumber = (last?.versionNumber ?? 0) + 1;
  await tx.insert(skillVersions).values({
    id: versionId,
    companyId,
    skillId,
    versionNumber,
    declaredVersion: meta.declaredVersion,
    summary,
    catalogBase,
    authorKind: actor?.kind ?? null,
    authorId: actor?.id ?? null,
    ...reason,
    taskId,
  });
  await tx.insert(skillFiles).values(files.map((file) => ({ id: newId(), companyId, versionId, path: file.path, body: file.body })));
  await tx
    .update(skills)
    .set({ currentVersionId: versionId, name: meta.name, description: meta.description, tags: meta.tags, license: meta.license, updatedAt })
    .where(eq(skills.id, skillId));
  return { versionId, versionNumber };
}
