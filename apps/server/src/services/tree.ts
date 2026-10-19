export interface TreeRow {
  id: string;
  parentId: string | null;
}

/** True when walking up from `parentId` reaches `nodeId`. A pre-existing loop elsewhere is not ours to fix here. */
export function wouldCreateCycle(nodeId: string, parentId: string, rows: readonly TreeRow[]): boolean {
  const parentOf = new Map(rows.map((row) => [row.id, row.parentId]));
  const seen = new Set<string>();
  let cursor: string | null = parentId;
  while (cursor) {
    if (cursor === nodeId) return true;
    if (seen.has(cursor)) return false;
    seen.add(cursor);
    cursor = parentOf.get(cursor) ?? null;
  }
  return false;
}

/**
 * Nests rows under their parents, keeping input order among siblings. A row whose parent is not
 * in `rows` becomes a root. Members of a parent loop have no path from any root, so after the
 * normal pass every unvisited row is promoted to a root and the visited set breaks the loop
 * below it (the same rule as `buildOrgChart`).
 */
export function nest<R extends TreeRow, N>(rows: readonly R[], make: (row: R, children: N[]) => N): N[] {
  const ids = new Set(rows.map((row) => row.id));
  const childrenOf = new Map<string | null, R[]>();
  for (const row of rows) {
    const parent = row.parentId && ids.has(row.parentId) ? row.parentId : null;
    const siblings = childrenOf.get(parent) ?? [];
    siblings.push(row);
    childrenOf.set(parent, siblings);
  }
  const visited = new Set<string>();
  const build = (row: R): N => {
    visited.add(row.id);
    const children = (childrenOf.get(row.id) ?? []).filter((child) => !visited.has(child.id)).map(build);
    return make(row, children);
  };
  const roots = (childrenOf.get(null) ?? []).map(build);
  for (const row of rows) if (!visited.has(row.id)) roots.push(build(row));
  return roots;
}
