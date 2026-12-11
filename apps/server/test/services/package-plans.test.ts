import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { readPackageSync } from "@hindsight-os/skills-catalog";
import { PackageComponent } from "@hindsight-os/shared";
import { planPackage, resolveTarget } from "../../src/services/package-plans";

describe("target requirements", () => {
  const cpu = { id: "cpu", kind: "remote" as const, platform: "linux", arch: "x64", gpu: false };
  it("rejects a GPU component on a CPU target and accepts the same target for script work", () => {
    expect(() => resolveTarget("render", { gpu: true }, cpu)).toThrow(/gpu/i);
    expect(resolveTarget("script", {}, cpu)).toBe(cpu);
  });
  it("blocks unfunded worker transports and mixed stage targets before apply", () => {
    const release = readPackageSync(fileURLToPath(new URL("../fixtures/catalog-packages/frameforge/scene-workshop/", import.meta.url)));
    const local = { ...cpu, id: "local", kind: "local" as const };
    const gpu = { ...cpu, id: "gpu", gpu: true };
    const context = { targets: [local, gpu] };
    const target = { blender: gpu.id };
    expect(planPackage(context, release, {}, target).preview.blockingIssues).toEqual([]);
    const worker = release.components.blender!;
    const bindings = worker.bindings;
    worker.bindings = [];
    expect(planPackage(context, release, {}, target).preview.blockingIssues.join(" ")).toMatch(/scoped jobs.v1 worker/);
    worker.bindings = bindings;
    release.manifest.components.resources = { file: "components/resources.yaml", optional: true, default: false };
    release.components.resources = PackageComponent.parse({ artifacts: ["scene"] });
    worker.dependsOn.push("resources");
    expect(planPackage(context, release, {}, target).resolvedTargets.resources).toBe(gpu.id);
    expect(planPackage(context, release, {}, { ...target, resources: "local" }).preview.blockingIssues.join(" ")).toMatch(/one execution target/);
    expect(planPackage(context, release, {}, { ...target, resources: gpu.id }).preview.blockingIssues).toEqual([]);
  });
});
