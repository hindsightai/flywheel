import { z } from "zod";
import { Id, Slug } from "../domain/slug";

/**
 * PRD 4.15.4 and the team pages PRD: the pages of a function. The server makes the pages of PRD 4.15.3. The team
 * keeps its own pages with the act `keep_page`. Hindsight writes the body of each page from the facts.
 */

/** The kinds of page. `team` is a page the team keeps. The others are pages the server keeps. */
export const MemoryPageKind = z.enum(["north-star", "tried", "effects", "hypothesis", "goal", "team"]);
export type MemoryPageKind = z.infer<typeof MemoryPageKind>;

/** Which runs read a team page: every run of the function, or the runs of these routines and their tasks. */
export const TeamPageReadBy = z.union([z.literal("all"), z.array(Id).min(1).max(50)]);
export type TeamPageReadBy = z.infer<typeof TeamPageReadBy>;

const PageReason = z.string().trim().min(1).max(500);
const PageName = z.string().trim().min(3).max(80);
const PageQuery = z.string().trim().min(20).max(1000);
const PageTags = z.array(z.string().trim().min(1).max(200)).max(20);

/** One page as an agent and the person read it. `body` is null when Hindsight has not written it yet. */
export const TeamPage = z
  .object({
    id: Id,
    businessFunctionId: Id,
    kind: MemoryPageKind,
    name: z.string(),
    tags: z.array(z.string()),
    readBy: TeamPageReadBy,
    body: z.string().nullable(),
    lastRefreshedAt: z.string().nullable(),
    /** The page no longer refreshes. It is the record of what the team knew at the end. */
    frozen: z.boolean(),
    retiredAt: z.string().nullable(),
    reason: z.string().nullable(),
  })
  .meta({ id: "TeamPage" });
export type TeamPage = z.infer<typeof TeamPage>;

export const TeamPageList = z.object({ items: z.array(TeamPage) }).meta({ id: "TeamPageList" });
export type TeamPageList = z.infer<typeof TeamPageList>;

/** One hit of the page search. Only pages of the function are hits. */
export const TeamPageHit = z.object({ id: Id, name: z.string(), snippet: z.string(), score: z.number() }).meta({ id: "TeamPageHit" });
export const TeamPageSearch = z.object({ items: z.array(TeamPageHit) }).meta({ id: "TeamPageSearch" });
export type TeamPageSearch = z.infer<typeof TeamPageSearch>;

/** keep_page: a new team page. `tags` are added to `fn:<slug>`. */
export const TeamPageCreate = z
  .object({ businessFunctionId: Id, slug: Slug, name: PageName, sourceQuery: PageQuery, tags: PageTags.default([]), readBy: TeamPageReadBy, reason: PageReason })
  .strict()
  .meta({ id: "TeamPageCreate" });
export type TeamPageCreate = z.infer<typeof TeamPageCreate>;

/** keep_page: a change of a team page. A field left out stays. */
export const TeamPageChange = z
  .object({ name: PageName.optional(), sourceQuery: PageQuery.optional(), tags: PageTags.optional(), readBy: TeamPageReadBy.optional(), reason: PageReason })
  .strict()
  .meta({ id: "TeamPageChange" });
export type TeamPageChange = z.infer<typeof TeamPageChange>;

/** keep_page: retire a team page. */
export const TeamPageRetire = z.object({ reason: PageReason }).strict().meta({ id: "TeamPageRetire" });
export type TeamPageRetire = z.infer<typeof TeamPageRetire>;

/** The person retires a team page. The reason is optional. */
export const TeamPageRetireByPerson = z.object({ reason: PageReason.optional() }).strict().meta({ id: "TeamPageRetireByPerson" });
export type TeamPageRetireByPerson = z.infer<typeof TeamPageRetireByPerson>;

/** What a held `keep_page` keeps: the page of the request and what the yes does to it. */
export const TeamPageAsked = z.discriminatedUnion("op", [
  z.object({ op: z.literal("create"), slug: Slug, name: PageName, sourceQuery: PageQuery, tags: PageTags, readBy: TeamPageReadBy }),
  z.object({ op: z.literal("change"), pageId: Id, name: PageName.optional(), sourceQuery: PageQuery.optional(), tags: PageTags.optional(), readBy: TeamPageReadBy.optional() }),
  z.object({ op: z.literal("retire"), pageId: Id }),
]);
export type TeamPageAsked = z.infer<typeof TeamPageAsked>;
