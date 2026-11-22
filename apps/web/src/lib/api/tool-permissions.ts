"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ToolPermissionList, ToolPermissionWriteResult, type ToolPermissionWrite } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

const path = (companyId: string) => `/companies/${companyId}/tool-permissions`;

/**
 * Task C1: the permission of each tool, for one team or for every team. A null `businessFunctionId` reads the page
 * for every team.
 */
export function useToolPermissions(companyId: string, businessFunctionId: string | null) {
  return useQuery({
    queryKey: queryKeys.toolPermissions(companyId, businessFunctionId),
    queryFn: ({ signal }) => apiFetch(businessFunctionId ? `${path(companyId)}?businessFunctionId=${businessFunctionId}` : path(companyId), { schema: ToolPermissionList, signal }),
    enabled: companyId !== "",
  });
}

/**
 * A write can let waiting calls go, and their tasks move on. So every read of the organization is read again. The
 * mutation waits for the list of permissions, so the table shows the value that the server kept.
 */
function usePermissionWrite<TArgs>(companyId: string, call: (args: TArgs) => Promise<ToolPermissionWriteResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: call,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
  });
}

/** The person sets one tool to Allow, Ask me first or Off. A null team sets it for every team. */
export function useSetToolPermission(companyId: string) {
  return usePermissionWrite(companyId, (body: ToolPermissionWrite) => apiFetch(path(companyId), { method: "PUT", body, schema: ToolPermissionWriteResult }));
}

/** The person clears the choice for one tool. The tool goes back to a wider row or to its default. */
export function useResetToolPermission(companyId: string) {
  return usePermissionWrite(companyId, ({ businessFunctionId, connectionId, toolName }: { businessFunctionId: string | null; connectionId: string; toolName: string }) => {
    const query = new URLSearchParams({ connectionId, toolName });
    if (businessFunctionId) query.set("businessFunctionId", businessFunctionId);
    return apiFetch(`${path(companyId)}?${query.toString()}`, { method: "DELETE", schema: ToolPermissionWriteResult });
  });
}
