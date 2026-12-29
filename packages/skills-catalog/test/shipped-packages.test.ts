import { createHash } from "node:crypto";
import legacyReleases from "./legacy-catalog-releases.json";
import { describe, expect, it, vi } from "vitest";
import { SOLUTIONS, compilePackage, DEFAULT_LEAD_RESPONSIBILITY, initialRoleCharter } from "@hindsightai/shared";
import { shippedPackage, shippedPackages } from "../src/shipped-packages";
import * as packageReader from "../src/package-reader";
import { solutionSkills } from "../src/catalog";

describe("shipped package parity", () => {
  it.each(["watch-competitors", "start-from-nothing"])("ships the current goal instructions to new %s teams", alias => {
    const skill = compilePackage(shippedPackage(alias)!).skills["writing-the-north-star"]!;
    expect(skill.files[0]!.body).toContain("Leave guesses in your research.");
    expect(skill.files[0]!.body).not.toContain("as your guess");
  });
  it("keeps the last pre-responsibility release usable without injecting planning instructions", () => {
    const prior = shippedPackage("hindsight/answer-support-tickets@1.0.1")!;
    expect(prior.digest).toBe("648a790cb3ff11281d051bfa749c20b6128d92b29a0ad46a9762a1d5f799b099");
    const role = compilePackage(prior).solution.roles.find(r => r.lead)!;
    expect(role).not.toHaveProperty("responsibility");
    expect(initialRoleCharter(role, {}, "direct")).toBe(DEFAULT_LEAD_RESPONSIBILITY);
    expect(initialRoleCharter(role, {}, "configured")).toContain(role.job);
  });
  it("loads all current catalog aliases from release directories", () => {
    const aliases = new Set(shippedPackages().map(p => p.definition.key));
    expect([...aliases].sort()).toEqual([...Object.keys(SOLUTIONS), "video-production"].sort());
    expect(shippedPackage("video-production")?.manifest.id).toBe("pilot/video-production");
  });
  it("resolves each existing alias to its verified release", () => {
    for (const { alias, release } of legacyReleases) {
      expect(shippedPackage(alias)?.manifest.id).toBe(shippedPackage(release)?.manifest.id);
    }
  });
  it("keeps historical links and addresses a second publisher with the same local name", () => {
    const builtin = shippedPackage("answer-support-tickets")!;
    const independent = { ...builtin, manifest: { ...builtin.manifest, id: "independent/support" } };
    const releases = new Map(packageReader.shippedPackageReleases());
    releases.set("independent/support@1.0.0", independent);
    const index = vi.spyOn(packageReader, "shippedPackageReleases").mockReturnValue(releases);
    try {
      expect(shippedPackage("answer-support-tickets")).toBe(builtin);
      expect(shippedPackage("independent/support")).toBe(independent);
    } finally {
      index.mockRestore();
    }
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
    expect(effective.skills["writing-the-first-plan"]!.files[0]!.body).toContain("one plain paragraph before any heading");
    for (const skill of solutionSkills(solution.key)) {
      expect(effective.skills[skill.slug]?.files).toEqual(skill.files);
    }
  });
});
