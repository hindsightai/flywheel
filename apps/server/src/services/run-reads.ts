import type { LibraryListItem } from "../runtime/prompt";
import { LIBRARY_LIST_SIZE } from "../runtime/prompt";
import type { LibraryService } from "./library";

/**
 * Spec §8.4: a task on a skill with `reads: library` lists five related documents, from one search by its title.
 * Plan Part W1: the search reads the library of the whole organization, and each item names the team of its document.
 */
export async function libraryListFor(library: Pick<LibraryService, "search" | "readsLibrary">, companyId: string, task: { title: string; skillId: string | null }): Promise<LibraryListItem[]> {
  if (!task.skillId || !(await library.readsLibrary(companyId, task.skillId))) return [];
  const found = await library.search(companyId, task.title, LIBRARY_LIST_SIZE, { anyWords: true });
  return found.map((row) => ({ title: row.title, kind: row.kind, createdAt: row.createdAt, team: row.teamSlug }));
}
