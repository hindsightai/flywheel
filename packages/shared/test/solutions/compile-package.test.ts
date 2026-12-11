import { expect, it } from "vitest";
import { PackageComponent, PackageManifest, type PackageRelease } from "../../src/api/catalog-packages";
import { START_FROM_NOTHING } from "../../src/solutions/start-from-nothing";
import { compilePackage } from "../../src/solutions/compile-package";

const capability = { id: "demo.studio/review@1", input: "draft", output: "notes" };
const source = { slug: "review-draft", sourceId: "demo.studio/custom@1.0.0#skills/review-draft", files: [] };
function release(): PackageRelease {
  return {
    digest: "a".repeat(64), manifest: PackageManifest.parse({
      id: "demo.studio/custom", apiVersion: "catalog.hindsight/v1", version: "1.0.0", definition: "team.yaml",
      components: { review: { file: "review.yaml", optional: true, default: true }, library: { file: "library.yaml", optional: true } },
    }),
    lock: { artifacts: {} }, documents: {}, skills: { "review-draft": source },
    definition: { ...START_FROM_NOTHING, skills: [], gettingStarted: [] },
    components: {
      review: PackageComponent.parse({
        dependsOn: ["library"], requires: [capability], contributes: {
          skills: [{ slug: "review-draft", roles: ["lead"] }],
          routines: [{ key: "review", name: "Review", cron: "0 9 * * *", ownerRole: "lead", instruction: "Review today's draft" }],
          connections: [{ key: "site", kind: "website", label: "Drafts", purpose: "Read the drafts", level: "required", unlocks: "Reads drafts" }],
        },
      }),
      library: PackageComponent.parse({ provides: [capability] }),
    },
  };
}
it("resolves transitive dependencies and removes optional instructions, bindings and schedules together", () => {
  const input = release();
  const selected = compilePackage(input);
  expect(selected.impliedComponents.library).toContain("review");
  expect(selected.skills["review-draft"]).toEqual(source);
  expect(selected.solution.routines).toHaveLength(1);
  expect(selected.solution.startingWork.connections).toHaveLength(1);
  const absent = compilePackage(input, { components: { review: false } });
  expect(absent.selectedComponents).toEqual([]);
  expect(absent.skills).toEqual({});
  expect(absent.solution.routines).toHaveLength(0);
  expect(absent.solution.startingWork.connections).toHaveLength(0);
});
it("rejects dependency cycles and unmet stage contracts", () => {
  const input = release();
  input.components.library!.dependsOn.push("review");
  expect(() => compilePackage(input)).toThrow(/cycle/i);
  input.components.library!.dependsOn = [];
  input.definition.steps = [{ key: "review", name: "Review", ownerRole: "lead", next: [], skill: null, description: "" }];
  input.manifest.stageRequirements.review = [{ ...capability, output: "other" }];
  expect(() => compilePackage(input)).toThrow(/contract|provider/i);
});
it("requires exactly one compatible provider and honors explicit choice", () => {
  const input = release();
  input.components.alt = PackageComponent.parse({ provides: [capability] });
  input.manifest.components.alt = { optional: true, file: "alt.yaml" };
  input.components.review!.dependsOn = [];
  expect(() => compilePackage(input)).toThrow(/ambiguous/i);
  input.manifest.choices.push({ id: "method", capability: capability.id, select: "one", default: "alt", options: ["library", "alt"] });
  expect(compilePackage(input).selectedComponents).toEqual(["alt", "review"]);
  expect(compilePackage(input, { choices: { method: "library" } }).selectedComponents).toEqual(["library", "review"]);
});
it("rejects a disabled mandatory dependency and a provider with another capability major", () => {
  const input = release();
  expect(() => compilePackage(input, { components: { library: false } })).toThrow(/required/);
  input.components.library!.provides[0]!.id = "demo.studio/review@2";
  expect(() => compilePackage(input)).toThrow(/Missing compatible provider/);
});
