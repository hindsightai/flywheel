import { createHash } from "node:crypto";
import type { EffectiveDefinition, PackageSkillSource } from "@hindsightai/shared";
import { builtInOf, directVariant, shippedSkills, solutionSkills, type CatalogSkill } from "./catalog";
import { parseSkillMarkdown } from "./frontmatter";
import { applicability } from "./skill-applicability";

export type FunctionMode = "direct" | "configured";
type Source = Pick<CatalogSkill, "slug" | "sourceId" | "files">;

export function selectSkillSource<T extends Source>(source: T, mode: FunctionMode): T | CatalogSkill | null {
  const ref = source.sourceId ?? source.slug;
  const rule = applicability[ref];
  if (mode === "configured" || !rule || !Object.hasOwn(applicability, ref)) return source;
  const hash = createHash("sha256");
  for (const file of [...source.files].sort((a, b) => a.path.localeCompare(b.path))) hash.update(file.path + "\0" + file.body + "\0");
  if (hash.digest("hex") !== rule[0]) return source;
  return rule[1] === "configured" ? null : directVariant(source.slug);
}

export function catalogSource(source: PackageSkillSource): CatalogSkill {
  const main = source.files.find((file) => file.path === "SKILL.md");
  if (!main) throw new Error("Missing SKILL.md in " + source.sourceId);
  return { ...source, frontmatter: parseSkillMarkdown(main.body).frontmatter };
}

export function resolveFunctionSkills(
  { solution, skills }: Pick<EffectiveDefinition, "solution" | "skills">,
  mode: FunctionMode,
  fallback = (slug: string) => shippedSkills().find((s) => s.slug === slug) ?? solutionSkills(solution.key).find((s) => s.slug === slug),
) {
  const entries = new Map<string, { source: CatalogSkill; roles: string[]; requires: string[] }>();
  const available = new Map<string, CatalogSkill>();
  for (const stock of builtInOf(shippedSkills)) {
    const selected = selectSkillSource(stock, mode);
    if (selected) available.set(stock.slug, selected);
  }
  const leads = solution.roles.filter((role) => role.lead).map((role) => role.key);
  for (const { slug, roles } of solution.skills) {
    const original = skills[slug] ? catalogSource(skills[slug]) : fallback(slug);
    if (!original) throw new Error("Missing skill " + slug);
    const source = selectSkillSource(original, mode);
    if (!source) continue;
    available.set(slug, source);
    entries.set(slug, {
      source,
      roles: mode === "direct" ? [...new Set([...roles, ...leads])] : roles,
      requires: source.frontmatter.requires,
    });
  }
  const visited = new Set<string>();
  function validate(slug: string, path: string[]) {
    if (visited.has(slug)) return;
    const source = available.get(slug);
    if (!source) throw new Error("Unavailable skill in " + mode + ": " + [...path, slug].join(" -> "));
    visited.add(slug);
    for (const dep of source.frontmatter.requires) validate(dep, [...path, slug]);
  }
  for (const slug of entries.keys()) validate(slug, []);
  return entries;
}
