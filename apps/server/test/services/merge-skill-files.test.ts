import { mergeSkillFiles } from "../../src/services/merge-skill-files";

const file = (body: string, path = "SKILL.md") => ({ path, body });

it("takes independent edits in one file, preserving the exact final newline", () => {
  const base = [file("Find a source.\n\n## Review\nRead the draft.\n")];
  const local = [file("Find two sources.\n\n## Review\nRead the draft.\n")];
  const shipped = [file("Find a source.\n\n## Review\nVerify the outcome.\n")];
  expect(mergeSkillFiles(base, local, shipped)).toEqual({
    conflicts: [], files: [file("Find two sources.\n\n## Review\nVerify the outcome.\n")],
  });
});

it("coalesces equal changes and preserves additions and independent removals", () => {
  expect(mergeSkillFiles([file("old"), file("unused", "old.md")], [file("new"), file("mine", "team.md"), file("unused", "old.md")],
    [file("new"), file("ref", "ref.md")])).toEqual({ conflicts: [], files: [file("new"), file("ref", "ref.md"), file("mine", "team.md")] });
});

it("keeps the entire local version on an edit/delete, rename, or competing change", () => {
  const base = [file("one"), file("two", "guide.md")];
  const local = [file("ours"), file("custom guide", "guide.md")];
  const incoming = [file("theirs"), file("two", "reference.md")];
  expect(mergeSkillFiles(base, local, incoming)).toEqual({ files: local, conflicts: ["SKILL.md", "guide.md"] });
});

it("merges a long unchanged section without exhausting the argument stack", () => {
  const text = "before\n" + "\n".repeat(140_000) + "after";
  expect(mergeSkillFiles([file(text)], [file(text.replace("before", "local"))], [file(text.replace("after", "shipped"))]).files)
    .toEqual([file(text.replace("before", "local").replace("after", "shipped"))]);
});
