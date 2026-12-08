import { expect, it } from "vitest";
import { fileEdits, routineEdits, textEdits } from "../../src/services/feedback-citations";

const revision = { kind: "revision" as const, id: "6eab9d6a-e938-407d-8d8b-af3db48d200d" };

it("distinguishes separate edits with repeated wording and preserves decoded text", () => {
  const old = 'A\nold "quote"\nB\nold "quote"\nC';
  const next = 'A\nnew "quote"\nB\nnew "quote"\nC';
  const edits = textEdits(revision, "body", old, next);
  expect(edits).toHaveLength(2);
  expect(edits[0]?.citation.id).not.toBe(edits[1]?.citation.id);
  expect(edits.map((e) => e.citation.after)).toEqual(['new "quote"', 'new "quote"']);
  expect(textEdits(revision, "body", old, next)).toEqual(edits);
});

it("compares each file by path and verifies a proposed removal against the applied version", () => {
  const old = [
    { path: "removed", body: "retire" },
    { path: "unchanged", body: "retire" },
  ];
  const next = [{ path: "new", body: "" }, old[1]!];
  const proposal = fileEdits({ ...revision, kind: "held_skill" }, old, next);
  const applied = fileEdits({ ...revision, kind: "skill_version" }, old, next);
  expect(proposal.map((e) => [e.citation.path, e.citation.operation])).toEqual([
    ["new", "add"],
    ["removed", "remove"],
  ]);
  expect(proposal.map((e) => e.identity)).toEqual(applied.map((e) => e.identity));
  expect(proposal[0]?.citation.id).not.toEqual(applied[0]?.citation.id);
  expect(fileEdits(revision, next, next)).toEqual([]);
});

it("shows the changed portion of long lines, hashing the entire content", () => {
  const prefix = "x".repeat(700),
    suffix = "x".repeat(700);
  const edit = (tail: string) => textEdits(revision, "body", prefix + "before", prefix + "after" + suffix + tail)[0]!.citation;
  expect(edit("A").after).toContain("after");
  expect(edit("A").after?.length).toBeLessThanOrEqual(500);
  expect(edit("A").after).toEqual(edit("B").after);
  expect(edit("A").id).not.toEqual(edit("B").id);
});

it("reads only the current revision's clock receipt and compares typed configuration", () => {
  const old = {
    enabled: true,
    key: 1,
    scheduleChange: {
      version: 1,
      triggerId: "clock",
      before: { kind: "interval", everyMinutes: 5 },
      after: { kind: "interval", everyMinutes: 30 },
    },
  };
  expect(routineEdits(revision, old, { key: "1", enabled: true }).map((e) => e.citation.path)).toEqual(["key"]);
  const clock = routineEdits(revision, { key: 1, enabled: true }, old);
  expect(clock[0]?.citation).toMatchObject({ path: "schedule/clock", before: "Every 5 minutes", after: "Every 30 minutes" });
});

it("bounds the comparison for long documents with many repeated lines", () => {
  const middle = "repeated line\n".repeat(15000);
  const old = "same header\nold start\n" + middle + "old end";
  const next = "same header\nnew start\n" + middle + "new end";
  const edits = textEdits(revision, "body", old, next);
  expect(edits).toHaveLength(1);
  expect(edits[0]?.citation.after).toMatch(/^new start/);
  expect(edits[0]?.citation.after?.length).toBeLessThanOrEqual(500);
});
