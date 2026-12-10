import diffSequence from "diff-sequences";

/** One line of a body, marked as added, removed or the same as in the earlier body. */
export interface DiffLine {
  text: string;
  change: "added" | "removed" | "same";
}

/** Keep repeated lines and their order when comparing the two revisions. */
export function diffLines(body: string, previous: string): DiffLine[] {
  const before = previous.split("\n");
  const after = body.split("\n");
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  function appendGap(beforeEnd: number, afterEnd: number) {
    while (i < beforeEnd) lines.push({ text: before[i++]!, change: "removed" });
    while (j < afterEnd) lines.push({ text: after[j++]!, change: "added" });
  }
  diffSequence(before.length, after.length, (a, b) => before[a] === after[b], (length, a, b) => {
    appendGap(a, b);
    for (let n = 0; n < length; n++) lines.push({ text: after[j++]!, change: "same" });
    i += length;
  });
  appendGap(before.length, after.length);
  return lines;
}
