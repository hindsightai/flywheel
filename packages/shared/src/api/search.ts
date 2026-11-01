import { z } from "zod";
import { Id } from "../domain/slug";
import { DocumentOwnerKind } from "./documents";

/** What one search result is. A work item is a deliverable task: a task with a deliverable type. */
export const SearchResultKind = z.enum(["task", "work_item", "document", "agent"]);
export type SearchResultKind = z.infer<typeof SearchResultKind>;

/**
 * One thing the search found.
 *
 * `identifier` is set for a task and a work item. `detail` is the agent's title, or the document's key.
 * `owner` is set for a document only: the page that shows a document is the page of its owner.
 * The owner's identifier is set when the owner is a task.
 */
export const SearchResult = z
  .object({
    kind: SearchResultKind,
    id: Id,
    title: z.string(),
    identifier: z.string().nullable(),
    detail: z.string().nullable(),
    owner: z.object({ kind: DocumentOwnerKind, id: Id, identifier: z.string().nullable() }).nullable(),
  })
  .meta({ id: "SearchResult" });
export type SearchResult = z.infer<typeof SearchResult>;

export const SearchResults = z.object({ items: z.array(SearchResult) }).meta({ id: "SearchResults" });
export type SearchResults = z.infer<typeof SearchResults>;
