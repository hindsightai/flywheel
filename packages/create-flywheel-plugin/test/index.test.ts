import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scaffold } from "../src/index";

describe("the scaffolder", () => {
  it("writes a manifest, a worker and a page that go together", () => {
    const dir = mkdtempSync(join(tmpdir(), "flywheel-scaffold-"));
    const written = scaffold({ id: "acme.hello", displayName: "Hello", dir });
    expect(written).toEqual(["manifest.json", "worker.mjs", "ui/index.html", "ui/app.css", "ui/app.js", "README.md"]);
    const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as { id: string; entrypoints: { worker: string; ui: string }; jobs: { key: string }[]; ui: { entry: string }[] };
    expect(manifest.id).toBe("acme.hello");
    expect(existsSync(join(dir, manifest.entrypoints.worker))).toBe(true);
    expect(existsSync(join(dir, manifest.entrypoints.ui, manifest.ui[0]!.entry))).toBe(true);
    // The worker registers the job the manifest declares, so install does not fail at the first schedule.
    expect(readFileSync(join(dir, "worker.mjs"), "utf8")).toContain(`ctx.jobs.register("${manifest.jobs[0]!.key}"`);
  });

  it("refuses an id that is not vendor.name", () => {
    expect(() => scaffold({ id: "hello", displayName: "Hello", dir: mkdtempSync(join(tmpdir(), "flywheel-scaffold-")) })).toThrow(/vendor\.name/);
  });
});
