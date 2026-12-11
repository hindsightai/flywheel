import { afterEach, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readPackage, indexPackageRoots } from "../src/package-reader";
import { Solution, findSolution } from "@hindsight-os/shared";

const temporary: string[] = [];
function temp() {
  const path = mkdtempSync(join(tmpdir(), "catalog-release-"));
  temporary.push(path);
  return path;
}
afterEach(() => { for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function fixture(root: string, publisher = "example.studio", extra = {}) {
  mkdirSync(join(root, "skills", "quick-review"), { recursive: true });
  writeFileSync(join(root, "catalog-entry.yaml"), JSON.stringify({
    apiVersion: "catalog.hindsight/v1", id: publisher + "/research", version: "1.0.0",
    definition: "team.json", skills: { "quick-review": "skills/quick-review" }, ...extra,
  }));
  writeFileSync(join(root, "team.json"), JSON.stringify(Solution.parse(findSolution("answer-support-tickets"))));
  writeFileSync(join(root, "skills/quick-review/SKILL.md"), "---\nname: quick-review\ndescription: Review a document.\n---\nReview it.");
}
it("reads the same release outside the checkout with qualified skill sources", async () => {
  const first = temp(), copy = temp(), other = temp();
  fixture(first);
  cpSync(first, copy, { recursive: true });
  fixture(other, "other.studio");
  const release = await readPackage(first, 1);
  expect((await readPackage(copy, 1)).digest).toBe(release.digest);
  expect((await readPackage(other, 1)).skills["quick-review"]!.sourceId).not.toBe(release.skills["quick-review"]!.sourceId);
  expect(release.manifest.choices).toEqual([]);
});
it("rejects unsupported APIs, missing definitions, traversal and symlink escapes", async () => {
  const root = temp();
  fixture(root, "example", { hostApi: { min: 2 } });
  await expect(readPackage(root, 1)).rejects.toThrow(/API/);
  for (const definition of ["missing.json", "../team.json", "escaped"]) {
    fixture(root, "example", { definition });
    if (definition === "escaped") {
      const outside = join(temp(), "team.json");
      cpSync(join(root, "team.json"), outside);
      symlinkSync(outside, join(root, definition));
    }
    await expect(readPackage(root, 1)).rejects.toThrow();
  }
});
it("refuses conflicting bytes under the same indexed release identity", () => {
  const root = temp();
  for (const name of ["one","two"]) fixture(join(root, name, "release"));
  writeFileSync(join(root, "two/release/skills/quick-review/guide.md"), "Different");
  expect(() => indexPackageRoots(root, 1)).toThrow(/conflict/i);
});
it("validates local artifact bytes and rejects duplicate platform variants", async () => {
  const root = temp();
  fixture(root);
  const bytes = Buffer.from("locked fixture");
  const variant = { file: "asset", platform: "any", arch: "any", bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  writeFileSync(join(root, "asset"), bytes);
  const lock = (variants: typeof variant[]) => writeFileSync(join(root, "package.lock"), JSON.stringify({ artifacts: { fixture: { variants } } }));
  lock([variant]);
  expect((await readPackage(root)).lock.artifacts.fixture?.variants).toEqual([variant]);
  lock([variant, variant]);
  await expect(readPackage(root)).rejects.toThrow(/Duplicate platform/);
  lock([variant]);
  writeFileSync(join(root, "asset"), "edited fixture");
  await expect(readPackage(root)).rejects.toThrow(/digest differs/);
});
it("resolves a publisher-qualified shared skill at its locked release", async () => {
  const root = temp();
  const owner = join(root, "z", "research"), consumer = join(root, "a", "review");
  fixture(owner, "origin");
  const original = await readPackage(owner);
  const reference = { source: original.skills["quick-review"]!.sourceId, releaseDigest: original.digest };
  fixture(consumer, "consumer", { skills: { "quick-review": reference } });
  expect(indexPackageRoots(root).get("consumer/research@1.0.0")?.skills["quick-review"]).toEqual(original.skills["quick-review"]);
  fixture(consumer, "consumer", { skills: { "quick-review": { ...reference, releaseDigest: "a".repeat(64) } } });
  expect(() => indexPackageRoots(root)).toThrow(/digest/);
});
it("walks skill symlinks only within a package and detects directory cycles", async () => {
  const root = temp();
  fixture(root);
  const skill = join(root, "skills/quick-review");
  symlinkSync(join(root, "team.json"), join(skill, "example.json"));
  expect((await readPackage(root)).skills["quick-review"]?.files.map(f => f.path)).toContain("example.json");
  symlinkSync(skill, join(skill, "loop"));
  await expect(readPackage(root)).rejects.toThrow(/cycle/);
  rmSync(join(skill, "loop"));
  const outside = join(temp(), "original");
  writeFileSync(outside, "external content");
  symlinkSync(outside, join(skill, "external"));
  await expect(readPackage(root)).rejects.toThrow(/escapes package/);
});
