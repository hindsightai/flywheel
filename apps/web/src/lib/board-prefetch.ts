import { BusinessFunctionList, Company, TaskBoardList, TeamList, type TaskBoardItem } from "@hindsightai/shared";
import { apiFetch } from "@/lib/api/client";

export interface BoardSeed {
  companyId: string;
  teamId: string;
  since: string;
  at: number;
  items: TaskBoardItem[];
}

/** A first-page seed is usable only if it covers the reader's day, is fresh, and belongs to this board. */
export function initialBoardCards(seed: BoardSeed | undefined, companyId: string, teamId: string | undefined, since: string) {
  if (!seed || seed.companyId !== companyId || seed.teamId !== teamId || seed.since > since ||
      Date.now() - seed.at >= 30_000 || Date.parse(since) > seed.at) return undefined;
  return seed.items.filter(item => {
    if (item.status === "done") return item.completedAt !== null && item.completedAt >= since;
    if (item.status === "cancelled") return item.updatedAt >= since;
    return true;
  });
}

/** Run the browser's critical reads against the configured API while Next streams the route. */
export async function prefetchBoard(slug: string, teamSlug: string, headers: Record<string, string>) {
  const signal = AbortSignal.timeout(800);
  const options = { headers, signal };
  const company = await apiFetch("/companies/by-slug/" + encodeURIComponent(slug), { ...options, schema: Company });
  const base = "/companies/" + company.id;
  const [result, functions] = await Promise.all([
    apiFetch(base + "/teams", { ...options, schema: TeamList }).then(async teams => {
      const team = teams.items.find(row => row.slug === teamSlug);
      if (!team) return { teams, seed: undefined };
      const at = Date.now();
      // The browser applies its own midnight, including days with a daylight-saving transition.
      const since = new Date(at - 26 * 60 * 60 * 1000).toISOString();
      const query = new URLSearchParams({ teamId: team.id, since, limit: "200" });
      const page = await apiFetch(base + "/tasks/board?" + query, { ...options, schema: TaskBoardList });
      const seed = page.nextCursor ? undefined : { companyId: company.id, teamId: team.id, at, since, items: page.items };
      return { teams, seed };
    }),
    apiFetch(base + "/business-functions", { ...options, schema: BusinessFunctionList }),
  ]);
  return { companyId: company.id, functions, ...result };
}
