import { shippedPackageReleases, shippedPackageResources } from "./package-reader";
import { parseSkillMarkdown } from "./frontmatter";
import type { PackageSkillSource } from "@hindsight-os/shared";
import type { CatalogSkill } from "./catalog";

export function shippedPackages() {
  return [...shippedPackageReleases().values()];
}

// Only the catalog alias changes during rollout. Explicit release IDs always address the package.
const pendingParity = new Set(["run-a-youtube-channel"]);

export function shippedPackage(key: string) {
  if (pendingParity.has(key)) return undefined;
  const releases = shippedPackageReleases();
  if (key.includes("@")) return releases.get(key);
  const matches = [...releases.values()].filter(({ definition, manifest }) => definition.key === key || manifest.id === key);
  if (new Set(matches.map(release => release.manifest.id)).size > 1) throw new Error("Ambiguous catalog alias: " + key);
  return matches.sort((first, second) => second.manifest.version.localeCompare(first.manifest.version, "en", { numeric: true }))[0];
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
