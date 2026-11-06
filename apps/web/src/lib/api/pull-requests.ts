import { useQuery } from "@tanstack/react-query";
import { PullRequestView } from "@hindsight-os/shared";
import { apiFetch, isApiError } from "./client";
import { queryKeys } from "./keys";

/** How often a page reads a pull request while its page can change. The server reads GitHub each minute at that time. */
const WHILE_BUILDING_MS = 30_000;

/**
 * The pull request of one work product, or null when it has none. Most work products have none, so a 404 is an answer here.
 * A person approves on what this says, so it reads again while a preview builds or a push runs.
 */
export function usePullRequest(companyId: string, workProductId: string | null) {
  return useQuery({
    queryKey: queryKeys.pullRequest(companyId, workProductId ?? ""),
    queryFn: async ({ signal }) => {
      try {
        return await apiFetch(`/companies/${companyId}/work-products/${workProductId}/pull-request`, { schema: PullRequestView, signal });
      } catch (err) {
        if (isApiError(err) && err.status === 404) return null;
        throw err;
      }
    },
    enabled: companyId !== "" && workProductId !== null && workProductId !== "",
    refetchInterval: (query) => (query.state.data?.previewState === "building" || query.state.data?.state === "pushing" ? WHILE_BUILDING_MS : false),
  });
}
