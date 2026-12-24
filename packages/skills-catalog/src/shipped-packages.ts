import { shippedPackageReleases, shippedPackageResources } from "./package-reader";
import { parseSkillMarkdown } from "./frontmatter";
import type { PackageSkillSource } from "@hindsightai/shared";
import type { CatalogSkill } from "./catalog";

export function shippedPackages() {
  return [...shippedPackageReleases().values()];
}

export function shippedPackage(key: string) {
  const releases = shippedPackageReleases();
  if (key.includes("@")) return releases.get(key);
  const all = [...releases.values()];
  // Historic links address their original publisher even if a second publisher uses the same local name.
  const canonical = all.filter(({ manifest }) => manifest.id === (key.includes("/") ? key : "hindsight/" + key));
  const matches = canonical.length ? canonical : all.filter(({ definition }) => definition.key === key);
  if (new Set(matches.map(release => release.manifest.id)).size > 1) throw new Error("Ambiguous catalog alias: " + key);
  return matches.sort((first, second) => second.manifest.version.localeCompare(first.manifest.version, "en", { numeric: true }))[0];
}

// Trusted catalog aliases for new assignment installs only. Pinned releases retain their original identity.
const assignmentDefaults = new Map([
  ["hindsight/run-a-youtube-channel", "pilot/video-production"],
]);

export function assignmentPackage(key: string) {
  const base = shippedPackage(key);
  const target = base && !key.includes("@") && assignmentDefaults.get(base.manifest.id);
  if (!target) return base;
  const release = shippedPackage(target);
  if (!release) throw new Error("Missing assignment package " + target);
  return release;
}

export function packageCatalogSkill(source: PackageSkillSource): CatalogSkill {
  const main = source.files.find(file => file.path === "SKILL.md");
  if (!main) throw new Error("Missing SKILL.md in " + source.sourceId);
  return { ...source, frontmatter: parseSkillMarkdown(main.body).frontmatter };
}

export function shippedSkillByRef(ref: string) {
  const [identity, slug] = ref.split("#skills/");
  if (!identity || !slug) return undefined;
  const source = shippedPackageResources(identity)?.skills[slug];
  return source && packageCatalogSkill(source);
}
