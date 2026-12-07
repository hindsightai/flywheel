import { diff3Merge } from "node-diff3";

type File = { path: string; body: string };

function mergeBody(base: string | undefined, local: string | undefined, incoming: string | undefined) {
  if (local === incoming || incoming === base) return local;
  if (local === base) return incoming;
  // Different additions at the same path, or a deletion racing an edit.
  if (base === undefined || local === undefined || incoming === undefined) return null;
  const lines: string[] = [];
  for (const region of diff3Merge(local.split("\n"), base.split("\n"), incoming.split("\n"))) {
    if ("conflict" in region) return null;
    for (const line of region.ok) lines.push(line);
  }
  return lines.join("\n");
}

/** A version is indivisible: a conflict anywhere leaves every active file alone. */
export function mergeSkillFiles(base: readonly File[], local: readonly File[], incoming: readonly File[]) {
  const byPath = (files: readonly File[]) => new Map(files.map((file) => [file.path, file.body]));
  const original = byPath(base);
  const active = byPath(local);
  const shipped = byPath(incoming);
  const paths = new Set([...original.keys(), ...active.keys(), ...shipped.keys()]);
  const files: File[] = [];
  const conflicts: string[] = [];
  for (const path of [...paths].sort()) {
    const body = mergeBody(original.get(path), active.get(path), shipped.get(path));
    if (body === null) conflicts.push(path);
    else if (body !== undefined) files.push({ path, body });
  }
  return { files: conflicts.length ? [...local] : files, conflicts };
}
