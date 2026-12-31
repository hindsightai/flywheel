import { z } from "zod";
import { Id, Slug, TaskKey } from "../domain/slug";

const TeamName = z.string().trim().min(1).max(120);

/**
 * A team: the group of agents a person reads the company by.
 *
 * `agentIds` is the membership, written through this shape rather than one agent at a time, because a solution
 * hires a whole roster at once and a team of one agent is not yet a team.
 */
export const Team = z
  .object({
    id: Id,
    companyId: Id,
    taskKey: TaskKey.optional(),
    name: TeamName,
    /**
     * Unique per company, across the slugs teams hold now and the ones they held before. It follows the name from the
     * plan when the plan is accepted, unless the boss set it by hand.
     */
    slug: Slug,
    /** The slugs the team held before, oldest first. A link to one of them opens the team at `slug`. */
    previousSlugs: z.array(z.string()).default([]),
    /** True once the boss set the slug in the team's settings. Accepting a plan then leaves it alone. */
    slugSetByHand: z.boolean().default(false),
    leadAgentId: Id.nullable(),
    leadAgentName: z.string().nullable(),
    /** Every agent in the team, by id. Empty for a team nobody has been put in. */
    agentIds: z.array(Id),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Team" });
export type Team = z.infer<typeof Team>;

/**
 * The team's lead first, then everybody else in the order they came. Every list of a team's agents uses it, so the
 * lead heads the list wherever its name falls. With no lead, or a lead the list does not hold, the order is unchanged.
 */
export function leadFirst<T>(items: readonly T[], leadAgentId: string | null | undefined, idOf: (item: T) => string): T[] {
  const lead = leadAgentId ? items.find((item) => idOf(item) === leadAgentId) : undefined;
  if (lead === undefined) return [...items];
  return [lead, ...items.filter((item) => item !== lead)];
}

export const TeamList = z.object({ items: z.array(Team) }).meta({ id: "TeamList" });
export type TeamList = z.infer<typeof TeamList>;

export const TeamWorkCounts = z.object({
  items: z.array(z.object({
    teamId: Id,
    boardCount: z.number().int().nonnegative(),
    workCount: z.number().int().nonnegative(),
    publishedCount: z.number().int().nonnegative(),
  })),
  nextCheckAt: z.iso.datetime().nullable().optional(),
}).meta({ id: "TeamWorkCounts" });
export type TeamWorkCounts = z.infer<typeof TeamWorkCounts>;

export const TeamCreate = z
  .object({
    taskKey: TaskKey.optional(),
    name: TeamName,
    slug: Slug,
    leadAgentId: Id.nullable().default(null),
    /** The agents to put in it. Each one must already work in this company. */
    agentIds: z.array(Id).max(200).default([]),
  })
  .meta({ id: "TeamCreate" });
export type TeamCreate = z.infer<typeof TeamCreate>;
export type TeamCreateInput = z.input<typeof TeamCreate>;

export const TeamPatch = z
  .object({
    name: TeamName.optional(),
    /** The boss only. The team's pages move to the new address, and the old one keeps working. */
    slug: Slug.optional(),
    leadAgentId: Id.nullable().optional(),
    /** The whole membership, replaced. An agent this leaves out keeps its job and loses its team. */
    agentIds: z.array(Id).max(200).optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "TeamPatch" });
export type TeamPatch = z.infer<typeof TeamPatch>;
