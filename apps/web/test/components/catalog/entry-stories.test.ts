import { existsSync } from "node:fs";
import path from "node:path";
import { SOLUTIONS } from "@hindsight-os/shared";
import { entryStories } from "@/components/catalog/entry-stories";

it("ships a workflow and photograph for every catalog entry", () => {
  expect(Object.keys(entryStories).sort()).toEqual(Object.keys(SOLUTIONS).sort());
  for (const key of Object.keys(SOLUTIONS)) {
    expect(entryStories[key]?.steps.length).toBeGreaterThan(0);
    expect(existsSync(path.join(__dirname, "../../../public/catalog", key + ".webp"))).toBe(true);
  }
});
