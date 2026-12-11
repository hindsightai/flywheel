import { describe, expect, it } from "vitest";
import { SOLUTIONS, compilePackage } from "@hindsight-os/shared";
import { shippedPackage, shippedPackages } from "../src/shipped-packages";
import { solutionSkills } from "../src/catalog";

describe("shipped package parity", () => {
  it("loads all current catalog aliases from release directories", () => {
    expect(shippedPackages().map(p => p.definition.key).sort()).toEqual(Object.keys(SOLUTIONS).sort());
  });
  it("switches the pilot alias and keeps video behind the render parity gate", () => {
    expect(shippedPackage("answer-support-tickets")).toBe(shippedPackage("hindsight/answer-support-tickets"));
    expect(shippedPackage("run-a-youtube-channel")).toBeUndefined();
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
