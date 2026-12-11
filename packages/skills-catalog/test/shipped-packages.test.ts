import { createHash } from "node:crypto";
import legacyReleases from "./legacy-catalog-releases.json";
import { describe, expect, it } from "vitest";
import { SOLUTIONS, compilePackage } from "@hindsight-os/shared";
import { shippedPackage, shippedPackages } from "../src/shipped-packages";
import { solutionSkills } from "../src/catalog";

describe("shipped package parity", () => {
  it("loads all current catalog aliases from release directories", () => {
    expect(shippedPackages().map(p => p.definition.key).sort()).toEqual(Object.keys(SOLUTIONS).sort());
  });
  it("resolves verified aliases and keeps video behind the render parity gate", () => {
    for (const { alias, release } of legacyReleases.filter(row => row.alias !== "run-a-youtube-channel")) {
      expect(shippedPackage(alias)).toBe(shippedPackage(release));
    }
    expect(shippedPackage("run-a-youtube-channel")).toBeUndefined();
  });
  it.each(legacyReleases)("matches the migrated $alias release and its historical default definition", row => {
    const release = shippedPackage(row.release)!;
    expect(release.digest).toBe(row.releaseDigest);
    const definition = compilePackage(release).solution;
    expect(createHash("sha256").update(JSON.stringify(definition)).digest("hex")).toBe(row.legacyDefinitionDigest);
  });
  it.each(Object.values(SOLUTIONS))("reproduces $key with default selections", solution => {
    const release = shippedPackage("hindsight/" + solution.key)!;
    expect(shippedPackage(release.manifest.id)).toBe(release);
    const effective = compilePackage(release);
    expect(effective.solution).toEqual(solution);
    for (const skill of solutionSkills(solution.key)) {
      expect(effective.skills[skill.slug]?.files).toEqual(skill.files);
    }
  });
});
