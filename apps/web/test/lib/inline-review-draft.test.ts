import { anchorPassage, rebaseComments, submittedComment } from "@/lib/inline-review-draft";

test("keeps the selected duplicate across a known insertion", () => {
  const before = "same\nsame";
  const comment = { ...anchorPassage(before, 5, 9, "original"), body: "Keep this one" };
  expect(rebaseComments([comment], before, "new\nsame\nsame", 4)[0]).toMatchObject({
    start: 9, end: 13, quote: "same", source: "draft", prefix: "new\nsame\n",
  });
});

test("removing the first of two equal passages detaches its comment", () => {
  const before = "same\nsame";
  const first = { ...anchorPassage(before, 0, 4, "original"), body: "A" };
  const second = { ...anchorPassage(before, 5, 9, "original"), body: "B" };
  expect(rebaseComments([first, second], before, "same", 0)).toEqual([
    { ...first, detached: true },
    { ...anchorPassage("same", 0, 4, "draft"), original: anchorPassage(before, 5, 9, "original"), body: "B" },
  ]);
});

test("editing a quoted passage preserves its original context", () => {
  const before = "Please call us tomorrow.";
  const comment = { ...anchorPassage(before, 7, 14, "original"), body: "Which number?" };
  expect(rebaseComments([comment], before, "Please email us tomorrow.", 12)).toEqual([{ ...comment, detached: true }]);
});


test("the submitted comment retains its original revision and coordinates while the reader shows its moved passage", () => {
  const before = "same\nsame";
  const comment = { ...anchorPassage(before, 5, 9, "original"), body: "Here" };
  const [moved] = rebaseComments([comment], before, "nice\nsame\nsame", 5);
  expect(moved!.start).toBe(10);
  expect(submittedComment(moved!)).toEqual(comment);
});
