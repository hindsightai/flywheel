"use client";

import { useQuery } from "@tanstack/react-query";
import { KpiReadingList, MeasureList } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/**
 * Every number one function reports, with what each one reads.
 *
 * One request fills one row of tiles: the KPI, the value, the time the newest fact was read, and whether
 * anything verified it. A KPI with no fact answers a null value, so the tile says it has never been read
 * rather than drawing a nought.
 */
export function useKpiReadings(companyId: string, functionId: string) {
  return useQuery({
    queryKey: queryKeys.kpis(companyId, functionId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/business-functions/${functionId}/kpis`, { schema: KpiReadingList, signal }),
    // The card mounts before the route's function resolves. No id, no request.
    enabled: companyId !== "" && functionId !== "",
  });
}

/**
 * The measures one function reports: the name, the unit, what reads each one, and what supplies it.
 *
 * A reading does not carry the measure's declared source, and the tile needs it for two things. It names what
 * would fill a tile nothing has read yet. It also tells a page read from an agent's word: a measure that
 * declares `browser` whose newest fact says `agent` has a number nothing proved the source of.
 */
export function useMeasures(companyId: string, functionId: string) {
  return useQuery({
    queryKey: queryKeys.measures(companyId, functionId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/business-functions/${functionId}/measures`, { schema: MeasureList, signal }),
    enabled: companyId !== "" && functionId !== "",
  });
}
