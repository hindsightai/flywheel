import { z } from "zod";
import { Id, Slug } from "../domain/slug";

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
    name: TeamName,
    /** Unique per company. It follows the name from the plan when the person accepts the plan. */
    slug: Slug,
    leadAgentId: Id.nullable(),
    leadAgentName: z.string().nullable(),
    /** Every agent in the team, by id. Empty for a team nobody has been put in. */
    agentIds: z.array(Id),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Team" });
export type Team = z.infer<typeof Team>;

export const TeamList = z.object({ items: z.array(Team) }).meta({ id: "TeamList" });
export type TeamList = z.infer<typeof TeamList>;

export const TeamCreate = z
  .object({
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
    leadAgentId: Id.nullable().optional(),
    /** The whole membership, replaced. An agent this leaves out keeps its job and loses its team. */
    agentIds: z.array(Id).max(200).optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "TeamPatch" });
export type TeamPatch = z.infer<typeof TeamPatch>;
