import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SlackInboxAlertStatus } from "@hindsight-os/shared";
import { apiFetch } from "./client";

export function useSlackInboxAlerts(companyId: string) {
  const path = `/companies/${companyId}/chat/inbox-alerts`;
  const key = ["company", companyId, "personal-slack-inbox-alerts"];
  const client = useQueryClient();
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => apiFetch(path, { schema: SlackInboxAlertStatus, signal }) });
  const change = useMutation({
    mutationFn: (input: { action: "enable" | "disable" | "test" | "link" | "verify"; body?: { endpointId: string; memberId: string } | { code: string } }) => {
      const method = input.action === "enable" ? "PUT" : input.action === "disable" ? "DELETE" : "POST";
      return apiFetch(method === "POST" ? `${path}/${input.action}` : path, {
        method, schema: SlackInboxAlertStatus, ...(input.body ? { body: input.body } : {}),
      });
    },
    onSuccess: (status) => client.setQueryData(key, status),
  });
  return { query, change };
}
