import { describe, expect, it } from "vitest";
import { shippedSkills } from "../src/catalog";

/**
 * Each method that the prompt of a run held is in a shipped skill. A row is a skill and a phrase that its file must
 * contain. The change that takes a method out of the prompt adds the row first.
 */
const METHODS: ReadonlyArray<readonly [slug: string, phrase: string]> = [
  ["starting-and-ending-a-task", "Post one comment per step."],
  ["asking-the-person-to-connect-a-tool", "`suggest_connection`"],
];

describe("the methods that left the prompt", () => {
  it("has no row with an unknown skill", () => {
    const slugs = new Set(shippedSkills().map((skill) => skill.slug));
    for (const [slug] of METHODS) expect(slugs.has(slug), slug).toBe(true);
  });

  it.each(METHODS)("%s holds %s", (slug, phrase) => {
    expect(shippedSkills().find((skill) => skill.slug === slug)!.files[0]!.body).toContain(phrase);
  });
});
