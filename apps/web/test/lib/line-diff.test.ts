import { diffLines } from "@/lib/line-diff";

test.each([["A\nA\nB", "A\nB"], ["A\nB\nC", "C\nA\nB"], ["might reduce costs", "reduces costs"]])(
  "the comparison preserves both exact revisions", (previous, current) => {
    const diff = diffLines(current, previous);
    expect(diff.filter(line => line.change !== "added").map(line => line.text).join("\n")).toBe(previous);
    expect(diff.filter(line => line.change !== "removed").map(line => line.text).join("\n")).toBe(current);
    expect(diff.some(line => line.change === "removed")).toBe(true);
  }
);
