import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChatGithubRepositoryList, FunctionDeliveryList, RepositoryDelivered, type RepositoryDeliver } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

const deliveries = (companyId: string, functionId: string) => `/companies/${companyId}/business-functions/${functionId}/deliveries`;

/** Where a function delivers, and which slots still wait for a repository. */
export function useFunctionDeliveries(companyId: string, functionId: string) {
  return useQuery({
    queryKey: queryKeys.functionDeliveries(companyId, functionId),
    queryFn: async ({ signal }) => (await apiFetch(deliveries(companyId, functionId), { schema: FunctionDeliveryList, signal })).items,
  });
}

/** The repositories a GitHub App reaches, read live from GitHub. */
export function useGithubRepositories(companyId: string, endpointId: string | null) {
  return useQuery({
    queryKey: queryKeys.githubRepositories(companyId, endpointId ?? ""),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/chat/endpoints/${endpointId}/repositories`, { schema: ChatGithubRepositoryList, signal }),
    enabled: endpointId !== null,
  });
}

/** A person picks the repository. The server hires the engineer and adds the stages, so the whole organization's view changes. */
export function useDeliverToRepository(companyId: string, functionId: string, deliveryKey: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: RepositoryDeliver) => apiFetch(`${deliveries(companyId, functionId)}/${deliveryKey}/repository`, { method: "PUT", body, schema: RepositoryDelivered }),
    onSuccess: () => void client.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
  });
}
