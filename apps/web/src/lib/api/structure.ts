import { useQuery } from "@tanstack/react-query";
import { ObjectiveStructure } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/**
 * P10c R25: everything the objective page draws, in one call — spec §7.2.
 *
 * `GET /companies/{companyId}/goals/{id}/structure`, parsed by the shape the endpoint answers with: the page and
 * the endpoint are the same thing, described once in `@hindsight-os/shared` and imported here. Four calls is how a
 * page becomes a waterfall; two descriptions of one shape is how a page and an endpoint drift apart.
 */
export type { InFlightItem, ObjectiveStructure, OpenWithBossItem, StructureAgent, StructureCounts, StructureNode, StructureProject } from "@hindsight-os/shared";

export function fetchObjectiveStructure(companyId: string, goalId: string, signal?: AbortSignal): Promise<ObjectiveStructure> {
  return apiFetch(`/companies/${companyId}/goals/${goalId}/structure`, { schema: ObjectiveStructure, ...(signal ? { signal } : {}) });
}

/**
 * The objective page's one read.
 *
 * Keyed under the goal, so the invalidation that follows a hire, a decision or a project change refreshes the
 * structure with everything else the company holds. `enabled` is false until the slug has been resolved to an id:
 * the endpoint is addressed by id, and the route carries the slug.
 */
export function useObjectiveStructure(companyId: string, goalId: string | null) {
  return useQuery({
    queryKey: queryKeys.goalStructure(companyId, goalId ?? "none"),
    queryFn: ({ signal }) => fetchObjectiveStructure(companyId, goalId as string, signal),
    enabled: goalId !== null,
  });
}
