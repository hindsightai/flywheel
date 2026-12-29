import { expect, it } from "vitest";
import { compilePackage } from "@hindsightai/shared";
import { shippedPackages, shippedSkills, resolveFunctionSkills, selectSkillSource } from "../src";

it("selects stock sources by exact origin and bytes across pinned releases", () => {
  let checked = 0;
  for (const release of shippedPackages()) {
    const definition = compilePackage(release);
    const configured = resolveFunctionSkills(definition, "configured");
    const direct = resolveFunctionSkills(definition, "direct");
    for (const slug of ["writing-the-first-plan", "reviewing-the-strategy", "writing-the-north-star"]) {
      if (!definition.skills[slug]) continue;
      expect(configured.has(slug)).toBe(true);
      expect(direct.has(slug)).toBe(false);
      checked++;
    }
  }
  expect(checked).toBeGreaterThan(1);
});

it("preserves local edits and names the path of an unavailable dependency", () => {
  const source = shippedSkills().find((s) => s.slug === "writing-the-first-plan")!;
  expect(selectSkillSource(source, "direct")).toBeNull();
  const edited = { ...source, files: source.files.map((f) => ({ ...f, body: f.body + "\nEdited" })) };
  expect(selectSkillSource(edited, "direct")).toEqual(edited);
  const custom = { ...source, sourceId: "another/team@1.0.0#skills/" + source.slug };
  expect(selectSkillSource(custom, "direct")).toEqual(custom);
  const d = compilePackage(shippedPackages().find((r) => r.skills[source.slug])!);
  const slug = "test-method";
  d.solution.skills.push({ slug, roles: [] });
  d.skills[slug] = {
    slug,
    sourceId: "custom",
    files: [{ path: "SKILL.md", body: "---\nname: test-method\ndescription: Test\nrequires: [writing-the-first-plan]\n---\nBody" }],
  };
  expect(() => resolveFunctionSkills(d, "direct")).toThrow("test-method -> writing-the-first-plan");
});
