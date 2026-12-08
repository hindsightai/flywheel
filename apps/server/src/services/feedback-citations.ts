import { createHash } from "node:crypto";
import { diffIndices } from "node-diff3";
import { RoutineSchedule, type FeedbackEditCitation, type RecordFeedbackDecision } from "@hindsight-os/shared";

export type Effect = RecordFeedbackDecision["changes"][number]["effect"];
export interface FileBody {
  path: string;
  body: string;
}
export interface Edit {
  citation: FeedbackEditCitation;
  /** Independent of the proposal/version id, so approval can verify the same edit. */
  identity: string;
}

const hash = (input: string) => createHash("sha256").update(input).digest("hex");
function previews(before: string | null, after: string | null) {
  // A long changed line can have hundreds of unchanged characters before the actual edit.
  let first = 0;
  if (before && after && (before.length > 500 || after.length > 500)) {
    while (first < before.length && first < after.length && before[first] === after[first]) first++;
  }
  const start = Math.max(0, first - 100);
  return { before: before?.slice(start, start + 500) ?? null, after: after?.slice(start, start + 500) ?? null };
}

function edit(effect: Effect, path: string, position: number[], before: string | null, after: string | null): Edit {
  const identity = hash(JSON.stringify([path, position, before === null ? null : hash(before), after === null ? null : hash(after)]));
  const id = hash(JSON.stringify([1, effect.kind, effect.id, identity]));
  const operation = before === null ? "add" : after === null ? "remove" : "replace";
  return { identity, citation: { id, path, operation, ...previews(before, after) } };
}

export function textEdits(effect: Effect, path: string, before: string | null, after: string | null): Edit[] {
  if (before === after) return [];
  if (before === null || after === null) return [edit(effect, path, [0, 0], before, after)];
  const oldLines = before.split("\n"),
    newLines = after.split("\n");
  let start = 0, oldEnd = oldLines.length, newEnd = newLines.length;
  while (start < oldEnd && start < newEnd && oldLines[start] === newLines[start]) start++;
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  const removed = oldLines.slice(start, oldEnd), added = newLines.slice(start, newEnd);
  // Repeated lines in long documents can make a line-by-line comparison quadratic.
  // Offer the entire changed span as one citation when the comparison is too expensive.
  if (removed.length * added.length > 2_000_000 || !removed.length || !added.length) {
    return [edit(effect, path, [start, start], removed.length ? removed.join("\n") : null, added.length ? added.join("\n") : null)];
  }
  return diffIndices(removed, added).map((hunk) =>
    edit(
      effect,
      path,
      [start + hunk.buffer1[0], start + hunk.buffer2[0]],
      hunk.buffer1[1] ? hunk.buffer1Content.join("\n") : null,
      hunk.buffer2[1] ? hunk.buffer2Content.join("\n") : null,
    ),
  );
}

export function fileEdits(effect: Effect, previous: FileBody[], current: FileBody[]) {
  const old = new Map(previous.map((f) => [f.path, f.body]));
  const next = new Map(current.map((f) => [f.path, f.body]));
  return [...new Set([...old.keys(), ...next.keys()])]
    .sort()
    .flatMap((path) => textEdits(effect, path, old.get(path) ?? null, next.get(path) ?? null));
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (object(value))
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical(value[k])]),
    );
  return value;
}

function clock(value: unknown) {
  const schedule = RoutineSchedule.safeParse(value).data;
  if (!schedule) return null;
  return schedule.kind === "cron" ? schedule.expression + " (" + schedule.timeZone + ")" : "Every " + schedule.everyMinutes + " minutes";
}

export function routineEdits(effect: Effect, previous: Record<string, unknown>, current: Record<string, unknown>) {
  const edits: Edit[] = [];
  for (const path of [...new Set([...Object.keys(previous), ...Object.keys(current)])].sort()) {
    if (path === "scheduleChange") continue;
    const old = previous[path],
      next = current[path];
    if (path === "instructions") {
      edits.push(...textEdits(effect, path, typeof old === "string" ? old : null, typeof next === "string" ? next : null));
      continue;
    }
    const before = JSON.stringify(canonical(old)) ?? null,
      after = JSON.stringify(canonical(next)) ?? null;
    if (before !== after) edits.push(edit(effect, path, [0, 0], before, after));
  }
  const receipt = current.scheduleChange;
  if (object(receipt) && receipt.version === 1 && typeof receipt.triggerId === "string") {
    const before = clock(receipt.before),
      after = clock(receipt.after);
    if (before && after && before !== after) edits.push(edit(effect, "schedule/" + receipt.triggerId, [0, 0], before, after));
  }
  return edits;
}
